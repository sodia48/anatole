"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { MarketTile } from "@/lib/types";
import type { CockpitLayout } from "@/lib/workspace-sync";
import type { AnatoleLanguage } from "@/lib/i18n";
import { useCockpit, research } from "./useCockpit";
import { listing, previousResearch, short } from "@/lib/research";
import { useResearchWidgets } from "./ResearchWidgets";
import "./workspace.css";

export type WorkspaceCopy = { words: typeof import('./labels').words; templates: string[][]; labels: Record<string,string[]> };
type Props = WorkspaceCopy & {tiles: MarketTile[]; language: AnatoleLanguage; widgets: Record<string,ReactNode>};

export function Workspace({templates, labels, words: copy, tiles, widgets, language}: Props) {
  const {settings, save, hydrated} = useCockpit();
  const {layouts,notes} = settings;
  const active = layouts[settings.active] || templates[settings.active] ? settings.active : 0;
  const [editing, edit] = useState(false);
  const [selected, select] = useState("");
  const lang = language === "fr" ? 0 : 1;
  const words=copy[language];
  const defaults = (id:number): CockpitLayout => ({
    name:"", template:id, widgets:templates[id][2].split(" "), half:["movers","sectors"],
  });
  const layout = layouts[active] ?? defaults(active);
  const name = (id:number) => layouts[id]?.name || templates[layouts[id]?.template ?? id]?.[lang];
  const ids = [...new Set([...templates.keys(),...Object.keys(layouts).map(Number)])];
  const visible = layout.widgets.filter(id => Object.hasOwn(labels,id));
  const update = (patch:Partial<CockpitLayout>, id=active) =>
    save({active:id, layouts:{...layouts,[id]:{...layout,...patch}}});
  const move = (from:number,to:number) => {
    if (from < 0 || to < 0 || to >= visible.length || from === to) return;
    const next = [...visible];
    next.splice(to,0,...next.splice(from,1));
    update({widgets:next});
  };
  const tile = selected ? tiles.find(item => listing(item.ticker)===selected||listing(item.symbol)===selected) : tiles[0];
  const symbol = tile?.symbol || short(selected);
  useEffect(() => {
    const sync = (event:Event) => {
      const saved=previousResearch();
      const value=listing((event as CustomEvent).detail?.symbol ?? new URLSearchParams(location.search).get("symbol"));
      const target = saved.locked ? saved.symbol : value || saved.symbol;
      if (target) select(target);
    };
    const timer = setTimeout(() => sync(new Event("load")),0);
    window.addEventListener("anatole:research", sync);
    window.addEventListener("popstate", sync);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("anatole:research",sync);
      window.removeEventListener("popstate",sync);
    };
  }, []);
  const extra = useResearchWidgets({visible, tiles, symbol, notes, language, words});

  return <>
    <div className="pro-toolbar panel">
      <label>{words.workspace}
        <select data-layout value={active} disabled={!hydrated} onChange={e => save({active:Number(e.target.value)})}>
          {ids.map(i=><option key={i} value={i}>{name(i)}</option>)}
        </select>
      </label>
      <label>{words.linkedSymbol}
        <select data-company value={symbol} onChange={e=>{
          const row=tiles.find(item=>item.symbol===e.target.value);
          research(e.target.value,row?.name,row?.sector);
        }}>
          {!tile && symbol && <option>{symbol}</option>}
          {tiles.map(item=><option key={item.ticker} value={item.symbol}>{item.symbol} · {item.name}</option>)}
        </select>
      </label>
      <button disabled={!hydrated} aria-expanded={editing} onClick={()=>edit(!editing)}>
        {editing ? words.done : words.customize}
      </button>
      {editing && <div className="pro-settings" key={active}>
        <form onSubmit={e=>{
          e.preventDefault();
          const action=(e.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
          const title=String(new FormData(e.currentTarget).get("title")).trim();
          if(title) update({name:title}, action==="new" ? ids.length : active);
        }}>
          <input name="title" aria-label={words.workspaceName} maxLength={48} required defaultValue={name(active)} />
          <button>{words.rename}</button>
          <button value="new" disabled={ids.length>=24}>{words.duplicate}</button>
          <button type="button" onClick={()=>update({...defaults(layout.template),name:layout.name})}>{words.reset}</button>
        </form>
        <div>{Object.keys(labels).map(id=><label key={id}>
          <input type="checkbox" checked={visible.includes(id)} disabled={visible.length===1&&visible[0]===id}
            onChange={e=>update({widgets:e.target.checked?[...visible,id]:visible.filter(k=>k!==id)})}/>
          {labels[id][lang]}
        </label>)}</div>
        <small>{words.dragBlocksOr}</small>
      </div>}
    </div>
    <div className="cockpit-lower-grid pro-grid" onClickCapture={event=>{
      const href=(event.target as Element).closest("a")?.getAttribute("href");
      if (href?.startsWith("/focus/")) research(decodeURIComponent(href.slice(7).split("?")[0]));
    }}>
      {visible.map((id,index)=>{
        const half=layout.half.includes(id);
        return <div key={id} data-block={id} data-half={half||undefined}
          onDragOver={e=>{if(editing)e.preventDefault();}}
          onDrop={e=>{
            if(!editing)return;
            e.preventDefault();
            move(visible.indexOf(e.dataTransfer.getData("text/x-anatole")),index);
          }}>
          {editing && <div className="pro-order" draggable onDragStart={e=>e.dataTransfer.setData("text/x-anatole",id)}>
            <b>⠿ {labels[id][lang]}</b>
            <button disabled={!index} aria-label={words.moveUp} onClick={()=>move(index,index-1)}>↑</button>
            <button disabled={index===visible.length-1} aria-label={words.moveDown} onClick={()=>move(index,index+1)}>↓</button>
            <button aria-label={words.width} onClick={()=>update({half:half?layout.half.filter(k=>k!==id):[...layout.half,id]})}>{half?"½":"1/1"}</button>
          </div>}
          {widgets[id] ?? extra[id]}
        </div>;
      })}
    </div>
  </>;
}
