import {test} from 'node:test';
import assert from 'node:assert/strict';
import {discoverServiceMetadata,discoverServices} from '../adapters/service-inventory.mjs';
import {parseService,probeService,probe} from '../adapters/service-usage.mjs';
import {createHandler} from '../command.mjs';
import {formatUsageReport} from '../usage-core.mjs';
import {probeProfile} from '../adapters/profile-usage.mjs';
const item=(title,id)=>({title,id,vault:{id:'vault'}});
const row=service=>({service,instanceId:`test:${service}`,label:service,key:'SECRET'});
const fixtures={
  exa:{credits_usd:0},fal:{credits:{current_balance:8.99,currency:'USD'}},
  elevenlabs:{character_count:0,character_limit:10000,next_character_count_reset_unix:1800000000},
  serpapi:{this_month_usage:215,searches_per_month:250,total_searches_left:35,plan_renewal_date:'2027-01-01'},
  brightdata:{balance:12},coinmarketcap:{data:{usage:{current_month:{credits_used:20}},plan:{credit_limit_monthly:1000}}},
  coingecko:{current_total_monthly_calls:32,monthly_call_credit:10000,current_remaining_monthly_calls:9968},
  tinyfish:{available_balance:'-1.25',currency:'USD'},recraft:{credits:0},
  rainforest:{account_info:{credits_used:1,credits_limit:100,credits_remaining:99,api_key:'SECRET'}},
  browserless:{units:{included:1000,used:2,remaining:998},billingPeriod:{end:'2027-01-01T00:00:00Z'}},
};
for(const [service,fixture]of Object.entries(fixtures)) test(`${service}: typed usage, zeros preserved, no raw credential payload`,async()=>{
  const result=await probeService(row(service),{readKey:async()=> 'SECRET',fetchFn:async(url,opts)=>{
    assert.equal(new URL(url).protocol,'https:');assert.equal(opts.redirect,'error');assert.ok(opts.signal);
    return Response.json({...fixture,api_key:'SECRET',email:'PRIVATE'});
  }});
  assert.equal(result.status,'measured');assert.ok(result.billing.length);
  assert.ok(!JSON.stringify(result).includes('SECRET'));assert.ok(!JSON.stringify(result).includes('PRIVATE'));
});

