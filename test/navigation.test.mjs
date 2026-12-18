import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {renderView,renderDetail,interactiveHandler,meter,classify} from '../navigation.mjs';
import {VERSION} from '../version.mjs';
import {parseGrok} from '../adapters/profile-usage.mjs';
const snapshot={generatedAt:'2026-12-18T23:00:00Z',providers:[{provider:'anthropic',profileId:'anthropic:work',windows:[{label:'5h',leftPercent:0},{label:'week',leftPercent:80}]},{provider:'openai',error:'Login expired'},{provider:'fal',serviceScoped:true,status:'measured',billing:[{type:'balance',amount:8,unit:'USD'}]}]};
const tabRow=r=>r.buttons.find(row=>row.some(b=>b.callback_data==='tidepools:models'));
const all=r=>r.buttons.flat().map(b=>b.callback_data);
const svc=(service,label,status='measured',extra={})=>({provider:service,service,displayName:service,label,serviceScoped:true,status,...extra});

test('default includes all hosted model profiles and both limits, not services',()=>{const r=renderView(snapshot);assert.match(r.text,/0%/);assert.match(r.text,/80%/);assert.match(r.text,/Login needed/);assert.ok(!r.text.includes('$8'));assert.deepEqual(r.buttons.map(row=>row.map(b=>b.text)),[['🔎 Details','☰ More','🔄 Refresh']]);assert.match(r.text,/⚠️ 1 need attention/);});
test('version is single-sourced across package, manifest and header',()=>{
 for(const f of ['../package.json','../openclaw.plugin.json'])assert.equal(JSON.parse(fs.readFileSync(new URL(f,import.meta.url))).version,VERSION);
 assert.match(renderView(snapshot).text,new RegExp(`Tide Pools ${VERSION.replaceAll('.','\\.')} · Models`));
});
test('plain-text views: no markdown markers survive into callback edits; short UTC time',()=>{
 for(const v of ['models','services','attention','unmetered']){const t=renderView(snapshot,v).text;assert.doesNotMatch(t,/\*\*|__|`/);}
 assert.match(renderView(snapshot).text,/Checked Dec 18, 23:00 UTC/);
 assert.doesNotMatch(renderView(snapshot).text,/2026-12-18T/);
});
test('single-account services fit one line each; multi-key services keep a header',()=>{
 const providers=[...Array.from({length:14},(_,i)=>svc(`svc${String(i).padStart(2,'0')}`,'key',  'measured',{billing:[{type:'balance',amount:i,unit:'USD'}]})),
  svc('serpapi','flight key','measured',{displayName:'SerpApi',billing:[{type:'budget',used:215,limit:250,unit:'searches'},{type:'balance',amount:35,unit:'searches',label:'remaining'}]}),
  svc('serpapi','sean key','measured',{displayName:'SerpApi',billing:[{type:'budget',used:0,limit:250,unit:'searches'}]})];
 const r=renderView({providers},'services');
 assert.doesNotMatch(r.text,/page/);
 assert.match(r.text,/Svc00 · \$0 balance/);
 assert.match(r.text,/▸ SerpApi\nflight key · ▰▱▱▱▱ 35\/250 searches left\nsean key · ▰▰▰▰▰ 250\/250 searches left/);
 assert.doesNotMatch(r.text,/35 searches remaining/);
 assert.match(r.text,/bars = remaining/);
});
test('service pagination is line-budgeted and refresh keeps the current page',()=>{
 const providers=Array.from({length:30},(_,i)=>svc('fal',`key-${String(i).padStart(2,'0')}`,'measured',{billing:[{type:'balance',amount:1,unit:'USD'}]}))
  .concat(Array.from({length:30},(_,i)=>svc(`s${String(i).padStart(2,'0')}`,'k','measured',{billing:[{type:'balance',amount:1,unit:'USD'}]})));
 const r=renderView({providers},'services',1);
 assert.match(r.text,/page 2\/\d/);assert.ok(r.text.split('\n').length<32);
 const pager=r.buttons.find(row=>row.some(b=>/Back|Next/.test(b.text)));assert.equal(pager.length,2);
 assert.ok(all(r).includes('tidepools:refresh-services:1'));
 assert.deepEqual(renderView({providers},'services',99).text.match(/page (\d+)\/(\d+)/).slice(1,2),renderView({providers},'services',99).text.match(/page \d+\/(\d+)/).slice(1));
});
test('each entry lands in exactly one of services/attention/unmetered',()=>{
 const providers=[svc('fal','k','measured',{billing:[{type:'balance',amount:1,unit:'USD'}]}),svc('brave','k','dashboard'),svc('exa','k','needs-access',{error:'HTTP 401 — Team key required'}),
  svc('coingecko','k','unavailable',{error:'HTTP 400 — Usage endpoint requires a paid Pro API plan'}),svc('slow','k','rate-limited',{error:'HTTP 429 — rate limited'}),
  {provider:'local-mlx',profileId:'local-mlx:a'},{provider:'local-x',profileId:'local-x:b'},{provider:'nvidia',profileId:'nvidia:default'}];
 assert.deepEqual(providers.map(classify),['services','unmetered','attention','unmetered','unmetered','unmetered','unmetered','unmetered']);
 const s=renderView({providers},'services').text;assert.doesNotMatch(s,/Brave|Exa/);
 const u=renderView({providers},'unmetered').text;
 assert.match(u,/Brave · ⚪ Dashboard only/);assert.match(u,/Coingecko · ⚪ Paid plan needed/);assert.match(u,/Slow · ⏳ Rate-limited/);
 assert.match(u,/Local runtimes · 2 profiles, no hosted meter/);assert.doesNotMatch(u,/bars =/);
 const a=renderView({providers},'attention');assert.match(a.text,/Exa · ⚠️ Check failed · HTTP 401 — Team key required/);assert.doesNotMatch(a.text,/Coingecko|Slow/);
 const fix=a.buttons.flat().find(b=>b.callback_data==='tidepools:attention');assert.match(fix.text,/^• ⚠️ Attention \(1\)/);
});
test('models: unmetered profiles collapse to one line, groups sort by display name, failure icons differ',()=>{
 const providers=[{provider:'xai',displayName:'Grok',profileId:'xai:me',windows:[{label:'week',leftPercent:98}]},{provider:'arcee',profileId:'arcee:default'},{provider:'nvidia',profileId:'nvidia:default'},
  {provider:'anthropic',displayName:'Claude',profileId:'anthropic:a',windows:[{label:'5h',leftPercent:50}]},{provider:'openai',displayName:'OpenAI',profileId:'openai:x',error:'Saved access token expired'},{provider:'openai',displayName:'OpenAI',profileId:'openai:y',error:'Provider usage request failed or timed out'}];
 const t=renderView({providers}).text;
 assert.match(t,/⚪ No meter: Arcee, Nvidia/);assert.match(renderView({providers:[providers[2],providers[1]]}).text,/No meter: Arcee, Nvidia/);
 assert.ok(t.indexOf('Claude')<t.indexOf('Grok')&&t.indexOf('Grok')<t.indexOf('OpenAI'));
 assert.match(t,/x · 🔑 Login needed/);assert.match(t,/y · ⚠️ Check failed/);
 assert.match(t,/6 profiles/);assert.match(renderView({providers:providers.slice(0,1)}).text,/1 profile ·/);
});
test('OpenRouter defaults to dollars and warns on a nearly spent key limit',()=>{
 const providers=[{provider:'openrouter',windows:[{label:'credits',leftPercent:30},{label:'key-limit',leftPercent:82,remaining:4.1,limit:5}],openrouter:{credits:{balance:6.07}}}];
 const r=renderView({providers}).text;assert.match(r,/\$6\.07 balance/);assert.doesNotMatch(r,/30%|82%|▰|key/);
 assert.match(renderView({providers},'attention').text,/0 need attention/);
 providers[0].windows[1]={label:'key-limit',leftPercent:5,remaining:0.25,limit:5};assert.match(renderView({providers}).text,/\$6\.07 balance · ⚠️ key \$0\.25 left/);
 providers[0].openrouter.credits.balance=0;assert.match(renderView({providers}).text,/\$0\.00 balance/);
 const d=renderDetail({providers},'openrouter').text;assert.match(d,/Key limit: \$0\.25 of \$5\.00 left/);assert.doesNotMatch(d,/30%/);
 delete providers[0].openrouter;assert.match(renderView({providers}).text,/Balance unavailable/);
});
test('Grok: subscription recognized without quota; $0 is prepaid, tier never invented',()=>{
 const raw={config:{currentPeriod:{type:'USAGE_PERIOD_TYPE_WEEKLY',end:'2026-12-21T00:00:00Z'},prepaidBalance:{val:'0'}}};
 const parsed=parseGrok(raw);
 assert.equal(parsed.plan,null);assert.deepEqual(parsed.subscription,{context:'grok-cli-oauth',tier:null,tierVerified:false});
 assert.deepEqual(parsed.quota,{reported:false,period:'week',resetAt:'2026-12-21T00:00:00Z'});
 const p={provider:'xai',displayName:'Grok',profileId:'xai:me',...parsed};
 const t=renderView({providers:[p]}).text;
 assert.match(t,/Grok · Subscription · \$0 prepaid/);assert.doesNotMatch(t,/SuperGrok|0%|usage not reported/);
 assert.equal(classify(p),'models');
 const d=renderDetail({providers:[p]},'xai').text;
 for(const re of [/Auth: Grok CLI subscription/,/Tier: not reported/,/Quota: not reported \(weekly period ends Dec 21, 00:00 UTC\)/,/Prepaid: \$0/])assert.match(d,re);
 assert.equal(parseGrok({...raw,subscription_tier:'SuperGrok Heavy'}).subscription.tierVerified,true);
 assert.match(renderView({providers:[{...p,...parseGrok({...raw,subscription_tier:'SuperGrok'})}]}).text,/Subscription \(SuperGrok\) · \$0 prepaid/);
 assert.match(renderView({providers:[{...p,windows:[{label:'week',leftPercent:98}]}]}).text,/wk ▰▰▰▰▱ 98% · \$0 prepaid/);
 // Legacy cached rows (no subscription field) still read as subscription context.
 assert.match(renderView({providers:[{provider:'xai',windows:[],billing:[{type:'balance',amount:0,unit:'USD'}]}]}).text,/Subscription · \$0 prepaid/);
 // An xAI API-key row without the CLI probe is not presented as a subscription.
 assert.doesNotMatch(renderView({providers:[{provider:'xai',profileId:'xai:api',summary:'No account-scoped quota probe'}]}).text,/Subscription/);
});
test('compact bars distinguish zero, small balances and unknown; default omits verbose errors',()=>{assert.equal(meter(0),'▱▱▱▱▱ 0%');assert.equal(meter(1),'▰▱▱▱▱ 1%');assert.equal(meter(100),'▰▰▰▰▰ 100%');assert.equal(meter(null),'unknown');const r=renderView(snapshot);assert.ok(!r.text.includes('Login expired'));assert.ok(r.text.split('\n').length<15);});

test('callbacks authorize before collection and edit in place; refresh bypasses cache',async()=>{let calls=0,result,opts;const handler=interactiveHandler(async o=>{calls++;opts=o;return snapshot;});const ctx={callback:{payload:'refresh-services'},respond:{editMessage:async r=>result=r}};await handler(ctx);assert.equal(calls,0);await handler({...ctx,auth:{isAuthorizedSender:true}});assert.equal(calls,1);assert.equal(opts.bypassCache,true);assert.match(result.text,/\$8/);await handler({...ctx,auth:{isAuthorizedSender:true},callback:{payload:'invalid'}});assert.equal(calls,1);});
test('drill-down buttons open a detail edit with Back to the same view/page',async()=>{
 const providers=Array.from({length:30},(_,i)=>svc(`s${String(i).padStart(2,'0')}`,'k','measured',{billing:[{type:'balance',amount:1,unit:'USD'}],dashboard:'https://example.com/billing'}));
 const r=renderView({providers},'services',1);
 const drill=all(r).filter(x=>x.startsWith('tidepools:d:'));assert.ok(drill.length>0&&drill.length<=9);
 for(const b of r.buttons.flat())assert.ok(Buffer.byteLength(b.callback_data)<=64);
 let result;const handler=interactiveHandler(async()=>({providers,generatedAt:'2026-12-18T23:00:00Z'}));
 await handler({auth:{isAuthorizedSender:true},callback:{payload:drill[0].replace('tidepools:','')},respond:{editMessage:async x=>result=x}});
 assert.match(result.text,/Dashboard: https:\/\/example\.com\/billing/);
 assert.deepEqual(result.buttons[0].map(b=>b.callback_data),['tidepools:services:1',`tidepools:refresh-${drill[0].replace('tidepools:','')}`]);
 let calls=0;const h2=interactiveHandler(async()=>{calls++;return {providers};});
 for(const bad of ['d:../x:services:0','d:UPPER:services:0',`d:${'a'.repeat(25)}:services:0`,'d:fal:bogus:0'])await h2({auth:{isAuthorizedSender:true},callback:{payload:bad},respond:{editMessage:async()=>{}}});
 assert.equal(calls,0);
 await h2({callback:{payload:'d:fal:services:0'},respond:{editMessage:async()=>{}}});assert.equal(calls,0);
 assert.match(renderDetail({providers},'missing','models',0).text,/No entries/);
});
test('unchanged re-tap is not an error; real failure keeps navigation and a retry',async()=>{
 const edits=[];const notModified=Object.assign(new Error('Call to editMessageText failed! (400: Bad Request: message is not modified)'),{});
 const h=interactiveHandler(async()=>snapshot);
 await h({auth:{isAuthorizedSender:true},callback:{payload:'models'},respond:{editMessage:async x=>{edits.push(x);throw notModified;}}});
 assert.equal(edits.length,1);
 await assert.rejects(h({auth:{isAuthorizedSender:true},callback:{payload:'models'},respond:{editMessage:async()=>{throw new Error('400: Bad Request: chat not found');}}}));
 let failed;const bad=interactiveHandler(async()=>{throw new Error('boom');});
 await bad({auth:{isAuthorizedSender:true},callback:{payload:'services:2'},respond:{editMessage:async x=>failed=x}});
 assert.match(failed.text,/could not refresh/);
 assert.equal(failed.buttons[0][0].callback_data,'tidepools:refresh-services:2');
 assert.ok(failed.buttons.flat().some(b=>b.callback_data==='tidepools:models'));
});
