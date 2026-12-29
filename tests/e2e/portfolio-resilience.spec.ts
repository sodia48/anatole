import { expect, test } from "@playwright/test";

const positions = [
  { symbol: "RY", quantity: 12, average_cost: 122 },
  { symbol: "TD", quantity: 18, average_cost: 78 },
  { symbol: "XIC", quantity: 25, average_cost: 33 },
];

function position(symbol: string, price: number, quantity: number, averageCost: number) {
  const marketValue = price * quantity;
  const costBasis = averageCost * quantity;
  return {
    symbol,
    ticker: `${symbol}.TO`,
    name: symbol === "RY" ? "Royal Bank of Canada" : symbol === "TD" ? "Toronto-Dominion Bank" : "iShares Core S&P/TSX Capped Composite Index ETF",
    sector: symbol === "XIC" ? "Marché canadien" : "Financials",
    currency: "CAD",
    quantity,
    average_cost: averageCost,
    price,
    fx_rate: 1,
    cost_basis: costBasis,
    market_value: marketValue,
    unrealized_pnl: marketValue - costBasis,
    unrealized_pnl_percent: ((marketValue - costBasis) / costBasis) * 100,
    day_pnl: quantity,
    day_change_percent: 0.5,
    weight_percent: 33.33,
    momentum_20d: null,
    rsi_14: null,
    relative_volume: null,
    trend: null,
    score: null,
    source: "public-session",
    delayed: true,
  };
}

function snapshot(items = [
  position("RY", 200, 12, 122),
  position("TD", 100, 18, 78),
  position("XIC", 40, 25, 33),
]) {
  const total = items.reduce((sum, item) => sum + item.market_value, 0);
  const cost = items.reduce((sum, item) => sum + item.cost_basis, 0);
  const pnl = total - cost;
  return {
    base_currency: "CAD",
    benchmark: "^GSPTSE",
    benchmark_name: "S&P/TSX Composite",
    total_market_value: total,
    total_cost_basis: cost,
    total_unrealized_pnl: pnl,
    total_unrealized_pnl_percent: (pnl / cost) * 100,
    total_day_pnl: items.reduce((sum, item) => sum + item.day_pnl, 0),
    total_day_change_percent: 0.5,
    portfolio_score: null,
    positions: items,
    sector_allocation: [{ key: "financials", label: "Financials", value: total, weight_percent: 100 }],
    currency_allocation: [{ key: "cad", label: "CAD", value: total, weight_percent: 100 }],
    performance: [],
    risk: {
      volatility_percent: null,
      beta: null,
      max_drawdown_percent: null,
      sharpe_ratio: null,
      concentration_hhi: 3333,
      top_position_percent: 38.28,
      top_three_percent: 88.03,
      diversification_score: 55.4,
      risk_level: null,
      history_coverage_percent: 0,
      history_observations: 0,
    },
    contributors: [],
    detractors: [],
    notes: ["Couverture historique insuffisante."],
    generated_at: "2026-09-13T18:00:00Z",
    refresh_after_seconds: 30,
  };
}