test('every parser rejects missing/null/nonnumeric measurements rather than inventing zero',()=>{
  for(const name of Object.keys(fixtures))assert.equal(parseService(name,{}).status,'unavailable',name);
  assert.equal(parseService('exa',{credits_usd:null}).status,'unavailable');
  assert.equal(parseService('fal',{credits:{current_balance:'NaN'}}).status,'unavailable');
});
test('vault discovery excludes website passwords and preserves two SerpApi accounts',()=>{
  const rows=discoverServiceMetadata({items:[item('Coinmarketcap','login'),item('CoinMarketCap API Key','api'),item('serpa flight api key','one'),item('serpa flight api key - spare','two'),item('ElevenLabs','eleven')]});
  assert.equal(rows.filter(r=>r.service==='coinmarketcap').length,1);
  assert.equal(rows.filter(r=>r.service==='serpapi').length,2);
  assert.match(rows.find(r=>r.service==='elevenlabs').ref,/\/API Key$/);
  assert.equal(new Set(rows.map(r=>r.instanceId)).size,rows.length);
});
test('unmapped API tools and environment keys remain explicit without reading secrets',()=>{
  const rows=discoverServiceMetadata({env:{NEW_API_KEY:'SECRET',OP_SERVICE_ACCOUNT_TOKEN:'BOOTSTRAP'},items:[item('New Service API Key','unknown')]});
  assert.equal(rows.length,2);assert.ok(rows.every(r=>r.service==='unmapped'&&!r.key&&!r.ref));
});
test('unsupported services do not retrieve credentials or call a paid endpoint',async()=>{
  const result=await probeService(row('perplexity'),{readKey:()=>assert.fail('read'),fetchFn:()=>assert.fail('network')});
  assert.equal(result.status,'dashboard');
});
test('401/403/429 remain differentiated and remote error bodies never escape',async()=>{
  for(const [status,state]of [[401,'needs-access'],[403,'needs-access'],[429,'rate-limited'],[500,'unavailable']]){
    const result=await probeService(row('fal'),{readKey:async()=> 'SECRET',fetchFn:async()=>new Response('SECRET',{status})});
    assert.equal(result.status,state);assert.ok(!JSON.stringify(result).includes('SECRET'));
  }
});
test('network failures and missing credentials stay visible',async()=>{
  const result=await probeService(row('fal'),{readKey:async()=>null});assert.equal(result.status,'needs-credential');
  const failed=await probeService(row('fal'),{readKey:async()=> 'SECRET',fetchFn:async()=>{throw Error('SECRET')}});
  assert.equal(failed.status,'unavailable');assert.ok(!JSON.stringify(failed).includes('SECRET'));
});
test('service inventory isolates failing siblings',async()=>{
  const result=await probe({env:{FAL_KEY:'a',EXA_API_KEY:'b'},config:{},items:[],extras:[],readKey:async r=>r.key,fetchFn:async url=>url.includes('fal.ai')?Response.json(fixtures.fal):new Response('',{status:403})});
  assert.equal(result.providers.length,2);assert.equal(result.providers.filter(r=>r.status==='measured').length,1);
});
test('actual chat handler async collector, filters, and JSON use one authoritative snapshot',async()=>{
  const snapshot={generatedAt:new Date().toISOString(),providers:[{...await probeService(row('fal'),{readKey:async()=> 'key',fetchFn:async()=>Response.json(fixtures.fal)})}],adapterResults:[]};
  const handler=createHandler({collect:async()=>snapshot});
  assert.match((await handler({args:'fal'})).text,/8.99/);
  assert.match((await handler({args:'missing'})).text,/No matching/);
  assert.equal(JSON.parse((await handler({args:'--json'})).text).providers.length,1);
  assert.match((await createHandler({collect:async()=>{throw Error('SECRET')}})({})).text,/discovery failed/);
});
test('compact report retains measured and inaccessible services, full report retains every entry',async()=>{
  const providers=[await probeService(row('fal'),{readKey:async()=> 'key',fetchFn:async()=>Response.json(fixtures.fal)}),await probeService(row('brave'))];
  assert.match(await formatUsageReport({providers},{compact:true}),/Brave Search/);
  assert.match(await formatUsageReport({providers}),/dashboard/);
});
test('Venice uses read-only account-specific balances without inference',async()=>{
  const r=await probeProfile({credential:{provider:'venice',type:'api_key',key:'SECRET'},profileId:'venice:test',instanceId:'v',agents:[]},{fetchFn:async(url,opts)=>{
    assert.equal(url,'https://api.venice.ai/api/v1/api_keys/rate_limits');assert.equal(opts.headers.Authorization,'Bearer SECRET');
    return Response.json({data:{balances:{USD:0,DIEM:30,BUNDLED_CREDITS:12}}});
  }});
  assert.equal(r.billing.length,3);assert.equal(r.billing[0].amount,0);assert.ok(!r.error);
});
test('local references add a second API field without guessing a website password',()=>{
 const rows=discoverServiceMetadata({extras:[{service:'elevenlabs',label:'second key',ref:'op://vault/item/API Key 2'},{service:'unknown',ref:'op://vault/item/password'}]});
 assert.equal(rows.length,1);assert.equal(rows[0].label,'second key');
});
test('configured Twilio channels sharing an account are deduplicated, other MCP services stay visible',()=>{
 const c={accountSid:'AC'+'a'.repeat(32),authToken:'SECRET'};
 const rows=discoverServiceMetadata({items:[item('Twilio API Access','twilio')],config:{channels:{sms:c,rcs:c},mcp:{servers:{canva:{},'codebase-memory':{},disabled:{enabled:false}}}}});
 assert.equal(rows.filter(r=>r.service==='twilio').length,1);assert.equal(rows.filter(r=>r.source==='mcp').length,1);
});
test('Twilio projects only balance and keeps credentials out of results',async()=>{
 const result=await probeService({...row('twilio'),accountSid:'AC'+'a'.repeat(32)},{readKey:async()=> 'SECRET',fetchFn:async(url,opts)=>{
  assert.match(url,/\/Balance.json$/);assert.match(opts.headers.Authorization,/^Basic /);return Response.json({balance:'12.50',currency:'USD',account_sid:'PRIVATE'});
 }});assert.equal(result.status,'measured');assert.equal(result.billing[0].amount,12.5);assert.ok(!JSON.stringify(result).includes('PRIVATE'));
});
test('malformed provider strings cannot leak into projected units or reset timestamps',()=>{
 const result=parseService('fal',{credits:{current_balance:4,currency:'SECRET_VALUE'}});assert.equal(result.billing[0].unit,'unknown');
 assert.equal(parseService('serpapi',{total_searches_left:2,plan_renewal_date:'SECRET_VALUE'}).resetAt,null);
});
test('OpenRouter monthly key limit uses remaining budget, not lifetime usage',async()=>{
 const {keyBudget}=await import('../adapters/openrouter-api.mjs');
 const key={limit:5,usage:13.74,usageMonthly:0.72,limitRemaining:4.28,limitReset:'monthly'};
 assert.equal(keyBudget(key).leftPercent,86);assert.equal(keyBudget({...key,limitRemaining:null}).remaining,4.28);
 const text=await formatUsageReport({providers:[{provider:'openrouter',openrouter:{key}}]});
 assert.match(text,/86% left/);assert.ok(!text.includes('13.74'));
});
test('GitHub distinguishes API rate quota from monetary credits',()=>{
 const result=parseService('github',{resources:{core:{used:12,limit:5000,reset:1800000000}}});
 assert.equal(result.status,'measured');assert.equal(result.billing[0].unit,'requests');assert.match(result.summary,/billing not measured/);
});
