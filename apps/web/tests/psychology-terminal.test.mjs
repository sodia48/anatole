import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";

function moduleUnderTest(path, dependencies = {}, browser = {}) {
  const src = readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  const imports = { react: React, "react/jsx-runtime": jsx, "next/link": { default: ({ prefetch, ...rest }) => { assert.notEqual(prefetch, true); return React.createElement("a", rest); } }, ...dependencies };
  const require = key => {
    if (key.endsWith(".css")) return {};
    assert.ok(key in imports, key);
    return imports[key];
  };
  const { document, window, location, Date = globalThis.Date } = browser;
  new Function("exports", "require", "document", "window", "location", "Date", outputText)(exports, require, document, window, location, Date);
  return exports;
}

const lang = moduleUnderTest("lib/i18n.ts");
const deps = { "@/lib/i18n": lang };
const views = moduleUnderTest("components/analysis/MarketViews.tsx", deps);
const words = moduleUnderTest("components/workspace/discovery-copy.ts").discoveryCopy;

test("bilingual figures preserve very small movements, true zero and missing values", () => {
  for (const [value, fr, en] of [[-.0001, "−<0,01", "−<0.01"], [.003, "+<0,01", "+<0.01"],
    [-0, "0", "0"], [null, "N/D", "N/A"], [NaN, "N/D", "N/A"], [3.498, "+3,5", "+3.5"]]) {
    assert.equal(views.metric(value, "fr", true), fr);
    assert.equal(views.metric(value, "en", true), en);
  }
});