function historicalSnapshot() {
  const data = snapshot();
  const performance = Array.from({ length: 252 }, (_, index) => ({
    time: 1_746_057_600 + index * 86_400,
    portfolio: 100 + index * 0.05,
    benchmark: 100 + index * 0.04,
  }));
  return {
    ...data,
    portfolio_score: 61.7,
    performance,
    performance_horizons: [
      { horizon: "1d", return_percent: 0.5, coverage: { symbols_expected: 3, symbols_available: 3, coverage_percent: 100 }, methodology: "observed_day" },
      { horizon: "1w", return_percent: 1.2, coverage: { symbols_expected: 3, symbols_available: 3, coverage_percent: 100 }, methodology: "current_positions_reconstructed" },
      { horizon: "1m", return_percent: 3.4, coverage: { symbols_expected: 3, symbols_available: 3, coverage_percent: 100 }, methodology: "current_positions_reconstructed" },
      { horizon: "3m", return_percent: 6.8, coverage: { symbols_expected: 3, symbols_available: 3, coverage_percent: 100 }, methodology: "current_positions_reconstructed" },
      { horizon: "ytd", return_percent: 9.1, coverage: { symbols_expected: 3, symbols_available: 3, coverage_percent: 100 }, methodology: "current_positions_reconstructed" },
      { horizon: "1y", return_percent: 12.5, coverage: { symbols_expected: 3, symbols_available: 3, coverage_percent: 100 }, methodology: "current_positions_reconstructed" },
    ],
    contribution_horizons: [
      {
        horizon: "1d",
        coverage: { symbols_expected: 3, symbols_available: 3, coverage_percent: 100 },
        methodology: "observed_day",
        items: [
          { symbol: "RY", contribution_percent: 0.28, security_return_percent: 0.8, current_weight_percent: 38.3 },
          { symbol: "TD", contribution_percent: 0.14, security_return_percent: 0.5, current_weight_percent: 28.7 },
          { symbol: "XIC", contribution_percent: 0.08, security_return_percent: 0.3, current_weight_percent: 33.0 },
        ],
      },
    ],
    correlation: {
      symbols: ["RY", "TD", "XIC"],
      values: [[1, 0.72, 0.64], [0.72, 1, 0.58], [0.64, 0.58, 1]],
      observations: [[251, 251, 251], [251, 251, 251], [251, 251, 251]],
      average_correlation: 0.65,
      highest_pair: ["RY", "TD", 0.72],
      lowest_pair: ["TD", "XIC", 0.58],
      minimum_observations: 40,
    },
    stress_tests: [
      { key: "tsx", label: "TSX -5 %", shock: -5, shock_unit: "percent", estimated_portfolio_change_percent: -4.1, coverage: { symbols_expected: 3, symbols_available: 3, coverage_percent: 100 }, methodology: "historical sensitivity" },
      { key: "wti", label: "WTI -10 %", shock: -10, shock_unit: "percent", estimated_portfolio_change_percent: -1.2, coverage: { symbols_expected: 3, symbols_available: 3, coverage_percent: 100 }, methodology: "historical sensitivity" },
      { key: "cad_usd", label: "CAD/USD +5 %", shock: 5, shock_unit: "percent", estimated_portfolio_change_percent: 0.6, coverage: { symbols_expected: 3, symbols_available: 3, coverage_percent: 100 }, methodology: "historical sensitivity" },
      { key: "canada_10y", label: "Canada 10 ans +50 pdb", shock: 50, shock_unit: "basis_points", estimated_portfolio_change_percent: -0.7, coverage: { symbols_expected: 3, symbols_available: 3, coverage_percent: 100 }, methodology: "historical sensitivity" },
    ],
    risk_reading: [
      "67.0 % du portefeuille est concentré dans le secteur Financials.",
      "Les trois principales positions représentent 100.0 %.",
      "RY et TD présentent une corrélation récente de 0.72, calculée sur des rendements quotidiens partagés.",
    ],
    methodology: "Les horizons supérieurs à un jour reconstituent la performance des positions actuelles en supposant les quantités constantes.",
    risk: {
      ...data.risk,
      volatility_percent: 15.8,
      beta: 0.89,
      max_drawdown_percent: -8.75,
      sharpe_ratio: 1.94,
      risk_level: "Faible",
      history_coverage_percent: 100,
      history_observations: 251,
    },
  };
}

