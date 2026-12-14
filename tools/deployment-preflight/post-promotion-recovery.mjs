import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const fail = message => { throw new Error(message); };
const within = (path, root) => {
  const rel = relative(resolve(root), resolve(path));
  return rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel));
};
const REQUIRED_CHECKS = [
  'active version and traffic', 'version identity', 'compatibility date', 'compatibility flags',
  'binding names and types', 'version source fingerprint', 'versioned configuration scope',
  'rollback version identity',
];

export function validatePostPromotionRecoveryEvidence(evidence, {
  worker = 'newpurely', accountId, versionId, deploymentId, rollbackVersion, requireFresh = false, now = Date.now(),
}) {
  if (!evidence || evidence.schema !== 'pcm-cloudflare-production-verification/v1'
      || evidence.result !== 'PASS' || evidence.worker !== worker
      || evidence.expected_version_id !== versionId || evidence.expected_traffic_percentage !== 100
      || evidence.observed_version_id !== versionId) fail('fresh post-promotion verification does not identify the exact promoted Worker');
  const allocation = evidence.observed_production_allocations;
  if (!Array.isArray(allocation) || allocation.length !== 1
      || allocation[0]?.version_id?.value !== versionId || allocation[0]?.percentage?.value !== 100) fail('fresh post-promotion verification does not show 100% traffic on the promoted Worker');
  const checks = evidence.checks;
  if (!Array.isArray(checks) || checks.length !== REQUIRED_CHECKS.length
      || REQUIRED_CHECKS.some(name => checks.filter(check => check?.name === name && check.status === 'PASS').length !== 1)
      || checks.some(check => check?.status !== 'PASS')) fail('all eight required post-promotion metadata checks must pass exactly once');
  const rows = evidence.api_evidence;
  if (!Array.isArray(rows)) fail('post-promotion evidence is missing Cloudflare API readbacks');
  const deploymentRow = rows.find(row => /\/deployments(?:\?|$)/.test(row?.endpoint ?? ''));
  const versionRow = rows.find(row => row?.endpoint?.endsWith(`/versions/${versionId}`));
  const rollbackRow = rows.find(row => row?.endpoint?.endsWith(`/versions/${rollbackVersion}`));
  const expectedPrefix = accountId ? `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${worker}` : null;
  for (const row of [deploymentRow, versionRow, rollbackRow]) {
    if (!row || !row.endpoint?.startsWith('https://api.cloudflare.com/client/v4/accounts/')
        || row.http_status !== 200 || row.success !== true) fail('Cloudflare deployment, promoted-version, and rollback-version GETs must all return HTTP 200');
    if (expectedPrefix && !row.endpoint.startsWith(expectedPrefix + '/')) fail('Cloudflare verification readback came from a different account or Worker');
  }
  const latest = deploymentRow.result?.deployments?.value?.[0];
  if (latest?.id?.value !== deploymentId || latest.versions?.value?.length !== 1
      || latest.versions.value[0]?.version_id?.value !== versionId || latest.versions.value[0]?.percentage?.value !== 100
      || versionRow.result?.id?.value !== versionId || rollbackRow.result?.id?.value !== rollbackVersion) fail('Cloudflare deployment identity or immediate rollback version readback does not match the release');
  const verifiedAt = Date.parse(evidence.verified_at_utc);
  if (!Number.isFinite(verifiedAt) || verifiedAt > now || (requireFresh && now - verifiedAt > 300_000)) fail('post-promotion Cloudflare verification is stale or has an invalid timestamp');
  if (!String(evidence.provenance ?? '').includes('Cloudflare v4 API GET responses')) fail('post-promotion verification lacks independent Cloudflare API provenance');
  return { deploymentId: latest.id.value, verifiedAtUtc: new Date(verifiedAt).toISOString(), checks: REQUIRED_CHECKS };
}

export async function readPostPromotionState(releaseDir) {
  const recoveredPath = join(releaseDir, 'release-state-post-promotion-recovered.json');
  let stateBytes;
  try { stateBytes = await readFile(recoveredPath); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const path = join(releaseDir, 'release-state-post-promotion.json');
    return { path, stateBytes: await readFile(path), state: JSON.parse(await readFile(path, 'utf8')), recovered: false };
  }
  const state = JSON.parse(stateBytes.toString('utf8'));
  await validatePostPromotionStateFile(releaseDir, recoveredPath, state, stateBytes);
  const recoveryRecordPath = state.postPromotionRecoveryRecordPath;
  const recordBytes = await readFile(recoveryRecordPath);
  const record = JSON.parse(recordBytes.toString('utf8'));
  const freshVerificationPath = record.freshVerification.path;
  const freshBytes = await readFile(freshVerificationPath);
  return { path: recoveredPath, stateBytes, state, recovered: true, record, recordBytes,
    evidence: JSON.parse(freshBytes.toString('utf8')), evidenceBytes: freshBytes };
}

