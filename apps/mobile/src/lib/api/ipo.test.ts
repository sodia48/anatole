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
    generated_at, total_available: 405, sources: [], refresh_after_seconds: 1800,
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
