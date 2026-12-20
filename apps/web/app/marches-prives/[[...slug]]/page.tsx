import { notFound } from "next/navigation";
import { MarketsPanel } from "@/components/MarketsPanel";
import "@/components/private-markets.css";

export default async function PrivateMarkets({ params }: { params: Promise<{ slug?: string[] }> }) {
  const { slug = [] } = await params;
  const [type, id] = slug;
  if (slug.length && (slug.length !== 2 || !["entreprise", "investisseur"].includes(type) || !/^[a-z0-9-]{1,150}$/.test(id))) notFound();
  return <>
    <MarketsPanel key={id || "overview"} view={!type ? "overview" : type === "entreprise" ? "company" : "investor"} id={id} />
    <script type="module" async src="/pm-lab.mjs" />
  </>;
}
