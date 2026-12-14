import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson, PINNED_AUTHORITY_PAYLOAD_SHA256, PINNED_OWNER_PUBLIC_KEY_DER_SHA256, verifyProductionRouteOwnership, verifyRouteOwnershipAuthority } from './route-ownership-authority.mjs';

const toolDir = new URL('.', import.meta.url);
const repoRoot = fileURLToPath(new URL('../..', toolDir));
const authorityDir = fileURLToPath(toolDir);
const names = ['route-ownership-authority.json', 'route-ownership-provenance.json', 'route-ownership-snapshot.json'];
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const pair = generateKeyPairSync('ed25519');
const publicPem = pair.publicKey.export({ format: 'pem', type: 'spki' }).toString();
const publicDerSha256 = sha(pair.publicKey.export({ format: 'der', type: 'spki' }));
const attackerPair = generateKeyPairSync('ed25519');
const attackerPublicPem = attackerPair.publicKey.export({ format: 'pem', type: 'spki' }).toString();
const canonicalBytes = (value) => Buffer.from(`${canonicalJson(value)}\n`, 'utf8');
function git(root, ...args) {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(result.stderr || `git ${args[0]} failed`);
  return result.stdout.trim();
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'pcm-route-ownership-authority-'));
  const base = join(root, 'tools', 'deployment-preflight');
  await (await import('node:fs/promises')).mkdir(base, { recursive: true });
  await (await import('node:fs/promises')).mkdir(join(root, 'tools'), { recursive: true });
  for (const name of names) await copyFile(join(authorityDir, name), join(base, name));
  await copyFile(join(repoRoot, 'tools', 'route-page-ownership.mjs'), join(root, 'tools', 'route-page-ownership.mjs'));
  const authorityBytes = await readFile(join(base, 'route-ownership-authority.json'));
  await writeFile(join(base, 'route-ownership-authority.sig'), sign(null, authorityBytes, pair.privateKey));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, base };
}
async function resign(f, mutate = () => {}) {
  const path = join(f.base, 'route-ownership-authority.json');
  const authority = JSON.parse(await readFile(path, 'utf8'));
  await mutate(authority, f);
  const bytes = canonicalBytes(authority);
  await writeFile(path, bytes);
  await writeFile(join(f.base, 'route-ownership-authority.sig'), sign(null, bytes, pair.privateKey));
}
async function resignCapsule(f, mutate) {
  const path = join(f.base, 'route-ownership-provenance.json');
  const capsule = JSON.parse(await readFile(path, 'utf8'));
  await mutate(capsule);
  const bytes = canonicalBytes(capsule);
  await writeFile(path, bytes);
  await resign(f, (authority) => { authority.provenanceCapsuleSha256 = sha(bytes); });
}
async function verify(root = '', authorityPin = PINNED_AUTHORITY_PAYLOAD_SHA256) {
  return verifyRouteOwnershipAuthority({ root, trustedPublicKeyPem: publicPem, trustedPublicKeyDerSha256: publicDerSha256, trustedAuthorityPayloadSha256: authorityPin });
}
async function expectReject(t, mutate, pattern, allowUpdatedAuthorityPin = false) {
  await t.test('rejects ' + pattern.source, async (subtest) => {
    const f = await fixture(subtest);
    await mutate(f);
    const pin = allowUpdatedAuthorityPin ? sha(await readFile(join(f.base, 'route-ownership-authority.json'))) : PINNED_AUTHORITY_PAYLOAD_SHA256;
    await assert.rejects(verify(f.root, pin), pattern);
  });
}

