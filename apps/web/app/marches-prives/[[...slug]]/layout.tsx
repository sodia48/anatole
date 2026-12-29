import Link from "next/link";
import type {ReactNode} from "react";
import "../legal.css";

export default async function MarketNavigation({children, params}: {
  children: ReactNode; params: Promise<{slug?: string[]}>;
}) {
  const {slug} = await params;
  return <>
    {!slug?.length && (process.env.PM_GLEIF_LEGAL ?? "1") === "1" &&
      <div className="pm-legal-entry">
        <Link prefetch={false} href="/marches-prives/evenements-juridiques" lang="fr">Événements juridiques · GLEIF →</Link>
        <Link prefetch={false} href="/marches-prives/evenements-juridiques" lang="en">Legal events · GLEIF →</Link>
      </div>}
    {children}
  </>;
}
