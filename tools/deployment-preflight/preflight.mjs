import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Deliberately unset until an independently authenticated evidence-signing key is
// provisioned and its fingerprint is reviewed out of band. Never set from a CLI arg.
const PINNED_EVIDENCE_PUBLIC_KEY_PEM = null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX256 = /^[0-9a-f]{64}$/i;
const SCHEMA_MANIFEST = 'pcm-deployment-baseline/v1';
const SCHEMA_EVIDENCE = 'pcm-production-verification/v1';

function fail(message) { throw new Error(message); }
function plainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null); }
function sha256(buffer) { return createHash('sha256').update(buffer).digest('hex'); }
function stableJson(value) { return JSON.stringify(value); }
function validRelPath(value, label) {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\\') || value.startsWith('/') || /^[a-z]:/i.test(value) || value.split('/').some((part) => !part || part === '.' || part === '..')) fail(`${label} must be a normalized relative POSIX path`);
  return value;
}
function fileRecord(value, label) {
  if (!plainObject(value) || !Number.isSafeInteger(value.size) || value.size < 0 || typeof value.sha256 !== 'string' || !HEX256.test(value.sha256)) fail(`${label} must contain a nonnegative integer size and SHA-256`);
  return { size: value.size, sha256: value.sha256.toLowerCase() };
}

// JSON.parse silently accepts duplicate object keys. Reject them before parsing so
// evidence and manifests cannot have competing interpretations.
function rejectDuplicateKeys(text, label) {
  let i = 0;
  const ws = () => { while (/\s/.test(text[i] ?? '') && i < text.length) i++; };
  function stringToken() {
    const start = i++;
    while (i < text.length) {
      if (text[i] === '\\') { i += 2; continue; }
      if (text[i++] === '"') break;
    }
    if (text[i - 1] !== '"') fail(`${label} contains malformed JSON string`);
    try { return JSON.parse(text.slice(start, i)); } catch { fail(`${label} contains malformed JSON string`); }
  }
  function value() {
    ws();
    if (text[i] === '{') {
      i++; ws(); const seen = new Set();
      if (text[i] === '}') { i++; return; }
      while (i < text.length) {
        ws(); if (text[i] !== '"') fail(`${label} contains malformed JSON object`);
        const key = stringToken(); if (seen.has(key)) fail(`${label} contains duplicate JSON key: ${key}`); seen.add(key);
        ws(); if (text[i++] !== ':') fail(`${label} contains malformed JSON object`);
        value(); ws(); const c = text[i++]; if (c === '}') return; if (c !== ',') fail(`${label} contains malformed JSON object`);
      }
      fail(`${label} contains unterminated JSON object`);
    }
    if (text[i] === '[') {
      i++; ws(); if (text[i] === ']') { i++; return; }
      while (i < text.length) { value(); ws(); const c = text[i++]; if (c === ']') return; if (c !== ',') fail(`${label} contains malformed JSON array`); }
      fail(`${label} contains unterminated JSON array`);
    }
    if (text[i] === '"') { stringToken(); return; }
    const match = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i));
    if (!match) fail(`${label} contains malformed JSON value`);
    i += match[0].length;
  }
  value(); ws(); if (i !== text.length) fail(`${label} contains trailing data`);
}

async function readJson(path, label) {
  let raw;
  try { raw = await readFile(path); } catch { fail(`${label} is missing or unreadable`); }
  const text = raw.toString('utf8');
  rejectDuplicateKeys(text, label);
  let parsed;
  try { parsed = JSON.parse(text); } catch { fail(`${label} is malformed JSON`); }
  return { raw, parsed };
}

function validateManifest(m) {
  if (!plainObject(m) || m.schema !== SCHEMA_MANIFEST) fail(`manifest schema must be ${SCHEMA_MANIFEST}`);
  if (m.worker !== 'newpurely' || !UUID.test(m.productionVersion ?? '')) fail('manifest must identify worker newpurely and a valid productionVersion UUID');
  if (typeof m.assetRoot !== 'string' || !validRelPath(m.assetRoot, 'manifest assetRoot')) fail('manifest assetRoot is invalid');
  if (!plainObject(m.assets) || Object.keys(m.assets).length === 0) fail('manifest assets must be a nonempty path map');
  const seen = new Set();
  for (const [path, record] of Object.entries(m.assets)) {
    validRelPath(path, `asset path ${path}`);
    const folded = path.toLocaleLowerCase('en-US'); if (seen.has(folded)) fail(`manifest has case-ambiguous asset path: ${path}`); seen.add(folded);
    fileRecord(record, `asset ${path}`);
  }
  if (!plainObject(m.protectedFiles)) fail('manifest protectedFiles must be a path map');
  const protectedNames = new Set();
  for (const [path, record] of Object.entries(m.protectedFiles)) {
    validRelPath(path, `protected path ${path}`);
    if (protectedNames.has(path.toLocaleLowerCase('en-US'))) fail(`manifest has case-ambiguous protected path: ${path}`);
    protectedNames.add(path.toLocaleLowerCase('en-US')); fileRecord(record, `protected file ${path}`);
  }
  const redirects = `${m.assetRoot}/_redirects`;
  if (!m.assets['_redirects'] || !m.protectedFiles[redirects]) fail(`manifest must record _redirects in assets and ${redirects} as a protected redirect file`);
  if (stableJson(m.assets['_redirects']) !== stableJson(m.protectedFiles[redirects])) fail('redirect asset and protected-file baseline records disagree');
  if (!m.protectedFiles['src/index.js'] || !m.protectedFiles['wrangler.toml']) fail('manifest must protect src/index.js and wrangler.toml');
  return m;
}

