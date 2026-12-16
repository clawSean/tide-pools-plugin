import fs from 'node:fs';
// No compiler dependency needed: the entry has no TypeScript-only syntax.
const entry=fs.readFileSync(new URL('./index.ts',import.meta.url),'utf8');
fs.mkdirSync(new URL('./dist/',import.meta.url),{recursive:true});
fs.writeFileSync(new URL('./dist/index.js',import.meta.url),entry.replaceAll("'./", "'../"));
