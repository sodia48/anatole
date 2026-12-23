const QUALITY_METRIC_EN: Record<string, { label: string; detail: string }> = {
  provider: { label: "Provider mode", detail: "Active source for market quotes and history." },
  coverage: { label: "Average coverage", detail: "Only sources with a verifiable denominator count." },
  upstream: { label: "Upstream failures", detail: "Failed requests among external data calls." },
  retries: { label: "External retries", detail: "Peak concurrent requests; the global limit is configured at 6." },
  "api-5xx": { label: "API 5xx errors", detail: "5xx responses among requests received by the current process." },
  "api-p95": { label: "API p95 latency", detail: "Requests exceeding the 2.5-second slow-request threshold." },
  uptime: { label: "Process uptime", detail: "Elapsed time since the current FastAPI process started." },
};

const SOURCE_EN: Record<string, { label: string; category: string; detail: string }> = {
  quotes: { label: "TSX 60 quotes", category: "Market", detail: "Price, session change, volume, and market breadth." },
  "screener-tsx60": { label: "TSX 60 screener", category: "Analysis", detail: "History, RSI, momentum, relative volume, and score." },
  "screener-composite": { label: "S&P/TSX Composite screener", category: "Analysis", detail: "Composite universe, history, RSI, momentum, relative volume, and score." },
  "tsx-composite-universe": { label: "S&P/TSX Composite universe", category: "Market", detail: "Operational list of Canadian Composite companies, excluding cash and derivatives." },
  "etf-directory": { label: "ETF directory", category: "ETF", detail: "The full directory remains available while quotes are enriched in the background." },
  "etf-holdings": { label: "ETF holdings", category: "ETF", detail: "Holdings are loaded on demand and then cached." },
  news: { label: "Official news", category: "Discovery", detail: "Official RSS/Atom feeds with deduplication and lexical sentiment." },
  calendar: { label: "Economic calendar", category: "Discovery", detail: "Official Canadian events with importance and categories." },
  psychology: { label: "Market psychology", category: "Analysis", detail: "Momentum, volatility, trend, and sector leadership." },
  ipo: { label: "IPOs and new listings", category: "Discovery", detail: "Official Canadian and U.S. sources." },
  insiders: { label: "Insider transactions", category: "Discovery", detail: "On-demand scans cached by market, period, and universe." },
  fundamentals: { label: "Fundamentals", category: "Companies", detail: "Earnings, financial statements, and consensus loaded on demand." },
};

const ENDPOINT_EN: Record<string, { label: string; detail: string }> = {
  "/health": { label: "API health", detail: "Local liveness with no external dependency." },
  "/api/v1/market/cockpit": { label: "Cockpit", detail: "The cache is preserved during a temporary outage." },
  "/api/v1/discovery/screener": { label: "Screener", detail: "Separate TSX 60 and Composite caches with batched history and concurrency limits." },
  "/api/v1/discovery/etfs/{ticker}/holdings": { label: "ETF holdings", detail: "On-demand loading with holdings cache." },
  "/api/v1/discovery/ipo": { label: "IPO", detail: "TMX and SEC EDGAR; latest data is retained as fallback." },
  "/api/v1/discovery/insiders": { label: "Insiders", detail: "Limited scans protect the public API." },
  "/api/v1/analysis/terminal": { label: "Pro Terminal", detail: "Reuses Cockpit and Screener caches." },
  "/api/v1/workspace/portfolio": { label: "Portfolio", detail: "On-demand analysis; positions are stored only in the browser." },
  "/api/v1/reliability/status": { label: "Observability v0.8", detail: "Latency, 5xx rate, recent errors, and beta reports for the current process." },
};

const recommendations = [
  [
    "mode démonstration",
    "The provider is in demo mode; enable MARKET_DATA_PROVIDER=yahoo in production."
  ],
  [
    "échec upstream",
    "The upstream failure rate is high; inspect Render logs using the X-Request-ID."
  ],
  [
    "nombreux retries",
    "Public sources require many retries; avoid repeated manual refreshes."
  ],
  [
    "HTTP 5xx",
    "The process HTTP 5xx rate exceeds 1%; use the X-Request-ID to isolate affected routes."
  ],
  [
    "p95",
    "The p95 response time exceeds 2.5 seconds; review slow routes before the next deployment."
  ],
  [
    "cartes dégradées",
    "Review the degraded cards below to identify the affected source or cache."
  ],
  [
    "",
    "No urgent action. Inactive sources warm up when their section is first opened."
  ]
];

export const qualityCopy = { recommendations, SOURCE_EN, ENDPOINT_EN, QUALITY_METRIC_EN };
export type QualityCopy = typeof qualityCopy;