function validateEvidence(e, rawManifest, m, expectedVersion, publicKeyPem) {
  if (!plainObject(e) || e.schema !== SCHEMA_EVIDENCE || !plainObject(e.statement)) fail(`verification evidence schema must be ${SCHEMA_EVIDENCE}`);
  const s = e.statement;
  if (s.worker !== 'newpurely' || s.productionVersion !== expectedVersion || s.productionVersion !== m.productionVersion) fail('production version evidence is missing or mismatched');
  if (!UUID.test(expectedVersion ?? '')) fail('production Worker version identifier is invalid');
  if (typeof s.manifestSha256 !== 'string' || !HEX256.test(s.manifestSha256) || s.manifestSha256.toLowerCase() !== sha256(rawManifest)) fail('verification evidence does not bind the exact manifest bytes');
  if (typeof s.verifiedAt !== 'string' || !Number.isFinite(Date.parse(s.verifiedAt)) || typeof s.verifier !== 'string' || !s.verifier.trim() || typeof s.method !== 'string' || !s.method.trim()) fail('verification evidence is incomplete');
  if (typeof e.signature !== 'string' || !/^[A-Za-z0-9_-]+$/.test(e.signature)) fail('verification evidence signature is missing or malformed');
  if (!publicKeyPem) fail('BLOCKED: no independently trusted evidence-signing public key is pinned in this checker');
  let key;
  try { key = createPublicKey(publicKeyPem); } catch { fail('pinned evidence public key is invalid'); }
  let ok = false;
  try { ok = verifySignature(null, Buffer.from(stableJson(s)), key, Buffer.from(e.signature, 'base64url')); } catch { /* fail below */ }
  if (!ok) fail('verification evidence signature is invalid for the pinned trust key');
}

async function walkFiles(root, relativePrefix = '') {
  const found = new Map();
  async function walk(dir, prefix) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { fail(`package directory is missing or unreadable: ${prefix || root}`); }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      validRelPath(rel, `package path ${rel}`);
      const abs = join(dir, entry.name);
      const st = await lstat(abs);
      if (st.isSymbolicLink() || st.isReparsePoint?.()) fail(`package contains a link/reparse point: ${rel}`);
      if (st.isDirectory()) await walk(abs, rel);
      else if (st.isFile()) {
        const folded = rel.toLocaleLowerCase('en-US'); if ([...found.keys()].some((k) => k.toLocaleLowerCase('en-US') === folded)) fail(`package has case-ambiguous path: ${rel}`);
        const bytes = await readFile(abs); found.set(rel, { size: bytes.length, sha256: sha256(bytes) });
      } else fail(`package contains a special file: ${rel}`);
    }
  }
  await walk(root, relativePrefix);
  return found;
}

function fp(record) { return record ? `${record.size}:${record.sha256}` : null; }
function actualVersion(label) { if (!UUID.test(label ?? '')) fail('a valid --worker-version UUID is required'); return label.toLowerCase(); }