test('portable authority verifies in an isolated checkout without a Git directory', async (t) => {
  const f = await fixture(t);
  assert.equal(await import('node:fs/promises').then(({ stat }) => stat(join(f.root, '.git')).then(() => true, () => false)), false);
  const authority = await JSON.parse(await readFile(join(f.base, 'route-ownership-authority.json'), 'utf8'));
  await writeFile(join(f.base, 'route-ownership-authority.sig'), sign(null, canonicalBytes(authority), pair.privateKey));
  const verified = await verify(f.root);
  assert.equal(verified.snapshot.routes.length, 64);
  assert.equal(verified.authoritySha256, sha(canonicalBytes(authority)));

  await copyFile(join(authorityDir, 'route-ownership.mjs'), join(f.root, 'tools', 'deployment-preflight', 'route-ownership.mjs'));
  const authorityModule = join(f.root, 'tools', 'deployment-preflight', 'route-ownership-authority.mjs');
  await copyFile(join(authorityDir, 'route-ownership-authority.mjs'), authorityModule);
  const implementationSource = await readFile(authorityModule, 'utf8');
  const currentPin = `export const PINNED_OWNER_PUBLIC_KEY_DER_SHA256 = '${PINNED_OWNER_PUBLIC_KEY_DER_SHA256}';`;
  assert.equal(implementationSource.split(currentPin).length - 1, 1, 'the production owner-key pin must be present exactly once');
  const implementation = implementationSource.replace(
    currentPin,
    `export const PINNED_OWNER_PUBLIC_KEY_DER_SHA256 = '${publicDerSha256}';`,
  );
  await writeFile(authorityModule, implementation);
  await writeFile(join(f.base, 'route-ownership-owner-public-key.pem'), publicPem);
  const imported = spawnSync(process.execPath, ['--input-type=module', '-e', "const m=await import('./tools/deployment-preflight/route-ownership.mjs');if(m.routeOwnershipByUrl.size!==64)process.exit(9);"], { cwd: f.root, encoding: 'utf8', windowsHide: true });
  assert.equal(imported.status, 0, imported.stderr || imported.stdout);
});

test('production ownership verifies the owner signature in an isolated checkout without Git history', async (t) => {
  const f = await fixture(t);
  await copyFile(join(authorityDir, 'route-ownership-authority.sig'), join(f.base, 'route-ownership-authority.sig'));
  await copyFile(join(authorityDir, 'route-ownership-owner-public-key.pem'), join(f.base, 'route-ownership-owner-public-key.pem'));
  const verified = await verifyProductionRouteOwnership(f.root);
  assert.equal(verified.snapshot.routes.length, 64);
  assert.equal(verified.authoritySha256, PINNED_AUTHORITY_PAYLOAD_SHA256);
  assert.equal(await import('node:fs/promises').then(({ stat }) => stat(join(f.root, '.git')).then(() => true, () => false)), false);
});

test('production ownership fails closed when the pinned owner public key is missing', async (t) => {
  const f = await fixture(t);
  await assert.rejects(verifyProductionRouteOwnership(f.root), /pinned owner public key file is missing/);
});

test('authority inputs retain exact bytes through a core.autocrlf=true Git index checkout', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'pcm-route-ownership-eol-'));
  const paths = [
    '.gitattributes',
    'tools/route-page-ownership.mjs',
    'tools/deployment-preflight/route-ownership-snapshot.json',
    'tools/deployment-preflight/route-ownership-authority.json',
    'tools/deployment-preflight/route-ownership-provenance.json',
  ];
  const before = new Map();
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const path of paths) {
    const target = join(root, ...path.split('/'));
    await mkdir(join(target, '..'), { recursive: true });
    await copyFile(join(repoRoot, path), target);
    before.set(path, sha(await readFile(target)));
  }
  git(root, 'init', '--quiet');
  git(root, 'config', 'core.autocrlf', 'true');
  git(root, 'add', '--', ...paths);
  for (const path of paths.slice(1)) await rm(join(root, ...path.split('/')));
  git(root, 'checkout-index', '--force', '--all');
  for (const path of paths.slice(1)) assert.equal(sha(await readFile(join(root, ...path.split('/')))), before.get(path), `${path} must survive checkout byte-for-byte`);
});

