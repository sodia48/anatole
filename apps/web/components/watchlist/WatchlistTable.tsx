"use client";

import Link from "next/link";
import { Trash2 } from "@/components/layout/AppIcons";
import { useState } from "react";
import type { EarningsCalendarEvent, WatchlistSnapshot } from "@/lib/types";
import { research, useCockpit } from "../cockpit/useCockpit";
import { Sparkline } from "./Sparkline";
import { usePreferences } from "@/components/providers/PreferencesProvider";
import { localeFor, pick } from "@/lib/i18n";

export function WatchlistTable({ words,snapshot, details, dates, onRemove }: {
  words: typeof import("./labels").words.fr;
  snapshot:WatchlistSnapshot;
  details:WatchlistSnapshot["details"];
  dates:EarningsCalendarEvent[];
  onRemove:(ticker:string)=>void;
}) {
  const { preferences } = usePreferences();
  const language = preferences.language;
  const {settings,save,key,hydrated}=useCockpit();
  function saveNote(id:string, form:HTMLFormElement) {
    const data = new FormData(form);
    const text = (name:string) => String(data.get(name) ?? "").trim();
    const note = {color:text("color"),label:text("label"),note:text("note")};
    const editor = form.closest("details");
    if (save({notes:{[id]:note}}) && editor) editor.open=false;
  }
  const [group,setGroup]=useState("sector");
  const {items}=snapshot;
  const notable=items.toSorted((a,b)=>Math.abs(b.change_percent)-Math.abs(a.change_percent)).slice(0,3);
  const title=(item:typeof items[number])=>group==="sector" ? details?.[item.ticker]?.sector || words.unclassified :
    group==="label" ? settings.notes[item.symbol]?.label || words.untagged : "";
  const ordered=group ? items.toSorted((a,b)=>title(a).localeCompare(title(b))) : items;
  const price = new Intl.NumberFormat(localeFor(language), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const compact = new Intl.NumberFormat(localeFor(language), { notation: "compact", maximumFractionDigits: 1 });
  return (
    <div className="watchlist-table-wrap panel" key={key}>
      <div className="watch-daily">
        <div><h2>{words.dailyDigest} · {new Date(snapshot.generated_at).toLocaleDateString(localeFor(language))}</h2>
          {notable.map(item=><a key={item.ticker} href={`/focus/${encodeURIComponent(item.symbol)}`} onClick={()=>research(item.symbol)}>
            {item.symbol} <b className={item.change_percent<0?"negative":"positive"}>{price.format(item.change_percent)} %</b>
          </a>)}
          <a href="/notifications">{words.scheduleDigest} ↗</a>
        </div>
        <label>{words.groupBy}
          <select value={group} onChange={e=>setGroup(e.target.value)}>
            <option value="sector">{words.sector}</option>
            <option value="label">{words.tag}</option>
            <option value="">{words.listOrder}</option>
          </select>
        </label>
      </div>
      <div className="watchlist-table-head" aria-hidden="true">
        <span>{words.security}</span><span>{words.price}</span><span>{words.change}</span><span>{words.day}</span><span>Volume</span><span />
      </div>
      <div className="watchlist-rows">
        {ordered.map((item,index) => {
          const id=item.symbol;
          const entry=settings.notes[id];
          const earnings=dates.find(d=>(d.symbol===id||d.ticker===item.ticker)&&Date.parse(d.starts_at)>Date.parse(snapshot.generated_at));
          const positive = item.change_percent >= 0;
          const focusTicker = item.symbol.replace(/-/g, ".");
          return (
            <div key={item.ticker}>
            {group && (!index||title(ordered[index-1])!==title(item)) && <h3 className="watch-group">{title(item)}</h3>}
            <article className="watchlist-row">
              <Link className="watchlist-row-link" onClick={()=>research(id)} href={`/focus/${encodeURIComponent(focusTicker)}`} aria-label={pick(language, `Ouvrir ${item.symbol} dans Focus`, `Open ${item.symbol} in Focus`)}>
                <div className="watchlist-instrument">
                  <strong>{item.symbol}</strong>
                  <span>{item.name}</span>
                  <Sparkline points={details?.[item.ticker]?.closes} />
                </div>
                <div className="watchlist-cell"><small>{words.price}</small><strong>{price.format(item.price)} {item.currency}</strong></div>
                <div className={`watchlist-cell ${positive ? "positive" : "negative"}`}>
                  <small>{words.change}</small><strong>{positive ? "+" : ""}{price.format(item.change_percent)}%</strong><span>{positive ? "+" : ""}{price.format(item.change)}</span>
                </div>
                <div className="watchlist-cell"><small>{words.day}</small><strong>{price.format(item.day_low)} – {price.format(item.day_high)}</strong></div>
                <div className="watchlist-cell"><small>Volume</small><strong title={item.volume?.toLocaleString(localeFor(language))}>{item.volume == null ? "—" : compact.format(item.volume)}</strong></div>
              </Link>
              <button type="button" className="watchlist-remove" onClick={() => onRemove(item.ticker)} aria-label={pick(language, `Retirer ${item.symbol}`, `Remove ${item.symbol}`)} title={words.remove}>
                <Trash2 size={17} />
              </button>
            </article>
            <div className="watch-tools">
              {earnings&&<a href={earnings.url} target="_blank" rel="noreferrer">{words.confirmedResults} · {new Date(earnings.starts_at).toLocaleDateString(localeFor(language),{timeZone:"America/Toronto"})} ↗</a>}
              <a href={"/alertes?symbol="+encodeURIComponent(id)}>{words.createAlert}</a>
              {hydrated && <details onToggle={e=>{
                const editor=e.currentTarget;
                if (editor.open && window.matchMedia("(max-width:900px)").matches) {
                  editor.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
                }
              }}>
                <summary><i style={{backgroundColor:entry?.color}}/>{entry?.label||words.listsAndNote}{entry?.note?" •":""}</summary>
                <form key={JSON.stringify(entry)} onSubmit={e=>{e.preventDefault();saveNote(id,e.currentTarget);}}>
                  <label>{words.listTagsSeparated}
                    <input name="label" defaultValue={entry?.label} maxLength={32}/></label>
                  <label>{words.color}<input name="color" type="color" defaultValue={entry?.color||"#397aca"}/></label>
                  <label>{words.personalNote} · {id}<textarea name="note" defaultValue={entry?.note} maxLength={500}/></label>
                  <button type="submit" onClick={e=>{
                    e.preventDefault();
                    saveNote(id,e.currentTarget.form!);
                  }}>{words.save}</button>
                </form>
              </details>}
            </div>
            </div>
          );
        })}
      </div>
      <p className="watch-note">{words.chartsCoverUp}</p>
    </div>
  );
}
