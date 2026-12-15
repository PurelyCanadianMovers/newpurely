import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createReleasePlan, uploadRelease, recoverUploadedRelease, promoteRelease, rollbackRelease, parseCli, verifyUploadedVersion, validateApprovalRecord, validatePreflightReport, runAuthenticatedWrangler, parseWranglerUploadResult, CREDENTIAL_HANDOFF_SCRIPT, UPLOADED_FLAGS_LIMITATION, verifyPromotionTraffic, validRevalidationEvidencePath, resolveRollbackIdentities } from './guarded-deployment-runner.mjs';

let acceptancePath;
import { recordPreviewSmoke } from './smoke-evidence.mjs';
import { writeMockSmoke } from './smoke-fixture.mjs';

const prod = 'cde7ee6c-3911-4730-8125-65ebaaf18896';
const uploaded = 'c17991e2-7fb7-4cc0-9b53-120ca18215ef';
const rollback = 'bc50ed35-d23f-4cd5-84cc-15d7e3604787';
const historicalFallback = '7c50ed35-d23f-4cd5-84cc-15d7e3604787';
const knownGaps = [
  'Baseline asset hashes are owner-attested local records, not an independently retrieved Cloudflare asset inventory.',
  'Compatibility flags remain INCOMPLETE unless an exact-version Cloudflare response explicitly verifies them.',
  'Compatibility flags: Version compatibility flags field is missing.',
];

test('revalidation permits only the exact run-level reconciliation record outside release and keeps other evidence confined',()=>{
  const releaseRoot=resolve('C:/tmp/toronto-run/release');
  assert.equal(validRevalidationEvidencePath('approvedWorkflowEvidenceReconciliation',resolve('C:/tmp/toronto-run/workflow-evidence-reconciliation.json'),releaseRoot),true);
  assert.equal(validRevalidationEvidencePath('approvedWorkflowEvidenceReconciliation',resolve('C:/tmp/toronto-run/other.json'),releaseRoot),false);
  assert.equal(validRevalidationEvidencePath('uploadAuthorization',resolve('C:/tmp/toronto-run/upload-authorization.json'),releaseRoot),false);
  assert.equal(validRevalidationEvidencePath('approvedWorkflowEvidenceReconciliation','workflow-evidence-reconciliation.json',releaseRoot),false);
  assert.equal(validRevalidationEvidencePath('uploadAuthorization',resolve('C:/tmp/toronto-run/release/upload-authorization.json'),releaseRoot),true);
});
let root;
let candidate;
let syntheticBaselinePath;

