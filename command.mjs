import {renderView, interactiveHandler, views} from './navigation.mjs';
import {VERSION} from './version.mjs';
import { collectUsageSnapshot, formatUsageReport } from './usage-core.mjs';
export function parseQuotaArgs(raw) {
  const args=String(raw||'');
  const value=name=>args.match(new RegExp(`--${name}\\s+(\\S+)`,'i'))?.[1];
  return { bypassCache: /(?:^|\s)--no-cache(?:\s|$)/i.test(args),
    includeVenice: !/(?:^|\s)--no-venice(?:\s|$)/i.test(args),
    includeEnrichment: false,
    cacheTtlMs: value('cache-ttl-ms') && /^\d+$/.test(value('cache-ttl-ms')) ? Number(value('cache-ttl-ms')) : undefined,
    anthropicSource: /^(auto|api|subscription)$/i.test(value('anthropic-source')||'') ? value('anthropic-source').toLowerCase() : 'auto',
    filter: args.replace(/--(?:cache-ttl-ms|lookback-hours|anthropic-source)\s+\S+/gi,'').split(/\s+/).filter(x=>x&&!x.startsWith('--')&&x!=='json'&&x!=='all').join(' ').toLowerCase(),
    full: /(?:^|\s)(?:all|--all|--json|json)(?:\s|$)/i.test(args),
    json: /(?:^|\s)(?:json|--json)(?:\s|$)/i.test(args) };
}
export function createHandler({collect=collectUsageSnapshot,format=formatUsageReport,theme='tide'}={}) {
  return async ctx=>{
    try {
      const opts=parseQuotaArgs(ctx?.args);
      const snapshot=await collect(opts);
      if(theme!=='plain'&&!opts.full&&(!opts.filter||views.includes(opts.filter))){
        const result=renderView(snapshot,opts.filter||'models',0,{agent:ctx?.agentId||null});
        return {text:result.text,...(ctx?.channel==='telegram'?{channelData:{telegram:{buttons:result.buttons}}}:{})};
      }
      const selected=opts.filter?{...snapshot,providers:snapshot.providers.filter(p=>[p.provider,p.displayName,p.label,p.profileId].join(' ').toLowerCase().includes(opts.filter))}:snapshot;
      if(opts.filter&&!selected.providers.length) return {text:'No matching service or profile in the discovered inventory. Use /tidepools all.'};
      return {text:opts.json?JSON.stringify(selected,null,2):await format(selected,{theme,includeEnrichment:false,compact:!opts.full&&!opts.filter,rich:theme !== 'plain' && ctx?.channel === 'telegram' && (ctx?.config?.channels?.telegram?.accounts?.[ctx.accountId]?.richMessages ?? ctx?.config?.channels?.telegram?.richMessages) === true})};
    } catch {return {text:'🌊 Tide Pools: discovery failed. No healthy/quota claim can be made; check the service inventory and SDK availability.'};}
  };
}
export default function register(api) {
  for(const [name,theme] of [['tidepools','tide'],['quota_all','plain']]) api.registerCommand({
    name,description:'All local provider profiles and metered services: quotas, balances, access gaps. --json / --no-cache',
    nativeProgressMessages:{default:'Checking the pools… 🌊'},acceptsArgs:true,requireAuth:true,
    handler:createHandler({theme}),
  });
  api.registerInteractiveHandler?.({channel:'telegram',namespace:'tidepools',handler:interactiveHandler()});
  api.logger?.info?.(`[tide-pools] v${VERSION} — direct async collector, metered service inventory`);
}
