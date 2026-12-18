import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderView,interactiveHandler} from '../navigation.mjs';
const snapshot={providers:[{provider:'anthropic',profileId:'anthropic:work',windows:[{label:'5h',leftPercent:0},{label:'week',leftPercent:80}]},{provider:'openai',error:'Login expired'},{provider:'fal',serviceScoped:true,status:'measured',billing:[{type:'balance',amount:8,unit:'USD'}]}]};
test('default includes all hosted model profiles and both limits, not services',()=>{const r=renderView(snapshot);assert.match(r.text,/0%/);assert.match(r.text,/80%/);assert.match(r.text,/Login needed/);assert.ok(!r.text.includes('$8'));assert.equal(r.buttons[0][1].callback_data,'tidepools:services');});
test('service pagination is bounded and navigable',()=>{const r=renderView({providers:Array.from({length:14},(_,i)=>({provider:'fal',serviceScoped:true,label:`key-${i}`}))},'services',1);assert.match(r.text,/page 2\/3/);assert.ok(!r.text.includes('key-0\n'));assert.equal(r.buttons.at(-1).length,2);});
test('callbacks authorize before collection and edit in place; refresh bypasses cache',async()=>{let calls=0,result,opts;const handler=interactiveHandler(async o=>{calls++;opts=o;return snapshot;});const ctx={callback:{payload:'refresh-services'},respond:{editMessage:async r=>result=r}};await handler(ctx);assert.equal(calls,0);await handler({...ctx,auth:{isAuthorizedSender:true}});assert.equal(calls,1);assert.equal(opts.bypassCache,true);assert.match(result.text,/\$8/);await handler({...ctx,auth:{isAuthorizedSender:true},callback:{payload:'invalid'}});assert.equal(calls,1);});

test('compact bars distinguish zero, small balances and unknown; default omits verbose errors and resets',async()=>{const {meter}=await import('../navigation.mjs');assert.equal(meter(0),'▱▱▱▱▱ 0%');assert.equal(meter(1),'▰▱▱▱▱ 1%');assert.equal(meter(100),'▰▰▰▰▰ 100%');assert.equal(meter(null),'unknown');const r=renderView(snapshot);assert.ok(!r.text.includes('Login expired'));assert.ok(r.text.split('\n').length<15);});

test('OpenRouter defaults to dollars, preserving quota detail elsewhere',()=>{
 const providers=[{provider:'openrouter',windows:[{label:'credits',leftPercent:30},{label:'key-limit',leftPercent:82}],openrouter:{credits:{balance:6.07}}}];
 const r=renderView({providers}).text;assert.match(r,/\$6\.07 balance/);assert.doesNotMatch(r,/30%|82%|▰/);
 assert.match(renderView({providers},'attention').text,/0 entries/);
 providers[0].openrouter.credits.balance=0;assert.match(renderView({providers}).text,/\$0\.00 balance/);
 delete providers[0].openrouter;assert.match(renderView({providers}).text,/Balance unavailable/);
});
test('Grok missing subscription usage does not imply an empty subscription',()=>{
 const p={provider:'xai',billing:[{type:'balance',amount:0,unit:'USD'}],windows:[]};
 assert.match(renderView({providers:[p]}).text,/Subscription · usage not reported/);
 assert.doesNotMatch(renderView({providers:[p]}).text,/\$0|0%/);
 p.windows=[{label:'week',leftPercent:98}];assert.match(renderView({providers:[p]}).text,/98%/);
});