test('pinned Ed25519 key and signatures reject substituted keys, source, records, or fingerprints', async (t) => {
  await expectReject(t, async (f) => {
    const authority = JSON.parse(await readFile(join(f.base, 'route-ownership-authority.json'), 'utf8'));
    const bytes = canonicalBytes(authority);
    await writeFile(join(f.base, 'route-ownership-authority.sig'), sign(null, bytes, attackerPair.privateKey));
  }, /signature is invalid/);
  await expectReject(t, async (f) => {
    const path = join(f.base, 'route-ownership-authority.sig');
    const signature = await readFile(path);
    signature[0] ^= 0xff;
    await writeFile(path, signature);
  }, /signature is invalid/);
  await expectReject(t, async (f) => {
    await writeFile(join(f.root, 'tools', 'route-page-ownership.mjs'), 'tampered source');
  }, /historical source fingerprints are invalid|registry blob and checked-out source disagree/);
  await expectReject(t, async (f) => {
    const path = join(f.base, 'route-ownership-snapshot.json');
    const snapshot = JSON.parse(await readFile(path, 'utf8'));
    snapshot.routes[0].owner = 'unauthorized-writer';
    await writeFile(path, JSON.stringify(snapshot));
  }, /ownership snapshot fingerprint mismatch/);
  await expectReject(t, async (f) => {
    await resign(f, (authority) => { authority.mappingSha256 = '0'.repeat(64); });
  }, /snapshot mapping or historical source binding mismatch/, true);
  await expectReject(t, async (f) => {
    await resign(f, (authority) => { authority.historicalSource.sha256 = '0'.repeat(64); });
  }, /historical source fingerprints are invalid/, true);
  await expectReject(t, async (f) => {
    const authority = JSON.parse(await readFile(join(f.base, 'route-ownership-authority.json'), 'utf8'));
    const bytes = canonicalBytes(authority);
    await writeFile(join(f.base, 'route-ownership-authority.sig'), sign(null, bytes, attackerPair.privateKey));
    await assert.rejects(verifyRouteOwnershipAuthority({ root: f.root, trustedPublicKeyPem: attackerPublicPem, trustedPublicKeyDerSha256: publicDerSha256, trustedAuthorityPayloadSha256: PINNED_AUTHORITY_PAYLOAD_SHA256 }), /pinned owner public-key fingerprint mismatch/);
  }, /signature is invalid/);
  await expectReject(t, async (f) => {
    await writeFile(join(f.root, 'tools', 'route-page-ownership.mjs'), 'replacement source');
    const bytes = await readFile(join(f.root, 'tools', 'route-page-ownership.mjs'));
    const authority = JSON.parse(await readFile(join(f.base, 'route-ownership-authority.json'), 'utf8'));
    authority.historicalSource.byteLength = bytes.length;
    authority.historicalSource.sha256 = sha(bytes);
    const replacement = canonicalBytes(authority);
    await writeFile(join(f.base, 'route-ownership-authority.json'), replacement);
    await writeFile(join(f.base, 'route-ownership-authority.sig'), sign(null, replacement, attackerPair.privateKey));
  }, /authority signature is invalid/, true);
});

test('missing evidence and malformed or ambiguous payloads fail closed', async (t) => {
  await expectReject(t, async (f) => { await rm(join(f.base, 'route-ownership-authority.sig')); }, /authority signature is missing/);
  await expectReject(t, async (f) => { await rm(join(f.base, 'route-ownership-provenance.json')); }, /provenance capsule is missing/);
  await expectReject(t, async (f) => { await rm(join(f.base, 'route-ownership-authority.json')); }, /authority payload is missing/);
  await expectReject(t, async (f) => {
    await writeFile(join(f.base, 'route-ownership-authority.json'), '{"schema":"bad","schema":"duplicate"}\n');
  }, /canonical encoding/, true);
  await expectReject(t, async (f) => {
    await resign(f, (authority) => { authority.unapprovedField = true; });
  }, /schema or approval metadata is unsupported/, true);
});

test('authenticated provenance capsule rejects altered commit, ancestry, tree, and blob evidence', async (t) => {
  await expectReject(t, async (f) => {
    const path = join(f.base, 'route-ownership-provenance.json');
    const capsule = JSON.parse(await readFile(path, 'utf8'));
    capsule.historicalCommit = '0'.repeat(40);
    await writeFile(path, canonicalBytes(capsule));
  }, /provenance capsule fingerprint mismatch/);
  await expectReject(t, async (f) => {
    await resignCapsule(f, (capsule) => { capsule.commitChain[0].objectBase64 = Buffer.from('not a commit').toString('base64'); });
  }, /Git object identity is invalid/, true);
  await expectReject(t, async (f) => {
    await resignCapsule(f, (capsule) => { capsule.commitChain.splice(1, 1); });
  }, /parent-linked ancestry path/, true);
  await expectReject(t, async (f) => {
    await resignCapsule(f, (capsule) => { capsule.historicalTreePath[0].oid = '0'.repeat(40); });
  }, /Git object identity is invalid/, true);
  await expectReject(t, async (f) => {
    await resignCapsule(f, (capsule) => { capsule.approvedTreePath[1].oid = '0'.repeat(40); });
  }, /approved revision tree proof does not contain the expected tools directory/, true);
  await expectReject(t, async (f) => {
    await resignCapsule(f, (capsule) => { capsule.registryBlob.oid = '0'.repeat(40); });
  }, /Git object identity is invalid/, true);
});
