import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderView,interactiveHandler} from '../navigation.mjs';
import {extractSelection,profileComparator,providerRank,canonicalProfileId,refProvider} from '../adapters/selection.mjs';
import {discover} from '../adapters/native-profiles.mjs';

const texts=r=>r.buttons.map(row=>row.map(b=>b.text));
const datas=r=>r.buttons.flat().map(b=>b.callback_data);
const config={
 auth:{order:{anthropic:['anthropic:qa','anthropic:home'],'openai-codex':['openai-codex:work']}},
 agents:{defaults:{model:{primary:'opus',fallbacks:['openrouter/anthropic/claude-sonnet-5','x-ai/grok-4.7','openai-codex/gpt-6']},models:{'anthropic/claude-opus-5-5':{alias:'opus'}}},
  list:[{id:'main'},{id:'helper',model:'openai/gpt-6.2-sol'}]},
};
const scopes=[{agent:'main',store:{profiles:{},order:{anthropic:['anthropic:personal']},lastGood:{openai:'openai:spare',xai:'xai:b'}}},
 {agent:'helper',store:{profiles:{},order:{},lastGood:{anthropic:'anthropic:zeta'}}}];
const selection=extractSelection({config,scopes,defaultAgent:'main'});
const P=(provider,id,extra={})=>({provider,profileId:`${provider}:${id}`,instanceId:`profile:${provider}:${id}:${extra.digest||'0'}`,displayName:{anthropic:'Claude',openai:'OpenAI',xai:'Grok',openrouter:'OpenRouter',venice:'Venice'}[provider]||provider,windows:[{label:'week',leftPercent:50}],...extra});
const providers=[P('venice','default'),P('openai','spare'),P('openai','work'),P('openai','alpha'),P('anthropic','zeta'),P('anthropic','home'),P('anthropic','qa'),P('anthropic','personal'),
 P('xai','b'),P('xai','a'),P('openrouter','default',{openrouter:{credits:{balance:5}}}),P('anthropic','dup',{digest:'2'}),P('anthropic','dup',{digest:'1'}),
 {provider:'openai',profileId:'openai:broken',error:'Saved access token expired'},
 {provider:'fal',serviceScoped:true,status:'measured',billing:[{type:'balance',amount:1,unit:'USD'}]}];
const snapshot={providers,selection,generatedAt:'2026-12-18T23:00:00Z'};

