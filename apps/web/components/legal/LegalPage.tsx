"use client";
import Link from "next/link";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import styles from "./Legal.module.css";

type Pair = [string, string];

// Keep the bilingual content in its own route. One shared interactive template.
export function LegalPage({ intro, sections, links }: {
  intro: [Pair, Pair, Pair, Pair];
  sections: { tone: "section" | "notice"; title: Pair; body: Pair[] }[];
  links: [string, string, string][];
}) {
  const i = usePreferences().preferences.language === "fr" ? 0 : 1;
  return <main className={styles.page}>
    <header className={styles.hero}>
      <span className={styles.eyebrow}>{intro[0][i]}</span>
      <h1>{intro[1][i]}</h1>
      <p>{intro[2][i]}</p>
      <div className={styles.meta}>{intro[3][i]}</div>
    </header>
    {sections.map(({ title, tone, body }) => <section className={styles[tone]} key={title[0]}>
      <h2>{title[i]}</h2>
      {body.length > 1
        ? <ul>{body.map(item => <li key={item[0]}>{item[i]}</li>)}</ul>
        : <p>{body[0][i]}</p>}
    </section>)}
    <nav className={styles.links}>
      {links.map(link => <Link key={link[0]} href={link[0]}>{link[i + 1]}</Link>)}
    </nav>
  </main>;
}