for (const language of ["fr", "en"]) {
  test("Toronto instants, DST and unchanged session dates " + language, () => {
    const fr = language === "fr";
    const local = (input, session = false) => views.readingDate(input, language, session);
    const day = value => new Date(value).toLocaleDateString(lang.localeFor(language), { dateStyle: "medium", timeZone: "UTC" });
    for (const [month, hour] of [["01", 20], ["07", 21]]) {
      const input = "2026-" + month + "-02T01:15:00Z";
      const label = local(input);
      assert.ok(label.includes(day("2026-" + month + "-01")));
      assert.ok(label.endsWith(fr ? " HE" : " ET"));
      const time = new Date(Date.UTC(2026, 0, 1, hour, 15)).toLocaleTimeString(lang.localeFor(language), { timeStyle: "short", timeZone: "UTC" });
      assert.ok(label.includes(time), label + " should contain " + time);
      assert.equal(label, local("2026-" + month + "-02T03:15:00+02:00"));
      assert.equal(local(input, true), day(input));
    }
    assert.equal(local("2026-12-24", true), day("2026-12-24"));
    for (const value of [null, "2026-12-24", "2026-02-30T14:00:00Z", "2026-12-24T14:00:00", "bad"]) {
      assert.equal(local(value), fr ? "N/D" : "N/A");
    }
  });

  test("basket volatility is annualized upstream, optional and independent of participation " + language, () => {
    const fr = language === "fr";
    const basket = { three_months: { start: "2026-10-01", session: "2026-12-29", score: 50, valid: 200, requested: 200,
      advancers: 100, decliners: 100, unchanged: 0 } };
    const getParticipation = () => {};
    const { PsychologyClient } = moduleUnderTest("components/discovery/PsychologyClient.tsx", {
      ...deps, "@/lib/api": { getParticipation },
      "@/components/providers/PreferencesProvider": { usePreferences: () => ({ preferences: { language } }) },
      "@/components/workspace/PageCopy": { usePageCopy: section => Object.fromEntries(Object.entries(words[section]).map(([k, v]) => [k, v[fr ? 0 : 1]])) },
      "../analysis/MarketViews": { ...views, useReading: read => ({ data: read === getParticipation ? basket : null }) },
    });
    for (const value of [undefined, null, NaN, Infinity, -0.01, "12", false, 0, 0.001, 12.3456]) {
      basket.three_months.realized_volatility_pct = value;
      const html = renderToStaticMarkup(React.createElement(PsychologyClient));
      const expected = value === 0 ? "0 %" : value === 0.001 ? (fr ? "&lt;0,01 %" : "&lt;0.01 %")
        : value === 12.3456 ? (fr ? "12,35 %" : "12.35 %") : (fr ? "N/D" : "N/A");
      assert.ok(html.includes(words.PsychologyClient.rv[fr ? 0 : 1] + " " + expected + "</p>"));
      assert.match(html, /<strong>50<\/strong>/);
    }
  });

  test("real sentiment component, dates, weights and unavailable state " + language, () => {
    const fr = language === "fr";
    const reading = { data: {
      generated_at: "2026-12-29T15:00:00Z", index_session: "2026-12-24", breadth_session: "2026-12-29",
      score: 61.4, label: "Confiance", change_20d: 0, change_50d: -0.001, volatility_20d: 14.3,
      advance_ratio: 70, stale: true, stale_reason: "unavailable", source: "fixture",
      components: ["breadth", "momentum", "volatility", "trend", "leadership"].map(key => ({ key, score: 70 })),
    }};
    const { PsychologyClient } = moduleUnderTest("components/discovery/PsychologyClient.tsx", {
      ...deps, "@/lib/api": {},
      "@/components/providers/PreferencesProvider": { usePreferences: () => ({ preferences: { language } }) },
      "@/components/workspace/PageCopy": { usePageCopy: section => Object.fromEntries(Object.entries(words[section]).map(([k, v]) => [k, v[fr ? 0 : 1]])) },
      "../analysis/MarketViews": { ...views, useReading: () => reading },
    });
    const render = () => renderToStaticMarkup(React.createElement(PsychologyClient));
    const html = render();
    assert.match(html, fr ? /Confiance/ : /Confidence/);
    assert.match(html, fr ? /Dernier calcul valide/ : /Last valid reading/);
    assert.match(html, /24.*2026.*29.*2026/);
    assert.equal((html.match(/28 %/g) || []).length, 2);
    assert.match(html, /18 %.*16 %.*10 %/);
    assert.match(html, /−&lt;0[,.]01 %/);
    assert.match(html, /href="\/terminal#rotation"/);
    assert.match(html, /href="\/terminal#terminal-radar">Radar<\/a>/);
    assert.ok(html.includes(views.readingDate(reading.data.generated_at, language)));
    reading.failed = true;
    reading.data = null;
    assert.match(render(), fr ? /Réessayer/ : /Try again/);
    assert.doesNotMatch(render(), /sentiment-factors|61[,.]4/);
  });
}

function harness(read, requireExpiry = false) {
  const values = [], timers = new Map();
  let listener, unmount, n = 0, now = 0;
  const document = {
    hidden: false,
    addEventListener: (_, f) => { listener = f; },
    removeEventListener: (_, f) => { assert.equal(listener, f); listener = undefined; },
  };
  const window = {
    setTimeout: (fn, ms) => { timers.set(++n, [now + ms, fn]); return n; },
    clearTimeout: id => timers.delete(id),
  };
  const react = {
    useRef: current => ({ current }),
    useEffect: setup => { unmount = setup(); },
    useState: value => { const i = values.push(value) - 1; return [value, next => { values[i] = next; }]; },
  };
  const clock = class extends Date { static now() { return now; } };
  const result = moduleUnderTest("components/analysis/MarketViews.tsx", { ...deps, react }, { window, document, Date: clock });
  const ui = result.useReading(read, 45, requireExpiry);
  return { ui, values, timers, unmount, toggle(hidden) { document.hidden = hidden; listener(); },
    async advance(ms) {
      now += ms;
      for (const [id, [time, fn]] of [...timers]) if (time <= now && timers.delete(id)) {
        void fn();
        await Promise.resolve();
      }
    },
  };
}

