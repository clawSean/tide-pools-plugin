/** Read-only billing endpoints; no paid inference/search probes. */
import { catalogEntry } from './service-catalog.mjs';
import { discoverServices, readServiceKey } from './service-inventory.mjs';
export const id='metered-services';
const numeric=x=>(typeof x==='number'||typeof x==='string'&&x.trim())&&Number.isFinite(Number(x))?Number(x):null;
const balance=(value,unit='USD',label='balance')=>numeric(value)==null?[]:[{type:'balance',amount:numeric(value),unit:typeof unit==='string'&&/^(?:[A-Za-z]{3}|credits|characters|calls|units|searches)$/.test(unit)?unit:'unknown',label}];
const budget=(used,limit,unit,label='month')=>numeric(used)==null||numeric(limit)==null?[]:[{type:'budget',used:numeric(used),limit:numeric(limit),unit,label}];
export const SUPPORTED=new Set(['exa','serpapi','fal','elevenlabs','brightdata','coinmarketcap','coingecko','tinyfish','rainforest','recraft','browserless','twilio','github']);
export function parseService(id,d) {
  let billing=[],resetAt=null,summary=null;
  if(id==='github') {billing=budget(d.resources?.core?.used,d.resources?.core?.limit,'requests','REST API window');resetAt=numeric(d.resources?.core?.reset)==null?null:new Date(Number(d.resources.core.reset)*1000).toISOString();summary='REST API rate window only; Actions/storage billing not measured';}
  if(id==='twilio') billing=balance(d.balance,d.currency||'USD');
  if(id==='browserless') {billing=[...budget(d.units?.used,d.units?.included,'units'),...balance(d.units?.remaining,'units','remaining')];resetAt=d.billingPeriod?.end||null;}
  if(id==='tinyfish') billing=balance(d.available_balance,d.currency||'USD');
  if(id==='recraft') billing=balance(d.credits,'credits');
  if(id==='rainforest') {billing=[...budget(d.account_info?.credits_used,d.account_info?.credits_limit,'credits'),...balance(d.account_info?.credits_remaining,'credits','remaining')];resetAt=d.account_info?.credits_reset_at||null;}
  if(id==='exa') {billing=balance(d.credits_usd);summary='Team credits; may lag up to 5 minutes';}
  if(id==='fal') billing=balance(d.credits?.current_balance,d.credits?.currency||'USD');
  if(id==='elevenlabs') {billing=budget(d.character_count,d.character_limit,'characters');resetAt=numeric(d.next_character_count_reset_unix)==null?null:new Date(Number(d.next_character_count_reset_unix)*1000).toISOString();}
  if(id==='serpapi') {billing=[...budget(d.this_month_usage,d.searches_per_month,'searches'),...balance(d.total_searches_left,'searches','remaining')];resetAt=d.plan_renewal_date||null;}
  if(id==='brightdata') {billing=balance(d.balance);summary='Account balance; free-tier allowance is separate';}
  if(id==='coinmarketcap') billing=budget(d.data?.usage?.current_month?.credits_used,d.data?.plan?.credit_limit_monthly,'credits');
  if(id==='coingecko') billing=[...budget(d.current_total_monthly_calls,d.monthly_call_credit,'calls'),...balance(d.current_remaining_monthly_calls,'calls','remaining')];
  if(!billing.length) return {status:'unavailable',error:'Response contained no recognized quota fields',billing:[]};
  const resetMs=resetAt==null?NaN:Date.parse(resetAt);
  return {status:'measured',billing,resetAt:Number.isFinite(resetMs)?new Date(resetMs).toISOString():null,summary};
}
export async function probeService(row,{fetchFn=fetch,readKey=readServiceKey}={}) {
  const s=catalogEntry(row.service);
  const result={provider:row.service,instanceId:row.instanceId,displayName:s?.name||row.label,label:row.label,category:s?.category||'other',source:'metered-services',serviceScoped:true,windows:[],dashboard:s?.dashboard||null,checkedAt:new Date().toISOString()};
  if(!SUPPORTED.has(row.service)) {
    const reason={
      'openai-api':'Organization billing needs an Admin API key; project key is not a billing credential',
      'xai-api':'API billing needs a management key and team ID; separate from SuperGrok',
      perplexity:'Project billing dashboard; API balance adapter not implemented',
      brave:'Billing dashboard; no credit-consuming search is issued by this checker',
    }[row.service];
    return {...result,status:'dashboard',summary:reason||(s?.dashboard?'Usage not measured; dashboard required':'Usage not measured; adapter required')};
  }
  const key=await readKey(row);
  if(!key) return {...result,status:'needs-credential',error:'Billing credential unavailable'};
  let url,headers={Accept:'application/json'};
  if(row.service==='github') {url='https://api.github.com/rate_limit';headers.Authorization=`Bearer ${key}`;headers['X-GitHub-Api-Version']='2022-11-28';headers['User-Agent']='tide-pools';}
  if(row.service==='twilio') {if(!/^AC[0-9a-f]{32}$/i.test(row.accountSid||''))return {...result,status:'needs-credential',error:'Account SID required with auth token'};url=`https://api.twilio.com/2010-04-01/Accounts/${row.accountSid}/Balance.json`;headers.Authorization=`Basic ${Buffer.from(`${row.accountSid}:${key}`).toString('base64')}`;}
  if(row.service==='browserless') {url='https://api.browserless.io/v1/account/usage?'+new URLSearchParams({token:key});}
  if(row.service==='tinyfish') {url='https://agent.tinyfish.ai/v1/wallet';headers['X-API-Key']=key;}
  if(row.service==='rainforest') {url='https://api.rainforestapi.com/account?'+new URLSearchParams({api_key:key});}
  if(row.service==='recraft') {url='https://external.api.recraft.ai/v1/users/me';headers.Authorization=`Bearer ${key}`;}
  if(row.service==='exa') {url='https://admin-api.exa.ai/team-management/credits';headers['x-api-key']=key;}
  if(row.service==='fal') {url='https://api.fal.ai/v1/account/billing?expand=credits';headers.Authorization=`Key ${key}`;}
  if(row.service==='elevenlabs') {url='https://api.elevenlabs.io/v1/user/subscription';headers['xi-api-key']=key;}
  if(row.service==='serpapi') {url='https://serpapi.com/account.json?'+new URLSearchParams({api_key:key});}
  if(row.service==='brightdata') {url='https://api.brightdata.com/customer/balance';headers.Authorization=`Bearer ${key}`;}
  if(row.service==='coinmarketcap') {url='https://pro-api.coinmarketcap.com/v1/key/info';headers['X-CMC_PRO_API_KEY']=key;}
  if(row.service==='coingecko') {url='https://pro-api.coingecko.com/api/v3/key';headers['x-cg-pro-api-key']=key;}
  try {
    const response=await fetchFn(url,{headers,redirect:'error',signal:AbortSignal.timeout(8000)});
    if(!response.ok) {
      await response.body?.cancel();
      const hint=row.service==='exa'?'Team Management service key and enabled team required':row.service==='fal'?'Key needs billing:usage:read':row.service==='coingecko'?'Usage endpoint requires a paid Pro API plan':'Check credential and billing permissions';
      return {...result,status:response.status===429?'rate-limited':response.status===401||response.status===403?'needs-access':'unavailable',error:`HTTP ${response.status} — ${hint}`};
    }
    return {...result,...parseService(row.service,await response.json())};
  } catch {return {...result,status:'unavailable',error:'Billing request failed or timed out'};}
}
export async function probe(opts={}) {
  try {
    const {services,warnings}=await discoverServices(opts);
    const providers=new Array(services.length);let cursor=0;
    await Promise.all(Array.from({length:Math.min(6,services.length)},async()=>{while(cursor<services.length){const i=cursor++;providers[i]=await probeService(services[i],opts);}}));
    return {available:true,providers,warnings};
  } catch {return {available:false,providers:[],warnings:['Metered service inventory failed']};}
}
