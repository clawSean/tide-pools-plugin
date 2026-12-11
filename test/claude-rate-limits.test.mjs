import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import { EventEmitter } from 'node:events';import { PassThrough } from 'node:stream';
import { parseRateLimitInfo, probeArgs, runProbe, probeClaudeToken } from '../adapters/claude-rate-limits.mjs';
import { probe } from '../adapters/native-profiles.mjs';

test('unified Claude windows retain percentages above 100 and reject invented zeroes', () => {
  const parsed = parseRateLimitInfo({ status: 'rejected', unifiedWindows: {
    five_hour: { utilization: 1.06, resetsAt: 1000, status: 'rejected' },
    seven_day: { utilization: .46, resetsAt: 2000, status: 'allowed' },
  }, overageStatus: 'rejected', overageDisabledReason: 'org_level_disabled', isUsingOverage: false });
  assert.equal(parsed.windows[0].usedPercent, 106);
  assert.equal(parsed.windows[0].leftPercent, 0);
  assert.equal(parsed.windows[1].leftPercent, 54);
  assert.equal(parsed.windows[0].resetAt, 1000000);
  assert.match(parsed.summary, /org level disabled/);
  assert.equal(parseRateLimitInfo({status:'allowed',rateLimitType:'five_hour',resetsAt:1000}).windows[0].leftPercent, null);
});

test('probe CLI arguments bound cost and disable tools, persistence, skills and MCP', () => {
  const args = probeArgs();
  for (const flag of ['--max-budget-usd','--max-turns','--no-session-persistence','--strict-mcp-config','--disable-slash-commands']) assert.ok(args.includes(flag));
  assert.equal(args[args.indexOf('--tools')+1], '');
  assert.equal(args[args.indexOf('--permission-mode')+1], 'dontAsk');
  assert.equal(args[args.indexOf('--model')+1], 'haiku');
});

test('token travels only via fd3, failing inference can still yield valid quota', async () => {
  let dir, secret = '';
  const result = await runProbe('SECRET', { spawnFn: (_, args, options) => {
    dir = options.cwd;
    assert.ok(!JSON.stringify({args,options}).includes('SECRET'));
    assert.equal(options.env.CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR, '3');
    assert.equal(options.env.ANTHROPIC_API_KEY, undefined);
    const child = new EventEmitter();child.stdout = new PassThrough();
    const pipe = new PassThrough();pipe.on('data', d => secret += d);child.stdio = [null, child.stdout, null, pipe];
    child.kill = () => child.emit('close', 1);
    setImmediate(() => {
      child.stdout.write(JSON.stringify({type:'rate_limit_event',rate_limit_info:{status:'rejected',unifiedWindows:{five_hour:{utilization:1}}}})+'\n');
      child.emit('close', 1);
    });return child;
  } });
  assert.equal(secret, 'SECRET');assert.equal(result.windows[0].leftPercent, 0);
  assert.equal(fs.existsSync(dir), false);
});

test('identical-token aliases perform only one CLI probe and preserve both profile rows', async () => {
  let calls = 0;
  const c={provider:'anthropic',type:'token',token:'SECRET'};
  const result=await probe({sdk:{loadAuthProfileStoreForRuntimeAsync:async()=>({profiles:{a:c,b:c}})},agents:[{id:'test',agentDir:'/test'}],claudeProbe:async()=>{calls++;return {windows:[{label:'week',leftPercent:50}]}}});
  assert.equal(calls,1);assert.equal(result.providers.length,2);
});

test('quota cache is credential-isolated, owner-only, and fresh bypass is honored', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tide-cache-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let calls=0;const run=async()=>{calls++;return {quotaSource:'claude-cli-rate-limit-event',windows:[]}};
  await probeClaudeToken('secret-a',{run,cacheDir:dir});
  assert.equal((await probeClaudeToken('secret-a',{run,cacheDir:dir})).quotaCacheHit,true);
  await probeClaudeToken('secret-b',{run,cacheDir:dir});
  await probeClaudeToken('secret-a',{run,cacheDir:dir,bypassCache:true});
  assert.equal(calls,3);
  for(const f of fs.readdirSync(dir)){assert.ok(!f.includes('secret'));assert.equal(fs.statSync(path.join(dir,f)).mode & 0o777,0o600);assert.ok(!fs.readFileSync(path.join(dir,f),'utf8').includes('secret'));}
});