test("poll owner aborts on hide and exit and ignores late responses", async () => {
  const pending = [];
  const h = harness(signal => new Promise(resolve => pending.push({ signal, resolve })));
  await h.advance(0);
  h.ui.retry();
  assert.equal(pending.length, 1);
  h.toggle(true);
  assert.ok(pending[0].signal.aborted);
  pending[0].resolve({ generated_at: new Date(0).toISOString() });
  await h.advance(120000);
  assert.equal(h.values[0], null);
  assert.equal(pending.length, 1);
  h.toggle(false);
  await h.advance(0);
  assert.equal(pending.length, 2);
  h.unmount();
  assert.ok(pending[1].signal.aborted);
  assert.equal(h.timers.size, 0);
});

test("a new arrival does not restart the 30 minute validity window", async () => {
  const h = harness(async () => ({ generated_at: new Date(-1799000).toISOString(), stale: true }));
  await h.advance(0);
  assert.equal(h.values[0].stale, true);
  await h.advance(1000);
  assert.equal(h.values[0], null);
  assert.equal(h.values[2], true);
  h.unmount();
  for (const generated_at of ["unknown", "1970-01-01", "1970-01-01T00:00:00", new Date(-1800000).toISOString(), new Date(61000).toISOString()]) {
    const h = harness(async () => ({ generated_at }));
    await h.advance(0);
    assert.equal(h.values[0], null);
    assert.equal(h.values[2], true);
    h.unmount();
  }
});

for (const language of ["fr","en"]) {
  test("terminal uses its own regime, filters, stale dates and first five cards " + language, () => {
    const fr = language === "fr";
    const terminal = moduleUnderTest("components/workspace/terminal-copy.ts").terminalCopy.TerminalClient;
    const items = Array.from({length: 7}, (_, i) => ({
      symbol: "QA" + i, price: 20, score: 55 - i, sector: "Materials", change_percent: -.001,
      momentum_20d: 0, relative_volume: 2, name: "Fixture", signal: "Neutre", opportunity_type: "Leadership",
      rsi_14: null, anomaly_types: ["volume_spike"], delayed: true,
    }));
    const data = {
      generated_at: "2026-12-29T15:00:00Z", stale: true, regime: "Neutre", regime_score: 47.6,
      opportunities: items, sectors: [], leaders: [], laggards: [], regime_history: [], regime_horizons: [],
      anomalies: [], alerts: [], radar_items: items, sector_rotation: [], components: [], market_drivers: [],
      breadth_pro: { divergence: {active: false} }, data_quality: {
        expected_symbols: 60, real_symbols: 55, history_symbols: 51, warnings: [],
        quotes_as_of: "2026-12-24T18:00:00Z",history_as_of: "2026-12-24",
      },
    };
    const deps = {
      "@/lib/i18n": lang, "@/lib/api": {},
      "@/components/providers/PreferencesProvider": { usePreferences: () => ({preferences:{ language }}) },
      "@/components/workspace/PageCopy": { usePageCopy: () => Object.fromEntries(Object.entries(terminal).map(([k, v]) => [k, v[fr ? 0 : 1]])) },
      "@/components/providers/AccountProvider": {useAccount: () => ({})},
      "@/lib/workspace-sync": {readLocalWorkspace: () => ({data:{}})},
      "@/components/layout/AppIcons": new Proxy({}, { get: () => () => null }),
      "@anatole/shared": { TERMINAL_RADAR_DEFAULT_PRESETS: [], filterTerminalRadar: rows => rows },
      "./MarketViews": { ...views, useReading: () => ({ data }) },
    };
    const sections = moduleUnderTest("components/analysis/TerminalV2Sections.tsx", deps, {
      location: {search:"?symbol=QA3&anomaly=volume_spike"},
    });
    const {TerminalClient} = moduleUnderTest("components/analysis/TerminalClient.tsx", { ...deps,"./TerminalV2Sections": sections });
    const html = renderToStaticMarkup(React.createElement(TerminalClient));
    assert.match(html,fr ? /47,6/ : /47.6/);
    assert.match(html,/55\/60/);
    assert.match(html,fr ? /Dernier relevé valide/ : /Last valid snapshot/);
    assert.match(html,/RADAR PRO QA3/);
    assert.match(html,/href="#terminal-radar">Radar<\/a>/);
    assert.ok(html.includes(views.readingDate(data.generated_at, language)));
    assert.ok(html.includes(views.readingDate(data.data_quality.quotes_as_of, language)));
    assert.ok(html.includes(views.readingDate(data.data_quality.history_as_of, language, true)));
    assert.match(html,/id="rotation"/);
    assert.match(html,/id="terminal-alerts"/);
    assert.equal((html.split("<details>")[0].match(/data-direction=/g) || []).length,5);
    assert.match(html,/href="\/focus\/QA0"/);
    assert.doesNotMatch(html,/undefined|NaN/);
  });
}