export async function runPreflight({ packagePath, manifestPath, evidencePath, allowlistPath, workerVersion, trustedPublicKeyPem = null }) {
  for (const [label, path] of [['package', packagePath], ['manifest', manifestPath], ['evidence', evidencePath], ['allowlist', allowlistPath]]) {
    if (typeof path !== 'string' || !path.trim() || !isAbsolute(path)) fail(`${label} path must be explicit and absolute`);
  }
  const version = actualVersion(workerVersion);
  const [{ raw: manifestRaw, parsed: manifest }, { parsed: evidence }, { parsed: allowlist }] = await Promise.all([
    readJson(manifestPath, 'production manifest'), readJson(evidencePath, 'production verification evidence'), readJson(allowlistPath, 'change allowlist'),
  ]);
  validateManifest(manifest);
  validateEvidence(evidence, manifestRaw, manifest, version, trustedPublicKeyPem);
  if (!plainObject(allowlist) || allowlist.schema !== 'pcm-approved-changes/v1' || !Array.isArray(allowlist.changes)) fail('allowlist schema or changes list is invalid');
  const approvals = new Map();
  for (const item of allowlist.changes) {
    if (!plainObject(item) || typeof item.path !== 'string' || typeof item.reason !== 'string' || !item.reason.trim() || !Object.hasOwn(item, 'before') || !Object.hasOwn(item, 'after')) fail('each allowlist change needs path, before, after, and a nonempty reason');
    validRelPath(item.path, 'allowlist path');
    if (item.before !== null && (typeof item.before !== 'string' || !/^\d+:[0-9a-f]{64}$/i.test(item.before))) fail(`allowlist before fingerprint is invalid for ${item.path}`);
    if (item.after !== null && (typeof item.after !== 'string' || !/^\d+:[0-9a-f]{64}$/i.test(item.after))) fail(`allowlist after fingerprint is invalid for ${item.path}`);
    const folded = item.path.toLocaleLowerCase('en-US'); if (approvals.has(folded)) fail(`allowlist has duplicate/case-ambiguous path: ${item.path}`);
    approvals.set(folded, { ...item, path: item.path });
  }
  const root = resolve(packagePath);
  const assetsRoot = resolve(root, manifest.assetRoot);
  if (relative(root, assetsRoot).startsWith(`..${sep}`) || assetsRoot === root) fail('assetRoot escapes or aliases package root');
  const packageAssets = await walkFiles(assetsRoot);
  const protectedPaths = Object.keys(manifest.protectedFiles);
  const allPackageFiles = await walkFiles(root);
  // Package-root inventory is checked independently so extras outside site-copy are
  // reported as unapproved differences instead of being silently ignored.
  const rows = [];
  const compare = (path, baseline, proposed, category) => {
    const before = fp(baseline); const after = fp(proposed);
    if (before === after) return;
    const approval = approvals.get(path.toLocaleLowerCase('en-US'));
    const approved = Boolean(approval && approval.path === path && approval.before === before && approval.after === after);
    rows.push({ path, category, before, after, approved, reason: approved ? approval.reason : null });
    if (approved) approvals.delete(path.toLocaleLowerCase('en-US'));
  };
  const assetPaths = new Set([...Object.keys(manifest.assets), ...packageAssets.keys()]);
  for (const path of [...assetPaths].sort()) compare(`${manifest.assetRoot}/${path}`, manifest.assets[path], packageAssets.get(path), path === '_redirects' ? 'redirect/asset' : 'asset');
  for (const path of protectedPaths.sort()) {
    if (path === `${manifest.assetRoot}/_redirects`) continue; // Already compared as an asset; its baseline role was cross-checked above.
    const bytes = await readFile(join(root, ...path.split('/'))).catch(() => null);
    const proposed = bytes === null ? null : { size: bytes.length, sha256: sha256(bytes) };
    compare(path, manifest.protectedFiles[path], proposed, path.endsWith('/_redirects') ? 'redirect' : path === 'wrangler.toml' ? 'Worker configuration' : path === 'src/index.js' ? 'Worker source' : 'protected file');
  }
  for (const [path, record] of allPackageFiles) {
    if (!path.startsWith(`${manifest.assetRoot}/`) && !protectedPaths.includes(path)) {
      rows.push({ path, category: 'unexpected package input', before: null, after: fp(record), approved: false, reason: null });
    }
  }
  for (const approval of approvals.values()) fail(`allowlist entry did not match an observed change exactly: ${approval.path}`);
  return { worker: manifest.worker, productionVersion: version, differences: rows, passed: rows.every((r) => r.approved), checks: { signatureVerified: true, manifestBoundBySha256: true, packageReadOnly: true, offline: true } };
}

function argMap(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]; if (!key.startsWith('--') || !argv[i + 1] || argv[i + 1].startsWith('--')) fail(`invalid or incomplete argument: ${key}`);
    if (Object.hasOwn(out, key)) fail(`duplicate argument: ${key}`); out[key] = argv[++i];
  }
  return out;
}

async function main() {
  const args = argMap(process.argv.slice(2));
  if (args['--help'] === 'true') {
    console.log('Usage: node preflight.mjs --package ABS_DIR --manifest ABS_FILE --evidence ABS_FILE --allowlist ABS_FILE --worker-version UUID'); return;
  }
  const required = ['--package', '--manifest', '--evidence', '--allowlist', '--worker-version'];
  for (const key of required) if (!args[key]) fail(`required argument missing: ${key}`);
  for (const key of Object.keys(args)) if (!required.includes(key)) fail(`unknown argument: ${key}`);
  const result = await runPreflight({ packagePath: args['--package'], manifestPath: args['--manifest'], evidencePath: args['--evidence'], allowlistPath: args['--allowlist'], workerVersion: args['--worker-version'], trustedPublicKeyPem: PINNED_EVIDENCE_PUBLIC_KEY_PEM });
  for (const diff of result.differences) console.log(`${diff.approved ? 'APPROVED' : 'BLOCKED'} ${diff.category} ${diff.path} | ${diff.before ?? 'ABSENT'} -> ${diff.after ?? 'ABSENT'}${diff.reason ? ` | ${diff.reason}` : ''}`);
  if (!result.differences.length) console.log(`PASS ${result.worker}@${result.productionVersion}: package matches authenticated production baseline`);
  else if (result.passed) console.log(`PASS ${result.worker}@${result.productionVersion}: all ${result.differences.length} differences exactly allowlisted`);
  else console.log(`BLOCKED ${result.worker}@${result.productionVersion}: one or more differences are unapproved`);
  if (!result.passed) process.exitCode = 1;
}

const invoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main().catch((error) => { console.error(`BLOCKED: ${error.message}`); process.exitCode = 1; });
