#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { canonicalJson, ownershipMappingSha256, ROUTE_AUTHORITY_KEY_ID, ROUTE_AUTHORITY_PURPOSE, ROUTE_AUTHORITY_SCHEMA, ROUTE_PROVENANCE_SCHEMA } from './route-ownership-authority.mjs';

const registryPath = 'tools/route-page-ownership.mjs';
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
function git(sourceRoot, ...args) {
  const result = spawnSync('git', ['-C', sourceRoot, ...args], { encoding: null, windowsHide: true });
  if (result.error || result.status !== 0) throw new Error(`git ${args[0]} failed against the specified preserved source repository`);
  return result.stdout;
}
function object(type, oid, sourceRoot) {
  const bytes = git(sourceRoot, 'cat-file', type, oid);
  const actual = createHash('sha1').update(Buffer.concat([Buffer.from(`${type} ${bytes.length}\0`, 'ascii'), bytes])).digest('hex');
  if (actual !== oid) throw new Error(`Git object identity mismatch for ${type} ${oid}`);
  return { oid, objectBase64: bytes.toString('base64') };
}
function commitParents(raw) {
  const header = raw.subarray(0, raw.indexOf(Buffer.from('\n\n'))).toString('ascii');
  return [...header.matchAll(/^parent ([0-9a-f]{40})$/gm)].map((m) => m[1]);
}
function commitTree(raw) {
  return /^tree ([0-9a-f]{40})$/m.exec(raw.subarray(0, raw.indexOf(Buffer.from('\n\n'))).toString('ascii'))?.[1];
}
function treeEntry(raw, name) {
  let offset = 0;
  while (offset < raw.length) {
    const space = raw.indexOf(0x20, offset), nul = raw.indexOf(0x00, space + 1);
    if (space < 0 || nul < 0 || nul + 21 > raw.length) throw new Error('Malformed Git tree object in preserved source repository');
    const mode = raw.subarray(offset, space).toString('ascii');
    const entryName = raw.subarray(space + 1, nul).toString('utf8');
    const oid = raw.subarray(nul + 1, nul + 21).toString('hex');
    if (entryName === name) return { mode, oid };
    offset = nul + 21;
  }
  return null;
}
function isAncestor(sourceRoot, ancestor, descendant) {
  const result = spawnSync('git', ['-C', sourceRoot, 'merge-base', '--is-ancestor', ancestor, descendant], { windowsHide: true });
  if (result.error) throw result.error;
  return result.status === 0;
}
function parentLinkedChain(sourceRoot, historicalCommit, approvedToolingRevision) {
  if (!isAncestor(sourceRoot, historicalCommit, approvedToolingRevision)) throw new Error('Historical ownership commit is not an ancestor of the approved tooling revision');
  const reverse = [];
  let current = approvedToolingRevision;
  for (let guard = 0; guard < 1000; guard++) {
    reverse.push(object('commit', current, sourceRoot));
    if (current === historicalCommit) return reverse.reverse();
    const raw = Buffer.from(reverse.at(-1).objectBase64, 'base64');
    const parents = commitParents(raw);
    const next = parents.find((parent) => isAncestor(sourceRoot, historicalCommit, parent));
    if (!next) throw new Error('Unable to construct a parent-linked path from the historical commit to the approved tooling revision');
    current = next;
  }
  throw new Error('Historical ancestry proof exceeded the safe traversal limit');
}
function treeProofForCommit(sourceRoot, commitRaw, registryBlobOid) {
  const rootOid = commitTree(commitRaw);
  if (!rootOid) throw new Error('Bound commit has no root tree');
  const rootTree = object('tree', rootOid, sourceRoot);
  const toolsEntry = treeEntry(Buffer.from(rootTree.objectBase64, 'base64'), 'tools');
  if (!toolsEntry || toolsEntry.mode !== '40000') throw new Error('Bound commit tree does not contain the expected tools directory');
  const toolsTree = object('tree', toolsEntry.oid, sourceRoot);
  const registryEntry = treeEntry(Buffer.from(toolsTree.objectBase64, 'base64'), 'route-page-ownership.mjs');
  if (!registryEntry || !['100644', '100755'].includes(registryEntry.mode) || registryEntry.oid !== registryBlobOid) throw new Error('Bound commit tree does not identify the expected historical registry blob');
  return [rootTree, toolsTree];
}
function canonicalFile(value) { return Buffer.from(`${canonicalJson(value)}\n`, 'utf8'); }