async function writeJson(path, value) { await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' }); }
function mockReport(overrides = {}) {
  return {
    baselineClassification: 'OWNER-ATTESTED', baseline: { classification: 'OWNER-ATTESTED', recovered: false },
    worker: 'newpurely', expectedProductionVersion: prod,
    fileComparisonResult: 'PASS', comparisonResult: 'PASS', comparisonEvaluated: true,
    cloudflareVerification: { status: 'PASS' }, production: { observedVersion: prod, allocations: [{ versionId: prod, percentage: 100 }] },
    workerVerificationEvidencePath:join(root,'account-evidence.json'),
    acceptanceRecord: { status: 'ACCEPTED' }, eligibilityForHumanDeploymentReview: true,
    deploymentAuthorization: 'NOT GRANTED', deploymentReady: false,
    acceptedLimitations: [
      { id: 'historical-asset-inventory-owner-attested', status: 'INCOMPLETE', accepted: true },
      { id: 'compatibility-flags-unavailable', status: 'INCOMPLETE', accepted: true },
    ],
    evidenceVerificationStatus: 'INCOMPLETE', evidenceStatus: 'INCOMPLETE', compatibilityFlags: { status: 'INCOMPLETE' },
    missingEvidence: knownGaps, unexpectedDifferences: [], approvedChanges: [], ...overrides,
  };
}
function preflight(overrides) { return async () => ({ report: mockReport(overrides), exitCode: 0, stdout: 'mock ok', stderr: '' }); }
test('recovered baseline preflight preserves classification and accepts only genuine unresolved limitations',()=>{
  const report=mockReport({baselineClassification:'RECOVERED-PRODUCTION',baseline:{classification:'RECOVERED-PRODUCTION',recovered:true},compatibilityFlags:{status:'PASS'},acceptedLimitations:[{id:'historical-asset-inventory-owner-attested',status:'INCOMPLETE',accepted:true}],missingEvidence:['Baseline asset hashes are package-linked local records, not an independently retrieved Cloudflare asset inventory.']});
  assert.equal(validatePreflightReport(report,prod,'RECOVERED-PRODUCTION'),true);
  assert.throws(()=>validatePreflightReport(report,prod,'OWNER-ATTESTED'),/classification does not match/);
  assert.throws(()=>validatePreflightReport({...report,baseline:{classification:'OWNER-ATTESTED',recovered:false}},prod,'RECOVERED-PRODUCTION'),/recovered baseline evidence classification/);
  assert.throws(()=>validatePreflightReport({...report,acceptedLimitations:[...report.acceptedLimitations,{id:'compatibility-flags-unavailable',status:'INCOMPLETE',accepted:true}]},prod,'RECOVERED-PRODUCTION'),/limitations do not match/);
});
test('limited baseline accepts its exact inherited asset provenance gap and rejects new gaps',()=>{
  const behavioral={id:'gcvl-agent-estimate-cta-production-verification-incomplete',status:'INCOMPLETE'};
  const report=mockReport({baselineClassification:'OWNER_ACCEPTED_LIMITED',baseline:{classification:'OWNER_ACCEPTED_LIMITED',limited:true,limitations:[behavioral]},baselineLimitations:{behavioralVerification:'INCOMPLETE',items:[behavioral]},compatibilityFlags:{status:'PASS'},acceptedLimitations:[{id:'historical-asset-inventory-owner-attested',status:'INCOMPLETE',accepted:true},{id:behavioral.id,status:'INCOMPLETE',accepted:true}],missingEvidence:['Baseline asset hashes are package-linked local records, not an independently retrieved Cloudflare asset inventory.','Behavioral verification remains INCOMPLETE for accepted route-specific limitations.']});
  assert.equal(validatePreflightReport(report,prod,'OWNER_ACCEPTED_LIMITED'),true);
  assert.throws(()=>validatePreflightReport({...report,missingEvidence:[...report.missingEvidence,'New unaccepted evidence gap']},prod,'OWNER_ACCEPTED_LIMITED'),/new, malformed, or unaccepted evidence gap/);
});
function versionView(id = uploaded, flagMode = 'empty') {
  const version = { id, scriptRuntimePresent: true, compatibilityDate: '2026-06-01', scriptEtag: 'mock-etag', bindings: [
    { name: 'ASSETS', type: 'assets' },
    { name: 'ESTIMATE_NOTIFY_FROM', type: 'secrets_store_secret' },
    { name: 'ESTIMATE_NOTIFY_TO', type: 'secrets_store_secret' },
    { name: 'RESEND_API_KEY', type: 'secrets_store_secret' },
  ] };
  if (flagMode === 'missing') version.scriptRuntimePresent = false;
  if (flagMode === 'empty') { version.compatibilityFlagsPresent = true; version.compatibilityFlags = []; }
  if (flagMode === 'null') { version.compatibilityFlagsPresent = true; version.compatibilityFlags = null; }
  return { exitCode: 0, version };
}
const minimalConfig = 'name = "newpurely"\ncompatibility_date = "2026-06-01"\ncompatibility_flags = []\n';
const noBindingsView = (extra = {}) => ({ id: uploaded, resources: { script_runtime: { compatibility_date: extra.compatibility_date ?? '2026-06-01', ...(Object.hasOwn(extra,'compatibility_flags') ? { compatibility_flags: extra.compatibility_flags } : {}) } }, script_etag: 'mock-etag', bindings: extra.bindings ?? [] });
async function makePlan(label, reportOverrides = {}, extraDependencies = {}) {
  const releaseDir = join(root, `release-${label}`);
  const result = await createReleasePlan({ packagePath: candidate, baselinePath: syntheticBaselinePath, acceptancePath,
    allowlistPath: join(root, 'allowlist-zero.json'), workerVersion: prod, releaseDir }, { runPreflight: preflight(reportOverrides), wranglerIntegrity: {dist:"synthetic",sha256:"a".repeat(64),wrapper:"synthetic",wrapperSha256:"b".repeat(64)}, ...extraDependencies });
  return { ...result, releaseDir };
}
test('rollback identities are hash-bound, distinct, and reject mismatched baseline or plan versions',async()=>{
  const plan=await makePlan('rollback-identities');
  assert.deepEqual(await resolveRollbackIdentities(plan.plan),{productionVersion:prod,baselineRollbackVersion:rollback,immediateRollbackAfterPromotion:prod,historicalFallbackVersion:historicalFallback});
  assert.match(plan.text,/Existing baseline rollback: bc50ed35/);assert.match(plan.text,/Immediate rollback after promotion: cde7ee6c/);assert.match(plan.text,/Historical fallback: 7c50ed35/);
  await assert.rejects(resolveRollbackIdentities({...plan.plan,historicalFallbackVersion:rollback}),/historical fallback version does not match/);
  await assert.rejects(resolveRollbackIdentities({...plan.plan,rollbackVersion:historicalFallback}),/baseline rollback version does not match/);
  const wrongHistorical={...plan.plan,historicalFallbackVersion:historicalFallback};
  const baseline=JSON.parse(await readFile(syntheticBaselinePath,'utf8'));baseline.worker.active_version=rollback;
  await writeJson(join(root,'wrong-active-baseline.json'),baseline);
  const wrongHash=createHash('sha256').update(await readFile(join(root,'wrong-active-baseline.json'))).digest('hex');
  await assert.rejects(resolveRollbackIdentities({...wrongHistorical,baselinePath:join(root,'wrong-active-baseline.json'),baselineSha256:wrongHash}),/production version does not match/);
  await assert.rejects(resolveRollbackIdentities({...plan.plan,baselineSha256:'0'.repeat(64)}),/baseline hash does not match/);
});
async function writeApproval(plan, phase, options = {}) {
  const releaseState = options.releaseState ?? null;
  if(phase==='PROMOTE') { const evidencePath=await writeMockSmoke(plan.releaseDir); await recordPreviewSmoke({releaseDir:plan.releaseDir,evidencePath}); }
  const statePath = await readFile(join(plan.releaseDir,'release-state-preview.json')).then(()=>join(plan.releaseDir,'release-state-preview.json'),()=>join(plan.releaseDir,'release-state.json'));
  const releaseStateHash = releaseState ? (await import('node:crypto')).createHash('sha256').update(await readFile(statePath)).digest('hex') : null;
  const uploadedState=phase==='PROMOTE'?JSON.parse(await readFile(statePath,'utf8')):null;
  const record = {
    schema: 'pcm-worker-deployment-authorization/v2', cloudflare_account_id:plan.plan.account.id,phase, status: 'APPROVED', worker: 'newpurely',
    candidate_package: candidate, candidate_manifest_sha256: plan.plan.candidateManifestSha256,
    release_plan_sha256: plan.plan.releasePlanSha256, baseline_sha256: plan.plan.baselineSha256,
    allowlist_sha256: plan.plan.allowlistSha256, production_version: prod, rollback_version: options.rollbackVersion ?? (phase === 'PROMOTE' || phase === 'ROLLBACK' ? prod : rollback),
    expected_active_version: options.expectedActive ?? null, target_version: phase === 'UPLOAD' ? null : (options.targetVersion ?? (phase === 'PROMOTE' ? uploaded : rollback)),
    traffic_percentage: phase === 'UPLOAD' ? null : 100, release_state_sha256: releaseStateHash,
    accepted_limitations: [...new Set([...(phase==='ROLLBACK'?[]:plan.plan.acceptedLimitations??[]),...(options.acceptedLimitations??[]),...(phase==='PROMOTE'&&uploadedState?.compatibilityFlagsStatus==='INCOMPLETE'?['uploaded-version-compatibility-flags-unavailable']:[])])], compatibility_flags_acknowledged_for_version: options.ackVersion ?? null,
    approver: 'Edward Kita', approver_role: 'business-owner', approved_at: new Date(Date.now() - 60_000).toISOString(),
    expires_at: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(), approved_at_precision: 'EXACT_TIMESTAMP', expires_at_precision: 'EXACT_TIMESTAMP',
  };
  const path = join(root, `${phase.toLowerCase()}-${Math.random().toString(16).slice(2)}.json`);
  await writeJson(path, record);
  return path;
}
async function setup() {
  root = await mkdtemp(join(tmpdir(), 'pcm-guarded-runner-'));
  const prefix='https://api.cloudflare.com/client/v4/accounts/87d37152261b38bd2744258ef6120ec7/workers/scripts/newpurely/';
  await writeJson(join(root,'account-evidence.json'),{worker:'newpurely',observed_version_id:prod,verified_at_utc:new Date().toISOString(),observed_production_allocations:[{version_id:{value:prod},percentage:{value:100}}],api_evidence:[{endpoint:prefix+'deployments',http_status:200,success:true},{endpoint:prefix+'versions/'+prod,http_status:200,success:true,result:{id:{value:prod}}}]});
  candidate = join(root, 'candidate');
  const baselinePackage = join(root, 'baseline-package');
  for (const folder of [candidate, baselinePackage]) {
    await mkdir(join(folder, 'site-copy'), { recursive: true });
    await mkdir(join(folder, 'worker'), { recursive: true });
    await writeFile(join(folder, 'site-copy', 'index.html'), '<!doctype html><html><head><title>Synthetic runner fixture</title></head><body><h1>Synthetic runner fixture</h1></body></html>');
    await writeFile(join(folder, 'site-copy', '_redirects'), '/old /new 301\n');
    await writeFile(join(folder, 'worker', 'index.mjs'), 'export default {};');
    await writeFile(join(folder, 'wrangler.toml'), 'name = "newpurely"\nmain = "worker/index.mjs"\ncompatibility_date = "2026-06-01"\ncompatibility_flags = []\n[assets]\nbinding = "ASSETS"\n' + ['ESTIMATE_NOTIFY_FROM','ESTIMATE_NOTIFY_TO','RESEND_API_KEY'].map(name => '\n[[secrets_store_secrets]]\nbinding = "' + name + '"\n').join(''));
  }
  const baselinePaths = ['site-copy/index.html','site-copy/_redirects','worker/index.mjs','wrangler.toml'];
  const file_hashes = [];
  for (const path of baselinePaths) { const bytes = await readFile(join(baselinePackage, ...path.split('/'))); file_hashes.push({ path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }); }
  const baseline = { worker: { name: 'newpurely', active_version: prod, previous_rollback_version: rollback, historical_fallback_version: historicalFallback }, package: { root: baselinePackage }, file_hashes };
  syntheticBaselinePath = join(root, 'baseline.json');
  await writeJson(syntheticBaselinePath, baseline);
  const baselineHash = (await import('node:crypto')).createHash('sha256').update(await readFile(syntheticBaselinePath)).digest('hex');
  acceptancePath = join(root, 'acceptance.json');
  await writeJson(acceptancePath, {
    schema: 'pcm-controlled-baseline-acceptance/v1', status: 'ACCEPTED', worker: 'newpurely', production_version: prod,
    baseline_sha256: baselineHash, accepted_limitations: ['historical-asset-inventory-owner-attested', 'compatibility-flags-unavailable'],
    approver: 'Synthetic Test Fixture', approver_role: 'business-owner', approved_at: new Date().toISOString().slice(0, 10), review_by: new Date(Date.now()+30*86400000).toISOString().slice(0, 10),
  });
  await writeJson(join(root, 'allowlist-zero.json'), { schema: 'pcm-approved-changes/v1', changes: [] });
}

test.before(async () => setup());
test.after(async () => { if (root) await rm(root, { recursive: true, force: true }); });

function temporalApproval(overrides = {}) {
  const expected = {
    candidatePackage: 'C:\\release\\candidate', candidateManifestSha256: 'a'.repeat(64), releasePlanSha256: 'b'.repeat(64),
    baselineSha256: 'c'.repeat(64), allowlistSha256: 'd'.repeat(64), productionVersion: prod, rollbackVersion: rollback,
    expectedActiveVersion: null, targetVersion: null, releaseStateSha256: null, acceptedLimitations: [], compatibilityFlagsAcknowledgedForVersion: null,
  };
  const record = {
    schema: 'pcm-worker-deployment-authorization/v1', phase: 'UPLOAD', status: 'APPROVED', worker: 'newpurely',
    candidate_package: expected.candidatePackage, candidate_manifest_sha256: expected.candidateManifestSha256,
    release_plan_sha256: expected.releasePlanSha256, baseline_sha256: expected.baselineSha256, allowlist_sha256: expected.allowlistSha256,
    production_version: prod, rollback_version: rollback, expected_active_version: null, target_version: null,
    traffic_percentage: null, release_state_sha256: null, accepted_limitations: [], compatibility_flags_acknowledged_for_version: null,
    approver: 'Edward Kita', approver_role: 'business-owner', approved_at: '2026-10-15T10:00:00-07:00',
    expires_at: '2026-10-15T23:59:00-07:00', approved_at_precision: 'EXACT_TIMESTAMP', expires_at_precision: 'EXACT_TIMESTAMP',
    ...overrides,
  };
  return { record, expected };
}
const acceptedBaselineLimitations = ['historical-asset-inventory-owner-attested', 'compatibility-flags-unavailable'];
function v2TemporalApproval(overrides = {}) {
  const { record, expected } = temporalApproval({ ...overrides, accepted_limitations: acceptedBaselineLimitations });
  expected.accountId = '87d37152261b38bd2744258ef6120ec7';
  expected.acceptedLimitations = acceptedBaselineLimitations;
  record.schema = 'pcm-worker-deployment-authorization/v2';
  record.cloudflare_account_id = expected.accountId;
  record.accepted_limitations = acceptedBaselineLimitations;
  return { record, expected };
}
test('v2 owner approval binds exact account and rejects historical or different-account records',()=>{
  const {record,expected}=v2TemporalApproval();
  const historical=temporalApproval({accepted_limitations:acceptedBaselineLimitations});
  historical.expected.accountId=expected.accountId;
  historical.expected.acceptedLimitations=acceptedBaselineLimitations;
  assert.throws(()=>validateApprovalRecord(historical.record,'UPLOAD',historical.expected),/missing or unexpected fields/);
  validateApprovalRecord(record,'UPLOAD',expected,Date.parse('2026-10-15T18:00:00Z'));
  assert.throws(()=>validateApprovalRecord({...record,cloudflare_account_id:'f'.repeat(32)},'UPLOAD',expected,Date.parse('2026-10-15T18:00:00Z')),/different Cloudflare account/);
});
test('v2 upload approval requires the exact accepted baseline limitations',()=>{
  const {record,expected}=v2TemporalApproval();
  assert.doesNotThrow(()=>validateApprovalRecord(record,'UPLOAD',expected,Date.parse('2026-10-15T18:00:00Z')));
  for(const accepted_limitations of [[],['historical-asset-inventory-owner-attested','compatibility-flags-unavailable','extra-limitation'],['historical-asset-inventory-owner-attested','compatibility-flags-unavailable','compatibility-flags-unavailable'],['bad id','compatibility-flags-unavailable']])
    assert.throws(()=>validateApprovalRecord({...record,accepted_limitations},'UPLOAD',expected,Date.parse('2026-10-15T18:00:00Z')));
  const wrongBaselineExpected={...expected,acceptedLimitations:['historical-asset-inventory-owner-attested']};
  assert.throws(()=>validateApprovalRecord(record,'UPLOAD',wrongBaselineExpected,Date.parse('2026-10-15T18:00:00Z')));
  const duplicateExpected={...expected,acceptedLimitations:[...acceptedBaselineLimitations,'compatibility-flags-unavailable']};
  assert.throws(()=>validateApprovalRecord({...record,accepted_limitations:duplicateExpected.acceptedLimitations},'UPLOAD',duplicateExpected,Date.parse('2026-10-15T18:00:00Z')),/unique/);
});
test('v2 upload approval requires explicit timestamps and permits at most 24 hours',()=>{
  const now=Date.parse('2026-10-15T18:00:00Z');
  const valid=v2TemporalApproval({approved_at:'2026-10-15T18:00:00Z',expires_at:'2026-10-16T18:00:00Z'});
  assert.doesNotThrow(()=>validateApprovalRecord(valid.record,'UPLOAD',valid.expected,now+1000));
  assert.throws(()=>validateApprovalRecord({...valid.record,expires_at:'2026-10-16T18:00:01Z'},'UPLOAD',valid.expected,now+1000),/exceeds 24 hours/);
  assert.throws(()=>validateApprovalRecord({...valid.record,expires_at:'2026-10-15T18:00:00Z'},'UPLOAD',valid.expected,now+1000),/precede expiration/);
  assert.throws(()=>validateApprovalRecord({...valid.record,expires_at:'2026-10-15T18:00:01Z'},'UPLOAD',valid.expected,now+2000),/expired/);
  const missing={...valid.record};delete missing.expires_at;delete missing.expires_at_precision;
  assert.throws(()=>validateApprovalRecord(missing,'UPLOAD',valid.expected,now+1000),/missing or unexpected/);
  assert.throws(()=>validateApprovalRecord({...valid.record,approved_at_precision:'CALENDAR_DATE'},'UPLOAD',valid.expected,now+1000),/explicit approval and expiration timestamps/);
});
const temporalNow = Date.parse('2026-10-15T18:00:00Z');
test('approval timestamps accept explicit Pacific offsets and preserve precision', () => {
  const { record, expected } = temporalApproval();
  const result = validateApprovalRecord(record, 'UPLOAD', expected, temporalNow);
  assert.equal(result.approvedAt, '2026-10-15T10:00:00-07:00');
  assert.equal(result.approvedAtPrecision, 'EXACT_TIMESTAMP');
  assert.equal(result.expiresAt, '2026-10-15T23:59:00-07:00');
  assert.equal(result.expiresAtPrecision, 'EXACT_TIMESTAMP');
});
test('approval timestamps reject missing timezone and malformed values', () => {
  const missingZone = temporalApproval({ approved_at: '2026-10-15T10:00:00' });
  assert.throws(() => validateApprovalRecord(missingZone.record, 'UPLOAD', missingZone.expected, temporalNow), /explicit timezone/);
  const unknownZone = temporalApproval({ approved_at: '2026-10-15T10:00:00-00:00' });
  assert.throws(() => validateApprovalRecord(unknownZone.record, 'UPLOAD', unknownZone.expected, temporalNow), /timezone offset is malformed/);
  const malformed = temporalApproval({ expires_at: '2026-02-30T23:59:00-07:00' });
  assert.throws(() => validateApprovalRecord(malformed.record, 'UPLOAD', malformed.expected, temporalNow), /malformed/);
});
test('approval timestamps reject expired and reversed approvals', () => {
  const expired = temporalApproval({ expires_at: '2026-10-15T10:30:00-07:00' });
  assert.throws(() => validateApprovalRecord(expired.record, 'UPLOAD', expired.expected, temporalNow), /expired/);
  const atExpiry = temporalApproval();
  assert.throws(() => validateApprovalRecord(atExpiry.record, 'UPLOAD', atExpiry.expected, Date.parse(atExpiry.record.expires_at)), /expired/);
  const reversed = temporalApproval({ approved_at: '2026-10-15T23:59:00-07:00', expires_at: '2026-10-15T10:00:00-07:00' });
  assert.throws(() => validateApprovalRecord(reversed.record, 'UPLOAD', reversed.expected, temporalNow), /approval must precede expiration/);
});
test('date-only precision remains explicit and backward-compatible', () => {
  const dated = temporalApproval({ approved_at: '2026-10-15', approved_at_precision: 'CALENDAR_DATE' });
  assert.equal(validateApprovalRecord(dated.record, 'UPLOAD', dated.expected, temporalNow).approvedAtPrecision, 'CALENDAR_DATE');
  const mixed = temporalApproval({ approved_at: '2026-10-15', approved_at_precision: 'CALENDAR_DATE' });
  assert.equal(validateApprovalRecord(mixed.record, 'UPLOAD', mixed.expected, temporalNow).expiresAtPrecision, 'EXACT_TIMESTAMP');
  dated.record.expires_at = '2026-10-15';
  delete dated.record.approved_at_precision; delete dated.record.expires_at_precision;
  assert.equal(validateApprovalRecord(dated.record, 'UPLOAD', dated.expected, temporalNow).expiresAtPrecision, 'CALENDAR_DATE');
});
test('approval remains bound to candidate, plan and Worker and rejects missing records', () => {
  for (const field of ['candidate_manifest_sha256', 'release_plan_sha256']) {
    const bad = temporalApproval({ [field]: 'f'.repeat(64) });
    assert.throws(() => validateApprovalRecord(bad.record, 'UPLOAD', bad.expected, temporalNow), /does not match this exact candidate/);
  }
  const wrongWorker = temporalApproval({ production_version: rollback });
  assert.throws(() => validateApprovalRecord(wrongWorker.record, 'UPLOAD', wrongWorker.expected, temporalNow), /does not match this exact candidate/);
  const valid = temporalApproval();
  assert.throws(() => validateApprovalRecord(null, 'UPLOAD', valid.expected, temporalNow), /missing or unexpected fields/);
});

test('authenticated read-only Wrangler view uses a temporary child environment and redacts output', () => {
  const token = 'MOCK_CLOUDFLARE_TOKEN_CANARY';
  let wrapperEnv; let childEnv; let payload;
  const result = runAuthenticatedWrangler('C:\\mock\\wrangler.js', ['versions', 'view', uploaded, '--name', 'newpurely','--json'], root, {
    versionView:true,baseEnv: { PATH: 'mock-path', CLOUDFLARE_API_TOKEN: 'STALE_PARENT_TOKEN' },
    spawnWrapperSync: (executable, args, options) => {
      assert.equal(executable, 'powershell.exe');
      assert.equal(args[args.indexOf('-ExecutionPolicy') + 1], 'Bypass');
      assert.equal(args.includes('-NonInteractive'), true);
      assert.equal(args.join(' ').includes(token), false);
      wrapperEnv = options.env;
      assert.equal(Object.hasOwn(wrapperEnv, 'CLOUDFLARE_API_TOKEN'), false);
      payload = JSON.parse(Buffer.from(wrapperEnv.PCM_WRANGLER_PAYLOAD, 'base64').toString('utf8'));
      childEnv = { CLOUDFLARE_API_TOKEN: token };
      const mockStdout = `Created version ${uploaded}; ${token}`;
      const mockStderr = `debug ${token}`;
      const sanitized = { exitCode: 0, stdout: mockStdout.replaceAll(token, '[REDACTED-CLOUDFLARE-TOKEN]'), stderr: mockStderr.replaceAll(token, '[REDACTED-CLOUDFLARE-TOKEN]'), errorType: null };
      delete childEnv.CLOUDFLARE_API_TOKEN;
      return { status: 0, stdout: JSON.stringify(sanitized), stderr: '' };
    },
  });
  assert.equal(payload.arguments[0], 'versions');
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout.includes(token), false); assert.equal(result.stderr.includes(token), false);
  assert.equal(JSON.stringify(result).includes('STALE_PARENT_TOKEN'), false);
  assert.equal(Object.hasOwn(childEnv, 'CLOUDFLARE_API_TOKEN'), false);
  assert.equal(Object.hasOwn(wrapperEnv, 'PCM_WRANGLER_PAYLOAD'), false);
});

