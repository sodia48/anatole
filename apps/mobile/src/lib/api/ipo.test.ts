import { nextIpoCheck, retainUntil } from "./ipo-recovery";
import type { IpoSnapshot } from "./types";
import { apiRequest } from "./base";
import { marketApi } from "./market";

jest.mock("./base", () => ({ apiRequest: jest.fn() }));

const request = jest.mocked(apiRequest);
const revision = new Date().toISOString();

function page(offset: number, generated_at = revision) {
  return {
    items: Array.from({ length: offset ? 185 : 220 }, (_, i) => ({
      id: String(offset + i), country: "Canada", instrument_type: i ? "etf" : "company",
      status: "Cotée",
    })),
    generated_at, total_available: 405, refresh_after_seconds: 1800,
    sources: ["TMX", "SEC S-1", "SEC F-1"].map((source, i) => ({
      source, status: "available", count: i ? 0 : 405, verified_at: generated_at,
    })),
  };
}

beforeEach(() => { request.mockReset(); });

it("reads every unique item on the first native call and only refreshes the first page", async () => {
  request.mockResolvedValueOnce(page(0)).mockResolvedValueOnce(page(220));
  const result = await marketApi.ipo(undefined, true);
  expect(result.summary.total).toBe(405);
  expect(new Set(result.items.map(row => row.id)).size).toBe(405);
  expect(request.mock.calls[0]?.[0]).toContain("refresh=true");
  expect(request.mock.calls[1]?.[0]).toContain("offset=220");
  expect(request.mock.calls[1]?.[0]).not.toContain("refresh");
});

it("retains a dated complete revision after a page error or a generation change", async () => {
  request.mockResolvedValueOnce(page(0)).mockResolvedValueOnce(page(220));
  const full = await marketApi.ipo();
  request.mockResolvedValueOnce(page(0)).mockRejectedValueOnce(new Error("timeout"));
  const retained = await marketApi.ipo(undefined, false, full);
  expect(retained.retained).toBe(true);
  expect(retained.generated_at).toBe(revision);
  expect(retained.items).toHaveLength(405);
  request.mockResolvedValueOnce(page(0)).mockResolvedValueOnce(page(220, "2026-01-01T12:00:00Z"));
  expect((await marketApi.ipo()).items).toHaveLength(220);
});

it("keeps the cache if prices are pending and the one-row probe returns the same publication", async () => {
  request.mockResolvedValueOnce(page(0)).mockResolvedValueOnce(page(220));
  const pending: IpoSnapshot = { ...await marketApi.ipo(), prices_pending: 2 };
  request.mockResolvedValueOnce(page(0));
  expect(await marketApi.ipo(undefined, false, pending)).toBe(pending);
  expect(request.mock.calls[2]?.[0]).toContain("limit=1&");
  expect(request).toHaveBeenCalledTimes(3);
});

it("does not treat duplicate rows as complete or retain an expired source on a later failure", async () => {
  request.mockResolvedValueOnce(page(0)).mockResolvedValueOnce(page(220));
  const previous = await marketApi.ipo();
  previous.sources = [{
    source: "TMX", status: "available", url: "https://www.tsx.com", count: 405, detail: null,
    verified_at: new Date(Date.now() - 7 * 3600_000).toISOString(),
  }];
  const duplicate = page(220);
  duplicate.items[0]!.id = "0";
  request.mockResolvedValueOnce(page(0)).mockResolvedValueOnce(duplicate);
  const result = await marketApi.ipo(undefined, false, previous);
  expect(result.retained).toBeFalsy();
  expect(result.items).toHaveLength(404);
  expect(result.total_available).toBe(405);
});

it.each(["error", "rotation"])("bounds a 405-row retained revision during %s and resumes automatically", async mode => {
  const start = Date.parse(revision);
  const clock = jest.spyOn(Date, "now").mockReturnValue(start);
  try {
    request.mockResolvedValueOnce(page(0)).mockResolvedValueOnce(page(220));
    const full = { ...await marketApi.ipo(), prices_pending: 2 };
    expect(nextIpoCheck(full)).toBe(5000);
    clock.mockReturnValue(start + 359 * 60000);
    const next = new Date(Date.now()).toISOString();
    request.mockResolvedValueOnce(page(0, next)).mockResolvedValueOnce(page(0, next));
    if (mode === "rotation") request.mockResolvedValueOnce(page(220, revision));
    else request.mockRejectedValueOnce(new Error("page two"));
    const kept = await marketApi.ipo(undefined, false, full);
    expect(kept.retained).toBe(true);
    expect(kept.items).toHaveLength(405);
    expect(kept.generated_at).toBe(revision);
    expect(kept.prices_pending).toBeUndefined();
    expect(nextIpoCheck(kept)).toBe(60000);
    request.mockRejectedValueOnce(new Error("page one"));
    const again = await marketApi.ipo(undefined, false, kept);
    expect(again.generated_at).toBe(revision);
    expect(retainUntil(again)).toBe(start + 6 * 3600000);
    request.mockRejectedValueOnce(new Error("probe"));
    expect((await marketApi.ipo(undefined, false, full)).retained).toBe(true);
    clock.mockReturnValue(start + 6 * 3600000 + 1000);
    request.mockRejectedValueOnce(new Error("unavailable"));
    await expect(marketApi.ipo(undefined, false, kept)).rejects.toThrow("unavailable");
    expect(nextIpoCheck(kept, true)).toBe(60000);
    request.mockResolvedValueOnce(page(0, next)).mockResolvedValueOnce(page(220, next));
    const recovered = await marketApi.ipo(undefined, false, kept);
    expect(recovered.retained).toBeFalsy();
    expect(recovered.generated_at).toBe(next);
    expect(new Set(recovered.items.map(i => i.id)).size).toBe(405);
  } finally { clock.mockRestore(); }
});

it("uses the oldest source date, withdraws pending prices and rejects an undated zero", async () => {
  request.mockResolvedValueOnce(page(0)).mockResolvedValueOnce(page(220));
  const first = await marketApi.ipo();
  first.sources[0]!.verified_at = new Date(Date.parse(revision) - 300000).toISOString();
  first.items[0]!.offer_price_status = "pending";
  first.prices_pending = 1;
  expect(retainUntil(first)).toBe(Date.parse(revision) + 355 * 60000);
  request.mockRejectedValueOnce(new Error("unreachable"));
  const copy = await marketApi.ipo(undefined, false, first);
  expect(first.items[0]!.offer_price_status).toBe("pending");
  expect(copy.items[0]!.offer_price_status).toBe("unavailable");
  expect(copy.items[0]!.price_verified_at).toBeNull();
  request.mockResolvedValueOnce({ ...page(0), items: [], total_available: 0, sources: [] });
  expect((await marketApi.ipo(undefined, false, copy)).retained).toBe(true);
  const old = new Date(Date.now() - 6 * 3600000).toISOString();
  request.mockResolvedValueOnce(page(0, old)).mockResolvedValueOnce(page(220, old));
  await expect(marketApi.ipo()).rejects.toThrow("Expired");
});