const argv = process.argv.slice(2);
const [sourceRoot, historicalCommit, approvedToolingRevision] = argv;
const option = (name) => { const i = argv.indexOf(name); return i < 0 ? null : argv[i + 1] ?? null; };
if (!sourceRoot || !/^[0-9a-f]{40}$/.test(historicalCommit ?? '') || !/^[0-9a-f]{40}$/.test(approvedToolingRevision ?? '')
    || (argv.includes('--output-dir') && !option('--output-dir')) || (argv.includes('--snapshot') && !option('--snapshot'))) {
  throw new Error('Usage: node prepare-route-ownership-authority.mjs <source-repository> <historical-commit> <approved-tooling-revision> [--snapshot <snapshot.json>] [--output-dir <empty-output-directory>]');
}
const outputRoot = resolve(option('--output-dir') ?? join(repoRoot, 'tools', 'deployment-preflight'));
const snapshotPath = resolve(option('--snapshot') ?? join(repoRoot, 'tools', 'deployment-preflight', 'route-ownership-snapshot.json'));
await mkdir(outputRoot, { recursive: true });
const sourceBytes = git(sourceRoot, 'show', `${historicalCommit}:${registryPath}`);
const registrySha256 = sha256(sourceBytes);
const historicalBlobOid = git(sourceRoot, 'rev-parse', `${historicalCommit}:${registryPath}`).toString('ascii').trim();
const sourceHeadBlob = git(sourceRoot, 'rev-parse', `${approvedToolingRevision}:${registryPath}`).toString('ascii').trim();
if (sourceHeadBlob !== historicalBlobOid) throw new Error('Approved tooling revision does not retain the exact historical registry blob');
const registryBlob = object('blob', historicalBlobOid, sourceRoot);
if (!Buffer.from(registryBlob.objectBase64, 'base64').equals(sourceBytes)) throw new Error('Historical source blob bytes differ from the resolved source bytes');
const chain = parentLinkedChain(sourceRoot, historicalCommit, approvedToolingRevision);
const historicalTreePath = treeProofForCommit(sourceRoot, Buffer.from(chain[0].objectBase64, 'base64'), historicalBlobOid);
const approvedTreePath = treeProofForCommit(sourceRoot, Buffer.from(chain.at(-1).objectBase64, 'base64'), historicalBlobOid);

const snapshotBytes = await readFile(snapshotPath);
const snapshot = JSON.parse(snapshotBytes.toString('utf8'));
const snapshotSha256 = sha256(snapshotBytes);
if (!Array.isArray(snapshot.routes) || snapshot.routes.length < 1 || snapshot.source?.commit !== historicalCommit || snapshot.source?.registryPath !== registryPath || snapshot.source?.registryBlobObjectId !== historicalBlobOid) throw new Error('Ownership snapshot source or route count differs from the approved historical state');
const capsule = {
  schema: ROUTE_PROVENANCE_SCHEMA,
  historicalCommit,
  approvedToolingRevision,
  registryPath,
  commitChain: chain,
  historicalTreePath,
  approvedTreePath,
  registryBlob,
};
const capsuleBytes = canonicalFile(capsule);
const payload = {
  schema: ROUTE_AUTHORITY_SCHEMA,
  purpose: ROUTE_AUTHORITY_PURPOSE,
  signerKeyId: ROUTE_AUTHORITY_KEY_ID,
  approvedToolingRevision,
  historicalSource: { commit: historicalCommit, registryPath, gitBlobOid: historicalBlobOid, byteLength: sourceBytes.length, sha256: registrySha256 },
  provenanceCapsuleSha256: sha256(capsuleBytes),
  snapshotSha256,
  mappingSha256: ownershipMappingSha256(snapshot),
  routeCount: snapshot.routes.length,
  approval: {
    approver: 'Ed',
    role: 'business-owner',
    statement: 'Signing this exact payload constitutes approval of the route ownership authority and the attestation of historical provenance.',
  },
};
const payloadBytes = canonicalFile(payload);
const capsulePath = join(outputRoot, 'route-ownership-provenance.json');
const payloadPath = join(outputRoot, 'route-ownership-authority.json');
await writeFile(capsulePath, capsuleBytes, { flag: 'wx' });
await writeFile(payloadPath, payloadBytes, { flag: 'wx' });
console.log(JSON.stringify({
  status: 'OWNER_SIGNATURE_REQUIRED',
  historicalCommit,
  approvedToolingRevision,
  historicalBlobOid,
  sourceByteLength: sourceBytes.length,
  sourceSha256: registrySha256,
  snapshotSha256,
  mappingSha256: payload.mappingSha256,
  routeCount: payload.routeCount,
  ancestryCommitCount: capsule.commitChain.length,
  provenanceCapsuleSha256: payload.provenanceCapsuleSha256,
  authorityPayloadSha256: sha256(payloadBytes),
  authorityPayloadPath: payloadPath,
  provenanceCapsulePath: capsulePath,
}, null, 2));