export async function readVerifiedPostPromotionState(releaseDir) {
  const selected = await readPostPromotionState(releaseDir);
  if (selected.state.stage !== 'PROMOTED_VERIFIED' || selected.state.postPromotionTrafficVerified !== true) {
    fail('fresh post-promotion metadata recovery is required before production smoke collection');
  }
  return selected.state;
}

export async function validatePostPromotionStateFile(releaseDir, statePath, parsedState, suppliedBytes) {
  const recoveredPath = join(releaseDir, 'release-state-post-promotion-recovered.json');
  if (resolve(statePath) !== resolve(recoveredPath)) return { state: parsedState, recovered: false };
  const stateBytes = suppliedBytes ?? await readFile(statePath);
  const state = parsedState ?? JSON.parse(stateBytes.toString('utf8'));
  const recoveryRecordPath = state.postPromotionRecoveryRecordPath;
  if (!isAbsolute(recoveryRecordPath ?? '') || !within(recoveryRecordPath, releaseDir)) fail('recovered promotion state points outside its release directory');
  const recordBytes = await readFile(recoveryRecordPath);
  if (sha(recordBytes) !== state.postPromotionRecoveryRecordSha256) fail('hash-bound post-promotion recovery record is missing or changed');
  const record = JSON.parse(recordBytes.toString('utf8'));
  if (record.schema !== 'pcm-post-promotion-recovery/v1' || record.status !== 'PASS'
      || record.worker !== state.worker || record.versionId !== state.versionId
      || record.deploymentId !== state.productionDeploymentIdAfterPromotion
      || record.rollbackVersion !== state.productionVersionBeforeUpload
      || !/^[a-f0-9]{32}$/i.test(record.accountId ?? '')
      || record.trafficPercentage !== 100 || record.evidenceClass !== 'FRESH_INDEPENDENT_CLOUDFLARE_VERIFICATION'
      || record.uploadPerformed !== false || record.promotionPerformed !== false || record.rollbackPerformed !== false
      || record.candidateManifestSha256 !== state.candidateManifestSha256
      || record.releasePlanSha256 !== state.releasePlanSha256) fail('post-promotion recovery record identity does not match recovered release state');
  const originalPath = record.originalFailedState?.path;
  const failedVerificationPath = record.historicalFailedVerification?.path;
  const freshVerificationPath = record.freshVerification?.path;
  for (const path of [originalPath, failedVerificationPath, freshVerificationPath]) {
    if (!isAbsolute(path ?? '') || !within(path, releaseDir)) fail('post-promotion recovery evidence path escapes the release directory');
  }
  const originalBytes = await readFile(originalPath);
  const failedBytes = await readFile(failedVerificationPath);
  const freshBytes = await readFile(freshVerificationPath);
  if (sha(originalBytes) !== record.originalFailedState.sha256
      || sha(failedBytes) !== record.historicalFailedVerification.sha256
      || sha(freshBytes) !== record.freshVerification.sha256) fail('post-promotion recovery evidence hash mismatch');
  const original = JSON.parse(originalBytes.toString('utf8'));
  if (original.stage !== 'PROMOTED_VERIFICATION_INCOMPLETE' || original.postPromotionTrafficVerified !== false
      || original.versionId !== state.versionId || original.productionDeploymentIdAfterPromotion !== record.deploymentId) fail('recovery does not preserve the exact original failed promotion state');
  const evidence = JSON.parse(freshBytes.toString('utf8'));
  validatePostPromotionRecoveryEvidence(evidence, { worker: state.worker, versionId: state.versionId,
    accountId: record.accountId, deploymentId: record.deploymentId, rollbackVersion: state.productionVersionBeforeUpload });
  const expectedState = {
    ...original,
    stage: 'PROMOTED_VERIFIED',
    productionVersionAfterPromotion: record.versionId,
    productionDeploymentIdAfterPromotion: record.deploymentId,
    postPromotionTrafficVerified: true,
    postPromotionRecoveryRecordPath: recoveryRecordPath,
    postPromotionRecoveryRecordSha256: sha(recordBytes),
    postPromotionRecoveryVerificationPath: freshVerificationPath,
    postPromotionRecoveryVerificationSha256: sha(freshBytes),
    postPromotionRecoveryAtUtc: record.createdAtUtc,
  };
  if (!stateBytes.equals(json(expectedState))) fail('recovered release state was modified or does not match its hash-bound recovery record');
  return { path: recoveredPath, stateBytes, state, recovered: true, record, recordBytes, evidence, evidenceBytes: freshBytes };
}

