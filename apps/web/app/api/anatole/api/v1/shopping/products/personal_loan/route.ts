import { publishedProductProxy } from "@/lib/shopping-published-proxy";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() { return publishedProductProxy("personal_loan"); }