test('selection metadata: aliases normalized, non-secret only, deterministic default agent',()=>{
 assert.deepEqual(selection.agentIds,['helper','main']);assert.equal(selection.defaultAgent,'main');
 assert.deepEqual(selection.agents.main.providerOrder,['anthropic','openrouter','xai','openai']);
 assert.deepEqual(selection.agents.helper.providerOrder,['openai','openrouter','xai']);
 assert.deepEqual(selection.authOrder.openai,['openai:work']);
 assert.equal(canonicalProfileId('openai-codex:x'),'openai:x');assert.equal(refProvider('nope'),null);
 const withSecrets=extractSelection({config:{...config,secrets:{k:'sk-SECRET'}},scopes:[{agent:'main',store:{profiles:{a:{provider:'openai',key:'sk-SECRET'}},usageStats:{a:{lastUsed:1}}}}]});
 assert.doesNotMatch(JSON.stringify(withSecrets),/SECRET|usageStats|lastUsed/);
 const bare=extractSelection({});assert.deepEqual(bare,{defaultAgent:null,agentIds:[],authOrder:{},agents:{}});
 assert.equal(extractSelection({scopes:[{agent:'b',store:{}},{agent:'a',store:{}}]}).defaultAgent,'a');
});
test('provider order: selected agent primary, then fallbacks, then alphabetic',()=>{
 const t=renderView(snapshot).text,at=s=>t.indexOf(s);
 assert.ok(at('▸ Claude')<at('OpenRouter ·')&&at('OpenRouter ·')<at('▸ Grok')&&at('▸ Grok')<at('▸ OpenAI')&&at('▸ OpenAI')<at('Venice ·'),t);
 const h=renderView(snapshot,'models',0,{agent:'helper'}).text;
 assert.ok(h.indexOf('▸ OpenAI')<h.indexOf('OpenRouter ·')&&h.indexOf('▸ Grok')<h.indexOf('▸ Claude')&&h.indexOf('▸ Claude')<h.indexOf('Venice ·'),h);
 assert.equal(providerRank(null,'x')('openai'),Infinity);
});
test('profile order: stored order, then auth.order, lastGood only without explicit order, then name and stable id',()=>{
 const block=(t,title)=>t.split(`▸ ${title}\n`)[1].split('\n\n')[0].split('\n').map(l=>l.split(' · ')[0]);
 // main: stored [personal] then auth.order [qa, home]; helper's lastGood zeta is ignored because explicit order exists.
 assert.deepEqual(block(renderView(snapshot).text,'Claude'),['personal','qa','home','dup','dup','zeta']);
 assert.deepEqual(block(renderView(snapshot,'models',0,{agent:'helper'}).text,'Claude'),['qa','home','dup','dup','personal','zeta']);
 // openai: legacy openai-codex auth.order key applies; lastGood "spare" ignored because explicit order exists.
 assert.deepEqual(block(renderView(snapshot).text,'OpenAI'),['work','alpha','broken','spare']);
 // xai: no explicit order -> lastGood first, then name.
 assert.deepEqual(block(renderView(snapshot).text,'Grok'),['b','a']);
 assert.deepEqual(block(renderView(snapshot,'models',0,{agent:'helper'}).text,'Grok'),['a','b']);
 const dups=providers.filter(p=>p.profileId==='anthropic:dup').sort(profileComparator(null,null,p=>p.profileId));
 assert.deepEqual(dups.map(p=>p.instanceId),['profile:anthropic:dup:1','profile:anthropic:dup:2']);
 // Missing metadata: alphabetic providers and names, no "current" labels anywhere.
 const plain=renderView({providers}).text;assert.ok(plain.indexOf('▸ Claude')<plain.indexOf('▸ Grok')&&plain.indexOf('▸ Grok')<plain.indexOf('▸ OpenAI'));
 assert.deepEqual(block(plain,'Claude'),['dup','dup','home','personal','qa','zeta']);
 assert.doesNotMatch(renderView(snapshot).text,/current|primary|active|last good|popular/i);
});
test('main Models keyboard is exactly Details / More / Refresh with attention count visible',()=>{
 const r=renderView(snapshot);
 assert.deepEqual(texts(r),[['🔎 Details','☰ More','🔄 Refresh']]);
 assert.deepEqual(datas(r),['tidepools:models:0:details','tidepools:models:0:more','tidepools:refresh-models:0']);
 assert.match(r.text,/14 profiles · ⚠️ 1 need attention/);
 assert.match(r.text,/\$5\.00 balance/);assert.match(r.text,/week ▰▰▰▱▱ 50%|wk ▰▰▰▱▱ 50%/);
});
test('Details picker lists every model provider in order with Back; More has Services / Needs attention / Unmetered / Back',async()=>{
 const edits=[];const h=interactiveHandler(async()=>snapshot);
 const tap=payload=>h({auth:{isAuthorizedSender:true},callback:{payload},respond:{editMessage:async x=>edits.push(x)}}).then(()=>edits.at(-1));
 const d=await tap('models:0:details');
 assert.deepEqual(d.buttons.flat().map(b=>b.text),['Claude','OpenRouter','Grok','OpenAI','Venice','◀ Back']);
 assert.equal(d.buttons.at(-1)[0].callback_data,'tidepools:models:0');
 assert.equal(d.text,renderView(snapshot).text,'picker keeps full quota text');
 const detail=await tap(d.buttons[0][0].callback_data.replace('tidepools:',''));
 assert.match(detail.text,/Tide Pools .* · Claude/);assert.equal(detail.buttons[0][0].callback_data,'tidepools:models:0');
 const back=await tap('models:0');assert.deepEqual(texts(back),[['🔎 Details','☰ More','🔄 Refresh']]);
 const m=await tap('models:0:more');
 assert.deepEqual(texts(m),[['🧰 Services (1)'],['⚠️ Needs attention (1)'],['⚪ Unmetered (0)'],['◀ Back']]);
 assert.deepEqual(m.buttons.flat().map(b=>b.callback_data),['tidepools:services','tidepools:attention','tidepools:unmetered','tidepools:models:0']);
 const svc=await tap('services');assert.match(svc.text,/Services/);assert.ok(svc.buttons.flat().some(b=>b.callback_data==='tidepools:models'));
 let opts;const r=interactiveHandler(async o=>{opts=o;return snapshot;});
 await r({auth:{isAuthorizedSender:true},callback:{payload:'refresh-models:0'},respond:{editMessage:async x=>edits.push(x)}});
 assert.equal(opts.bypassCache,true);assert.deepEqual(texts(edits.at(-1)),[['🔎 Details','☰ More','🔄 Refresh']]);
 // Menus are only for Models; unknown menu names are ignored.
 let calls=0;const g=interactiveHandler(async()=>{calls++;return snapshot;});
 await g({auth:{isAuthorizedSender:true},callback:{payload:'models:0:bogus'},respond:{editMessage:async()=>{}}});assert.equal(calls,0);
});
test('non-default selected agent survives button round trips within 64 bytes',async()=>{
 const r=renderView(snapshot,'models',0,{agent:'helper'});
 assert.ok(datas(r).every(d=>d.endsWith('~0')&&Buffer.byteLength(d)<=64));
 assert.ok(datas(renderView(snapshot)).every(d=>!d.includes('~')));
 const edits=[];const h=interactiveHandler(async()=>snapshot);
 const tap=payload=>h({auth:{isAuthorizedSender:true},callback:{payload},respond:{editMessage:async x=>edits.push(x)}}).then(()=>edits.at(-1));
 const picker=await tap('models:0:details~0');
 assert.equal(picker.buttons[0][0].text,'OpenAI');
 const detail=await tap(picker.buttons[0][0].callback_data.replace('tidepools:',''));
 assert.equal(detail.buttons[0][0].callback_data,'tidepools:models:0~0');
 const more=await tap('models:0:more~0');assert.ok(more.buttons.flat().every(b=>b.callback_data.endsWith('~0')));
 const unknown=await tap('models:0~99');assert.ok(unknown.text.indexOf('▸ Claude')<unknown.text.indexOf('▸ OpenAI'),'unknown index falls back to default agent');
});
test('discovery preserves stored order/lastGood and configured model order without secrets',async()=>{
 const sdk={loadAuthProfileStoreForRuntimeAsync:async dir=>dir==='/a/main'
  ?{profiles:{'openai:w':{provider:'openai',type:'api_key',key:'sk-TOPSECRET'}},order:{'openai-codex':['openai-codex:w']},lastGood:{openai:'openai:w'},usageStats:{'openai:w':{lastUsed:5}}}
  :{profiles:{}}};
 const r=await discover({sdk,agents:[{id:'main',agentDir:'/a/main'},{id:'helper',agentDir:'/a/helper'}],config});
 assert.deepEqual(r.selection.agents.main.order,{openai:['openai:w']});assert.deepEqual(r.selection.agents.main.lastGood,{openai:'openai:w'});
 assert.deepEqual(r.selection.agents.helper.providerOrder,['openai','openrouter','xai']);
 assert.doesNotMatch(JSON.stringify(r.selection),/TOPSECRET|lastUsed/);
 const noConfig=await discover({sdk,agents:[{id:'main',agentDir:'/a/main'}]});
 assert.deepEqual(noConfig.selection.agents.main.providerOrder,[]);assert.equal(noConfig.selection.defaultAgent,'main');
});
