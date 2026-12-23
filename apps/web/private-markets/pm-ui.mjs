import {escape as e,finite,formatter,source} from './eco-utils.mjs';

export const base='/marches-prives';
export const icon=id=>`<svg width="17" height="17" stroke="currentColor" fill="none" class="pm-icon" aria-hidden="true"><use href="/focus-icons.svg#${id}"/></svg>`;
export const href=(view,args={})=>base+'?'+e(new URLSearchParams({view,...args}));
export const link=(url,label,cls='')=>`<a class="${cls}" href="${url}">${label}</a>`;
export const entity=(x,investor=false)=>link(base+'/'+(investor?'investisseur':'entreprise')+'/'+e(encodeURIComponent(x.id)),e(x.name));
export const company=x=>entity({id:x.company_id,name:x.company});
export const join=(xs,sep=' · ')=>xs.filter(Boolean).join(sep);
export const list=(xs=[],fn)=>xs.map(fn).join('');
export const box=(name,body,more='')=>body?`<section class="pm-card"><div class="pm-row"><h2>${name}</h2>${more}</div>${body}</section>`:'';
export const small=x=>x?`<small>${x}</small>`:'';
export const chip=x=>x?`<span class="pm-chip">${x}</span>`:'';
export const facts=rows=>'<dl>'+list(rows.filter(x=>x[1]),([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`)+'</dl>';
export function grid(heads,rows){
 if(!rows.length)return '';
 const columns=heads.map((_,i)=>i).filter(i=>rows.some(x=>x[i]));
 return `<div class="scroll" tabindex="0"><table data-mobile-scroll><thead><tr>${list(columns,i=>`<th scope="col">${heads[i]}</th>`)}</tr></thead>
 <tbody>${list(rows,x=>`<tr>${list(columns,i=>`<td>${x[i]||'—'}</td>`)}</tr>`)}</tbody></table></div>`;
}
export const enums={
 kind:'private listed cooperative nonprofit unknown',
 status:'active dissolved inactive unknown',
 radar:'watch signals preparation filed confirmed completed',
 deals:'equity debt growth pe merger acquisition production mixed investment succession infrastructure hybrid fund follow property',
 support:'grant loan guarantee equity repayable contribution other',
 progress:'announced closed cancelled unconfirmed sold committed',
 paid:'announced committed paid', alert:'funding acquisition support leadership ipo'
};

export function context(lang){
 const en=lang==='en',t=(fr,us)=>en?us:fr,fmt=formatter(lang),locale=lang+'-CA';
 const day=new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeZone:'UTC'});
 const date=x=>x&&Number.isFinite(Date.parse(x))?day.format(new Date(x)):'';
 const compact=new Intl.NumberFormat(locale,{notation:'compact',maximumFractionDigits:2});
 const cash=(n,c='CAD',short=true)=>finite(n)?(short&&Math.abs(n)>=1e4?compact.format(n):fmt(n))+' '+e(c||'CAD'):'';
 const groups={
  'overview companies deals investors support radar news network map screener compare watch method company investor':
   t('Vue d’ensemble|Entreprises|Transactions|Investisseurs|Aides publiques|Radar pré-IPO|Actualités|Réseau|Carte du Canada|Sélection avancée|Comparateur|Mon suivi|Méthodologie et couverture|Entreprise|Investisseur','Overview|Companies|Deal flow|Investors|Government support|Pre-IPO Radar|News|Network|Canada map|Private Screener|Compare|Watchlist|Methodology and coverage|Company|Investor'),
  [enums.kind]:t('Privée|Cotée|Coopérative|Sans but lucratif|À confirmer','Private|Listed|Cooperative|Nonprofit|Unconfirmed'),
  [enums.status]:t('Active|Dissoute|Inactive|À confirmer','Active|Dissolved|Inactive|Unconfirmed'),
  [enums.radar]:t('Surveillance|Signaux émergents|Préparation documentée|Dépôt officiel|Introduction confirmée|Introduction réalisée','Watching|Emerging signals|Documented preparation|Official filing|IPO confirmed|IPO completed'),
  [enums.deals]:t('Participation|Dette privée|Croissance|Capital-investissement|Fusion|Acquisition|Investissement de production|Actions et dette|Financement|Relève|Infrastructure|Hybride|Engagement dans un fonds|Suivi|Immobilier','Equity|Private debt|Growth|Private equity|Merger|Acquisition|Production investment|Equity and debt|Financing|Succession|Infrastructure|Hybrid|Fund commitment|Follow-on|Real estate'),
  [enums.support]:t('Subvention|Prêt|Garantie|Participation|Remboursable|Contribution|Autre','Grant|Loan|Guarantee|Equity|Repayable|Contribution|Other'),
  'ipo_filing ipo_statement ipo_confirmed ipo_completed leadership partnership funding ipo':t('Dépôt réglementaire|Déclaration pré-IPO|Introduction confirmée|Introduction réalisée|Direction|Partenariat|Financement|Pré-IPO','Regulatory filing|IPO statement|IPO confirmed|IPO completed|Leadership|Partnership|Funding|Pre-IPO'),
  [enums.progress]:t('Annoncée|Clôturée|Annulée|Non confirmée|Vente déclarée|Engagée','Announced|Closed|Cancelled|Unconfirmed|Reported sold|Committed'),
  [enums.paid]:t('Annoncée|Engagée|Versée','Announced|Committed|Paid'),
  'verified declared historical estimated insufficient partial available unavailable restricted':t('Vérifié|Déclaré|Historique|Estimé|Peu documenté|Partiel|Disponible|Indisponible|Accès limité','Verified|Reported|Historical|Estimated|Limited evidence|Partial|Available|Unavailable|Restricted'),
  'reported':t('Déclaré','Reported'),
  'pre-seed seed':t('Préamorçage|Amorçage','Pre-seed|Seed'),
  'amount count sector activity name incorporated province city region since stage aid year kind status date':
   t('Montant|Opérations recensées|Secteur|Dernière activité|Nom|Constitution|Province ou territoire|Ville|Région|Depuis le|Stade|Aides publiques|Année de constitution|Type|Statut|Date','Amount|Recorded deals|Sector|Latest activity|Name|Incorporation|Province or territory|City|Region|Since|Stage|Government support|Incorporation year|Type|Status|Date'),
  'period':t('Période','Period'),
  'day week month':t('Jour|Semaine|Mois','Day|Week|Month')
 };
 const dict=new Map();
 for(const [keys,values] of Object.entries(groups)){
  const words=values.split('|');
  keys.split(' ').forEach((k,i)=>dict.set(k,words[i]));
 }
 const label=k=>dict.get(k)??k??'',l=k=>e(label(k));
 const stage=k=>/^[A-Z]$/.test(k)?t('Série ','Series ')+k:label(k);
 const opts=keys=>Object.fromEntries(keys.split(' ').map(k=>[k,label(k)]));
 const src=x=>x?.source_url||x?.source_name?source(x.source_url,x.source_name||'Source'):'';
 const ref=x=>join([l(x.quality),src(x)]);
 const empty=t('Aucune donnée documentée pour cette sélection.','No documented results for this selection.');
 const more=(k,p)=>link(href(k,p),(k==='watch'?t('Mon suivi','Watchlist'):l(k))+icon('ChevronRight'),'pm-more');
 return {lang,t,l,opts,fmt,date,cash,stage,src,ref,empty,more};
}

export const markets=t=>({
 target:t('Cible canadienne','Canadian recipient'),all:t('Tous les marchés','All markets'),
 asset:t('Actif canadien · cible hors Canada ou inconnue','Canadian asset · foreign or unknown recipient'),
 abroad:t('Étranger','Abroad'),unknown:t('Indéterminé','Unknown'),canada:t('Cible ou actif canadien','Canadian recipient or asset')
});
export function valueLabel(t,basis){
 return ({enterprise:t('Valeur d’entreprise, dette incluse','Enterprise value including debt'),
  equity:t('Valeur des actions','Equity value'),ev:t('Valeur d’entreprise annoncée','Announced enterprise value'),
  stake80:t('Prix de 80 % des actions, hors trésorerie et dette','Price for 80% of shares, cash and debt free'),
  agreed:t('Prix convenu avant ajustements','Agreed price before adjustments')})[basis]||t('Valeur de la transaction','Transaction value');
}
export function precise(cash,n,unit='CAD'){
 const short=cash(n,unit),full=cash(n,unit,false);
 return short===full?short:`<button type="button" data-money="${full}" title="${full}" aria-label="${full}" style="font:inherit;color:inherit;background:none;border:0;padding:0;max-width:100%;overflow-wrap:anywhere;cursor:help">${short}</button>`;
}
