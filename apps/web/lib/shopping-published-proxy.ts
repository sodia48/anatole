import { NextResponse } from "next/server";
import type { PublishedCategory } from "./published-product-comparison";

const API_BASE = (process.env.ANATOLE_SMART_MATCH_API_URL ?? process.env.ANATOLE_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? "https://anatole-api.onrender.com").replace(/\/+$/, "");

// Static handlers deliberately precede the legacy generic Next rewrite. Only
// fixed public categories use the isolated preview backend; no account headers.
export async function publishedProductProxy(category: PublishedCategory) {
  try {
    const response = await fetch(`${API_BASE}/api/v1/shopping/products/${category}`, {
      cache: "no-store", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(45_000),
    });
    return new NextResponse(await response.arrayBuffer(), { status: response.status, headers: {
      "Content-Type": response.headers.get("content-type") ?? "application/json; charset=utf-8",
      "Cache-Control": "no-store, max-age=0", "X-Content-Type-Options": "nosniff",
    } });
  } catch {
    return NextResponse.json({ detail: "published_products_api_unavailable" }, { status: 502, headers: { "Cache-Control": "no-store, max-age=0" } });
  }
}
