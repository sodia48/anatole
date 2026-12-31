import * as SecureStore from "expo-secure-store";

import { ApiError, apiRequest } from "./base";
import { marketApi } from "./market";

describe("mobile API client", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("requests public Canadian context once without caching and rejects a stale 200", async () => {
    globalThis.fetch = jest.fn()
      .mockResolvedValueOnce(new Response('{"rows":[]}', { status: 200 }))
      .mockResolvedValueOnce(new Response("{}", { status: 503 }))
      .mockResolvedValueOnce(new Response("{}", { headers: { "X-Anatole-Stale": "true" } }));
    await expect(marketApi.marketContext("en")).resolves.toEqual({ rows: [] });
    await expect(marketApi.marketContext("en")).rejects.toMatchObject({ status: 503 });
    await expect(marketApi.marketContext("fr")).rejects.toThrow("Cached fallback");
    const calls = jest.mocked(globalThis.fetch).mock.calls;
    expect(calls).toHaveLength(3);
    for (const [url, init] of calls) {
      expect(String(url)).toMatch(/\/api\/v1\/canada\/market-context\?lang=(en|fr)$/);
      expect(init?.cache).toBe("no-store");
      expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    }
  });

  it("requests the basket once per action and rejects stale transport", async () => {
    globalThis.fetch = jest.fn()
      .mockResolvedValueOnce(new Response('{"day":{"score":0},"four_weeks":{"score":null,"realized_volatility_pct":null},"three_months":{"score":47.5,"realized_volatility_pct":0}}'))
      .mockResolvedValueOnce(new Response('{"disabled":true}'))
      .mockResolvedValueOnce(new Response("{}", { status: 503 }))
      .mockResolvedValueOnce(new Response("{}", { headers: { "X-Anatole-Stale": "true" } }));
    await expect(marketApi.participation()).resolves.toEqual({
      day: { score: 0 }, four_weeks: { score: null, realized_volatility_pct: null }, three_months: { score: 47.5, realized_volatility_pct: 0 },
    });
    await expect(marketApi.participation()).resolves.toBeNull();
    await expect(marketApi.participation()).rejects.toMatchObject({ status: 503 });
    await expect(marketApi.participation()).rejects.toThrow("Cached fallback");
    const calls = jest.mocked(globalThis.fetch).mock.calls;
    expect(calls).toHaveLength(4);
    for (const [url, init] of calls) {
      expect(String(url).endsWith("/api/v1/discovery/psychology/participation")).toBe(true);
      expect(init?.cache).toBe("no-store");
      expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    }
  });

  it.each([404, 200])("disables participation on %i at first read and after rollback, never for a 503", async status => {
    const disabled = () => new Response(status === 404 ? "Not found" : '{"disabled":true}', { status });
    globalThis.fetch = jest.fn()
      .mockResolvedValueOnce(disabled())
      .mockResolvedValueOnce(new Response('{"three_months":{"score":50}}'))
      .mockResolvedValueOnce(new Response("{}", { status: 503 }))
      .mockResolvedValueOnce(disabled())
      .mockResolvedValueOnce(new Response("{}", { status: 404 }));
    await expect(marketApi.participation()).resolves.toBeNull();
    await expect(marketApi.participation()).resolves.toEqual({ three_months: { score: 50 } });
    await expect(marketApi.participation()).rejects.toMatchObject({ status: 503 });
    await expect(marketApi.participation()).resolves.toBeNull();
    await expect(marketApi.psychology()).rejects.toMatchObject({ status: 404 });
    expect(globalThis.fetch).toHaveBeenCalledTimes(5);
  });

  it("rejects a proxy fallback before evaluating thresholds", async () => {
    globalThis.fetch = jest.fn().mockResolvedValue(new Response("{}", { headers: { "X-Anatole-Stale": "true" } }));
    await expect(apiRequest("/api/v1/workspace/alerts/evaluate", { rejectStale: true })).rejects.toThrow("Cached fallback");
  });

  it("sends the bearer token to FastAPI", async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue("session-token");
    globalThis.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));

    await expect(apiRequest<{ ok: boolean }>("/api/v1/account/me", { auth: true })).resolves.toEqual({ ok: true });
    const init = jest.mocked(globalThis.fetch).mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer session-token");
  });

  it("preserves HTTP status and clears an invalid session on 401", async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue("expired");
    globalThis.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({ detail: "Session expirée." }), {
      status: 401,
      headers: { "Content-Type": "application/json", "X-Request-ID": "mobile-test" },
    }));

    await expect(apiRequest("/api/v1/account/me", { auth: true })).rejects.toEqual(expect.objectContaining({
      status: 401,
      requestId: "mobile-test",
      message: "Session expirée.",
    }));
    expect(SecureStore.deleteItemAsync).toHaveBeenCalled();
  });

  it("does not clear a newer account session for a late 401 from the previous token", async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce("old-token").mockResolvedValueOnce("new-token");
    globalThis.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({ detail: "Expired" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    }));

    await expect(apiRequest("/api/v1/account/option-positions", { auth: true })).rejects.toEqual(expect.objectContaining({ status: 401 }));
    expect(new Headers(jest.mocked(globalThis.fetch).mock.calls[0]?.[1]?.headers).get("Authorization")).toBe("Bearer old-token");
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  });

  it("does not clear a session after its request was cancelled", async () => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue("old-token");
    const controller = new AbortController();
    globalThis.fetch = jest.fn().mockImplementation(async () => {
      controller.abort();
      return new Response(JSON.stringify({ detail: "Expired" }), { status: 401 });
    });

    await expect(apiRequest("/api/v1/account/option-positions", { auth: true, signal: controller.signal })).rejects.toEqual(expect.objectContaining({ status: 401 }));
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  });

  it("fails fast without a second transport retry", async () => {
    globalThis.fetch = jest.fn().mockRejectedValue(new TypeError("network unavailable"));
    await expect(apiRequest<{ ok: boolean }>("/api/v1/market/cockpit")).rejects.toThrow("network unavailable");
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it("never retries an unsafe POST blindly", async () => {
    globalThis.fetch = jest.fn().mockRejectedValue(new TypeError("network unavailable"));
    await expect(apiRequest("/api/v1/account/login", { method: "POST", body: "{}" })).rejects.toThrow("network unavailable");
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it("propagates navigation cancellation without retrying or converting it to a timeout", async () => {
    const controller = new AbortController();
    globalThis.fetch = jest.fn((...args: Parameters<typeof fetch>) => new Promise<Response>((_resolve, reject) => {
      const init = args[1];
      init?.signal?.addEventListener("abort", () => {
        const error = new Error("navigation cancelled");
        error.name = "AbortError";
        reject(error);
      }, { once: true });
    })) as jest.MockedFunction<typeof fetch>;
    const request = apiRequest("/api/v1/stocks/RY/news", { signal: controller.signal });
    controller.abort();
    await expect(request).rejects.toEqual(expect.objectContaining({ name: "AbortError" }));
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it("preserves Expo native cancellation for React Query", async () => {
    const controller = new AbortController();
    const nativeCancellation = new Error("Fetch request has been canceled (NativeResponse.swift)");
    nativeCancellation.name = "FetchRequestCanceledException";
    globalThis.fetch = jest.fn((...args: Parameters<typeof fetch>) => new Promise<Response>((_resolve, reject) => {
      args[1]?.signal?.addEventListener("abort", () => reject(nativeCancellation), { once: true });
    })) as jest.MockedFunction<typeof fetch>;

    const request = apiRequest("/api/v1/market/cockpit", { signal: controller.signal });
    controller.abort();

    await expect(request).rejects.toBe(nativeCancellation);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it("converts only its own timeout into a clean ApiError 408", async () => {
    jest.useFakeTimers();
    const nativeCancellation = new Error("Fetch request has been canceled");
    nativeCancellation.name = "FetchRequestCanceledException";
    globalThis.fetch = jest.fn((...args: Parameters<typeof fetch>) => new Promise<Response>((_resolve, reject) => {
      args[1]?.signal?.addEventListener("abort", () => reject(nativeCancellation), { once: true });
    })) as jest.MockedFunction<typeof fetch>;

    const request = apiRequest("/api/v1/market/cockpit", { timeoutMs: 50 });
    const assertion = expect(request).rejects.toEqual(expect.objectContaining({
      name: "ApiError",
      status: 408,
      message: "La requête a expiré.",
    } satisfies Partial<ApiError>));
    await jest.advanceTimersByTimeAsync(50);
    await assertion;
    jest.useRealTimers();
  });
});
