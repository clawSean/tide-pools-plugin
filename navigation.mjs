import {collectUsageSnapshot} from './usage-core.mjs';
const safe=x=>String(x??'').replace(/[<>*_`\[\]\r\n]/g,' ');
const local=p=>/^(local-|mlx|ollama|nadirclaw)/.test(p.provider);
export const views=['models','services','attention','unmetered'];
export function meter(value){
 if(value==null||!Number.isFinite(Number(value)))return 'unknown';
 const n=Math.max(0,Math.min(100,Number(value)));
 const filled=n===0?0:n===100?5:Math.max(1,Math.min(4,Math.round(n/20)));
 return `${'▰'.repeat(filled)}${'▱'.repeat(5-filled)} ${Math.round(n)}%`;
}
function metric(p,compact=false){
 if(p.error)return compact?(/expir|reauth|login/i.test(p.error)?'⚪ Login needed':'⚪ Check failed'):`⚪ ${safe(p.error)}`;
 // Purchased credit is money, not a renewable subscription quota.
 if(compact&&p.provider==='openrouter'){
  const balance=p.openrouter?.credits?.balance;
  return balance!=null&&Number.isFinite(Number(balance))?`$${Number(balance).toFixed(2)} balance`:'⚪ Balance unavailable';
 }
 if(compact&&['xai','x-ai'].includes(p.provider)&&!p.windows?.length)
  return 'Subscription · usage not reported';
 const windows=(p.windows||[]).map(w=>`${safe(w.label==='week'?'wk':w.label)} ${meter(w.leftPercent)}${w.leftPercent!=null&&w.leftPercent<=10?' ⚠️':''}`);
 // Main view prioritizes limits, not opaque subscription credit counters.
 if(compact&&windows.length)return windows.join(' · ');
 for(const b of p.billing||[])windows.push(b.type==='balance'?`${b.unit==='USD'?'$':''}${Number(b.amount).toLocaleString('en-US',{maximumFractionDigits:2})} ${b.unit==='USD'?'balance':safe(b.unit)}`:`${safe(b.used)} / ${safe(b.limit)} ${safe(b.unit)} used`);
 if(p.openrouter?.credits?.balance!=null)windows.push(`$${Number(p.openrouter.credits.balance).toFixed(2)} account credit`);
 return windows.join(' · ')||(compact?'⚪ Not metered':`⚪ ${safe(p.summary||'No account meter available')}`);
}
export function renderView(snapshot,view='models',page=0){
 const all=snapshot.providers||[];
 const attention=p=>p.error||(p.serviceScoped&&!['measured','dashboard'].includes(p.status));
 let rows=all.filter(p=> view==='models'?!p.serviceScoped&&!local(p):view==='services'?p.serviceScoped:view==='attention'?attention(p):local(p)||(!p.windows?.length&&!p.billing?.length&&!p.openrouter&&!attention(p)));
 rows=rows.slice().sort((a,b)=>String(a.provider).localeCompare(String(b.provider)));
 // Models stay complete by default; service inventory is paginated.
 const size=view==='models'?30:6, pages=Math.max(1,Math.ceil(rows.length/size));
 page=Math.min(Math.max(0,page),pages-1);
 const lines=[`🌊 Tide Pools 2.4.2 · ${view[0].toUpperCase()+view.slice(1)}`,`${rows.length} ${view==='models'?'profiles':'entries'} · bars = remaining${pages>1?` · page ${page+1}/${pages}`:''}`];
 let previous;
 for(const p of rows.slice(page*size,(page+1)*size)){
 if(p.provider!==previous){lines.push(`\n**${safe(String(p.displayName||p.provider).replace(/\s+\[.*$/,''))}**`);previous=p.provider;}
 const name=p.profileId?.replace(/^[^:]+:/,'')||p.label||p.instanceId||p.service||p.provider;
 lines.push(view==='models'?`${safe(name)} · ${metric(p,true)}`:`${safe(name)} · ${metric(p)}`);
 }
 if(!rows.length)lines.push('No entries in this view.');
 const warnings=(snapshot.adapterResults||[]).flatMap(r=>r.warnings||[]);if(warnings.length)lines.push(`⚠️ Partial discovery: ${warnings.map(safe).join('; ')}`);
 lines.push(`Checked ${safe(snapshot.generatedAt)}\nDetails: /tidepools <service> · /tidepools all`);
 const button=(text,payload)=>({text,callback_data:`tidepools:${payload}`});
 const buttons=[[button('🤖 Models','models'),button('🧰 Services','services')],[button(`⚠️ Attention (${all.filter(attention).length})`,'attention'),button('⚪ Unmetered','unmetered'),button('🔄 Refresh',`refresh-${view}`)]];
 if(pages>1)buttons.push([...(page>0?[button('◀ Back',`${view}:${page-1}`)]:[]),...(page+1<pages?[button('Next ▶',`${view}:${page+1}`)]:[])]);
 return {text:lines.join('\n'),buttons};
}
export function interactiveHandler(collect=collectUsageSnapshot){return async ctx=>{
 if(!ctx.auth?.isAuthorizedSender)return {handled:true};
 const match=/^(refresh-)?(models|services|attention|unmetered)(?::(\d{1,4}))?$/.exec(ctx.callback?.payload||'');
 if(!match)return {handled:true};
 try{const snapshot=await collect({bypassCache:!!match[1],includeEnrichment:false,includeVenice:true});await ctx.respond.editMessage(renderView(snapshot,match[2],Number(match[3]||0)));}
 catch{await ctx.respond.editMessage({text:'Tide Pools could not refresh. Run /tidepools to retry.'});}
 return {handled:true};
};}