test("Terminal home clears Radar and Rotation locally, keeping real route changes with Next", () => {
  for (const language of ["fr", "en"]) {
    for (const hash of ["#terminal-radar", "#rotation", "#terminal-alerts"]) {
      const actions = [];
      const location = { hash, search: "" };
      const window = {
        history: { pushState: (...args) => actions.push(args) },
        scrollTo: (...args) => actions.push(args),
      };
      const { MarketViews } = moduleUnderTest("components/analysis/MarketViews.tsx", deps, { window, location });
      function home(terminal) {
        const nav = MarketViews({ language, terminal });
        const children = React.Children.toArray(nav.props.children);
        const link = children.find(x => x.props.children === "Terminal Pro");
        assert.equal(link.props.href, "/terminal");
        link.props.onNavigate({ preventDefault: () => actions.push("handled") });
        return children.slice(2).map(x => x.props.href);
      }
      assert.deepEqual(home(false), ["/terminal#rotation", "/terminal#terminal-radar"]);
      assert.deepEqual(actions, []);
      assert.deepEqual(home(true), ["#rotation", "#terminal-radar"]);
      assert.deepEqual(actions, ["handled", [null, "", "/terminal"], [0, 0]]);
      actions.length = 0;
      location.search = "?symbol=QA1&anomaly=volume_spike";
      home(true);
      assert.deepEqual(actions, []);
    }
  }
});

test("basket expiration never restarts on arrival, missing deadline fails closed", async () => {
  const stamp = ms => new Date(ms).toISOString();
  for (const [expires_at, left] of [[stamp(1200), 1200], [stamp(99_000), 2000], [undefined, 0], [stamp(0), 0]]) {
    const h = harness(async () => ({ generated_at: stamp(-88_000), expires_at, score: 0 }), true);
    await h.advance(0);
    if (left) {
      assert.equal(h.values[0].score, 0);
      await h.advance(left);
    }
    assert.equal(h.values[0], null);
    assert.equal(h.values[2], true);
    h.unmount();
  }
});

for (const scope of ["economic context", "participation"]) test(scope + " never replays a response body or retries, but keeps diagnostics", async t => {
  const entries = new Map(), reads = [], writes = [];
  const storage = {
    getItem(key) { reads.push(key); return entries.get(key) ?? null; },
    setItem(key, value) { writes.push([key, value]); entries.set(key, value); },
  };
  const browser = { window: {
    sessionStorage: storage, localStorage: storage, dispatchEvent() {},
    location: { pathname: "/psychologie" }, navigator: { userAgent: "fixture", sendBeacon: () => true },
  } };
  const transport = moduleUnderTest("lib/resilient-fetch.ts", {
    "./version": { ANATOLE_VERSION: "test" },
    "./reliability": moduleUnderTest("lib/reliability.ts", {}, browser),
  }, browser);
  const { getCanadaContext, getParticipation } = moduleUnderTest("lib/api.ts", { "./resilient-fetch": transport }, browser);
  const calls = [];
  let status = 200, fallback = false;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([url, init.cache]);
    return Response.json({ rows: ["synthetic-body"] }, {
      status, headers: { "Cache-Control": "no-store", "X-Anatole-Stale": String(fallback) },
    });
  });
  const basket = scope === "participation";
  const read = () => (basket ? getParticipation : getCanadaContext.fr)(new AbortController().signal);
  assert.deepEqual(await read(), { rows: ["synthetic-body"] });
  status = 503;
  await assert.rejects(read(), /503/);
  status = 200;
  fallback = true;
  await assert.rejects(read());
  assert.deepEqual(calls, Array(3).fill([basket ? "/api/anatole/api/v1/discovery/psychology/participation" : "/api/anatole/api/v1/canada/market-context?lang=fr", "no-store"]));
  assert.deepEqual(reads, []);
  assert.deepEqual(writes.map(([key]) => key), Array(3).fill("anatole:last-api-trace"));
  assert.deepEqual(writes.map(([, value]) => JSON.parse(value).attempts), [1, 1, 1]);
  assert.ok(writes.every(([, value]) => !value.includes("synthetic-body")));
});

