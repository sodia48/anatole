import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const API_URL = (
  process.env.ANATOLE_API_URL ??
  process.env.NEXT_PUBLIC_API_URL ??
  process.env.NEXT_PUBLIC_API_BASE_URL ??
  "https://anatole-api.onrender.com"
).replace(/\/+$/, "");

const COOKIE_NAME = "anatole_session";
const ROOTS = new Set([
  "macro",
  "private-markets",
  "preferences",
  "feed",
  "refresh",
  "read-all",
  "preview",
  "send-test",
  "option-reminders",
]);

type Context = {
  params: Promise<{ path: string[] }> | { path: string[] };
};

function noStoreHeaders(
  contentType = "application/json; charset=utf-8",
): Headers {
  return new Headers({
    "Content-Type": contentType,
    "Cache-Control": "no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
  });
}

function validSegments(segments: string[]): boolean {
  if (segments.length < 1 || segments.length > 3) return false;
  if (!ROOTS.has(segments[0])) return false;
  if (!segments.every((segment) => /^[a-zA-Z0-9_-]+$/.test(segment))) {
    return false;
  }
  if (segments[0] === "feed" && segments.length > 1) {
    return segments.length === 3 && segments[2] === "read";
  }
  if (segments[0] === "option-reminders" && segments.length === 2) return true;
  if (segments[0] === "macro" && segments.length > 1) {
    return segments.length === 2
      ? ["rules", "preferences", "read-all", "push"].includes(segments[1])
      : segments[1] === "rules";
  }
  return segments.length === 1;
}

async function proxy(
  request: NextRequest,
  context: Context,
): Promise<NextResponse> {
  const params = await context.params;
  const segments = params.path ?? [];

  if (!validSegments(segments)) {
    return NextResponse.json(
      { detail: "Route de notifications invalide." },
      { status: 404, headers: noStoreHeaders() },
    );
  }

  const token = request.cookies.get(COOKIE_NAME)?.value;
  if (!token) {
    return NextResponse.json(
      { detail: "Connexion requise pour les notifications." },
      { status: 401, headers: noStoreHeaders() },
    );
  }

  const headers = new Headers({
    Accept: "application/json",
    Authorization: `Bearer ${token}`,
  });
  const requestId = request.headers.get("X-Request-ID");
  if (requestId) headers.set("X-Request-ID", requestId);
  const ownerScoped = segments[0] === "macro" || segments[0] === "private-markets";
  if (ownerScoped || (segments[0] === "option-reminders" && request.method === "DELETE")) {
    // Next's internal listener can have a different port behind a TLS proxy.
    // Compare to the browser-facing Host, never to an arbitrary forwarded host.
    const host = request.headers.get("host");
    const origin = request.headers.get("origin");
    const local = host && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
    const trusted = host && (origin === "https://" + host || (local && origin === "http://" + host));
    if (ownerScoped && (request.headers.get("Sec-Fetch-Site") === "cross-site" ||
        (!trusted && (origin !== null || request.method !== "GET")))) {
      return NextResponse.json({ detail: "Origin" }, { status: 403, headers: noStoreHeaders() });
    }
    const account = request.headers.get("X-Anatole-Account");
    if (account) headers.set("X-Anatole-Account", account);
  }

  let body: ArrayBuffer | undefined;
  if (!["GET", "HEAD"].includes(request.method)) {
    const requestBody = await request.arrayBuffer();
    if (requestBody.byteLength) {
      body = requestBody;
      headers.set(
        "Content-Type",
        request.headers.get("content-type") ?? "application/json",
      );
    }
  }

  const upstreamUrl = new URL(
    `${API_URL}/api/v1/notifications/${segments.join("/")}`,
  );
  request.nextUrl.searchParams.forEach((value: string, key: string) => {
    upstreamUrl.searchParams.append(key, value);
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35_000);

  try {
    const upstream = await fetch(upstreamUrl, {
      method: request.method,
      headers,
      body: body?.byteLength ? body : undefined,
      cache: "no-store",
      signal: controller.signal,
    });
    const contentType =
      upstream.headers.get("content-type") ??
      "application/json; charset=utf-8";
    const bodyless =
      request.method === "HEAD" ||
      upstream.status === 204 ||
      upstream.status === 205 ||
      upstream.status === 304;
    const response = bodyless
      ? new NextResponse(null, {
          status: upstream.status,
          headers: noStoreHeaders(contentType),
        })
      : new NextResponse(await upstream.arrayBuffer(), {
          status: upstream.status,
          headers: noStoreHeaders(contentType),
        });
    const upstreamRequestId = upstream.headers.get("X-Request-ID");
    if (upstreamRequestId) {
      response.headers.set("X-Request-ID", upstreamRequestId);
    }
    return response;
  } catch (error) {
    const detail =
      error instanceof Error && error.name === "AbortError"
        ? "Délai dépassé lors de l’actualisation des notifications."
        : "Le centre de notifications est temporairement indisponible.";
    return NextResponse.json(
      { detail },
      { status: 502, headers: noStoreHeaders() },
    );
  } finally {
    clearTimeout(timer);
  }
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
