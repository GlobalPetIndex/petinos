#!/usr/bin/env node
/** Dependency-free public-release audit for the PetInOS working tree. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist-electron', 'pgdata', '.npm-cache']);
const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.sql', '.sh', '.py', '.md', '.txt', '.yml', '.yaml', '.toml', '.plist', '.html', '.css', '.csv', '.env']);
const findings = [];
function walk(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full));
    else if (TEXT_EXT.has(path.extname(ent.name).toLowerCase()) || ent.name.startsWith('.env')) out.push(full);
  }
  return out;
}
function add(kind, file, detail) { findings.push({ kind, file: path.relative(ROOT, file), detail }); }
for (const file of walk(ROOT)) {
  const rel = path.relative(ROOT, file);
  if (rel === 'sandbox/.env' || rel.endsWith('.log') || rel.endsWith('.pid')) continue;
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
  const lower = text.toLowerCase();
  if (/(?:globalpetindex|justforpetstore|petin\.ai|app\.petin\.ai|gpi_auth|petin_jfps|gpi_master|gpi_index|gpi_contacts|gpi_idp|jfps_idp)/i.test(text)) add('external-link', file, 'legacy brand, domain, identity source or external-directory identifier');
  if (/(?:password\s*[=:]\s*['"][^$'"\n]{6,}|secret\s*[=:]\s*['"][^$'"\n]{8,}|sk-[A-Za-z0-9]{20,}|-----BEGIN (?:RSA|OPENSSH|EC) PRIVATE KEY-----)/i.test(text) && !/process\.env|example|placeholder|changeme/i.test(text)) add('secret', file, 'credential or private key pattern');
  const sensitivePath = /^(?:app\/public\/|app\/import\/data\/|data-pipeline\/processed\/|sandbox\/sql\/|app\/server\.mjs$)/.test(rel);
  if (sensitivePath && /(?:\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b)/i.test(text) && !/example\.(com|org|net)/i.test(text)) add('email', file, 'non-example email address in runtime or seed data');
  if (/(?:\.xlsx|\.dump|\.sql\.gz|\/processed\/|\/raw\/|api\.log$|sync\.log$|\.pid$)/i.test(rel)) add('artifact', file, 'private data or runtime artifact path');
}
for (const required of ['README.md', 'LICENSE', 'CONTRIBUTING.md', 'SECURITY.md', 'docs/OPEN_SOURCE_RELEASE_PLAN.md']) {
  if (!fs.existsSync(path.join(ROOT, required))) add('missing-doc', path.join(ROOT, required), 'required public-release document missing');
}
console.log(`PetInOS open-source audit: ${findings.length} finding(s)`);
for (const f of findings) console.log(`${f.kind}\t${f.file}\t${f.detail}`);
const blocking = findings.filter(x => ['secret', 'artifact', 'email', 'missing-doc'].includes(x.kind));
if (blocking.length) {
  console.error(`BLOCKED: ${blocking.length} blocking finding(s).`);
  process.exit(1);
}
console.log('PASS: no blocking private-data, secret, email or missing-document finding.');
