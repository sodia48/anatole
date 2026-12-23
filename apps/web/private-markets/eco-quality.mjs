import {regions} from './eco-finance.mjs';
import {escape as e,table,stat,download} from './eco-utils.mjs';

export async function mount(root,{api,t,fmt,lang}){
 const data=await api('/canada/economic-quality');
 if(!data)throw new Error('coverage');
 const {registry:r,regions:geo,alerts:a,funds,sources,updates}=data;
 const names=regions(lang);
 const when=d=>d?e(new Date(d).toLocaleString(lang+'-CA')):'—';
 const ok=t('Disponible','Available'),part=t('Partiel ou ancien','Partial or stale'),bad=t('Indisponible','Unavailable');
 const status=(v,partial)=>!v?'🔴 '+bad:partial?'🟠 '+part:'🟢 '+ok;
 const isOld=v=>['archive','stale','partial'].includes(v.status);
 const missing=sources.filter(v=>v.status==='unavailable').length;
 const old=sources.filter(isOld).length;
 const caption=t('Couverture du registre','Registry coverage');
 const count=(x,total)=>total?fmt(x,0)+' / '+fmt(total,0):'—';
 const columns=[t('Administration','Jurisdiction'),t('Indicateurs','Indicators'),t('Dernière année','Latest year'),t('Échéancier','Maturities'),t('Séries anciennes','Stale series'),t('État','Status')];
 const series=Object.entries(geo).map(([k,g])=>[names[k]||k,g.indicators+' / 15',g.latest_year||'—',
  g.schedules.map(s=>s==='maturities'?t('Titres','Issues'):t('Plan publié','Published plan')).join(' + ')||'—',g.stale,status(g.series,g.indicators<15||g.stale)]);
 const groups={federal:t('Fédéral','Federal'),provincial:t('Provinces','Provincial'),municipal:t('Municipalités','Municipal'),corporate:t('Sociétés','Corporate'),territorial:t('Territoires','Territorial'),territorial_agency:t('Organismes territoriaux','Territorial agencies')};
 const metrics={nav:t('VL','NAV'),price:t('Cours','Price'),duration:'Duration',effective_duration:t('Duration effective','Effective duration'),mer:t('RFG','MER'),aum:t('Actif géré','Assets under management'),distribution:t('Taux de distribution','Distribution yield'),performance:t('Rendement','Performance'),management_fee:t('Frais de gestion','Management fee'),ytm:t('Rendement à échéance','Yield to maturity'),quality:t('Crédit','Credit'),distributions:'Distributions',maturity:t('Échéance','Maturity'),coupon:'Coupon',holdings:t('Positions','Holdings'),sectors:t('Secteur','Sector'),geography:t('Géographie','Geography')};
 const sourcesHead=[t('Source ou série','Source or series'),t('Observation','Observation'),t('Vérification','Checked'),t('État','Status')];
 const rows=sources.map(x=>[e(x.name),e(x.date||'—'),when(x.checked),status(x.status!=='unavailable',isOld(x))]);
 const live=a.running&&a.last_checked_at&&Date.now()-Date.parse(a.last_checked_at)<180000;
 const signal=updates.rates?.signal;
 const fmtCount=n=>Number.isFinite(n)?fmt(n,0):'—';
 root.innerHTML=`<section class="panel"><h2>${caption}</h2><small>${when(data.checked_at)}</small>
 ${data.unavailable.length?'<p class="notice">🔴 '+e(data.unavailable.join(', '))+'</p>':''}
 <div class="stats">${stat(t('Titres recensés','Distinct securities'),fmtCount(r?.unique_count),fmtCount(r?.issuers)+' '+t('émetteurs','issuers'))}
 ${stat(t('Registre courant','Current register'),fmtCount(r?.active_count),fmtCount(r?.history_count)+' '+t('échus','matured'))}
 ${stat(t('Fiches complètes','Complete records'),count(data.complete,r?.active_count),r?.active_count?fmt(100*data.complete/r.active_count,1)+' %':'')}
 ${stat(t('Fiches anciennes','Stale records'),fmtCount(data.old_issues))}</div>
 ${r?.uncertain_maturities?'<p>'+fmtCount(r.uncertain_maturities)+' '+t('échéances de l’année en cours sans jour confirmé, exclues des simulations.','maturities this year with no confirmed day, excluded from simulations.')+'</p>':''}
 <p>${t('Une fiche complète du registre courant réunit émetteur, identifiant, devise, coupon, date d’échéance, encours et source. Le dénominateur est le catalogue suivi. La part du marché canadien couverte est inconnue.','A complete current record has an issuer, identifier, currency, coupon, maturity date, outstanding amount and source. The denominator is the tracked catalogue. Canadian market share is unknown.')}</p>
 <div class="stats">${Object.entries(groups).map(([k,title])=>stat(title,r?fmtCount(data.unexpired[k]??0):'—',t('Registre courant','Current register'))).join('')}</div>
 <a href="/taux-obligations/marches?view=registry">${t('Explorer les titres','Explore securities')} →</a></section>
 <section class="panel"><h2>${t('Finances publiques','Public finances')}</h2>
 <div class="stats">${stat(t('Indicateurs conjoncturels','Economic series'),count(data.economic,9))}
 ${stat(t('Séries annuelles','Annual series'),fmtCount(data.annual),fmtCount(data.annual_points)+' points')}
 ${stat(t('Échéanciers','Schedules'),count(data.schedules,14),data.with_outstanding_schedule+' '+t('sur titres recensés','from registered securities'))}
 ${stat(t('Indice territorial distinct','Separate territorial index'),count(data.territories.length,3))}</div>
 <small>${when(data.finance_checked_at)} · ${t('Les plans et les échéances des titres ne sont jamais additionnés.','Plans and security maturities are never added together.')}</small>
 ${table(columns,series)}<button data-csv>CSV ↓</button></section>
 <section class="panel"><h2>${t('FNB · publications des gestionnaires','ETF issuer disclosures')}</h2>
 <p>${status(funds.covered,funds.covered!==funds.total||funds.status!=='available')} · ${count(funds.covered,funds.total)} · ${t('Les cours et les saisies personnelles sont exclus de ce relevé. Une autorisation de diffusion est requise pour les publications privées.','Excludes prices and personal entries. Redistribution rights are required for proprietary disclosures.')}</p>
 <div class="stats">${Object.entries(funds.coverage||{}).map(([key,v])=>stat(metrics[key]||key.replaceAll('_',' '),count(v,funds.total))).join('')}</div></section>
 <section class="panel"><h2>${t('Vérification automatique','Automatic monitoring')}</h2>
 <div class="stats">${stat(t('Moteur d’alertes','Alert engine'),status(live,false),when(a.last_checked_at))}
 ${stat('Web Push',status(a.push_configured,false))}
 ${stat(t('Sources en erreur','Unavailable sources'),missing)}
 ${stat(t('Sources anciennes','Stale sources'),old)}</div>
 ${signal?.observation?`<small>${t('Contrôle serveur du seuil public','Public server rule')} · ${e(signal.condition)} · ${fmt(signal.observation.x,3)} % · ${e(signal.observation.date)} · ${when(updates.rates.at)}</small>`:''}
 <a href="/canada/observatoire?view=alerts">${t('Mes alertes','My alerts')} →</a>
 <details><summary>${t('Sources et dates du registre, des taux et de la conjoncture','Registry, rates and economic source dates')}</summary>${table(sourcesHead,rows)}</details></section>`;
 for(const grid of root.querySelectorAll('table')){
  const labels=Array.from(grid.rows[0].cells,cell=>cell.textContent);
  for(const row of grid.tBodies[0].rows){
   for(const cell of row.cells)cell.dataset.column=labels[cell.cellIndex];
  }
 }
 root.querySelector('[data-csv]').onclick=()=>download([columns,...series],'Anatole-Qualite');
}