test.describe("Portfolio progressive degradation", () => {
  test("keeps valuation visible when history fails and retries the full snapshot directly", async ({ page }) => {
    let fastCalls = 0;
    let fullCalls = 0;
    let fullReady = false;
    await page.addInitScript((saved) => {
      localStorage.setItem("anatole:portfolio:v1", JSON.stringify(saved));
      localStorage.setItem("anatole.appearance-choice.v1", "1");
    }, positions);
    await page.route("**/api/anatole/api/v1/workspace/portfolio**", async (route) => {
      const requestUrl = new URL(route.request().url());
      if (requestUrl.searchParams.get("fast") === "true") {
        fastCalls += 1;
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot()) });
        return;
      }
      fullCalls += 1;
      if (fullReady) {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(historicalSnapshot()) });
        return;
      }
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        headers: { "X-Request-ID": "technical-reference" },
        body: JSON.stringify({ detail: "Une erreur interne temporaire est survenue" }),
      });
    });

    await page.goto("/portefeuille", { waitUntil: "domcontentloaded" });
    const portfolioAlert = page.getByRole("alert").filter({
      hasText: "Certaines données historiques du portefeuille sont temporairement indisponibles.",
    });
    await expect(portfolioAlert).toBeVisible();
    await expect(page.getByText("5 200,00 $", { exact: false })).toBeVisible();
    const firstHolding = page.locator("#pf-positions tbody tr").first();
    await expect(firstHolding.locator("td").nth(3)).toContainText("200,00 $");
    await expect(firstHolding.locator("td").nth(4)).toContainText("2 400,00 $");
    await expect(page.getByText("N/D", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Historique du portefeuille temporairement indisponible.")).toBeVisible();
    await expect(portfolioAlert).not.toContainText("technical-reference");

    fullReady = true;
    const fullCallsBeforeRetry = fullCalls;
    await portfolioAlert.getByRole("button", { name: "Réessayer" }).click();
    await expect(page.getByRole("img", { name: "Performance du portefeuille et du TSX Composite" })).toBeVisible();
    expect(fastCalls).toBe(1);
    expect(fullCalls).toBe(fullCallsBeforeRetry + 1);
  });

  test("does not restart a full snapshot for unchanged account sync events", async ({ page }) => {
    let fastCalls = 0;
    let fullCalls = 0;
    await page.addInitScript((saved) => {
      localStorage.setItem("anatole:portfolio:v1", JSON.stringify(saved));
      localStorage.setItem("anatole.appearance-choice.v1", "1");
    }, positions);
    await page.route("**/api/anatole/api/v1/workspace/portfolio**", async (route) => {
      const requestUrl = new URL(route.request().url());
      if (requestUrl.searchParams.get("fast") === "true") {
        fastCalls += 1;
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot()) });
        return;
      }
      fullCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(historicalSnapshot()) });
    });

    await page.goto("/portefeuille", { waitUntil: "domcontentloaded" });
    await expect.poll(() => fullCalls).toBe(1);
    for (let index = 0; index < 3; index += 1) {
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("anatole-workspace-sync-applied")));
      await page.waitForTimeout(150);
    }

    await expect(page.getByRole("img", { name: "Performance du portefeuille et du TSX Composite" })).toBeVisible();
    expect(fastCalls).toBe(1);
    expect(fullCalls).toBe(1);
  });

  test("renders portfolio and benchmark curves and clears historical errors", async ({ page }) => {
    await page.addInitScript((saved) => {
      localStorage.setItem("anatole:portfolio:v1", JSON.stringify(saved));
      localStorage.setItem("anatole.appearance-choice.v1", "1");
    }, positions);
    await page.route("**/api/anatole/api/v1/workspace/portfolio**", async (route) => {
      const requestUrl = new URL(route.request().url());
      const data = requestUrl.searchParams.get("fast") === "true"
        ? snapshot()
        : historicalSnapshot();
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
    });

    await page.goto("/portefeuille", { waitUntil: "domcontentloaded" });
    const chart = page.getByRole("img", { name: "Performance du portefeuille et du TSX Composite" });
    await expect(chart).toBeVisible();
    await expect(chart.locator("path")).toHaveCount(2);
    await expect(chart.locator("path").first()).toHaveAttribute("d", /L/);
    await expect(chart.locator("path").nth(1)).toHaveAttribute("d", /L/);
    await expect(page.getByText("15.8 %", { exact: true })).toBeVisible();
    await expect(page.getByText("0.89", { exact: true })).toBeVisible();
    await expect(page.getByText("-8.8 %", { exact: true })).toBeVisible();
    await expect(page.getByText("1.94", { exact: true })).toBeVisible();
    await expect(page.getByText("61.7", { exact: true })).toBeVisible();
    await expect(page.getByText("+12.5 %", { exact: true })).toBeVisible();
    await expect(page.getByText("Diversification 55.4/100", { exact: true })).toBeVisible();
    await expect(page.getByText("Certaines données historiques du portefeuille sont temporairement indisponibles.")).toHaveCount(0);
  });

  test("keeps the portfolio curve when the benchmark history is unavailable", async ({ page }) => {
    await page.addInitScript((saved) => {
      localStorage.setItem("anatole:portfolio:v1", JSON.stringify(saved));
      localStorage.setItem("anatole.appearance-choice.v1", "1");
    }, positions);
    await page.route("**/api/anatole/api/v1/workspace/portfolio**", async (route) => {
      const requestUrl = new URL(route.request().url());
      const data = requestUrl.searchParams.get("fast") === "true"
        ? snapshot()
        : {
            ...historicalSnapshot(),
            performance: historicalSnapshot().performance.map((point) => ({
              ...point,
              benchmark: null,
            })),
          };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
    });

    await page.goto("/portefeuille", { waitUntil: "domcontentloaded" });
    const chart = page.getByRole("img", { name: "Performance du portefeuille et du TSX Composite" });
    await expect(chart.locator("path").first()).toHaveAttribute("d", /L/);
    await expect(chart.locator("path").nth(1)).toHaveAttribute("d", "");
    await expect(page.getByText("La courbe du portefeuille reste disponible; l’historique du TSX Composite est temporairement indisponible.")).toBeVisible();
  });

  test("switches performance benchmark on demand without slowing the default TSX view", async ({ page }) => {
    let performanceCalls = 0;
    let lastPerformanceBody: Record<string, unknown> | null = null;

    await page.addInitScript((saved) => {
      localStorage.setItem("anatole:portfolio:v1", JSON.stringify(saved));
      localStorage.setItem("anatole.appearance-choice.v1", "1");
    }, positions);

    await page.route("**/api/anatole/api/v1/workspace/portfolio/performance", async (route) => {
      performanceCalls += 1;
      lastPerformanceBody = route.request().postDataJSON() as Record<string, unknown>;
      const points = Array.from({ length: 25 }, (_, index) => ({
        time: 1_777_000_000 + index * 86_400,
        portfolio: 100 + index * 0.3,
        benchmark: 100 + index * 0.2,
      }));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          range: "1y",
          range_label: "1 an",
          benchmark: "^GSPC",
          benchmark_name: "S&P 500",
          points,
          portfolio_return_percent: 7.2,
          benchmark_return_percent: 4.8,
          excess_return_percent: 2.4,
          coverage_percent: 100,
          methodology: "Current-weight reconstruction.",
          generated_at: "2026-09-22T18:00:00Z",
          refresh_after_seconds: 300,
        }),
      });
    });

    await page.route("**/api/anatole/api/v1/workspace/portfolio**", async (route) => {
      const requestUrl = new URL(route.request().url());
      if (requestUrl.pathname.endsWith("/portfolio/performance")) {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          requestUrl.searchParams.get("fast") === "true"
            ? snapshot()
            : historicalSnapshot(),
        ),
      });
    });

    await page.goto("/portefeuille", { waitUntil: "domcontentloaded" });

    await expect(page.getByRole("heading", { name: "Portefeuille vs S&P/TSX Composite" })).toBeVisible();
    expect(performanceCalls).toBe(0);

    await page.getByLabel("Benchmark de performance").selectOption("^GSPC");

    await expect.poll(() => performanceCalls).toBe(1);
    await expect(page.getByRole("heading", { name: "Portefeuille vs S&P 500" })).toBeVisible();
    await expect(page.getByText("+7.20 %", { exact: true })).toBeVisible();
    await expect(page.getByText("+2.40 %", { exact: true })).toBeVisible();

    expect(lastPerformanceBody).toMatchObject({
      benchmark: "^GSPC",
      range: "1y",
    });
  });


  test("supports 5-year, 10-year and dated MAX performance horizons", async ({ page }) => {
    const requestedRanges: string[] = [];

    await page.addInitScript((saved) => {
      localStorage.setItem("anatole:portfolio:v1", JSON.stringify(saved));
      localStorage.setItem("anatole.appearance-choice.v1", "1");
    }, positions);

    await page.route("**/api/anatole/api/v1/workspace/portfolio/performance", async (route) => {
      const body = route.request().postDataJSON() as { range: string; benchmark: string };
      requestedRanges.push(body.range);

      const start = Date.UTC(2025, 4, 1) / 1000;
      const points = Array.from({ length: 17 }, (_, index) => ({
        time: start + index * 30 * 86_400,
        portfolio: 100 + index * 0.4,
        benchmark: 100 + index * 0.25,
        coverage_percent: 100,
      }));
      const proxyStart = body.range === "max" ? Date.UTC(1998, 0, 2) / 1000
        : body.range === "10y" ? Date.UTC(2016, 0, 2) / 1000 : Date.UTC(2021, 0, 2) / 1000;
      const proxyMonths = body.range === "max" ? 340 : body.range === "10y" ? 124 : 64;
      const proxyPoints = Array.from({ length: proxyMonths }, (_, index) => ({
        time: proxyStart + index * 30 * 86_400, portfolio: 100 + index * 0.2,
        benchmark: 100 + index * 0.15, coverage_percent: 58,
      }));

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          range: body.range,
          range_label: body.range,
          benchmark: body.benchmark,
          benchmark_name: "S&P/TSX Composite",
          points,
          strict_points: points,
          proxy_points: proxyPoints,
          requested_range: body.range,
          effective_start: new Date(start * 1000).toISOString(),
          effective_end: new Date(points.at(-1)!.time * 1000).toISOString(),
          effective_days: 480,
          effective_years: 1.31,
          requested_days: body.range === "max" ? null : body.range === "10y" ? 3653 : 1826,
          effective_coverage_percent: 100,
          requested_window_coverage_percent: body.range === "10y" ? 13 : 26,
          history_status: "partial",
          portfolio_return_percent: 15.6,
          benchmark_return_percent: 9.75,
          excess_return_percent: 5.85,
          coverage_percent: 100,
          methodology: "Performance reconstituée.",
          generated_at: "2026-09-22T22:00:00Z",
          refresh_after_seconds: 300,
        }),
      });
    });

    await page.route("**/api/anatole/api/v1/workspace/portfolio**", async (route) => {
      const requestUrl = new URL(route.request().url());
      if (requestUrl.pathname.endsWith("/portfolio/performance")) {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          requestUrl.searchParams.get("fast") === "true"
            ? snapshot()
            : historicalSnapshot(),
        ),
      });
    });

    await page.goto("/portefeuille", { waitUntil: "domcontentloaded" });

    await page.getByRole("button", { name: "5A", exact: true }).click();
    await expect.poll(() => requestedRanges).toContain("5y");
    await expect(page.getByRole("button", { name: "5A", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/5A demandé · historique strict disponible depuis mai 2025/)).toBeVisible();
    await expect(page.getByText(/Historique partiel · 1.3 an exploitable/)).toBeVisible();

    await page.getByRole("button", { name: "10A", exact: true }).click();
    await expect.poll(() => requestedRanges).toContain("10y");
    await expect(page.getByRole("button", { name: "10A", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/10A demandé · historique strict disponible depuis mai 2025/)).toBeVisible();
    await expect(page.getByText("Couverture de la fenêtre demandée : 13 %.")).toBeVisible();
    await expect(page.getByRole("img", { name: /Performance du portefeuille/ }).locator("text").filter({ hasText: "2025" }).first()).toBeVisible();

    await page.getByRole("button", { name: "MAX", exact: true }).click();
    await expect.poll(() => requestedRanges).toContain("max");
    await expect(page.getByText(/MAX demandé · historique strict disponible depuis mai 2025/)).toBeVisible();
    await page.getByRole("button", { name: "Étendre avec proxy partiel" }).click();
    await expect(page.getByText(/MAX demandé · proxy disponible depuis janvier 1998/)).toBeVisible();
    await expect(page.getByText(/Proxy historique des positions disponibles/)).toBeVisible();
  });

  test("adds a U.S. position with explicit market metadata", async ({ page }) => {
    const submitted: Array<Record<string, unknown>> = [];

    await page.addInitScript(() => {
      localStorage.removeItem("anatole:portfolio:v1");
      localStorage.removeItem("anatole:portfolio:snapshot:v2");
      localStorage.removeItem("anatole:portfolio:history:v1");
      localStorage.setItem("anatole.appearance-choice.v1", "1");
    });

    // This test is about Portfolio. Prevent account hydration from racing
    // the local portfolio while we verify a newly-added foreign position.
    await page.route("**/api/account/me", async (route) => {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Connexion requise." }),
      });
    });

    await page.route("**/api/anatole/api/v1/workspace/portfolio**", async (route) => {
      const request = route.request();
      const requestUrl = new URL(request.url());

      if (requestUrl.pathname.endsWith("/portfolio/performance")) {
        await route.fallback();
        return;
      }

      if (request.method() === "POST") {
        try {
          submitted.push(request.postDataJSON() as Record<string, unknown>);
        } catch {
          // Ignore malformed bodies; the assertion below validates the real payload.
        }
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(snapshot()),
      });
    });

    await page.goto("/portefeuille", { waitUntil: "domcontentloaded" });

    await expect(page.getByLabel(/Marché|Market/)).toBeVisible();
    await page.getByLabel(/Marché|Market/).selectOption("US");
    await page.getByLabel(/Symbole ou entreprise|Symbol or company/).fill("AAPL");
    await page.getByLabel(/Quantité|Quantity/).fill("3");
    await page.getByLabel(/Coût moyen|Average cost/).fill("190");

    await page.getByRole("button", { name: /^(Ajouter|Add)$/, exact: true }).click();

    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem("anatole:portfolio:v1");
      if (!raw) return false;
      try {
        const positions = JSON.parse(raw) as Array<Record<string, unknown>>;
        return positions.some(
          (item) =>
            item.symbol === "AAPL"
            && item.market === "US"
            && item.quantity === 3
            && item.average_cost === 190,
        );
      } catch {
        return false;
      }
    }), { timeout: 15_000 }).toBe(true);

    await expect.poll(
      () =>
        submitted.some((body) => {
          const positions = body.positions as Array<Record<string, unknown>> | undefined;
          return Boolean(
            positions?.some(
              (item) =>
                item.symbol === "AAPL"
                && item.market === "US"
                && item.quantity === 3
                && item.average_cost === 190,
            ),
          );
        }),
      { timeout: 15_000 },
    ).toBe(true);
  });

  test("shows advanced portfolio intelligence without extra network calls when switching tabs", async ({ page }) => {
    let fullCalls = 0;
    await page.addInitScript((saved) => {
      localStorage.setItem("anatole:portfolio:v1", JSON.stringify(saved));
      localStorage.setItem("anatole.appearance-choice.v1", "1");
    }, positions);

    await page.route("**/api/anatole/api/v1/workspace/portfolio**", async (route) => {
      const requestUrl = new URL(route.request().url());
      if (requestUrl.searchParams.get("fast") === "true") {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot()) });
        return;
      }
      fullCalls += 1;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(historicalSnapshot()) });
    });

    await page.goto("/portefeuille", { waitUntil: "domcontentloaded" });

    const intelligence = page.getByTestId("portfolio-intelligence");
    await expect(intelligence).toBeVisible();
    await expect(intelligence.getByRole("heading", { name: "Intelligence du portefeuille" })).toBeVisible();
    const oneYearReturn = intelligence.getByText("+12.50 %", { exact: true });
    await expect(oneYearReturn).toHaveCount(2);
    await expect(oneYearReturn.first()).toBeVisible();

    await intelligence.getByRole("tab", { name: "Contribution" }).click();
    await expect(intelligence.getByText("+0.28 %", { exact: true })).toBeVisible();

    await intelligence.getByRole("tab", { name: "Corrélations" }).click();
    await expect(intelligence.getByText("RY / TD", { exact: true })).toBeVisible();
    await expect(intelligence.getByText("0.65", { exact: true })).toBeVisible();

    await intelligence.getByRole("tab", { name: "Stress tests" }).click();
    await expect(intelligence.getByText("TSX -5 %", { exact: true })).toBeVisible();
    await expect(intelligence.getByText("-4.10 %", { exact: true })).toBeVisible();

    expect(fullCalls).toBe(1);
  });

});