test('prepare never requests upload credentials', async () => {
  let credentialCalls = 0;
  await makePlan('prepare-no-upload-credential', {}, {
    readCredential: () => { credentialCalls++; throw new Error('must not be called'); },
    spawnWrapperSync: () => { credentialCalls++; throw new Error('must not be called'); },
  });
  assert.equal(credentialCalls, 0);
});

test('credential retrieval failure never launches Wrangler and returns sanitized diagnostics', () => {
  let wrapperEnv;
  const result = runAuthenticatedWrangler('C:\\mock\\wrangler.js', ['versions', 'view', uploaded, '--name', 'newpurely','--json'], root, {
    versionView:true,
    // The mocked PowerShell credential wrapper returns before its Wrangler launch stage.
    spawnWrapperSync: (_exe, _args, options) => {
      wrapperEnv = options.env;
      return { status: 0, stdout: JSON.stringify({ exitCode: null, stdout: '', stderr: '', errorType: 'Credential retrieval failure' }), stderr: '' };
    },
  });
  assert.equal(result.errorType, 'Credential retrieval failure');
  assert.equal(Object.hasOwn(wrapperEnv, 'PCM_WRANGLER_PAYLOAD'), false);
  assert.equal(Object.hasOwn(wrapperEnv, 'CLOUDFLARE_API_TOKEN'), false);
});

