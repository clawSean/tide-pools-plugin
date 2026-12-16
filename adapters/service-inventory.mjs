/** Metadata discovery, with explicit unsupported rows rather than silent omissions. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { CATALOG } from './service-catalog.mjs';
import { loadRuntimeConfig } from './sdk.mjs';
const exec = promisify(execFile);
const fingerprint = value => createHash('sha256').update(value).digest('hex').slice(0,16);
export function discoverServiceMetadata({env={},items=[],config={},extras=[]}={}) {
  const rows=[];
  const add=(service,label,source,credential={})=>rows.push({service,label,source,...credential});
  for(const s of CATALOG) {
    for(const name of s.env) if(env[name]) add(s.id,name,'environment',{key:env[name]});
    for(const item of items.filter(i=>s.pattern.test(i.title||'') && (s.field !== 'password' || /api|key/i.test(i.title||'')))) {
      // A website password is never assumed to be an API key. Known API items only.
      add(s.id,item.title,'vault',s.field ? {ref:`op://${item.vault.id}/${item.id}/${s.field}`} : {});
    }
  }
  for(const item of items.filter(i=>/\bapi\b/i.test(i.title||'')&&!CATALOG.some(s=>s.pattern.test(i.title||'')))) {
    add('unmapped',item.title,'vault');
  }
  // Unknown service credentials remain visible; never guess their egress host.
  for(const name of Object.keys(env).filter(n=>/^(?!OP_|A2A_).*_API_KEY$/.test(n)&&!CATALOG.some(s=>s.env.includes(n)))) add('unmapped',name,'environment');
  for(const [id,p] of Object.entries(config.models?.providers||{})) {
    if(/^(local-|mlx|ollama|nadirclaw)/.test(id)) continue;
    // Auth profiles own model quotas. Config-only credentials get a separate row.
    if(p.apiKey) {
      const service=CATALOG.find(s=>s.id===id)?.id || (id==='openai'?'openai-api':id==='xai'?'xai-api':id);
      if(!rows.some(r=>r.service===service)) add(service,id,'config');
    }
  }
  for(const [name,mcp] of Object.entries(config.mcp?.servers||{})) {
    if(mcp.enabled===false || /codebase-memory|octocode/.test(name)) continue;
    const service=CATALOG.find(s=>s.id===name)?.id || name;
    if(!rows.some(r=>r.service===service)) add(service,name,'mcp');
  }
  const seenTwilio=new Set();
  for(const c of [config.channels?.sms,config.channels?.rcs,config.plugins?.entries?.['voice-call']?.config?.twilio]) {
    if(!c || c.enabled===false || !/^AC[0-9a-f]{32}$/i.test(c.accountSid||'') || typeof c.authToken!=='string') continue;
    if(seenTwilio.has(c.accountSid)) continue;
    seenTwilio.add(c.accountSid);add('twilio',`Configured account ${seenTwilio.size}`,'config',{key:c.authToken,accountSid:c.accountSid});
  }
  if(seenTwilio.size) for(let i=rows.length-1;i>=0;i--) if(rows[i].service==='twilio'&&rows[i].source!=='config') rows.splice(i,1);
  for(const entry of extras) {
    if(!CATALOG.some(s=>s.id===entry.service)||typeof entry.ref!=='string'||!entry.ref.startsWith('op://')) continue;
    add(entry.service,String(entry.label||entry.service),'local-reference',{ref:entry.ref});
  }
  return rows.map((r,i)=>({...r,instanceId:`service:${r.service}:${fingerprint(r.ref||r.key||`${r.source}:${r.label}:${i}`)}`}));
}
export async function discoverServices({env=process.env,items,config,extras}={}) {
  const warnings=[];
  if(items===undefined) {
    items=[];
    if(env.OP_SERVICE_ACCOUNT_TOKEN) {
      try { items=JSON.parse((await exec('op',['item','list','--format','json'],{timeout:10000,maxBuffer:4*1024*1024})).stdout); }
      catch {warnings.push('Vault inventory unavailable; only environment/config services included');}
    } else warnings.push('Vault inventory not enabled; only environment/config services included');
  }
  if(config===undefined) {try{config=await loadRuntimeConfig();}catch{config={};warnings.push('Service config inventory unavailable');}}
  if(extras===undefined) {
    const filename=env.TIDE_POOLS_SERVICES_FILE||path.join(env.OPENCLAW_STATE_DIR||path.join(os.homedir(),'.openclaw'),'tide-pools-services.json');
    try {extras=JSON.parse(fs.readFileSync(filename,'utf8'));if(!Array.isArray(extras))throw Error();}
    catch(e){extras=[];if(e.code!=='ENOENT')warnings.push('Extra service reference inventory invalid or unreadable');}
  }
  return {services:discoverServiceMetadata({env,items,config,extras}),warnings};
}
export async function readServiceKey(row) {
  if(row.key) return row.key;
  if(!row.ref) return null;
  try {return (await exec('op',['read',row.ref],{timeout:7000,maxBuffer:65536})).stdout.trim();} catch {return null;}
}
