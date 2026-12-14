import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const ROUTE_AUTHORITY_SCHEMA = 'pcm-route-ownership-authority/v1';
export const ROUTE_PROVENANCE_SCHEMA = 'pcm-route-ownership-provenance/v1';
export const ROUTE_AUTHORITY_KEY_ID = 'pcm-deployment-authority-ed25519-v1';
export const ROUTE_AUTHORITY_PURPOSE = 'Attest historical route ownership provenance and approve the exact route ownership snapshot.';

// Set only after Ed supplies the public key produced under the documented owner procedure.
// The corresponding fingerprint must be recorded independently of this repository.
export const PINNED_OWNER_PUBLIC_KEY_DER_SHA256 = '97c6441bb760839c17cfa632e4f4afc688c847d3bafb1478e5c4c9bdf10ee4e9';
// This pin prevents replay of a different (including older, once-valid) authority payload.
export const PINNED_AUTHORITY_PAYLOAD_SHA256 = 'c64081ccac7045188221442272931123e3711ee88d616e6b19434214694e8a4b';

const REGISTRY_PATH = 'tools/route-page-ownership.mjs';
const HASH40 = /^[0-9a-f]{40}$/;
const HASH64 = /^[0-9a-f]{64}$/;
const fail = (message) => { throw new Error(`Route ownership authority rejected: ${message}`); };

export function canonicalJson(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) fail('canonical payload contains a non-integer or unsafe number');
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) fail('canonical payload contains an unsupported value');
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const gitOid = (type, bytes) => createHash('sha1').update(Buffer.concat([Buffer.from(`${type} ${bytes.length}\0`, 'ascii'), bytes])).digest('hex');
const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
const decodeObject = (record, type, label) => {
  if (!exactKeys(record, ['oid', 'objectBase64']) || !HASH40.test(record.oid) || typeof record.objectBase64 !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(record.objectBase64)) fail(`${label} is malformed`);
  const bytes = Buffer.from(record.objectBase64, 'base64');
  if (bytes.toString('base64') !== record.objectBase64 || gitOid(type, bytes) !== record.oid) fail(`${label} Git object identity is invalid`);
  return bytes;
};
function parseCommit(bytes, label) {
  const header = bytes.subarray(0, bytes.indexOf(Buffer.from('\n\n'))).toString('ascii');
  const tree = /^tree ([0-9a-f]{40})$/m.exec(header)?.[1];
  const parents = [...header.matchAll(/^parent ([0-9a-f]{40})$/gm)].map((match) => match[1]);
  if (!tree) fail(`${label} has no valid tree header`);
  return { tree, parents };
}
function parseTree(bytes, label) {
  const entries = new Map();
  let offset = 0;
  while (offset < bytes.length) {
    const space = bytes.indexOf(0x20, offset);
    const nul = bytes.indexOf(0x00, space + 1);
    if (space < 0 || nul < 0 || nul + 21 > bytes.length) fail(`${label} has a malformed tree entry`);
    const mode = bytes.subarray(offset, space).toString('ascii');
    const name = bytes.subarray(space + 1, nul).toString('utf8');
    if (!name || entries.has(name)) fail(`${label} has an empty or duplicate tree name`);
    const oid = bytes.subarray(nul + 1, nul + 21).toString('hex');
    entries.set(name, { mode, oid });
    offset = nul + 21;
  }
  return entries;
}

export function ownershipMappingSha256(snapshot) {
  if (!Array.isArray(snapshot?.routes)) fail('ownership routes are missing');
  return sha256(Buffer.from(canonicalJson(snapshot.routes), 'utf8'));
}

function parseCanonicalDocument(bytes, label) {
  let value;
  try { value = JSON.parse(bytes.toString('utf8')); } catch { fail(`${label} is not valid JSON`); }
  if (Buffer.from(`${canonicalJson(value)}\n`, 'utf8').compare(bytes) !== 0) fail(`${label} is not in the required canonical encoding`);
  return value;
}