test('Wrangler error output is redacted and temporary token environment is cleared', () => {
  const token = 'MOCK_FAILURE_TOKEN_CANARY';
  let childEnvironment;
  const result = runAuthenticatedWrangler('C:\\mock\\wrangler.js', ['versions', 'view', uploaded, '--name', 'newpurely','--json'], root, {
    versionView:true,
    spawnWrapperSync: (_exe, _args, options) => {
      const payload = JSON.parse(Buffer.from(options.env.PCM_WRANGLER_PAYLOAD, 'base64').toString('utf8'));
      assert.equal(payload.arguments[0], 'versions');
      childEnvironment = { CLOUDFLARE_API_TOKEN: token };
      const stderr = `request failed for ${token}`;
      const response = { exitCode: 1, stdout: `failed ${token}`, stderr: stderr.replaceAll(token, '[REDACTED-CLOUDFLARE-TOKEN]'), errorType: null };
      response.stdout = response.stdout.replaceAll(token, '[REDACTED-CLOUDFLARE-TOKEN]');
      delete childEnvironment.CLOUDFLARE_API_TOKEN;
      return { status: 0, stdout: JSON.stringify(response), stderr: '' };
    },
  });
  assert.equal(result.exitCode, 1);
  assert.equal(JSON.stringify(result).includes(token), false);
  assert.equal(Object.hasOwn(childEnvironment, 'CLOUDFLARE_API_TOKEN'), false);
});

test('authenticated version view returns only structured pre-redaction redirect hash evidence',()=>{
  const redirect='/'+('verylongredirectdestinationsegment'.repeat(3));
  const redirectHash=createHash('sha256').update(redirect,'utf8').digest('hex');
  let payload;
  const result=runAuthenticatedWrangler('C:\\mock\\wrangler.js',['versions','view',uploaded,'--name','newpurely','--json'],root,{
    versionView:true,
    spawnWrapperSync:(_exe,_args,options)=>{
      payload=JSON.parse(Buffer.from(options.env.PCM_WRANGLER_PAYLOAD,'base64').toString('utf8'));
      return {status:0,stdout:JSON.stringify({exitCode:0,stdout:JSON.stringify({result:{id:uploaded,resources:{script_runtime:{assets:{raw_redirects:redirect}}}}}),stderr:'',errorType:null,versionEvidence:{id:uploaded,assets:{raw_redirects_sha256:redirectHash}}}),stderr:''};
    },
  });
  assert.equal(payload.versionView,true);
  assert.equal(result.versionEvidence.assets.raw_redirects_sha256,redirectHash);
  assert.equal(JSON.stringify(result).includes(redirect),false);
  assert.equal(result.stdout.includes('REDACTED-LONG-TOKEN-LIKE-VALUE'),true);
});

test('uploaded version redirect check accepts raw long paths and the verified hash, rejects mismatch or missing evidence',()=>{
  const redirects='/longpath/'+('segment-'.repeat(15))+'destination';
  const hash=(bytes)=>createHash('sha256').update(bytes).digest('hex');
  const settings={assets_config:{serve_directly:true,html_handling:'auto-trailing-slash',not_found_handling:'single-page-application',run_worker_first:false,base_path:'/'},redirects_sha256:hash(Buffer.from(redirects,'utf8'))};
  const raw={id:uploaded,compatibility_date:'2026-06-01',compatibility_flags:[],script_etag:'etag',bindings:[],resources:{script_runtime:{assets:{raw_redirects:redirects,serve_directly:true,html_handling:'auto-trailing-slash',not_found_handling:'single-page-application',raw_run_worker_first:false,base_path:'/'}}}};
  assert.equal(verifyUploadedVersion(raw,uploaded,minimalConfig,settings).status,'PASS');
  assert.throws(()=>verifyUploadedVersion({...raw,resources:{script_runtime:{assets:{...raw.resources.script_runtime.assets,raw_redirects:'/actual/mismatch'}}}},uploaded,minimalConfig,settings),/redirects do not match/);
  const structured={...raw,resources:{script_runtime:{assets:{...raw.resources.script_runtime.assets,raw_redirects:undefined,raw_redirects_sha256:settings.redirects_sha256}}}};
  assert.equal(verifyUploadedVersion(structured,uploaded,minimalConfig,settings).status,'PASS');
  assert.throws(()=>verifyUploadedVersion({...raw,resources:{script_runtime:{assets:{serve_directly:true,html_handling:'auto-trailing-slash',not_found_handling:'single-page-application',raw_run_worker_first:false,base_path:'/'}}}},uploaded,minimalConfig,settings),/redirects do not match/);
});