for (const language of ["fr", "en"] as const) {
  test(`portfolio simulation clears obsolete deposit and shock results · ${language}`, async ({ page }) => {
    const holdings = ["RY", "TD"].map(symbol => ({symbol, quantity: 50, average_cost: 100}));
    await page.addInitScript(({language, holdings}) => {
      localStorage.setItem("anatole:portfolio:v1", JSON.stringify(holdings));
      localStorage.setItem("anatole.appearance-choice.v1", "1");
      localStorage.setItem("anatole.preferences.v0.4", JSON.stringify({
        language, theme: "light", density: "comfortable", decimals: 2, defaultRange: "1y", defaultUniverse: "tsx60",
      }));
    }, {language, holdings});
    const quotes = snapshot(holdings.map(p => ({...position(p.symbol, 100, p.quantity, p.average_cost), weight_percent: 50})));
    await page.route("**/api/anatole/api/v1/workspace/portfolio**", route =>
      route.fulfill({json: new URL(route.request().url()).searchParams.get("fast") === "true"
        ? quotes : {...quotes, performance: historicalSnapshot().performance, risk: {...quotes.risk, history_coverage_percent: 100, history_observations: 251}}}));
    await page.goto("/portefeuille", {waitUntil: "domcontentloaded"});
    const pf = page.locator("#pf[data-pf-ready=true]");
    const tabs = pf.locator("select[name=tabs]");
    await expect(tabs).toBeAttached();
    if (await tabs.isVisible()) await tabs.selectOption("4");
    else await pf.locator("[data-pf=t4]").click();
    const deposit = pf.locator("input[name=new]");
    const shock = pf.locator("input[name=shock]");
    const output = pf.locator(".pf-body output");
    const money = new Intl.NumberFormat(language + "-CA", {style: "currency", currency: "CAD"});
    async function calculate(gap: number, loss: number) {
      await pf.locator("[data-pf=calc]").click();
      await expect(output.locator("tbody td")).toHaveText(
        holdings.flatMap(p => ["CA:" + p.symbol, money.format(gap), money.format(loss)]));
    }
    await calculate(0, 0);
    await deposit.fill("2000");
    await expect(output).toBeEmpty();
    await expect(deposit).toHaveValue("2000");
    await calculate(1000, 0);
    await shock.fill("-10");
    await expect(output).toBeEmpty();
    await expect(deposit).toHaveValue("2000");
    await expect(shock).toHaveValue("-10");
    for (const n of [0, 1]) await expect(pf.locator(`input[name=target${n}]`)).toHaveValue("50");
    await calculate(1000, -500);
  });
}