function verifyTreePath(records, commitBytes, blobOid, registryPath, label) {
  if (!Array.isArray(records) || records.length !== 2) fail(`${label} tree proof has an invalid shape`);
  const rootTree = decodeObject(records[0], 'tree', `${label} root tree`);
  const commitRoot = parseCommit(commitBytes, `${label} commit`).tree;
  if (records[0].oid !== commitRoot) fail(`${label} tree proof does not start at the bound commit tree`);
  const toolsEntry = parseTree(rootTree, `${label} root tree`).get('tools');
  if (!toolsEntry || toolsEntry.mode !== '40000' || records[1].oid !== toolsEntry.oid) fail(`${label} tree proof does not contain the expected tools directory`);
  const toolsTree = decodeObject(records[1], 'tree', `${label} tools tree`);
  const registryEntry = parseTree(toolsTree, `${label} tools tree`).get(registryPath.split('/')[1]);
  if (!registryEntry || !['100644', '100755'].includes(registryEntry.mode) || registryEntry.oid !== blobOid) fail(`${label} tree path does not resolve to the approved registry blob`);
}

function verifyProvenance(capsule, sourceBytes, authority) {
  if (!exactKeys(capsule, ['schema', 'historicalCommit', 'approvedToolingRevision', 'registryPath', 'commitChain', 'historicalTreePath', 'approvedTreePath', 'registryBlob'])) fail('provenance capsule has unsupported fields');
  if (capsule.schema !== ROUTE_PROVENANCE_SCHEMA || capsule.historicalCommit !== authority.historicalSource.commit
      || capsule.approvedToolingRevision !== authority.approvedToolingRevision || capsule.registryPath !== authority.historicalSource.registryPath
      || !Array.isArray(capsule.commitChain) || capsule.commitChain.length < 2
      || !Array.isArray(capsule.historicalTreePath) || !Array.isArray(capsule.approvedTreePath)) fail('provenance capsule identity or shape is invalid');
  const commits = capsule.commitChain.map((record, index) => decodeObject(record, 'commit', `commitChain[${index}]`));
  if (capsule.commitChain[0].oid !== authority.historicalSource.commit || capsule.commitChain.at(-1).oid !== authority.approvedToolingRevision) fail('provenance chain endpoints are incorrect');
  const parsedCommits = commits.map((bytes, i) => parseCommit(bytes, `commitChain[${i}]`));
  for (let i = 1; i < capsule.commitChain.length; i++) {
    if (!parsedCommits[i].parents.includes(capsule.commitChain[i - 1].oid)) fail('provenance chain does not establish a parent-linked ancestry path');
  }

  const blobBytes = decodeObject(capsule.registryBlob, 'blob', 'registry blob');
  verifyTreePath(capsule.historicalTreePath, commits[0], capsule.registryBlob.oid, REGISTRY_PATH, 'historical');
  verifyTreePath(capsule.approvedTreePath, commits.at(-1), capsule.registryBlob.oid, REGISTRY_PATH, 'approved revision');
  if (blobBytes.compare(sourceBytes) !== 0) fail('historical registry blob and checked-out source disagree');

  if (!exactKeys(authority.historicalSource, ['commit', 'registryPath', 'gitBlobOid', 'byteLength', 'sha256'])
      || !HASH40.test(authority.historicalSource.commit ?? '') || authority.historicalSource.registryPath !== REGISTRY_PATH
      || authority.historicalSource.gitBlobOid !== capsule.registryBlob.oid || authority.historicalSource.byteLength !== sourceBytes.length
      || !HASH64.test(authority.historicalSource.sha256) || sha256(sourceBytes) !== authority.historicalSource.sha256) fail('historical source fingerprints are invalid');
  return true;
}

