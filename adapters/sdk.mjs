/** Resolve the public SDK without invoking a host's CLI/login wrappers. */
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
let globalRoot;
export async function loadSdk(name) {
  const spec = `openclaw/plugin-sdk/${name}`;
  try { return await import(spec); } catch (e) { if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e; }
  globalRoot ||= promisify(execFile)('npm', ['root', '-g'], { timeout: 5000 }).then(r => r.stdout.trim());
  return import(pathToFileURL(require.resolve(spec, { paths: [await globalRoot] })).href);
}
export async function loadRuntimeConfig() {
  const sdk = await loadSdk('runtime-config-snapshot');
  return sdk.captureRuntimeConfigAsyncReader()();
}
export async function configuredAgents(config) {
  const [cfg, scope] = await Promise.all([config || loadRuntimeConfig(), loadSdk('agent-scope-runtime')]);
  return scope.listAgentIds(cfg).map(id => ({ id, agentDir: scope.resolveAgentDir(cfg, id) }));
}
export async function defaultAgentId(config) {
  const scope = await loadSdk('agent-scope-runtime');
  return scope.resolveDefaultAgentId(config);
}