test("risk lab separates holdings from manual assumptions and resets to CAD", async ({ page }) => {
  await page.addInitScript((saved) => {
    localStorage.setItem("anatole:portfolio:v1", JSON.stringify(saved));
    localStorage.setItem("anatole.appearance-choice.v1","1");
  }, positions);
  let requests = 0;
  await page.route("**/api/anatole/api/v1/workspace/portfolio**", async route => {
    requests++;
    const fast = new URL(route.request().url()).searchParams.get("fast");
    await route.fulfill({json: fast ? snapshot() : {
      ...historicalSnapshot(),
      risk_sample: {
        capital:5200, expected:3, covered:3, observations:228, reason:null, fx:false,
        start:new Date(Date.now()-330*86400000).toISOString().slice(0,10),
        end:new Date(Date.now()-86400000).toISOString().slice(0,10),
        daily_mean:0.08/252, daily_sigma:0.15/Math.sqrt(252),
        exposures:positions.map(p=>({ticker:p.symbol+".TO",currency:"CAD",weight:1/3,
          daily_mean:0.08/252,daily_sigma:0.15/Math.sqrt(252),variance_share:1/3})),
      },
    }});
  });
  await page.goto("/portefeuille",{waitUntil:"domcontentloaded"});
  const lab = page.locator("#risk-lab");
  await lab.locator(":scope > summary").click();
  await expect(lab.locator("[data-out=coverage]")).toHaveText("3/3");
  await expect(lab.locator("[data-show=noData]")).toBeHidden();
  await expect(lab.locator("[data-out=cashLoss]")).toContainText("CAD");
  const count = requests;
  await lab.locator("[value=manual]").check();
  await expect(lab.locator("[data-out=best]")).toHaveText("C");
  await expect(lab.locator("[data-out=roy]")).toHaveText(/0[.,]52$/);
  await lab.locator("[data-out=roy]").click();
  await expect(lab.locator("[data-out=royExact]")).toHaveText(/0[.,]52469135/);
  await expect(lab.locator("[data-out=chance]")).toHaveText(/29[.,]99/);
  const out = (name:string) => lab.locator("[data-out="+name+"]");
  const key = (name:string) => lab.locator("[data-key="+name+"]");
  await expect(key("currency")).toHaveValue("CAD");
  await expect(out("cashLoss")).toContainText("CAD");
  const cad = await out("cashLoss").innerText();
  await lab.locator(".rl-inputs > summary").click();
  for (const [amount,first,ratio] of [["67500","A",/0[.,]42$/],["54000","A / C",/0[.,]50$/]] as const) {
    await key("manualDraw").fill(amount);
    await expect(out("letter")).toHaveText("C");
    await expect(out("best")).toHaveText(first);
    await expect(out("roy")).toHaveText(ratio);
    await expect(out("cashLoss")).toHaveText(cad);
  }
  page.once("dialog", d=>d.dismiss());
  await key("currency").selectOption("USD");
  await expect(key("currency")).toHaveValue("CAD");
  page.once("dialog", d=>d.accept());
  await key("currency").selectOption("USD");
  await expect(out("cashLoss")).toHaveText(cad.replace("CAD","USD"));
  await expect(out("best")).toHaveText("A / C");
  await key("capital").fill("1");
  await key("confidence").selectOption("99");
  await key("days").selectOption("1");
  await expect(lab.locator('button[data-preset=GBP]')).toHaveCount(0);
  await expect(lab.locator('.rl-presets button')).toHaveCount(1);
  await lab.locator('button[data-reset]').click();
  await expect(key("manualDraw")).toHaveValue("50000");
  await expect(key("capital")).toHaveValue("1350000");
  await expect(out("best")).toHaveText("C");
  await expect(key("currency")).toHaveValue("CAD");
  page.once("dialog", d=>d.accept());
  await key("currency").selectOption("GBP");
  await expect(out("cashLoss")).toHaveText(cad.replace("CAD","GBP"));
  await lab.locator('button[data-reset]').click();
  await expect(out("cashLoss")).toHaveText(cad);
  await lab.locator("[data-key=manualDraw]").fill("");
  await expect(lab.locator("[data-show=invalid]")).toBeVisible();
  await lab.locator("[value=book]").check();
  await expect(lab.locator("[data-out=cashLoss]")).toContainText("CAD");
  expect(requests).toBe(count);
});
