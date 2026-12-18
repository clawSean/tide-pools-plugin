import {test} from 'node:test';
import assert from 'node:assert/strict';
import {formatDashboard} from '../dashboard.mjs';
import {createHandler} from '../command.mjs';
const providers = [
 {provider:'anthropic',profileId:'anthropic:work',displayName:'Claude [anthropic:work]',windows:[{label:'5h',leftPercent:0}]},
 {provider:'anthropic',profileId:'anthropic:home',displayName:'Claude [anthropic:home]',windows:[{label:'week',leftPercent:98}]},
 {provider:'openai',displayName:'GPT',error:'Expired token'},
 {provider:'fal',serviceScoped:true,status:'measured',displayName:'fal',billing:[{type:'balance',amount:0,unit:'USD'}]},
 {provider:'exa',serviceScoped:true,status:'needs-access',displayName:'Exa',error:'HTTP 401',dashboard:'https://example.com/'},
 {provider:'brave',serviceScoped:true,status:'dashboard',displayName:'Brave'},
 {provider:'nvidia',displayName:'NVIDIA',summary:'No meter'},
 {provider:'ollama',displayName:'Local'}
];
const snapshot={providers,generatedAt:'2026-12-16T23:00:00Z'};
test('rich dashboard partitions every entry and collapses all four sections',()=>{
 const text=formatDashboard(snapshot,{rich:true});
 assert.match(text,/3\/7 hosted entries measured · 2 checks need attention · 2 not metered/);
 assert.equal((text.match(/<details>/g)||[]).length,4);assert.ok(!text.includes('<details open'));
 assert.match(text,/1 local profiles/);assert.match(text,/Claude · work: 5h 0% left/);assert.ok(!text.includes('anthropic:'));
 assert.match(text,/fal: \$0/);assert.match(text,/Low quota/);
 assert.ok(text.indexOf('Low quota')<text.indexOf('<details>'));
 assert.match(text.split('Not metered')[1],/Brave/);
});
test('plain output has no disclosure markup; empty and discovery warnings stay visible',()=>{
 assert.ok(!formatDashboard(snapshot).includes('<details'));
 const text=formatDashboard({providers:[],adapterResults:[{warnings:['Store unavailable']}]},{rich:true});
 assert.match(text,/Partial discovery: Store unavailable/);assert.match(text,/No provider usage data/);
 assert.ok(!text.includes('<details>'));
});
test('untrusted names/errors cannot terminate disclosure blocks or insert links',()=>{
 const text=formatDashboard({providers:[{provider:'bad',displayName:'</summary>',error:'</details><img src="x">',dashboard:'javascript:bad'}]},{rich:true});
 assert.equal((text.match(/<\/details>/g)||[]).length,1);assert.ok(!text.includes('<img'));assert.ok(!text.includes('javascript:'));
});
test('command selects rich only for opted-in Telegram account; full and JSON unchanged',async()=>{
 const handler=createHandler({collect:async()=>snapshot});
 const ctx={channel:'telegram',accountId:'main',config:{channels:{telegram:{richMessages:true}}}};
 assert.match((await handler(ctx)).text,/Tide Pools \d+\.\d+\.\d+ · Models/);
 assert.ok((await handler(ctx)).channelData.telegram.buttons.length);
 assert.ok(!(await handler({...ctx,channel:'discord'})).text.includes('<details>'));
 assert.ok(!(await handler({...ctx,config:{channels:{telegram:{richMessages:true,accounts:{main:{richMessages:false}}}}}})).text.includes('<details>'));
 assert.ok(!(await handler({...ctx,args:'all'})).text.includes('<details>'));
 assert.deepEqual(JSON.parse((await handler({...ctx,args:'json'})).text),snapshot);
 assert.match((await handler({...ctx,args:'anthropic:work'})).text,/anthropic:work/);
});
test('budget and balance units retain meaning, GitHub remains explicitly nonbilling',()=>{
 const text=formatDashboard({providers:[{provider:'github',serviceScoped:true,status:'measured',billing:[{type:'budget',used:2,limit:10,unit:'requests'},{type:'balance',amount:8,unit:'requests',label:'remaining'}]}]});
 assert.match(text,/2 \/ 10 requests used/);assert.match(text,/8 requests remaining/);assert.match(text,/not billing/);
});
