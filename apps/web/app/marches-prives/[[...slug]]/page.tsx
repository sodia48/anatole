import Link from "next/link";
import { Archive } from "./Archive";
import { notFound } from "next/navigation";
import { MarketsPanel } from "@/components/MarketsPanel";
import "@/components/private-markets.css";

export default async function PrivateMarkets({ params, searchParams }: {
  params: Promise<{ slug?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug = [] } = await params;
  const [type, id] = slug;
  const archivesEnabled = (process.env.PM_DOCUMENTED_ARCHIVES ?? "1") === "1";
  if (archivesEnabled && slug.length === 1 && type === "archives") return <Archive query={await searchParams} />;
  if (slug.length && (slug.length !== 2 || !["entreprise", "investisseur"].includes(type) || !/^[a-z0-9-]{1,150}$/.test(id))) notFound();
  return <>
    {archivesEnabled && !type && <div className="pm-archive-link">
      <Link prefetch={false} href="/marches-prives/archives" lang="fr">Archives documentées →</Link>
      <Link prefetch={false} href="/marches-prives/archives" lang="en">Documented archives →</Link>
    </div>}
    <MarketsPanel key={id || "overview"} view={!type ? "overview" : type === "entreprise" ? "company" : "investor"} id={id} />
    <script type="module" async src="/pm-lab.mjs" />
  </>;
}
