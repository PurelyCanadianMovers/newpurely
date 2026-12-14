import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash, sign } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPreflight } from './preflight.mjs';

const VERSION = 'cde7ee6c-3911-4730-8125-65ebaaf18896';
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
const fp = (bytes) => `${bytes.length}:${createHash('sha256').update(bytes).digest('hex')}`;
const record = (bytes) => ({ size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'pcm-preflight-test-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const pkg = join(base, 'package');
  await mkdir(join(pkg, 'site-copy', 'assets'), { recursive: true });
  await mkdir(join(pkg, 'src'), { recursive: true });
  const initial = {
    'site-copy/index.html': Buffer.from('<h1>Home</h1>'),
    'site-copy/_redirects': Buffer.from('/old /new 301\n'),
    'site-copy/assets/app.js': Buffer.from('console.log("base")'),
    'src/index.js': Buffer.from('export default { fetch() { return new Response("ok") } }'),
    'wrangler.toml': Buffer.from('name = "newpurely"\nmain = "src/index.js"\n[assets]\ndirectory = "./site-copy"\n'),
  };
  for (const [path, bytes] of Object.entries(initial)) { await mkdir(join(pkg, ...path.split('/')).replace(/\\[^\\]+$/, ''), { recursive: true }).catch(() => {}); await writeFile(join(pkg, ...path.split('/')), bytes); }
  const assetRecords = {};
  for (const path of ['index.html', '_redirects', 'assets/app.js']) assetRecords[path] = record(initial[`site-copy/${path}`]);
  const manifest = {
    schema: 'pcm-deployment-baseline/v1', worker: 'newpurely', productionVersion: VERSION,
    assetRoot: 'site-copy', assets: assetRecords,
    protectedFiles: { 'site-copy/_redirects': record(initial['site-copy/_redirects']), 'src/index.js': record(initial['src/index.js']), 'wrangler.toml': record(initial['wrangler.toml']) },
  };
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
  const manifestPath = join(base, 'manifest.json'); await writeFile(manifestPath, manifestBytes);
  const statement = {
    worker: 'newpurely', productionVersion: VERSION,
    manifestSha256: createHash('sha256').update(manifestBytes).digest('hex'),
    verifiedAt: '2026-10-14T00:00:00.000Z', verifier: 'synthetic test signer', method: 'test fixture signature',
  };
  const evidence = { schema: 'pcm-production-verification/v1', statement, signature: sign(null, Buffer.from(JSON.stringify(statement)), privateKey).toString('base64url') };
  const evidencePath = join(base, 'evidence.json'); await writeFile(evidencePath, JSON.stringify(evidence, null, 2));
  const allowlistPath = join(base, 'allowlist.json');
  const writeAllowlist = async (changes = []) => writeFile(allowlistPath, JSON.stringify({ schema: 'pcm-approved-changes/v1', changes }, null, 2));
  await writeAllowlist();
  const run = (overrides = {}) => runPreflight({ packagePath: pkg, manifestPath, evidencePath, allowlistPath, workerVersion: VERSION, trustedPublicKeyPem: publicKeyPem, ...overrides });
  return { base, pkg, initial, manifest, manifestPath, evidencePath, allowlistPath, writeAllowlist, run };
}

async function put(f, path, contents) { await writeFile(join(f.pkg, ...path.split('/')), contents); }

test('identical package passes with signed exact-version evidence', async (t) => {
  const f = await fixture(t); const result = await f.run();
  assert.equal(result.passed, true); assert.deepEqual(result.differences, []);
});

test('exactly approved modification passes', async (t) => {
  const f = await fixture(t); const path = 'site-copy/assets/app.js'; const changed = Buffer.from('console.log("approved")'); await put(f, path, changed);
  const before = fp(f.initial[path]); await f.writeAllowlist([{ path, before, after: fp(changed), reason: 'synthetic approved asset edit' }]);
  const result = await f.run(); assert.equal(result.passed, true); assert.equal(result.differences[0].approved, true);
});

test('unapproved modification blocks', async (t) => {
  const f = await fixture(t); await put(f, 'site-copy/index.html', Buffer.from('<h1>changed</h1>'));
  const result = await f.run(); assert.equal(result.passed, false); assert.equal(result.differences[0].approved, false);
});

test('unexpected new asset blocks', async (t) => {
  const f = await fixture(t); await put(f, 'site-copy/assets/new.js', Buffer.from('new'));
  const result = await f.run(); assert.equal(result.passed, false); assert.match(result.differences[0].path, /new\.js$/);
});

test('missing asset blocks', async (t) => {
  const f = await fixture(t); await rm(join(f.pkg, 'site-copy/assets/app.js'));
  const result = await f.run(); assert.equal(result.passed, false); assert.equal(result.differences[0].after, null);
});

test('unexpected redirect change blocks', async (t) => {
  const f = await fixture(t); await put(f, 'site-copy/_redirects', Buffer.from('/old /other 301\n'));
  const result = await f.run(); assert.equal(result.passed, false); assert.ok(result.differences.some((d) => d.category === 'redirect/asset'));
});

test('unexpected Worker source change blocks', async (t) => {
  const f = await fixture(t); await put(f, 'src/index.js', Buffer.from('export default { fetch() { return new Response("different") } }'));
  const result = await f.run(); assert.equal(result.passed, false); assert.ok(result.differences.some((d) => d.category === 'Worker source'));
});

test('unexpected Worker configuration change blocks', async (t) => {
  const f = await fixture(t); await put(f, 'wrangler.toml', Buffer.from('name = "wrong-worker"\n'));
  const result = await f.run(); assert.equal(result.passed, false); assert.ok(result.differences.some((d) => d.category === 'Worker configuration'));
});

test('missing or mismatched production version evidence blocks', async (t) => {
  const f = await fixture(t);
  await assert.rejects(f.run({ workerVersion: undefined }), /valid --worker-version/);
  await assert.rejects(f.run({ workerVersion: 'bc50ed35-d23f-4cd5-84cc-15d7e3604787' }), /mismatched/);
});

test('invalid or incomplete manifest blocks', async (t) => {
  const f = await fixture(t); await writeFile(f.manifestPath, '{"schema":"pcm-deployment-baseline/v1","schema":"ambiguous"}');
  await assert.rejects(f.run(), /duplicate JSON key/);
  await writeFile(f.manifestPath, JSON.stringify({ schema: 'pcm-deployment-baseline/v1' }));
  await assert.rejects(f.run(), /worker newpurely/);
});

test('modified manifest without matching signed evidence blocks', async (t) => {
  const f = await fixture(t); const m = JSON.parse(await readFile(f.manifestPath, 'utf8')); m.assets['index.html'].size++;
  await writeFile(f.manifestPath, JSON.stringify(m));
  await assert.rejects(f.run(), /does not bind the exact manifest bytes/);
});

test('allowlisted differences require exact before/after and stale entries block', async (t) => {
  const f = await fixture(t); const path = 'site-copy/assets/app.js'; const changed = Buffer.from('console.log("approved")'); await put(f, path, changed);
  await f.writeAllowlist([{ path, before: '1:' + '0'.repeat(64), after: fp(changed), reason: 'wrong before hash' }]);
  await assert.rejects(f.run(), /allowlist entry did not match/);
});

test('missing verification evidence blocks', async (t) => {
  const f = await fixture(t);
  await assert.rejects(f.run({ evidencePath: join(f.base, 'not-present.json') }), /missing or unreadable/);
});

test('production CLI refuses synthetic keys while its trust anchor is unset', async (t) => {
  const f = await fixture(t);
  const script = fileURLToPath(new URL('./preflight.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [script,
    '--package', f.pkg, '--manifest', f.manifestPath, '--evidence', f.evidencePath,
    '--allowlist', f.allowlistPath, '--worker-version', VERSION], { encoding: 'utf8' });
  assert.notEqual(run.status, 0); assert.match(run.stderr, /no independently trusted evidence-signing public key/);
});

test('unmanifested package-root input is reported and blocks', async (t) => {
  const f = await fixture(t); await put(f, 'notes.txt', Buffer.from('not deploy input'));
  const result = await f.run(); assert.equal(result.passed, false);
  assert.ok(result.differences.some((d) => d.path === 'notes.txt' && d.category === 'unexpected package input' && !d.approved));
});
