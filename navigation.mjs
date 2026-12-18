import {collectUsageSnapshot} from './usage-core.mjs';
import {VERSION} from './version.mjs';
import {subscriptionOf, grokSummary, grokFacts, usd, shortDate} from './presentation.mjs';
import {providerRank, profileComparator} from './adapters/selection.mjs';

// Callback edits are sent as plain Telegram text (no parse mode): never emit markdown.
const safe=x=>String(x??'').replace(/[<>*_`\[\]\r\n]/g,' ').replace(/\s+/g,' ').trim();
const clip=(x,n)=>x.length>n?`${x.slice(0,n-1)}…`:x;
const finite=x=>x!=null&&x!==''&&Number.isFinite(Number(x));
const fmt=n=>Number(n).toLocaleString('en-US',{maximumFractionDigits:2});
const local=p=>/^(local-|mlx|ollama|nadirclaw)/.test(String(p.provider||''));
export const views=['models','services','attention','unmetered'];
const titles={models:'Models',services:'Services',attention:'Needs attention',unmetered:'Unmetered'};
const PAGE_LINES={models:60,services:20,attention:20,unmetered:20};

export function bar(value){
 const n=Math.max(0,Math.min(100,Number(value)));
 const filled=n===0?0:n===100?5:Math.max(1,Math.min(4,Math.round(n/20)));
 return `${'▰'.repeat(filled)}${'▱'.repeat(5-filled)}`;
}
export function meter(value){
 if(!finite(value))return 'unknown';
 return `${bar(value)} ${Math.round(Math.max(0,Math.min(100,Number(value))))}%`;
}

// --- classification: every entry lands in exactly one of services/attention/unmetered,
// and every hosted model profile is also listed on the complete Models view.
const planLimited=p=>/requires a paid|paid .*plan|plan required|upgrade/i.test(p.error||'');
const rateLimited=p=>p.status==='rate-limited'||/HTTP 429|rate.?limit/i.test(p.error||'');
const loginNeeded=p=>/expir|reauth|login|credential unavailable|setup token unavailable/i.test(p.error||'');
const hasMeter=p=>!!(p.windows?.length||p.billing?.length||p.openrouter||subscriptionOf(p));
export function classify(p){
 if(local(p))return 'unmetered';
 if(p.error&&!planLimited(p)&&!rateLimited(p))return 'attention';
 if(p.serviceScoped&&['needs-access','needs-credential'].includes(p.status))return 'attention';
 if(p.serviceScoped)return p.status==='measured'?'services':'unmetered';
 return p.error||!hasMeter(p)?'unmetered':'models';
}
const inView=(p,view)=>view==='models'?!p.serviceScoped&&!local(p):classify(p)===view;

// --- naming/grouping
export const keyOf=p=>local(p)?'local':(String(p.service||p.provider||'unknown').toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,24)||'unknown');
function titleOf(p){
 if(local(p))return 'Local runtimes';
 const t=safe(String(p.displayName||p.provider||'Unknown').replace(/\s+\[.*$/,''))||'Unknown';
 return t[0].toUpperCase()+t.slice(1);
}
const rowName=p=>safe(p.profileId?.replace(/^[^:]+:/,'')||p.label||p.instanceId||p.service||p.provider);
const byTitle=(a,b)=>a.title.localeCompare(b.title,'en',{sensitivity:'base'});
// Model providers follow the selected agent's primary, then fallbacks, then
// alphabetic; profiles follow explicit/auth order (see adapters/selection.mjs).
// Services and other inventories stay alphabetic.
function groupsOf(rows,ctx={}){
 const map=new Map();
 for(const p of rows){const k=keyOf(p);const g=map.get(k)||{key:k,title:titleOf(p),provider:p.provider,rows:[]};g.rows.push(p);map.set(k,g);}
 const groups=[...map.values()];
 if(!ctx.ordered){for(const g of groups)g.rows.sort((a,b)=>rowName(a).localeCompare(rowName(b)));return groups.sort(byTitle);}
 const rank=providerRank(ctx.selection,ctx.agent),cmp=profileComparator(ctx.selection,ctx.agent,rowName);
 for(const g of groups)g.rows.sort(cmp);
 return groups.sort((a,b)=>rank(a.provider)-rank(b.provider)||byTitle(a,b));
}

// --- row text
function statusText(p){
 if(rateLimited(p))return '⏳ Rate-limited';
 if(planLimited(p))return '⚪ Paid plan needed';
 if(loginNeeded(p))return '🔑 Login needed';
 return '⚠️ Check failed';
}
const windowText=w=>`${safe(w.label==='week'?'wk':w.label)} ${meter(w.leftPercent)}${finite(w.leftPercent)&&Number(w.leftPercent)<=10?' ⚠️':''}`;
function billingParts(p){
 const parts=[],billing=p.billing||[],budgetUnits=new Set(billing.filter(b=>b.type==='budget').map(b=>b.unit));
 for(const b of billing){
  if(b.type==='budget'){
   if(finite(b.used)&&finite(b.limit)&&Number(b.limit)>0){const left=Math.max(0,b.limit-b.used);parts.push(`${bar(left/b.limit*100)} ${fmt(left)}/${fmt(b.limit)} ${safe(b.unit)} left`);}
   else parts.push(`${safe(b.used)} / ${safe(b.limit)} ${safe(b.unit)} used`);
  } else if(b.type==='balance'&&finite(b.amount)){
   if(budgetUnits.has(b.unit))continue; // "remaining" duplicates the budget meter
   parts.push(b.unit==='USD'?`${usd(b.amount)} balance`:`${fmt(b.amount)} ${safe(b.unit)}${b.label?` ${safe(b.label)}`:''}`);
  }
 }
 if((p.provider==='github'||p.service==='github')&&parts.length)parts.push('rate limit, not billing');
 return parts;
}
// Purchased OpenRouter credit is money, not a renewable quota: dollars only,
// plus a warning when the per-key monthly limit is nearly spent.
function openrouterText(p){
 const balance=p.openrouter?.credits?.balance;
 let text=finite(balance)?`$${Number(balance).toFixed(2)} balance`:'⚪ Balance unavailable';
 const key=(p.windows||[]).find(w=>w.label==='key-limit');
 if(key&&finite(key.leftPercent)&&Number(key.leftPercent)<=10)
  text+=` · ⚠️ key ${finite(key.remaining)?`$${Number(key.remaining).toFixed(2)}`:`${Math.round(key.leftPercent)}%`} left`;
 return text;
}
export function metric(p){
 if(p.error)return statusText(p);
 if(p.provider==='openrouter')return openrouterText(p);
 if(subscriptionOf(p))return grokSummary(p,windowText);
 const w=(p.windows||[]).map(windowText);
 if(w.length)return w.join(' · ');
 const b=billingParts(p);
 if(b.length)return b.join(' · ');
 if(p.serviceScoped&&p.status==='dashboard')return '⚪ Dashboard only';
 return '⚪ No meter';
}
function rowText(p,view){
 if(view==='attention')return `${statusText(p)} · ${clip(safe(p.error||p.summary||'Billing access unavailable'),70)}`;
 if(view==='unmetered'&&p.error)return statusText(p);
 return metric(p);
}
function groupLines(g,view){
 if(g.key==='local')return [`Local runtimes · ${g.rows.length} profile${g.rows.length===1?'':'s'}, no hosted meter`];
 if(g.rows.length===1)return [`${g.title} · ${rowText(g.rows[0],view)}`];
 return [`▸ ${g.title}`,...g.rows.map(p=>`${rowName(p)} · ${rowText(p,view)}`)];
}

const timeText=v=>{const t=shortDate(v);return t==='unknown'?'time unavailable':t;};
const button=(text,payload)=>({text,callback_data:`tidepools:${payload}`});
function counts(all){
 const c={services:0,attention:0,unmetered:0};
 for(const p of all)c[classify(p)]=(c[classify(p)]||0)+1;
 return c;
}
function tabs(all,view,button){
 const c=counts(all),tab=(v,label)=>button(`${v===view?'• ':''}${label}`,v);
 return [[tab('models','🤖 Models'),tab('services',`🧰 Services (${c.services})`)],
  [tab('attention',`⚠️ Attention (${c.attention})`),tab('unmetered',`⚪ Unmetered (${c.unmetered})`)]];
}
// Callback edits carry no agent: a non-default selected agent rides along as ~<index>.
function agentContext(snapshot,agent){
 const sel=snapshot?.selection,ids=sel?.agentIds||[];
 const id=ids.includes(agent)?agent:sel?.defaultAgent||null,index=ids.indexOf(id);
 const suffix=id&&id!==sel?.defaultAgent&&index>=0&&index<100?`~${index}`:'';
 return {selection:sel,agent:id,button:(text,payload)=>button(text,`${payload}${suffix}`)};
}
function paginate(groups,budget){
 const pages=[[]];let used=0;
 for(const g of groups){
  const cost=g.lines.length+(g.lines.length>1?1:0);
  if(used+cost>budget&&pages.at(-1).length){pages.push([]);used=0;}
  pages.at(-1).push(g);used+=cost;
 }
 return pages;
}
function bodyLines(groups){
 const out=[];let prevMulti=false;
 for(const g of groups){const multi=g.lines.length>1;if(multi||prevMulti||!out.length)out.push('');out.push(...g.lines);prevMulti=multi;}
 return out;
}

export function renderView(snapshot,view='models',page=0,{menu=null,agent=null}={}){
 if(!views.includes(view))view='models';
 const ctx=agentContext(snapshot,agent),btn=ctx.button;
 const all=snapshot?.providers||[];
 let rows=all.filter(p=>inView(p,view));
 // Models stays complete; profiles without any meter collapse to one closing line.
 const meterless=view==='models'?rows.filter(p=>!p.error&&!hasMeter(p)):[];
 rows=rows.filter(p=>!meterless.includes(p));
 const groups=groupsOf(rows,{...ctx,ordered:view==='models'}).map(g=>({...g,lines:groupLines(g,view)}));
 const pages=paginate(groups,PAGE_LINES[view]);
 page=Math.min(Math.max(0,Number(page)||0),pages.length-1);
 const shown=pages[page],body=bodyLines(shown);
 if(meterless.length)body.push('',`⚪ No meter: ${[...new Set(groupsOf(meterless,{...ctx,ordered:true}).map(g=>g.title))].join(', ')}`);
 const total=view==='unmetered'?all.filter(p=>inView(p,view)).length:rows.length+meterless.length;
 const attention=counts(all).attention;
 const what={models:`${total} profile${total===1?'':'s'} · ⚠️ ${attention} need attention`,services:`${total} measured`,attention:`${total} need attention (login, key or billing access)`,unmetered:`${total} without a usable meter (not errors)`}[view];
 const legend=body.some(l=>/[▰▱]/.test(l))?' · bars = remaining':'';
 const lines=[`🌊 Tide Pools ${VERSION} · ${titles[view]}`,`${what}${legend}${pages.length>1?` · page ${page+1}/${pages.length}`:''}`];
 if(!all.length)lines.push('','No provider usage data found (credentials/scope may be missing).');
 else if(!rows.length&&!meterless.length)lines.push('','Nothing in this view.');
 else lines.push(...body);
 const warnings=(snapshot?.adapterResults||[]).flatMap(r=>r.warnings||[]);
 if(warnings.length)lines.push('',`⚠️ Partial discovery: ${clip(warnings.map(safe).join('; '),300)}`);
 const pager=pages.length>1?[[...(page>0?[btn('◀ Back',`${view}:${page-1}`)]:[]),...(page+1<pages.length?[btn('Next ▶',`${view}:${page+1}`)]:[])]]:[];
 const buttons=[];
 if(view==='models'){
  lines.push('',`Checked ${timeText(snapshot?.generatedAt)} · /tidepools all`);
  if(menu==='details'){
   // Provider picker: every model provider (including no-meter ones) in display order.
   const picks=groupsOf(all.filter(p=>inView(p,'models')),{...ctx,ordered:true}).slice(0,24).map(g=>btn(clip(g.title,18),`d:${g.key}:models:${page}`));
   for(let i=0;i<picks.length;i+=3)buttons.push(picks.slice(i,i+3));
   buttons.push([btn('◀ Back',`models:${page}`)]);
  } else if(menu==='more'){
   const c=counts(all);
   buttons.push([btn(`🧰 Services (${c.services})`,'services')],[btn(`⚠️ Needs attention (${c.attention})`,'attention')],
    [btn(`⚪ Unmetered (${c.unmetered})`,'unmetered')],[btn('◀ Back',`models:${page}`)]);
  } else {
   buttons.push(...pager,[btn('🔎 Details',`models:${page}:details`),btn('☰ More',`models:${page}:more`),btn('🔄 Refresh',`refresh-models:${page}`)]);
  }
  return {text:lines.join('\n'),buttons};
 }
 lines.push('',`Checked ${timeText(snapshot?.generatedAt)} · tap 🔎 for details · /tidepools all`);
 const drill=shown.slice(0,9).map(g=>btn(`🔎 ${clip(g.title,16)}`,`d:${g.key}:${view}:${page}`));
 for(let i=0;i<drill.length;i+=3)buttons.push(drill.slice(i,i+3));
 buttons.push(...pager);
 const nav=tabs(all,view,btn);nav[1].push(btn('🔄 Refresh',`refresh-${view}:${page}`));
 buttons.push(...nav);
 return {text:lines.join('\n'),buttons};
}

function relative(value){
 const ms=new Date(value).getTime()-Date.now();
 if(!Number.isFinite(ms))return null;
 if(ms<=0)return 'now';
 const m=Math.round(ms/60000),d=Math.floor(m/1440),h=Math.floor(m%1440/60);
 return d?`in ${d}d ${h}h`:h?`in ${h}h ${m%60}m`:`in ${m}m`;
}
function dashboardUrl(p){
 try{const u=new URL(p.dashboard);return ['http:','https:'].includes(u.protocol)?u.href:null;}catch{return null;}
}
function detailLines(p){
 const out=[];
 if(p.error)out.push(`${statusText(p)}: ${clip(safe(p.error),200)}`);
 const grok=!!subscriptionOf(p);
 if(grok)out.push(...grokFacts(p));
 if(p.provider==='openrouter'&&finite(p.openrouter?.credits?.balance))out.push(`Balance: $${Number(p.openrouter.credits.balance).toFixed(2)}`);
 for(const w of p.windows||[]){
  if(p.provider==='openrouter'&&w.label==='credits')continue;
  if(p.provider==='openrouter'&&w.label==='key-limit'&&finite(w.remaining)&&finite(w.limit)){
   out.push(`Key limit: $${Number(w.remaining).toFixed(2)} of $${Number(w.limit).toFixed(2)} left${w.resetPolicy?` (${safe(w.resetPolicy)})`:''}`);continue;
  }
  const r=w.resetAt?relative(w.resetAt):null;
  out.push(`${windowText(w)}${r?` · resets ${r}`:''}`);
 }
 if(!grok)out.push(...billingParts(p));
 if(p.summary&&!grok&&!p.error)out.push(clip(safe(p.summary),160));
 if(!out.length)out.push(metric(p));
 const url=dashboardUrl(p);if(url)out.push(`Dashboard: ${url}`);
 return out;
}
export function renderDetail(snapshot,key,back='models',page=0,{agent=null}={}){
 const all=snapshot?.providers||[],ctx=agentContext(snapshot,agent),btn=ctx.button;
 const rows=all.filter(p=>keyOf(p)===key);
 const modelRows=rows.length&&rows.every(p=>!p.serviceScoped&&!local(p));
 rows.sort(modelRows?profileComparator(ctx.selection,ctx.agent,rowName):(a,b)=>rowName(a).localeCompare(rowName(b)));
 const lines=[`🌊 Tide Pools ${VERSION} · ${rows.length?titleOf(rows[0]):safe(key)}`,`${rows.length} entr${rows.length===1?'y':'ies'}`];
 if(!rows.length)lines.push('','No entries for this service in the latest check.');
 for(const p of rows)lines.push('',`▸ ${rowName(p)}`,...detailLines(p));
 lines.push('',`Checked ${timeText(snapshot?.generatedAt)}`);
 let text=lines.join('\n');
 if(text.length>3500)text=`${text.slice(0,3400)}\n…\nMore: /tidepools ${key}`;
 return {text,buttons:[[btn('◀ Back',`${back}:${page}`),btn('🔄 Refresh',`refresh-d:${key}:${back}:${page}`)]]};
}

const V='(models|services|attention|unmetered)';
const CALLBACK=new RegExp(`^(refresh-)?(?:${V}(?::(\\d{1,3}))?(?::(details|more))?|d:([a-z0-9-]{1,24}):${V}:(\\d{1,3}))(?:~(\\d{1,2}))?$`);
const notModified=e=>/message is not modified|MESSAGE_NOT_MODIFIED/i.test(String(e?.description||e?.message||e));
export function interactiveHandler(collect=collectUsageSnapshot){return async ctx=>{
 if(!ctx.auth?.isAuthorizedSender)return {handled:true};
 const payload=ctx.callback?.payload||'',m=CALLBACK.exec(payload);
 if(!m)return {handled:true};
 const [,refresh,view,page,menu,key,back,backPage,agentIndex]=m;
 let result;
 try{
  const snapshot=await collect({bypassCache:!!refresh,includeEnrichment:false,includeVenice:true});
  const agent=agentIndex!=null?snapshot?.selection?.agentIds?.[Number(agentIndex)]??null:null;
  result=key?renderDetail(snapshot,key,back,Number(backPage),{agent}):renderView(snapshot,view,Number(page||0),{menu:view==='models'?menu||null:null,agent});
 }catch{
  const current=view||back;
  result={text:'🌊 Tide Pools could not refresh. Tap Retry, or run /tidepools.',
   buttons:[[button('🔄 Retry',payload.startsWith('refresh-')?payload:`refresh-${payload}`)],
    views.map(v=>button(`${v===current?'• ':''}${titles[v]}`,`${v}${agentIndex!=null?`~${agentIndex}`:''}`))]};
 }
 // Re-tapping the visible view with cached data yields identical content; Telegram
 // rejects that edit, and it must not replace a good dashboard with an error.
 try{await ctx.respond.editMessage(result);}catch(e){if(!notModified(e))throw e;}
 return {handled:true};
};}