test('uploaded version flags: explicit empty array passes', () => {
  const result = verifyUploadedVersion(noBindingsView({ compatibility_flags: [] }), uploaded, minimalConfig);
  assert.equal(result.compatibilityFlagsStatus, 'PASS'); assert.deepEqual(result.compatibilityFlags, []);
});
test('uploaded version flags: matching nonempty array passes', () => {
  const config = 'name = "newpurely"\ncompatibility_date = "2026-06-01"\ncompatibility_flags = ["flag_a"]\n';
  const result = verifyUploadedVersion(noBindingsView({ compatibility_flags: ['flag_a'] }), uploaded, config);
  assert.equal(result.compatibilityFlagsStatus, 'PASS');
});
test('uploaded version flags: missing parent and explicit null remain INCOMPLETE', () => {
  const missingParent={id:uploaded,compatibility_date:'2026-06-01',script_etag:'mock-etag',bindings:[]};
  assert.equal(verifyUploadedVersion(missingParent, uploaded, minimalConfig).status, 'INCOMPLETE');
  assert.equal(verifyUploadedVersion(noBindingsView({ compatibility_flags: [] }), uploaded, minimalConfig).status, 'PASS');
  assert.equal(verifyUploadedVersion(noBindingsView({ compatibility_flags: null }), uploaded, minimalConfig).status, 'INCOMPLETE');
  assert.equal(verifyUploadedVersion({id:uploaded,compatibility_date:'2026-06-01',compatibility_flags:[],script_etag:'mock-etag',bindings:[]},uploaded,minimalConfig).status,'INCOMPLETE');
});
test('uploaded version flags: omitted field in a valid script_runtime object means empty array', () => {
  const raw={id:uploaded,resources:{script_runtime:{compatibility_date:'2026-06-01'},bindings:[]},script_etag:'mock-etag'};
  const result=verifyUploadedVersion(raw,uploaded,minimalConfig);
  assert.equal(result.status,'PASS');assert.deepEqual(result.compatibilityFlags,[]);assert.equal(result.compatibilityFlagsPresence,'omitted_interpreted_as_empty');
  const nonempty='name = "newpurely"\ncompatibility_date = "2026-06-01"\ncompatibility_flags = ["nodejs_compat"]\n';
  assert.equal(verifyUploadedVersion(raw,uploaded,nonempty).status,'MISMATCH');
  assert.throws(()=>verifyUploadedVersion({id:uploaded,resources:{script_runtime:null},script_etag:'mock-etag'},uploaded,minimalConfig),/compatibility date/);
});
test('guarded Wrangler compatibility normalization omits synthetic null and records valid runtime presence',()=>{
  assert.match(CREDENTIAL_HANDOFF_SCRIPT,/scriptRuntimePresent\s*=\s*\$runtimePresent/);
  assert.match(CREDENTIAL_HANDOFF_SCRIPT,/if \(\$null -ne \$flagsProperty\) \{ \$versionEvidence\.compatibilityFlags = \$flagsProperty\.Value \}/);
  assert.doesNotMatch(CREDENTIAL_HANDOFF_SCRIPT,/compatibilityFlags\s*=\s*\$\(if \(\$null -ne \$runtime\.PSObject\.Properties/);
  const wrapperShape={id:uploaded,scriptRuntimePresent:true,compatibilityFlagsPresent:false,compatibilityDate:'2026-06-01',scriptEtag:'mock-etag',bindings:[]};
  const result=verifyUploadedVersion(wrapperShape,uploaded,minimalConfig);
  assert.equal(result.status,'PASS');assert.deepEqual(result.compatibilityFlags,[]);assert.equal(result.compatibilityFlagsPresence,'omitted_interpreted_as_empty');
  assert.equal(verifyUploadedVersion({...wrapperShape,scriptRuntimePresent:false},uploaded,minimalConfig).status,'INCOMPLETE');
});
test('uploaded version flags: conflicting flags are MISMATCH and malformed values BLOCK', () => {
  const conflict = verifyUploadedVersion(noBindingsView({ compatibility_flags: ['other_flag'] }), uploaded, minimalConfig);
  assert.equal(conflict.status, 'MISMATCH'); assert.equal(conflict.compatibilityFlagsStatus, 'MISMATCH');
  assert.throws(() => verifyUploadedVersion(noBindingsView({ compatibility_flags: 'not-an-array' }), uploaded, minimalConfig), /unexpected type or malformed/);
  assert.throws(() => verifyUploadedVersion(noBindingsView({ compatibility_flags: [''] }), uploaded, minimalConfig), /unexpected type or malformed/);
});
test('accepted missing-flags limitation does not bypass compatibility date or bindings', () => {
  assert.throws(() => verifyUploadedVersion(noBindingsView({ compatibility_date: '2025-01-01' }), uploaded, minimalConfig), /compatibility date/);
  assert.throws(() => verifyUploadedVersion(noBindingsView({ bindings: [{ name: 'EXTRA', type: 'kv_namespace' }] }), uploaded, minimalConfig), /binding metadata/);
  assert.equal(UPLOADED_FLAGS_LIMITATION, 'uploaded-version-compatibility-flags-unavailable');
});

const wranglerUploadSuccess = (version = uploaded) => `\n✨ Success! Uploaded 2 files (356 already uploaded)\nUploaded newpurely (3.72 sec)\nWorker Version ID: ${version}\nVersion Preview URL: https://${version.slice(0, 8)}-newpurely.edwardkita.workers.dev\n`;
test('Wrangler upload parser reads only the explicit Worker Version ID field', () => {
  const output = `Reading C:\\release\\${rollback}\\wrangler.toml\n${wranglerUploadSuccess(uploaded)}`;
  assert.equal(parseWranglerUploadResult(output, 0), uploaded);
  const uppercase = uploaded.toUpperCase();
  assert.equal(parseWranglerUploadResult(wranglerUploadSuccess(uppercase), 0), uppercase, 'preserve the UUID text exactly as Wrangler printed it');
});
test('Wrangler upload parser rejects missing, malformed, duplicate, or conflicting version fields', () => {
  const success = wranglerUploadSuccess();
  assert.throws(() => parseWranglerUploadResult(success.replace(/^Worker Version ID:.*\n?/m, ''), 0), /exactly one/);
  assert.throws(() => parseWranglerUploadResult(success.replace(uploaded, 'not-a-version'), 0), /malformed/);
  assert.throws(() => parseWranglerUploadResult(`${success}Worker Version ID: ${uploaded}\n`, 0), /exactly one/);
  assert.throws(() => parseWranglerUploadResult(`${success}Worker Version ID: ${rollback}\n`, 0), /exactly one/);
});
test('Wrangler upload parser requires exit success and explicit upload-success evidence', () => {
  assert.throws(() => parseWranglerUploadResult(wranglerUploadSuccess(), 1), /did not exit successfully/);
  assert.throws(() => parseWranglerUploadResult(`Worker Version ID: ${uploaded}\n`, 0), /upload-success evidence/);
  assert.throws(() => parseWranglerUploadResult(wranglerUploadSuccess().replace('Success! Uploaded 2 files', 'Upload finished'), 0), /upload-success evidence/);
  const cached=wranglerUploadSuccess().replace('✨ Success! Uploaded 2 files (356 already uploaded)','No updated asset files to upload. Proceeding with deployment...');
  assert.throws(()=>parseWranglerUploadResult(cached,0),/upload-success evidence/);
  assert.equal(parseWranglerUploadResult(cached,0,{verifiedEmptyAssetRequest:true}),uploaded);
});

test('valid isolated candidate is reviewable and uploads only after exact separate authorization', async () => {
  const plan = await makePlan('valid');
  assert.match(plan.text, /Deployment authorization: NOT GRANTED/);
  const authPath = await writeApproval(plan, 'UPLOAD');
  let versionViews = 0, promotions = 0;
  const state = await uploadRelease({ releaseDir: plan.releaseDir, authorizationPath: authPath }, {
    runPreflight: preflight(), uploadVersion: async () => ({ exitCode: 0, stdout: wranglerUploadSuccess(), stderr: '', assetGuard:{status:'PASS',requestedPaths:[]} }),
    deployVersion: async () => { promotions++; },
    viewVersion: async () => { versionViews++; return versionView(); },
  });
  assert.equal(state.stage, 'UPLOADED_VERIFIED_NOT_PROMOTED');
  assert.equal(state.deploymentAuthorization, 'NOT GRANTED');
  assert.equal(state.versionId, uploaded);
  assert.equal(state.productionVersionBeforeUpload, prod);
  assert.equal(state.promotionApprovalRequired, true);
  assert.equal(promotions, 0, 'upload-only operation leaves the version inactive with no production traffic assignment');
  assert.equal(versionViews, 1, 'uploaded version metadata verification must run after upload');
});

test('missing upload authorization blocks before upload', async () => {
  const plan = await makePlan('no-auth'); let calls = 0;
  await assert.rejects(uploadRelease({ releaseDir: plan.releaseDir, authorizationPath: join(root, 'missing.json') }, { uploadVersion: async () => { calls++; } }));
  assert.equal(calls, 0);
});

test('uploaded release recovery verifies once, preserves blocked history, and never uploads or promotes again',async()=>{
  const original=await readFile(join(candidate,'site-copy','index.html'));
  const before=`${original.length}:${createHash('sha256').update(original).digest('hex')}`;
  const changed=Buffer.concat([original,Buffer.from('<!-- recovery fixture -->')]);
  const after=`${changed.length}:${createHash('sha256').update(changed).digest('hex')}`;
  await writeFile(join(candidate,'site-copy','index.html'),changed);
  const allowlistPath=join(root,'allowlist-recovery.json');
  await writeJson(allowlistPath,{schema:'pcm-approved-changes/v1',changes:[{path:'site-copy/index.html',before,after,reason:'Synthetic recovery fixture'}]});
  const approvedChanges=[{path:'site-copy/index.html',category:'asset',before,after,reason:'Synthetic recovery fixture'}];
  const releaseDir=join(root,'release-recovery');
  const planned=await createReleasePlan({packagePath:candidate,baselinePath:syntheticBaselinePath,acceptancePath,allowlistPath,workerVersion:prod,releaseDir},{runPreflight:preflight({approvedChanges}),wranglerIntegrity:{dist:'synthetic',sha256:'a'.repeat(64),wrapper:'synthetic',wrapperSha256:'b'.repeat(64)}});
  const authorizationPath=await writeApproval({...planned,releaseDir},'UPLOAD');
  let uploadCalls=0,promotionCalls=0;
  const uploadFn=async({releaseDir:dir,plan})=>{
    uploadCalls++;
    const verification={status:'PASS',candidateManifestSha256:plan.candidateManifestSha256,requestedPaths:['/index.html'],manifestPaths:1};
    await writeJson(join(dir,'asset-request-verification.json'),verification);
    return {exitCode:0,stdout:wranglerUploadSuccess(),assetGuard:verification};
  };
  await uploadRelease({releaseDir,authorizationPath},{runPreflight:preflight({approvedChanges}),uploadVersion:uploadFn,viewVersion:async()=>versionView()});
  const historicalVerificationPath=join(releaseDir,'uploaded-version-verification.json');
  await writeFile(historicalVerificationPath,`${JSON.stringify({status:'BLOCKED',versionId:uploaded,detail:'original failed redirect check'})}\n`);
  const historicalBytes=await readFile(historicalVerificationPath);
  await rm(join(releaseDir,'release-state.json'));
  const dependencies={
    preflightDependencies:{runPreflight:async()=>({report:mockReport({approvedChanges}),exitCode:0,stdout:'fresh read-only preflight',stderr:''})},
    viewVersion:async({versionId,accountId})=>{assert.equal(versionId,uploaded);assert.equal(accountId,'87d37152261b38bd2744258ef6120ec7');return versionView(versionId,'null');},
    uploadVersion:async()=>{uploadCalls++;throw new Error('recovery must never upload');},
    deployVersion:async()=>{promotionCalls++;throw new Error('recovery must never promote');},
  };
  try{
    const state=await recoverUploadedRelease({releaseDir,authorizationPath,expectedVersionId:uploaded},dependencies);
    assert.equal(state.stage,'UPLOADED_INCOMPLETE_NOT_PROMOTED');
    assert.equal(state.versionId,uploaded);assert.equal(state.productionVersionBeforeUpload,prod);
    assert.equal(state.recoveryEvidence.noUploadOrPromotionPerformed,true);
    assert.equal((await readFile(historicalVerificationPath)).equals(historicalBytes),true);
    const stateBytes=await readFile(join(releaseDir,'release-state.json'));
    const repeated=await recoverUploadedRelease({releaseDir,authorizationPath,expectedVersionId:uploaded},dependencies);
    assert.equal(repeated.resumedWithoutRecoveryWrite,true);
    assert.equal((await readFile(join(releaseDir,'release-state.json'))).equals(stateBytes),true);
    assert.equal(uploadCalls,1,'only the original synthetic upload ran');
    assert.equal(promotionCalls,0);
  }finally{await writeFile(join(candidate,'site-copy','index.html'),original);}
});
test('authenticated account mismatch stops before mocked upload',async()=>{
  const p=await makePlan('wrong-account-evidence'),auth=await writeApproval(p,'UPLOAD'),path=join(root,'account-evidence.json'),original=await readFile(path);let uploads=0;
  try{const e=JSON.parse(original);for(const row of e.api_evidence)row.endpoint=row.endpoint.replace('87d37152261b38bd2744258ef6120ec7','f'.repeat(32));await writeFile(path,JSON.stringify(e));
    await assert.rejects(uploadRelease({releaseDir:p.releaseDir,authorizationPath:auth},{runPreflight:preflight(),uploadVersion:()=>uploads++}),/Authenticated evidence/);assert.equal(uploads,0);
  }finally{await writeFile(path,original);}
});
test('historical plan without account binding requires new preparation',async()=>{
  const p=await makePlan('historical-unbound-plan'),path=join(p.releaseDir,'release-plan.json'),plan=JSON.parse(await readFile(path));delete plan.account;delete plan.releasePlanSha256;
  plan.releasePlanSha256=(await import('node:crypto')).createHash('sha256').update(JSON.stringify(plan,null,2)+'\n').digest('hex');await writeFile(path,JSON.stringify(plan,null,2)+'\n');
  await assert.rejects(uploadRelease({releaseDir:p.releaseDir,authorizationPath:join(root,'no-approval.json')}),/Historical plan has no account binding/);
});

test('expired upload authorization blocks before preflight or upload', async () => {
  const plan = await makePlan('expired-upload-auth'); const authPath = await writeApproval(plan, 'UPLOAD');
  const record = JSON.parse(await readFile(authPath, 'utf8'));
  record.approved_at = '2019-12-31T00:00:00Z'; record.approved_at_precision = 'EXACT_TIMESTAMP';
  record.expires_at = '2020-01-01T00:00:00Z'; record.expires_at_precision = 'EXACT_TIMESTAMP';
  await writeFile(authPath, `${JSON.stringify(record, null, 2)}\n`);
  let preflights = 0, uploads = 0;
  await assert.rejects(uploadRelease({ releaseDir: plan.releaseDir, authorizationPath: authPath }, {
    runPreflight: async () => { preflights++; return preflight()(); },
    uploadVersion: async () => { uploads++; return { exitCode: 0, versionId: uploaded }; },
  }), /expired/);
  assert.equal(preflights, 0); assert.equal(uploads, 0);
});

test('upload authorization is rechecked after preflight immediately before upload', async () => {
  const plan = await makePlan('expires-during-preflight'); const authPath = await writeApproval(plan, 'UPLOAD');
  const record = JSON.parse(await readFile(authPath, 'utf8'));
  const approvedAt = Date.now() - 60_000;
  record.approved_at = new Date(approvedAt).toISOString();
  record.expires_at = new Date(Date.now() + 1_200).toISOString();
  await writeFile(authPath, `${JSON.stringify(record, null, 2)}\n`);
  let preflights = 0, uploads = 0;
  const mock = preflight();
  await assert.rejects(uploadRelease({ releaseDir: plan.releaseDir, authorizationPath: authPath }, {
    runPreflight: async (...args) => {
      preflights++;
      if (preflights === 2) await new Promise(resolve => setTimeout(resolve, 1_300));
      return mock(...args);
    },
    uploadVersion: async () => { uploads++; return { exitCode: 0, stdout: wranglerUploadSuccess(), assetGuard:{status:'PASS',requestedPaths:[]} }; },
  }), /expired/);
  assert.equal(preflights, 2);
  assert.equal(uploads, 0);
});

test('candidate mutation after review blocks upload', async () => {
  const plan = await makePlan('changed'); const authPath = await writeApproval(plan, 'UPLOAD');
  await writeFile(join(candidate, 'site-copy', 'runner-test-added.html'), 'changed');
  let calls = 0;
  await assert.rejects(uploadRelease({ releaseDir: plan.releaseDir, authorizationPath: authPath }, { uploadVersion: async () => { calls++; } }), /candidate package changed/);
  assert.equal(calls, 0);
  await rm(join(candidate, 'site-copy', 'runner-test-added.html'));
});

test('unexpected candidate asset reported by preflight blocks release plan', async () => {
  await assert.rejects(makePlan('unexpected', { unexpectedDifferences: [{ path: 'site-copy/extra.html' }] }), /unexpected\/unapproved changes/);
});

test('production version mismatch blocks release plan', async () => {
  await assert.rejects(makePlan('prod-mismatch', { production: { observedVersion: rollback, allocations: [{ versionId: rollback, percentage: 100 }] } }), /fresh production version/);
});

test('new evidence gap blocks release plan', async () => {
  await assert.rejects(makePlan('new-gap', { missingEvidence: [...knownGaps, 'New unaccepted evidence gap'] }), /new, malformed, or unaccepted evidence gap/);
});

test('upload failure is recorded and never promotes', async () => {
  const plan = await makePlan('upload-failure'); const authPath = await writeApproval(plan, 'UPLOAD'); let views = 0;
  await assert.rejects(uploadRelease({ releaseDir: plan.releaseDir, authorizationPath: authPath }, {
    runPreflight: preflight(), uploadVersion: async () => ({ exitCode: 1, stdout: '', stderr: 'mock failure' }), viewVersion: async () => { views++; },
  }), /Wrangler upload failed/);
  assert.equal(views, 0);
});

test('incorrect uploaded version identity blocks promotion', async () => {
  const plan = await makePlan('wrong-upload-id'); const authPath = await writeApproval(plan, 'UPLOAD');
  await assert.rejects(uploadRelease({ releaseDir: plan.releaseDir, authorizationPath: authPath }, {
    runPreflight: preflight(), uploadVersion: async () => ({ exitCode: 0, stdout: wranglerUploadSuccess(), stderr: '', assetGuard:{status:'PASS',requestedPaths:[]} }),
    viewVersion: async () => versionView(rollback),
  }), /version identity/);
});

test('promotion requires a second explicit authorization bound to release state', async () => {
  const plan = await makePlan('promotion-auth'); const uploadAuth = await writeApproval(plan, 'UPLOAD');
  await uploadRelease({ releaseDir: plan.releaseDir, authorizationPath: uploadAuth }, { runPreflight: preflight(), uploadVersion: async () => ({ exitCode: 0, stdout: wranglerUploadSuccess(), stderr: '', assetGuard:{status:'PASS',requestedPaths:[]} }), viewVersion: async () => versionView() });
  let deploys = 0;
  await assert.rejects(promoteRelease({ releaseDir: plan.releaseDir, authorizationPath: join(root, 'missing-promotion.json') }, { deployVersion: async () => { deploys++; } }));
  assert.equal(deploys, 0);
});

test('INCOMPLETE flags require a promotion acknowledgment for the exact uploaded version', async () => {
  const plan = await makePlan('flags-no-ack'); const uploadAuth = await writeApproval(plan, 'UPLOAD');
  const state = await uploadRelease({ releaseDir: plan.releaseDir, authorizationPath: uploadAuth }, {
    runPreflight: preflight(), uploadVersion: async () => ({ exitCode: 0, stdout: wranglerUploadSuccess(), stderr: '', assetGuard:{status:'PASS',requestedPaths:[]} }), viewVersion: async () => versionView(uploaded, 'missing'),
  });
  assert.equal(state.stage, 'UPLOADED_INCOMPLETE_NOT_PROMOTED'); assert.equal(state.compatibilityFlagsStatus, 'INCOMPLETE');
  let deploys = 0;
  const noAck = await writeApproval(plan, 'PROMOTE', { expectedActive: prod, releaseState: state });
  await assert.rejects(promoteRelease({ releaseDir: plan.releaseDir, authorizationPath: noAck }, { deployVersion: async () => { deploys++; } }), /compatibility-flags acknowledgment/);
  const oldVersionAck = await writeApproval(plan, 'PROMOTE', { expectedActive: prod, releaseState: state, acceptedLimitations: [UPLOADED_FLAGS_LIMITATION], ackVersion: prod });
  await assert.rejects(promoteRelease({ releaseDir: plan.releaseDir, authorizationPath: oldVersionAck }, { deployVersion: async () => { deploys++; } }), /compatibility-flags acknowledgment/);
  const wrongTarget = await writeApproval(plan, 'PROMOTE', { expectedActive: prod, releaseState: state, acceptedLimitations: [UPLOADED_FLAGS_LIMITATION], ackVersion: uploaded, targetVersion: prod });
  await assert.rejects(promoteRelease({ releaseDir: plan.releaseDir, authorizationPath: wrongTarget }, { deployVersion: async () => { deploys++; } }), /target version or traffic allocation/);
  assert.equal(deploys, 0);
});

test('valid exact-version INCOMPLETE acknowledgment permits only the separately approved promotion review', async () => {
  const plan = await makePlan('flags-valid-ack'); const uploadAuth = await writeApproval(plan, 'UPLOAD');
  const state = await uploadRelease({ releaseDir: plan.releaseDir, authorizationPath: uploadAuth }, {
    runPreflight: preflight(), uploadVersion: async () => ({ exitCode: 0, stdout: wranglerUploadSuccess(), stderr: '', assetGuard:{status:'PASS',requestedPaths:[]} }), viewVersion: async () => versionView(uploaded, 'missing'),
  });
  const promotionAuth = await writeApproval(plan, 'PROMOTE', { expectedActive: prod, releaseState: state, acceptedLimitations: [UPLOADED_FLAGS_LIMITATION], ackVersion: uploaded });
  let deploys = 0;
  const result = await promoteRelease({ releaseDir: plan.releaseDir, authorizationPath: promotionAuth }, {
    runPreflight: preflight(), viewVersion: async () => versionView(uploaded, 'missing'),
    deployVersion: async ({ versionId, percentage }) => { deploys++; assert.equal(versionId, uploaded); assert.equal(percentage, 100); return { exitCode: 0, stdout: '', stderr: '' }; },
    verifyProduction: async () => ({ exitCode: 3, evidence: promotionEvidence({ flags: 'BLOCKED' }) }),
  });
  assert.equal(deploys, 1); assert.equal(result.stage, 'PROMOTED_VERIFIED');
  const summary = JSON.parse(await readFile(join(plan.releaseDir, 'post-promotion-summary.json'), 'utf8'));
  assert.equal(summary.compatibilityFlags, 'INCOMPLETE');
  assert.equal(summary.rollbackVersion, prod);
  assert.equal(summary.historicalFallbackVersion, historicalFallback);
  assert.equal(plan.plan.rollbackVersion, rollback, 'the immutable release plan retains its existing baseline rollback binding');
});

test('promotion is blocked when fresh production version differs from the approved baseline', async () => {
  const plan = await makePlan('promotion-current-version-mismatch'); const uploadAuth = await writeApproval(plan, 'UPLOAD');
  const state = await uploadRelease({ releaseDir: plan.releaseDir, authorizationPath: uploadAuth }, { runPreflight: preflight(), uploadVersion: async () => ({ exitCode: 0, stdout: wranglerUploadSuccess(), stderr: '', assetGuard:{status:'PASS',requestedPaths:[]} }), viewVersion: async () => versionView(uploaded, 'missing') });
  const promotionAuth = await writeApproval(plan, 'PROMOTE', { expectedActive: prod, releaseState: state, acceptedLimitations: [UPLOADED_FLAGS_LIMITATION], ackVersion: uploaded });
  let deploys = 0;
  await assert.rejects(promoteRelease({ releaseDir: plan.releaseDir, authorizationPath: promotionAuth }, {
    runPreflight: preflight({ production: { observedVersion: uploaded, allocations: [{ versionId: uploaded, percentage: 100 }] } }),
    deployVersion: async () => { deploys++; },
  }), /fresh production version verification did not PASS/);
  assert.equal(deploys, 0);
});

test('unexpected Worker configuration differences block preparation', async () => {
  await assert.rejects(makePlan('unexpected-config', { unexpectedDifferences: [{ path: 'wrangler.toml', category: 'Worker configuration' }] }), /unexpected\/unapproved changes/);
});

test('failed post-promotion verification is recorded without automatic rollback', async () => {
  const plan = await makePlan('postverify-fail'); const uploadAuth = await writeApproval(plan, 'UPLOAD');
  const state = await uploadRelease({ releaseDir: plan.releaseDir, authorizationPath: uploadAuth }, { runPreflight: preflight(), uploadVersion: async () => ({ exitCode: 0, stdout: wranglerUploadSuccess(), stderr: '', assetGuard:{status:'PASS',requestedPaths:[]} }), viewVersion: async () => versionView() });
  const promotePath = await writeApproval(plan, 'PROMOTE', { expectedActive: prod, releaseState: state });
  let deploys = 0;
  const result = await promoteRelease({ releaseDir: plan.releaseDir, authorizationPath: promotePath }, {
    runPreflight: preflight(), viewVersion: async () => versionView(), deployVersion: async () => { deploys++; return { exitCode: 0, stdout: '', stderr: '' }; },
    verifyProduction: async () => ({ exitCode: 1, evidence: { worker: 'newpurely', observed_version_id: prod, observed_production_allocations: [{ version_id: { value: prod }, percentage: { value: 100 } }], checks: [{ name: 'active version and traffic', status: 'PASS' }, { name: 'version identity', status: 'PASS' }] } }),
  });
  assert.equal(result.stage, 'PROMOTED_VERIFICATION_INCOMPLETE'); assert.equal(deploys, 1);
  assert.equal(state.stage, 'UPLOADED_VERIFIED_NOT_PROMOTED');
});

function promotionEvidence({ observed = uploaded, allocation = uploaded, percentage = 100, identity = 'PASS', traffic = 'PASS', flags = 'PASS', http = 200 } = {}) {
  const checks=[{ name: 'active version and traffic', status: traffic }, { name: 'version identity', status: identity }, { name: 'compatibility date', status: 'PASS' }, { name: 'compatibility flags', status: flags }, { name: 'binding names and types', status: 'PASS' }, { name: 'version source fingerprint', status: 'PASS' }, { name: 'versioned configuration scope', status: 'PASS' }, { name: 'rollback version identity', status: 'PASS' }];
  const apiBase='https://api.cloudflare.com/client/v4/accounts/test/workers/scripts/newpurely';
  return { result:checks.every(c=>c.status==='PASS')?'PASS':'BLOCKED', worker: 'newpurely', expected_version_id: uploaded, observed_version_id: observed,
    observed_production_allocations: [{ version_id: { value: allocation }, percentage: { value: percentage } }],
    api_evidence: [{ endpoint: apiBase+'/deployments', http_status: http, success: http === 200, result:{deployments:{value:[{id:{value:'33333333-3333-4333-8333-333333333333'},versions:{value:[{version_id:{value:allocation},percentage:{value:percentage}}]}}]}} }, { endpoint: `${apiBase}/versions/${uploaded}`, http_status: http, success: http === 200, result:{id:{value:uploaded},compatibility_flags:flags==='PASS'?{path:'resources.script_runtime.compatibility_flags',presence:'missing',type:'missing',value:[],omitted_interpreted_as_empty:true}:{path:'resources.script_runtime.compatibility_flags',presence:'missing',type:'missing',value:null,omitted_interpreted_as_empty:false}} }, {endpoint:`${apiBase}/versions/${rollback}`,http_status:http,success:http===200,result:{id:{value:rollback}}}, {endpoint:`${apiBase}/versions/${prod}`,http_status:http,success:http===200,result:{id:{value:prod}}}],
    checks };
}
async function newVerifyDir(label) { const path = join(root, `promotion-verify-${label}`); await mkdir(path); return path; }
const fastRetry = { windowMs: 31, requestTimeoutMs: 10, delaysMs: [0, 5, 10, 15] };

test('promotion verification retries stale but valid allocation and accepts fresh candidate 100% evidence', async () => {
  const dir = await newVerifyDir('propagation'); let clock = 1_800_000_000_000; let calls = 0, seenRollback;
  const result = await verifyPromotionTraffic({ releaseDir: dir, versionId: uploaded, rollbackVersion: rollback, policy: fastRetry, now: () => clock, sleep: async (ms) => { clock += ms; }, verifyFn: async ({ evidencePath, rollbackVersion }) => {
    seenRollback=rollbackVersion;
    calls++; const evidence = calls === 1 ? promotionEvidence({ allocation: prod, traffic: 'MISMATCH' }) : promotionEvidence(); await writeJson(evidencePath, evidence); return { exitCode: calls === 1 ? 1 : 0 };
  } });
  assert.equal(result.passed, true); assert.equal(calls, 2); assert.equal(seenRollback,rollback); assert.equal(result.attempts[0].classification, 'TRAFFIC_PENDING');
  const audit = JSON.parse(await readFile(join(dir, 'post-promotion-verification-attempts.json'), 'utf8'));
  assert.equal(audit.attempt_count, 2); assert.equal(audit.result, 'PASS'); assert.equal(audit.attempts[0].api_responses[0].http_status, 200);
  assert.match(audit.attempts[0].evidence_sha256, /^[a-f0-9]{64}$/); assert.ok(audit.attempts[0].started_at_utc); assert.ok(audit.attempts[0].evidence_path);
});

test('permanent valid allocation mismatch expires incomplete and never accepts version identity alone', async () => {
  const dir = await newVerifyDir('persistent-mismatch'); let clock = 1_800_000_000_000;
  const result = await verifyPromotionTraffic({ releaseDir: dir, versionId: uploaded, rollbackVersion: rollback, policy: fastRetry, now: () => clock, sleep: async (ms) => { clock += ms; }, verifyFn: async () => ({ exitCode: 1, evidence: promotionEvidence({ allocation: prod, traffic: 'MISMATCH' }) }) });
  assert.equal(result.passed, false); assert.equal(result.classification, 'RETRY_WINDOW_EXPIRED'); assert.equal(result.attempts.at(-1).classification, 'TRAFFIC_PENDING');
  const evidence = JSON.parse(await readFile(join(dir, 'post-promotion-verification.json'), 'utf8'));
  assert.equal(evidence.observed_version_id, uploaded); assert.equal(evidence.checks[0].status, 'MISMATCH');
});

test('candidate identity mismatch is terminal and is not retried', async () => {
  const dir = await newVerifyDir('identity-mismatch'); let calls = 0;
  const result = await verifyPromotionTraffic({ releaseDir: dir, versionId: uploaded, rollbackVersion: rollback, policy: fastRetry, verifyFn: async () => { calls++; return { exitCode: 1, evidence: promotionEvidence({ observed: prod, identity: 'MISMATCH', allocation: prod, traffic: 'MISMATCH' }) }; } });
  assert.equal(result.classification, 'VERSION_IDENTITY_MISMATCH'); assert.equal(calls, 1);
});

test('fresh allocation cannot pass if the verifier reports a configuration or fingerprint mismatch', async () => {
  const dir = await newVerifyDir('configuration-mismatch'); const evidence = promotionEvidence();
  evidence.checks.find((item) => item.name === 'version source fingerprint').status = 'MISMATCH'; let calls = 0;
  const result = await verifyPromotionTraffic({ releaseDir: dir, versionId: uploaded, rollbackVersion: rollback, policy: fastRetry, verifyFn: async () => { calls++; return { exitCode: 1, evidence }; } });
  assert.equal(result.passed, false); assert.equal(result.classification, 'CONFIGURATION_MISMATCH'); assert.equal(calls, 1);
});

test('intermittent Cloudflare API errors are recorded separately then require fresh consistent evidence', async () => {
  const dir = await newVerifyDir('intermittent-api'); let clock = 1_800_000_000_000; let calls = 0;
  const blocked = { ...promotionEvidence({ http: null, identity: 'BLOCKED', traffic: 'BLOCKED' }), api_evidence: [{ endpoint: 'https://api.cloudflare.test/deployments', http_status: null, success: false }] };
  const result = await verifyPromotionTraffic({ releaseDir: dir, versionId: uploaded, rollbackVersion: rollback, policy: fastRetry, now: () => clock, sleep: async (ms) => { clock += ms; }, verifyFn: async () => { calls++; return calls === 1 ? { exitCode: 1, evidence: blocked } : { exitCode: 0, evidence: promotionEvidence() }; } });
  assert.equal(calls, 2); assert.equal(result.passed, true); assert.equal(result.attempts[0].classification, 'API_ERROR'); assert.equal(result.attempts[0].api_responses[0].http_status, null);
});

test('HTTP status unavailable remains API_ERROR and cannot be treated as propagation evidence', async () => {
  const dir = await newVerifyDir('http-unavailable'); let clock = 1_800_000_000_000;
  const evidence = { worker: 'newpurely', observed_version_id: null, observed_production_allocations: [], api_evidence: [{ endpoint: 'https://api.cloudflare.test/deployments', http_status: null, success: false }], checks: [{ name: 'active version and traffic', status: 'BLOCKED' }, { name: 'version identity', status: 'BLOCKED' }] };
  const result = await verifyPromotionTraffic({ releaseDir: dir, versionId: uploaded, rollbackVersion: rollback, policy: fastRetry, now: () => clock, sleep: async (ms) => { clock += ms; }, verifyFn: async () => ({ exitCode: 1, evidence }) });
  assert.equal(result.passed, false); assert.equal(result.classification, 'RETRY_WINDOW_EXPIRED'); assert.ok(result.attempts.every((item) => item.classification === 'API_ERROR'));
});

test('expired retry window makes no delayed request and records expiry', async () => {
  const dir = await newVerifyDir('already-expired'); let clock = 1_800_000_000_000; let calls = 0;
  const result = await verifyPromotionTraffic({ releaseDir: dir, versionId: uploaded, rollbackVersion: rollback, policy: { windowMs: 0, requestTimeoutMs: 1, delaysMs: [0, 5] }, now: () => clock, verifyFn: async () => { calls++; return { exitCode: 0, evidence: promotionEvidence() }; } });
  assert.equal(calls, 0); assert.equal(result.passed, false); assert.equal(result.classification, 'RETRY_WINDOW_EXPIRED');
});

test('rollback requires explicit owner approval for exact active version', async () => {
  const plan = await makePlan('rollback-auth'); const uploadAuth = await writeApproval(plan, 'UPLOAD');
  const state = await uploadRelease({ releaseDir: plan.releaseDir, authorizationPath: uploadAuth }, { runPreflight: preflight(), uploadVersion: async () => ({ exitCode: 0, stdout: wranglerUploadSuccess(), stderr: '', assetGuard:{status:'PASS',requestedPaths:[]} }), viewVersion: async () => versionView() });
  let deploys = 0;
  await assert.rejects(rollbackRelease({ releaseDir: plan.releaseDir, authorizationPath: join(root, 'missing-rollback.json') }, { deployVersion: async () => { deploys++; } }));
  assert.equal(deploys, 0);
  const rollbackAuth = await writeApproval(plan, 'ROLLBACK', { expectedActive: uploaded, targetVersion: prod, rollbackVersion: prod, releaseState: state });
  const result = await rollbackRelease({ releaseDir: plan.releaseDir, authorizationPath: rollbackAuth }, {
    verifyProduction: async ({ versionId }) => ({ exitCode: 0, evidence: { worker: 'newpurely', observed_version_id: versionId, observed_production_allocations: [{ version_id: { value: versionId }, percentage: { value: 100 } }], checks: [{ name: 'active version and traffic', status: 'PASS' }, { name: 'version identity', status: 'PASS' }] } }),
    deployVersion: async ({ versionId, percentage }) => { deploys++; assert.equal(versionId, prod); assert.equal(percentage, 100); return { exitCode: 0, stdout: '', stderr: '' }; },
  });
  assert.equal(deploys, 1); assert.equal(result.rollbackVersion, prod); assert.equal(result.historicalFallbackVersion, historicalFallback);
  assert.equal(plan.plan.rollbackVersion, rollback, 'the original plan remains unchanged');
});

test('extra fields, --yes-style input, and modified release plan are rejected', async () => {
  assert.throws(() => parseCli(['upload', '--release-dir', 'C:\\release', '--authorization', 'C:\\approval.json', '--yes']), /invalid or duplicate argument|--yes is not an authorization input/);
  const plan = await makePlan('integrity'); const bytes = await readFile(join(plan.releaseDir, 'release-plan.json'), 'utf8');
  await writeFile(join(plan.releaseDir, 'release-plan.json'), bytes.replace('READY_FOR_OWNER_REVIEW', 'CHANGED'));
  const authPath = await writeApproval(plan, 'UPLOAD');
  await assert.rejects(uploadRelease({ releaseDir: plan.releaseDir, authorizationPath: authPath }, {}), /release plan is invalid/);
});

test('test fixtures remain isolated from production package', async () => {
  assert.notEqual(resolve(candidate), resolve(root));
  assert.equal((await readFile(join(candidate, 'wrangler.toml'))).toString('utf8').includes('compatibility_flags = []'), true);
});

test('credential handoff PowerShell parses under Windows PowerShell 5.1 without executing it', (t) => {
  if (process.platform !== 'win32') { t.skip('Windows PowerShell 5.1 is required for the syntax-only parser check'); return; }
  const helper = Buffer.from(CREDENTIAL_HANDOFF_SCRIPT, 'utf8').toString('base64');
  const harness = `$source = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${helper}')); $tokens = $null; $errors = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($source, [ref]$tokens, [ref]$errors); if ($errors.Count -gt 0) { exit 7 }; if ($PSVersionTable.PSVersion.Major -ne 5 -or $PSVersionTable.PSVersion.Minor -ne 1) { exit 8 }; exit 0`;
  const encoded = Buffer.from(harness, 'utf16le').toString('base64');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  assert.equal(result.error, undefined, 'PowerShell parser process should start');
  assert.equal(result.status, 0, 'embedded handoff script should parse under Windows PowerShell 5.1');
});

test('the exported authenticated helper rejects mutation and nonverified execution',()=>{
  let invoked=0;const mock={versionView:true,spawnWrapperSync:()=>{invoked++;return {status:1};}};
  assert.throws(()=>runAuthenticatedWrangler('C:\\mock\\wrangler.js',['versions','upload'],'C:\\mock',mock),/read-only/);
  assert.throws(()=>runAuthenticatedWrangler('C:\\mock\\wrangler.js',['versions','deploy',uploaded],'C:\\mock',mock),/read-only/);
  assert.throws(()=>runAuthenticatedWrangler('C:\\mock\\wrangler.js',['versions','view',uploaded,'--name','newpurely','--json'],'C:\\mock',{versionView:true}),/verified version/);
  assert.equal(invoked,0);
});

test('a lost or failed upload response leaves the environment blocked without retry',async()=>{
  const plan=await makePlan('lost-upload-response'),authorizationPath=await writeApproval(plan,'UPLOAD');let calls=0;
  const deps={runPreflight:preflight(),uploadVersion:async()=>{calls++;return {exitCode:1,stdout:'',stderr:'synthetic response lost'};}};
  await assert.rejects(uploadRelease({releaseDir:plan.releaseDir,authorizationPath},deps),/upload failed/);
  await assert.rejects(uploadRelease({releaseDir:plan.releaseDir,authorizationPath},deps),/locked/);
  assert.equal(calls,1);
});
test('a lost promotion response never repeats the deployment',async()=>{
  const plan=await makePlan('lost-promotion-response'),uploadAuth=await writeApproval(plan,'UPLOAD');
  const state=await uploadRelease({releaseDir:plan.releaseDir,authorizationPath:uploadAuth},{
    runPreflight:preflight(),uploadVersion:async()=>({exitCode:0,stdout:wranglerUploadSuccess(),stderr:'',assetGuard:{status:'PASS',requestedPaths:[]}}),
    viewVersion:async()=>versionView()
  });
  const authorizationPath=await writeApproval(plan,'PROMOTE',{expectedActive:prod,releaseState:state});let calls=0;
  const deps={runPreflight:preflight(),viewVersion:async()=>versionView(),deployVersion:async()=>{calls++;throw Error('synthetic response lost');}};
  await assert.rejects(promoteRelease({releaseDir:plan.releaseDir,authorizationPath},deps),/response lost/);
  await assert.rejects(promoteRelease({releaseDir:plan.releaseDir,authorizationPath},deps),/locked/);
  assert.equal(calls,1);
});