test("disabled basket clears a previous reading and stops polling even after returning to the tab", async () => {
  let reads = 0;
  const h = harness(async () => ++reads === 1
    ? { generated_at: new Date(0).toISOString(), expires_at: new Date(89_000).toISOString() }
    : null, true);
  await h.advance(0);
  assert.ok(h.values[0]);
  await h.advance(45_000);
  assert.equal(h.values[0], null);
  assert.equal(h.values[2], false);
  h.toggle(true);
  h.toggle(false);
  h.ui.retry();
  await h.advance(120_000);
  assert.equal(reads, 2);
  assert.equal(h.timers.size, 0);
  h.unmount();
});

for (const status of [404, 200]) for (const initial of [true, false]) {
  test(`basket ${status === 404 ? "missing" : "disabled"} on ${initial ? "mount" : "rollback"} hides and stops polling`, async () => {
    let calls = 0;
    const transport = { resilientFetch: async () => {
      if (++calls === 1 && !initial) return Response.json({
        generated_at: new Date(0).toISOString(), expires_at: new Date(89_000).toISOString(), demo: false,
      });
      return status === 404 ? new Response("not found", { status }) : Response.json({ disabled: true });
    } };
    const { getParticipation } = moduleUnderTest("lib/api.ts", { "./resilient-fetch": transport });
    const h = harness(getParticipation, true);
    const tick = async ms => { await h.advance(ms); await new Promise(resolve => setImmediate(resolve)); };
    await tick(0);
    if (!initial) {
      assert.ok(h.values[0]);
      await tick(45_000);
    }
    assert.equal(h.values[0], null);
    assert.equal(h.values[2], false);
    h.toggle(true);
    h.toggle(false);
    h.ui.retry();
    await tick(120_000);
    assert.equal(calls, initial ? 1 : 2);
    assert.equal(h.timers.size, 0);
    h.unmount();
  });
}

test("basket 503 clears an active reading without disabling polling, and context 404 still fails", async () => {
  let status = 200, calls = 0;
  const transport = { resilientFetch: async () => {
    calls++;
    return Response.json({
      generated_at: new Date(0).toISOString(), expires_at: new Date(89_000).toISOString(),
    }, { status });
  } };
  const { getParticipation, getCanadaContext } = moduleUnderTest("lib/api.ts", { "./resilient-fetch": transport });
  const h = harness(getParticipation, true);
  const tick = async ms => { await h.advance(ms); await new Promise(resolve => setImmediate(resolve)); };
  await tick(0);
  assert.ok(h.values[0]);
  status = 503;
  await tick(45_000);
  assert.equal(h.values[0], null);
  assert.equal(h.values[2], true);
  assert.equal(calls, 2);
  await tick(45_000);
  assert.equal(calls, 3);
  h.unmount();
  status = 404;
  await assert.rejects(getCanadaContext.fr(new AbortController().signal), /404/);
});
