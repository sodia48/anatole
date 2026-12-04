import { publishedProductProxy } from "@/lib/shopping-published-proxy";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() { return publishedProductProxy("credit_card"); }
