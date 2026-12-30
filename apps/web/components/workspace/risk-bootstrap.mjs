// Private, fixed-seed experiment. Never read holdings, quote history or storage.
const finite = Number.isFinite;
const iso = /^\d{4}-\d\d-\d\d$/;
export function history(text, today) {
  if (!iso.test(today) || text.length > 65536) return;
  const lines = text.replace(/^\uFEFF/, "").replace(/\r?\n$/, "").split(/\r?\n/);
  if (lines.shift() !== "date,return_pct" || lines.length < 60 || lines.length > 1260) return;
  let last, first, previous, gaps = 0, maxGap = 0;
  const daily = [];
  for (const line of lines) {
    const [day, raw, ...extra] = line.split(",");
    if (extra.length || !iso.test(day) || day >= today || day <= last ||
        !/^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw)) return;
    const date = new Date(day), dow = date.getUTCDay(), value = Number(raw) / 100;
    if (!finite(+date) || date.toISOString().slice(0, 10) !== day || !dow || dow === 6 ||
        !finite(value) || value <= -1 || (!value && /[1-9]/.test(raw))) return;
    if (previous) {
      const span = (date - previous) / 86400000;
      if (span > (previous.getUTCDay() === 5 ? 3 : 1)) {
        gaps++;
        maxGap = Math.max(maxGap, span);
      }
    }
    daily.push(value);
    first ??= day;
    last = day;
    previous = date;
  }
  return {daily, first, last, gaps, maxGap};
}

export function minimum(days, confidence) {
  return Math.max(({1:60, 10:60, 63:126, 252:200})[days], ({95:100, 99:200})[confidence]);
}

export function simulate(daily, days, confidence, capital, growthPct, withdrawal, currency, attested) {
  const n = daily.length;
  const target = growthPct / 100 + withdrawal / capital;
  if (currency !== attested || !["CAD","USD","EUR","GBP"].includes(currency) ||
      ![days, confidence, capital, growthPct, withdrawal, target * 100].every(finite) ||
      capital <= 0 || withdrawal < 0 || !(n >= minimum(days, confidence)) || n > 1260 ||
      daily.some(r => !finite(r) || r <= -1)) return;

  const logs = daily.map(Math.log1p), losses = [];
  let seed = 0x923aa41d, misses = 0;
  for (let i = 0; i < 2000; ++i) {
    let sum = 0, correction = 0, magnitude = 0;
    for (let j = 0; j < days; ++j) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      // Compensate cancellation when gains and losses offset.
      const term = logs[Math.floor((seed >>> 0) / 4294967296 * n)];
      magnitude += Math.abs(term);
      const y = term - correction;
      const next = sum + y;
      correction = (next - sum) - y;
      sum = next;
    }
    const r = Math.expm1(sum);
    if (!finite(r * 100) || !finite(r * capital) || !finite(capital * (1 + r) - withdrawal)) return;
    // Strict shortfall after one terminal draw. Ignore only floating-point ties.
    // Scale by inputs, including cancelling terms. No absolute floor for tiny losses.
    const scale = Math.abs(growthPct / 100) + withdrawal / capital + Math.abs(r) + (1 + r) * magnitude;
    if (!finite(scale)) return;
    if (target - r > 4 * Number.EPSILON * scale) misses++;
    losses.push(-r || 0);
  }
  losses.sort((a,b) => a-b);
  const loss = losses[Math.ceil(2000 * confidence / 100) - 1];
  return {target, misses, loss, cash:loss * capital};
}

// File size is checked before text(). A stale read never replaces a newer selection.
export function mountBootstrap(panel, language) {
  const get = key => panel.querySelector("[data-b=" + key + "]");
  const file = get("file"), unit = get("unit"), rights = get("rights"), complete = get("complete");
  const days = get("days"), confidence = get("confidence");
  const num = key => get(key).valueAsNumber;
  const output = (key, value) => { get(key).textContent = value; };
  const lab = panel.closest("#risk-lab");
  let sample, reading = 0, attested;
  function state(value) { panel.dataset.state = value; }
  function invalidate() {
    get("exact").open = false;
    for (const key of ["goal","miss","loss","cash","full"]) output(key, "");
    const required = minimum(+days.value, +confidence.value);
    output("min", required);
    if (sample) state(sample.daily.length < required ? "short" : "ready");
    rights.disabled = complete.disabled = !sample;
    get("calculate").disabled = !(sample && sample.daily.length >= required && complete.checked &&
      rights.checked && attested === unit.value);
  }
  function clear() {
    reading++;
    sample = attested = undefined;
    rights.checked = complete.checked = false;
    output("dates", "");
    output("gaps", "");
    get("sample").hidden = true;
    state("none");
    invalidate();
  }
  function reset() { file.value = ""; clear(); }
  function changed(event) {
    if (event.target === file && event.type === "input") return clear();
    if (event.target === unit) {
      rights.checked = false;
      attested = undefined;
    }
    if (event.target === rights) attested = rights.checked ? unit.value : undefined;
    invalidate();
  }
  async function select() {
    clear();
    const f = file.files[0], id = reading;
    if (!f) return;
    if (f.size > 65536 || !/\.csv$/i.test(f.name)) return state("file");
    state("reading");
    let text;
    try { text = await f.text(); } catch { if (reading === id) state("file"); return; }
    if (reading !== id) return;
    sample = history(text, new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Toronto"}).format(new Date()));
    if (!sample) return state("file");
    const {daily, first, last, gaps, maxGap} = sample;
    output("dates", daily.length + " · " + first + " → " + last);
    output("gaps", gaps + " / " + (maxGap || "—"));
    get("sample").hidden = false;
    invalidate();
  }
  function calculate() {
    invalidate();
    if (get("calculate").disabled) return;
    const result = simulate(sample.daily, +days.value, +confidence.value, num("capital"), num("goalPct"), num("draw"), unit.value, attested);
    if (!result) return state("invalid");
    const exact = [];
    function show(key, v, suffix = " %") {
      const short = v && Math.abs(v) < .005 ? (v < 0 ? "−" : "") + "<" + (.01).toLocaleString(language) :
        v.toLocaleString(language + "-CA", {maximumFractionDigits:2});
      output(key, short + suffix);
      exact.push(String(v).replace(".",language === "fr" ? "," : ".") + suffix);
    }
    show("goal", result.target * 100);
    show("miss", result.misses / 20);
    show("loss", result.loss * 100);
    show("cash", result.cash, " " + unit.value);
    output("full", exact.join(" · "));
    state("done");
  }
  function close() { if (!panel.open || !lab.open) reset(); }
  reset();
  panel.addEventListener("input", changed);
  panel.addEventListener("change", changed);
  file.onchange = select;
  get("calculate").onclick = calculate;
  get("clear").onclick = reset;
  panel.ontoggle = close;
  lab.addEventListener("toggle", close);
  panel.ownerDocument.defaultView.addEventListener("pagehide", reset);
  return () => {
    // Invalidate outstanding text() promises before a different owner can render.
    unit.value = "CAD";
    days.value = "1";
    confidence.value = "95";
    for (const key of ["capital", "goalPct", "draw"]) get(key).value = get(key).defaultValue;
    reset();
    panel.removeEventListener("input", changed);
    panel.removeEventListener("change", changed);
    lab.removeEventListener("toggle", close);
    panel.ownerDocument.defaultView.removeEventListener("pagehide", reset);
    panel.ontoggle = file.onchange = get("clear").onclick = get("calculate").onclick = null;
  };
}