export async function verifyRouteOwnershipAuthority({ root, trustedPublicKeyPem, trustedPublicKeyDerSha256, trustedAuthorityPayloadSha256 }) {
  if (!trustedPublicKeyPem || !HASH64.test(trustedPublicKeyDerSha256 ?? '')) fail('trusted owner public key is missing or unpinned');
  if (!HASH64.test(trustedAuthorityPayloadSha256 ?? '')) fail('trusted authority payload fingerprint is missing or unpinned');
  let publicKey;
  try { publicKey = createPublicKey(trustedPublicKeyPem); } catch { fail('pinned owner public key is malformed'); }
  if (publicKey.asymmetricKeyType !== 'ed25519') fail('pinned owner key is not Ed25519');
  const publicDer = publicKey.export({ format: 'der', type: 'spki' });
  if (sha256(publicDer) !== trustedPublicKeyDerSha256) fail('pinned owner public-key fingerprint mismatch');

  const base = join(root, 'tools', 'deployment-preflight');
  const [authorityBytes, signature, capsuleBytes, snapshotBytes, sourceBytes] = await Promise.all([
    readFile(join(base, 'route-ownership-authority.json')).catch(() => fail('authority payload is missing')),
    readFile(join(base, 'route-ownership-authority.sig')).catch(() => fail('authority signature is missing')),
    readFile(join(base, 'route-ownership-provenance.json')).catch(() => fail('provenance capsule is missing')),
    readFile(join(base, 'route-ownership-snapshot.json')).catch(() => fail('ownership snapshot is missing')),
    readFile(join(root, ...REGISTRY_PATH.split('/'))).catch(() => fail('ownership source is missing')),
  ]);
  if (sha256(authorityBytes) !== trustedAuthorityPayloadSha256) fail('authority payload fingerprint differs from the independently pinned value');
  if (signature.length !== 64) fail('Ed25519 signature has an invalid length');
  const authority = parseCanonicalDocument(authorityBytes, 'authority payload');
  const requiredKeys = ['schema', 'purpose', 'signerKeyId', 'approvedToolingRevision', 'historicalSource', 'provenanceCapsuleSha256', 'snapshotSha256', 'mappingSha256', 'routeCount', 'approval'];
  if (!exactKeys(authority, requiredKeys) || authority.schema !== ROUTE_AUTHORITY_SCHEMA || authority.purpose !== ROUTE_AUTHORITY_PURPOSE
      || authority.signerKeyId !== ROUTE_AUTHORITY_KEY_ID || !HASH40.test(authority.approvedToolingRevision ?? '')
      || !HASH64.test(authority.provenanceCapsuleSha256 ?? '') || !HASH64.test(authority.snapshotSha256 ?? '')
      || !HASH64.test(authority.mappingSha256 ?? '') || !Number.isSafeInteger(authority.routeCount) || authority.routeCount < 1
      || !exactKeys(authority.approval, ['approver', 'role', 'statement']) || authority.approval.approver !== 'Ed'
      || authority.approval.role !== 'business-owner' || authority.approval.statement !== 'Signing this exact payload constitutes approval of the route ownership authority and the attestation of historical provenance.') fail('authority payload schema or approval metadata is unsupported');
  if (!verifySignature(null, authorityBytes, publicKey, signature)) fail('authority signature is invalid for the independently pinned owner key');
  if (sha256(capsuleBytes) !== authority.provenanceCapsuleSha256) fail('provenance capsule fingerprint mismatch');
  if (sha256(snapshotBytes) !== authority.snapshotSha256) fail('ownership snapshot fingerprint mismatch');
  let snapshot;
  try { snapshot = JSON.parse(snapshotBytes.toString('utf8')); } catch { fail('ownership snapshot is invalid JSON'); }
  if (snapshot.schema !== 'pcm-deployment-route-ownership-snapshot/v1' || snapshot.routes?.length !== authority.routeCount
      || snapshot.source?.commit !== authority.historicalSource?.commit || snapshot.source?.registryPath !== REGISTRY_PATH
      || snapshot.source?.registryBlobObjectId !== authority.historicalSource?.gitBlobOid
      || ownershipMappingSha256(snapshot) !== authority.mappingSha256) fail('snapshot mapping or historical source binding mismatch');
  verifyProvenance(parseCanonicalDocument(capsuleBytes, 'provenance capsule'), sourceBytes, authority);
  return Object.freeze({ snapshot, sourceBytes, authoritySha256: sha256(authorityBytes), snapshotSha256: sha256(snapshotBytes) });
}

export async function verifyProductionRouteOwnership(root) {
  if (!PINNED_OWNER_PUBLIC_KEY_DER_SHA256 || !PINNED_AUTHORITY_PAYLOAD_SHA256) fail('owner trust anchor is not installed; route ownership remains unavailable until owner signing is completed');
  const pemPath = join(root, 'tools', 'deployment-preflight', 'route-ownership-owner-public-key.pem');
  const pem = await readFile(pemPath, 'utf8').catch(() => fail('pinned owner public key file is missing'));
  return verifyRouteOwnershipAuthority({ root, trustedPublicKeyPem: pem, trustedPublicKeyDerSha256: PINNED_OWNER_PUBLIC_KEY_DER_SHA256, trustedAuthorityPayloadSha256: PINNED_AUTHORITY_PAYLOAD_SHA256 });
}
