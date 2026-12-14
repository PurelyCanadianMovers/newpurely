import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runUnifiedPreflight } from './unified-preflight.mjs';
import { ACCEPTABLE_BASELINE_LIMITATIONS, validateBaselineAcceptance } from './owner-attested-baseline.mjs';

const version = 'cde7ee6c-3911-4730-8125-65ebaaf18896';
const oldVersion = 'bc50ed35-d23f-4cd5-84cc-15d7e3604787';
const passChecks = [
  { name: 'active version and traffic', status: 'PASS', detail: '100% allocation' },
  { name: 'version identity', status: 'PASS', detail: 'exact version' },
  { name: 'compatibility date', status: 'PASS', detail: 'date ok' },
  { name: 'compatibility flags', status: 'PASS', detail: 'Flags: none' },
  { name: 'binding names and types', status: 'PASS', detail: 'bindings ok' },
];

async function fixture(t, { checks = passChecks, observedVersion = version, allocations = [{ versionId: version, percentage: 100 }], checkerExit = 0, checkerStdout = 'PASS baseline verified', allowlistText = JSON.stringify({ schema: 'pcm-approved-changes/v1', changes: [] }) } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'pcm-unified-preflight-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const packagePath = join(root, 'isolated-candidate'); await mkdir(packagePath);
  const manifestPath = join(root, 'manifest.json'); await writeFile(manifestPath, '{}');
  const provenancePath = join(root, 'provenance.json'); await writeFile(provenancePath, '{}');
  const allowlistPath = join(root, 'allowlist.json'); await writeFile(allowlistPath, allowlistText);
  const reportPath = join(root, 'approval-report.json');
  const pathsCaptured = [];
  const dependencies = {
    print: false,
    async runVerifier(paths) {
      pathsCaptured.push(paths);
      await writeFile(paths.workerEvidencePath, JSON.stringify({
        result: checks.every((c) => c.status === 'PASS') ? 'PASS' : 'BLOCKED', worker: 'newpurely', expected_version_id: version,
        observed_version_id: observedVersion,
        observed_production_allocations: allocations.map((a) => ({ version_id: { value: a.versionId }, percentage: { value: a.percentage } })),
        verified_at_utc: '2026-10-14T00:00:00Z', checks,
        api_evidence: [{ endpoint: `https://api.cloudflare.com/client/v4/accounts/test/workers/scripts/newpurely/versions/${version}`, http_status: 200, success: true, result: { compatibility_flags: { path: 'resources.script_runtime.compatibility_flags', presence: 'missing', type: 'missing', value: [], omitted_interpreted_as_empty: true } } }],
      }));
      return { exitCode: checks.every((c) => c.status === 'PASS') ? 0 : 3, stdout: 'synthetic verifier result', stderr: '', launchErrorType: null };
    },
    async runPreflight() { return { exitCode: checkerExit, stdout: checkerStdout, stderr: '', launchErrorType: null }; },
  };
  const options = { packagePath, manifestPath, provenancePath, allowlistPath, reportPath, workerVersion: version, workerName: 'newpurely' };
  return { root, options, dependencies, pathsCaptured };
}

test('identical package passes when every synthetic safeguard passes', async (t) => {
  const f = await fixture(t);
  const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.status, 'PASS'); assert.equal(r.readyForHumanReview, true); assert.equal(r.deploymentReady, false);
  assert.equal(f.pathsCaptured[0].workerEvidencePath, `${f.options.reportPath}.worker-verification.json`);
});

test('approved single-file modification is surfaced as approved', async (t) => {
  const before = `10:${'a'.repeat(64)}`; const after = `11:${'b'.repeat(64)}`;
  const allowlistText = JSON.stringify({ schema: 'pcm-approved-changes/v1', changes: [{ path: 'site-copy/home.html', before, after, reason: 'reviewed copy update' }] });
  const f = await fixture(t, { allowlistText, checkerStdout: `APPROVED asset site-copy/home.html | ${before} -> ${after} | reviewed copy update` });
  const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.status, 'PASS'); assert.equal(r.approvedChanges.length, 1); assert.equal(r.approvedChanges[0].path, 'site-copy/home.html');
  assert.equal(r.observedDifferences[0].approved, true);
});

for (const [name, line] of [
  ['unexpected asset modification', 'BLOCKED asset site-copy/home.html | 10:aaa -> 11:bbb'],
  ['added asset', 'BLOCKED asset site-copy/new.html | ABSENT -> 3:aaa'],
  ['deleted asset', 'BLOCKED asset site-copy/old.html | 3:aaa -> ABSENT'],
  ['redirect change', 'BLOCKED redirect site-copy/_redirects | 8:aaa -> 8:bbb'],
  ['Worker source change', 'BLOCKED Worker source src/index.js | 8:aaa -> 8:bbb'],
  ['Worker configuration change', 'BLOCKED Worker configuration wrangler.toml | 8:aaa -> 8:bbb'],
]) {
  test(`${name} blocks the candidate`, async (t) => {
    const f = await fixture(t, { checkerExit: 1, checkerStdout: line });
    const r = await runUnifiedPreflight(f.options, f.dependencies);
    assert.equal(r.status, 'MISMATCH'); assert.equal(r.readyForHumanReview, false); assert.equal(r.unexpectedDifferences.length, 1);
  });
}

test('production version mismatch is a mismatch', async (t) => {
  const checks = passChecks.map((c) => c.name === 'active version and traffic' || c.name === 'version identity' ? { ...c, status: 'MISMATCH', detail: 'Observed a different version.' } : c);
  const f = await fixture(t, { checks, observedVersion: oldVersion, allocations: [{ versionId: oldVersion, percentage: 100 }] });
  const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.status, 'MISMATCH'); assert.equal(r.production.observedVersion, oldVersion);
});

test('missing manifest provenance blocks as incomplete', async (t) => {
  const f = await fixture(t, { checkerExit: 1, checkerStdout: 'BLOCKED: production verification evidence is missing or invalid' });
  await rm(f.options.provenancePath);
  const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.status, 'INCOMPLETE'); assert.match(r.missingEvidence.join(' '), /manifest provenance evidence is missing/);
});

test('documented omitted compatibility flags pass as the expected empty array', async (t) => {
  const f = await fixture(t, { checkerExit: 0, checkerStdout: 'PASS package comparisons' });
  const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.status, 'PASS'); assert.equal(r.compatibilityFlags.status, 'PASS'); assert.equal(r.readyForHumanReview, true);
});

test('invalid allowlist is incomplete and not ready for review', async (t) => {
  const f = await fixture(t, { checkerExit: 1, checkerStdout: 'BLOCKED: allowlist schema or changes list is invalid', allowlistText: '{invalid' });
  const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.status, 'INCOMPLETE'); assert.equal(r.readyForHumanReview, false);
  const report = JSON.parse(await readFile(f.options.reportPath, 'utf8'));
  assert.equal(report.deploymentReady, false);
});

test('missing evidence exits nonzero in the real CLI without calling Cloudflare', async (t) => {
  const f = await fixture(t);
  const reportPath = join(f.root, 'missing-input-report.json');
  const cli = fileURLToPath(new URL('./unified-preflight.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli,
    '--package', f.options.packagePath, '--worker', 'newpurely', '--worker-version', version,
    '--allowlist', join(f.root, 'absent-allowlist.json'), '--manifest', join(f.root, 'absent-manifest.json'),
    '--provenance', join(f.root, 'absent-provenance.json'), '--report', reportPath,
  ], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 1);
  const report = JSON.parse(await readFile(reportPath, 'utf8'));
  assert.equal(report.status, 'INCOMPLETE'); assert.equal(report.deploymentReady, false);
});

test('dirty Git checkout cannot be used as candidate', async (t) => {
  const f = await fixture(t);
  await mkdir(join(f.options.packagePath, '.git'));
  await assert.rejects(() => runUnifiedPreflight(f.options, f.dependencies), /inside a Git checkout/);
});

function sha(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function recordFor(path, content) { const bytes = Buffer.from(content); return { path, bytes: bytes.length, sha256: sha(bytes), verification: path.startsWith('site-copy/') && path !== 'site-copy/_redirects' ? 'matches retained local synthetic manifest' : 'current package hash recorded' }; }

async function ownerFixture(t, { workerVersion = version, observedVersion = version, flagsStatus = 'BLOCKED', writeEvidence = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'pcm-owner-preflight-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const baselineRoot = join(root, 'baseline-package'); const candidatePath = join(root, 'candidate-package');
  const relativeFiles = {
    'site-copy/index.html': '<h1>Baseline</h1>',
    'site-copy/_redirects': '/old /new 301\n',
    'worker/index.mjs': 'export default { fetch() { return new Response("ok"); } };\n',
    'wrangler.toml': 'name = "newpurely"\ncompatibility_date = "2026-06-01"\n',
  };
  for (const rootPath of [baselineRoot, candidatePath]) for (const [path, content] of Object.entries(relativeFiles)) {
    const target = join(rootPath, ...path.split('/')); await mkdir(dirnameForTest(target), { recursive: true }); await writeFile(target, content);
  }
  const assetManifestPath = join(root, 'asset-manifest.json');
  const assetManifest = { '/index.html': { size: Buffer.byteLength(relativeFiles['site-copy/index.html']), sha256: sha(Buffer.from(relativeFiles['site-copy/index.html'])) } };
  const manifestBytes = Buffer.from(JSON.stringify(assetManifest)); await writeFile(assetManifestPath, manifestBytes);
  const step15Path = join(root, 'step15-evidence.json');
  const step15 = {
    worker: 'newpurely', observed_version_id: version, result: 'BLOCKED', verified_at_utc: new Date().toISOString(),
    provenance: 'Cloudflare v4 API GET responses; synthetic fixture',
    observed_production_allocations: [{ version_id: { presence: 'present', type: 'string', value: version }, percentage: { presence: 'present', type: 'number', value: 100 } }],
    checks: [{ name: 'compatibility flags', status: 'BLOCKED', detail: 'field missing' }],
    api_evidence: [
      { endpoint: 'https://api.cloudflare.com/client/v4/accounts/mock/workers/scripts/newpurely/deployments', http_status: 200, success: true, result: {} },
      { endpoint: `https://api.cloudflare.com/client/v4/accounts/mock/workers/scripts/newpurely/versions/${version}`, http_status: 200, success: true, result: { id: { value: version }, compatibility_date: { value: '2026-06-01' }, script_etag: { value: 'e'.repeat(64) }, bindings: [
        { name: { value: 'ASSETS' }, type: { value: 'assets' } },
        { name: { value: 'ESTIMATE_NOTIFY_FROM' }, type: { value: 'secrets_store_secret' } },
        { name: { value: 'ESTIMATE_NOTIFY_TO' }, type: { value: 'secrets_store_secret' } },
        { name: { value: 'RESEND_API_KEY' }, type: { value: 'secrets_store_secret' } },
      ] } },
    ],
  };
  const step15Bytes = Buffer.from(JSON.stringify(step15)); await writeFile(step15Path, step15Bytes);
  const fileHashes = Object.entries(relativeFiles).map(([path, content]) => recordFor(path, content));
  const baseline = {
    schema: 'pcm-controlled-deployment-baseline/v1', record_status: 'INCOMPLETE: synthetic owner-attested baseline',
    worker: { name: 'newpurely', active_version: version, previous_rollback_version: oldVersion },
    package: { root: baselineRoot, linked_version_id: version, association_classification: 'owner-attested; synthetic fixture' },
    production_evidence: {
      step15: { path: step15Path, sha256: sha(step15Bytes), verified_at_utc: step15.verified_at_utc, result: 'BLOCKED', cloudflare_confirmed: { version_id: version, traffic_allocation_percent: 100, compatibility_date: '2026-06-01', version_script_etag: 'e'.repeat(64) } },
      step19: { requested_version: version, response_version_match: true, compatibility_flags_presence: 'missing' },
      owner_attested_deployment: { classification: 'owner-attested, not independently retained Wrangler output', wrangler_reported_version_id: version, upload_exit_code: 0 },
    },
    asset_manifest: { path: assetManifestPath, sha256: sha(manifestBytes), entry_count: 1, local_package_comparison: 'PASS: synthetic local hash comparison' },
    expected_settings: { compatibility_date: '2026-06-01', asset_binding: 'ASSETS:assets', secret_binding_names_types: ['ESTIMATE_NOTIFY_FROM:secrets_store_secret', 'ESTIMATE_NOTIFY_TO:secrets_store_secret', 'RESEND_API_KEY:secrets_store_secret'], compatibility_flags: [] },
    file_hashes: fileHashes,
    retained_deployment_records: [{ path: step15Path, sha256: sha(step15Bytes) }],
    evidence_classifications: {
      owner_attested_deployment: { status: 'OWNER_ATTESTED' },
      locally_verified: { corrected_worker_sha256: fileHashes.find((item) => item.path === 'worker/index.mjs').sha256, matches_expected_hash: true, asset_entries: 1 },
      unverified: { status: 'INCOMPLETE', never_interpret_missing_flags_as_empty: true },
    },
  };
  const baselinePath = join(root, 'baseline.json'); await writeFile(baselinePath, JSON.stringify(baseline));
  const allowlistPath = join(root, 'allowlist.json'); await writeFile(allowlistPath, JSON.stringify({ schema: 'pcm-approved-changes/v1', changes: [] }));
  const reportPath = join(root, 'owner-report.json');
  const options = { baselineMode: 'owner-attested', packagePath: candidatePath, baselinePath, allowlistPath, reportPath, workerVersion, workerName: 'newpurely' };
  const dependencies = {
    print: false,
    async runVerifier(paths) {
      if (writeEvidence) {
        const checks = [
          { name: 'active version and traffic', status: 'PASS', detail: '100% allocation' },
          { name: 'version identity', status: 'PASS', detail: 'exact version' },
          { name: 'compatibility date', status: 'PASS', detail: '2026-06-01' },
          { name: 'compatibility flags', status: flagsStatus, detail: flagsStatus === 'PASS' ? 'Flags: none' : 'Version compatibility flags field is missing.' },
          { name: 'binding names and types', status: 'PASS', detail: 'bindings ok' },
          { name: 'version source fingerprint', status: 'PASS', detail: 'ETag received' },
          { name: 'versioned configuration scope', status: 'PASS', detail: 'versioned settings' },
        ];
        await writeFile(paths.workerEvidencePath, JSON.stringify({
          worker: 'newpurely', expected_version_id: version, expected_traffic_percentage: 100, observed_version_id: observedVersion,
          observed_production_allocations: [{ version_id: { presence: 'present', type: 'string', value: observedVersion }, percentage: { presence: 'present', type: 'number', value: 100 } }],
          verified_at_utc: new Date().toISOString(), provenance: 'Cloudflare v4 API GET responses; synthetic test fixture', result: flagsStatus === 'PASS' ? 'PASS' : 'BLOCKED',
          api_evidence: [
            { endpoint: 'https://api.cloudflare.com/client/v4/accounts/mock/workers/scripts/newpurely/deployments?per_page=1', http_status: 200, success: true, result: {} },
            { endpoint: `https://api.cloudflare.com/client/v4/accounts/mock/workers/scripts/newpurely/versions/${version}`, http_status: 200, success: true, result: { id: { value: observedVersion }, compatibility_date: { presence: 'present', type: 'string', value: '2026-06-01' }, script_etag: { presence: 'present', type: 'string', value: 'e'.repeat(64) }, bindings: [
              { name: { value: 'ASSETS' }, type: { value: 'assets' } },
              { name: { value: 'ESTIMATE_NOTIFY_FROM' }, type: { value: 'secrets_store_secret' } },
              { name: { value: 'ESTIMATE_NOTIFY_TO' }, type: { value: 'secrets_store_secret' } },
              { name: { value: 'RESEND_API_KEY' }, type: { value: 'secrets_store_secret' } },
            ] } },
          ], checks,
        }));
      }
      return { exitCode: flagsStatus === 'PASS' ? 0 : 3, stdout: 'mocked Cloudflare verification', stderr: '', launchErrorType: null };
    },
  };
  return { root, baselineRoot, candidatePath, baselinePath, allowlistPath, reportPath, options, dependencies, relativeFiles };
}

function dirnameForTest(path) { return path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))); }
async function assertNoOwnerAuthorization(report) {
  assert.equal(report.deploymentAuthorization, 'NOT GRANTED');
  assert.equal(report.deploymentReady, false);
}

async function addOwnerAcceptance(f, overrides = {}) {
  const baselineBytes = await readFile(f.baselinePath);
  const approvedAt = new Date().toISOString().slice(0, 10);
  const review = new Date(); review.setUTCDate(review.getUTCDate() + 30);
  const record = {
    schema: 'pcm-controlled-baseline-acceptance/v1', status: 'ACCEPTED', worker: 'newpurely', production_version: version,
    baseline_sha256: sha(baselineBytes), accepted_limitations: [...ACCEPTABLE_BASELINE_LIMITATIONS],
    approver: 'Synthetic Owner', approver_role: 'business-owner', approved_at: approvedAt, review_by: review.toISOString().slice(0, 10),
    ...overrides,
  };
  const acceptancePath = join(f.root, 'acceptance.json'); await writeFile(acceptancePath, JSON.stringify(record));
  f.options.acceptancePath = acceptancePath;
  return { record, acceptancePath };
}

function sampledPublicHtmlEvidence() {
  const samples = [
    { url: 'https://purelycanadianmovers.com/calgary-to-toronto-movers/', package_path: 'site-copy/calgary-to-toronto-movers/index.html', http_status: 200, content_type: 'text/html', content_encoding: null, cf_cache_status: 'HIT', response_bytes: 120016, package_sha256: '585107f749b386eeadfc9e6bc2d30a0d0cdc666e1f22c1ec4ea0aef86d02cbeb', response_sha256: '585107f749b386eeadfc9e6bc2d30a0d0cdc666e1f22c1ec4ea0aef86d02cbeb', historical_response_sha256: '866404242baa8deb7dcc36f69f80f7e2f7302763db0ab6aa943f794b638581ed' },
    { url: 'https://purelycanadianmovers.com/edmonton-to-montreal-movers/', package_path: 'site-copy/edmonton-to-montreal-movers/index.html', http_status: 200, content_type: 'text/html', content_encoding: null, cf_cache_status: 'HIT', response_bytes: 142576, package_sha256: 'd8e168da2d7d46c00a48c9bba2b76cb7383c2a52ac78f37a0de78a3182071e1b', response_sha256: 'd8e168da2d7d46c00a48c9bba2b76cb7383c2a52ac78f37a0de78a3182071e1b', historical_response_sha256: 'a66f1ed1a2b0b18ba694e07f33dd9f39965a25f1c714086adaad3ca68b4526ce' },
    { url: 'https://purelycanadianmovers.com/about/', package_path: 'site-copy/about/index.html', http_status: 200, content_type: 'text/html', content_encoding: null, cf_cache_status: 'HIT', response_bytes: 89480, package_sha256: '75b9ff5e6302545dfa5f77f137b5f3d8d683c450b50cc55b6cbeaf6038c97c89', response_sha256: '75b9ff5e6302545dfa5f77f137b5f3d8d683c450b50cc55b6cbeaf6038c97c89', historical_response_sha256: '52c181a4819d8736363ae0060b8211bd9a256760401152924a6ecebddcf3aec8' },
  ];
  return {
    schema: 'pcm-public-html-evidence/v1', status: 'PARTIAL_VERIFICATION', verified_at_utc: '2026-10-17T16:23:56Z',
    request: { accept_encoding: 'identity', cache_control: 'no-cache' }, samples,
    historical_mismatches: { status: 'UNRESOLVED', source_path: 'docs/audit/production-package-live-response-comparison-2026-10-17.tsv', source_sha256: 'b7a62474e24066f9859bda8a936b9381e747113fc58e687cd0f649a063948e86', reported_count: 178, sampled_prior_mismatch_count: 3, sampled_now_matching_count: 3, unexamined_count: 175 },
  };
}

test('v1 acceptance accepts scoped HTML evidence only when it matches baseline hashes and unresolved counts', () => {
  const evidence = sampledPublicHtmlEvidence();
  const baselineBytes = Buffer.from(JSON.stringify({ file_hashes: evidence.samples.map((sample) => ({ path: sample.package_path, bytes: sample.response_bytes, sha256: sample.package_sha256 })) }));
  const baselineHash = sha(baselineBytes);
  const record = {
    schema: 'pcm-controlled-baseline-acceptance/v1', status: 'ACCEPTED', worker: 'newpurely', production_version: version,
    baseline_sha256: baselineHash, accepted_limitations: [...ACCEPTABLE_BASELINE_LIMITATIONS], approver: 'Synthetic Owner', approver_role: 'business-owner',
    approved_at: new Date().toISOString().slice(0, 10), review_by: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), public_html_evidence: evidence,
  };
  const result = validateBaselineAcceptance({ bytes: Buffer.from(JSON.stringify(record)), baselineBytes, baselineHash, workerName: 'newpurely', workerVersion: version });
  assert.equal(result.status, 'ACCEPTED');
});

test('v1 acceptance rejects HTML evidence that overstates current matches or package identity', () => {
  const evidence = sampledPublicHtmlEvidence();
  const baselineBytes = Buffer.from(JSON.stringify({ file_hashes: evidence.samples.map((sample) => ({ path: sample.package_path, bytes: sample.response_bytes, sha256: sample.package_sha256 })) }));
  const baselineHash = sha(baselineBytes);
  const makeRecord = (publicHtmlEvidence) => Buffer.from(JSON.stringify({
    schema: 'pcm-controlled-baseline-acceptance/v1', status: 'ACCEPTED', worker: 'newpurely', production_version: version,
    baseline_sha256: baselineHash, accepted_limitations: [...ACCEPTABLE_BASELINE_LIMITATIONS], approver: 'Synthetic Owner', approver_role: 'business-owner',
    approved_at: new Date().toISOString().slice(0, 10), review_by: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), public_html_evidence: publicHtmlEvidence,
  }));
  const misleading = structuredClone(evidence); misleading.samples[0].response_sha256 = misleading.samples[0].historical_response_sha256;
  assert.equal(validateBaselineAcceptance({ bytes: makeRecord(misleading), baselineBytes, baselineHash, workerName: 'newpurely', workerVersion: version }).status, 'INVALID');
  const wrongPackage = structuredClone(evidence); wrongPackage.samples[0].package_sha256 = '0'.repeat(64);
  assert.equal(validateBaselineAcceptance({ bytes: makeRecord(wrongPackage), baselineBytes, baselineHash, workerName: 'newpurely', workerVersion: version }).status, 'INVALID');
  const wrongCounts = structuredClone(evidence); wrongCounts.historical_mismatches.unexamined_count = 0;
  assert.equal(validateBaselineAcceptance({ bytes: makeRecord(wrongCounts), baselineBytes, baselineHash, workerName: 'newpurely', workerVersion: version }).status, 'INVALID');
  const encoded = structuredClone(evidence); encoded.samples[0].content_encoding = 'gzip';
  assert.equal(validateBaselineAcceptance({ bytes: makeRecord(encoded), baselineBytes, baselineHash, workerName: 'newpurely', workerVersion: version }).status, 'INVALID');
});

test('owner-attested acceptance: exact valid record enables human review only and preserves INCOMPLETE evidence', async (t) => {
  const f = await ownerFixture(t); await addOwnerAcceptance(f);
  const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.fileComparisonResult, 'PASS'); assert.equal(r.evidenceVerificationStatus, 'INCOMPLETE');
  assert.equal(r.compatibilityFlags.status, 'INCOMPLETE'); assert.equal(r.acceptanceRecord.status, 'ACCEPTED');
  assert.ok(r.acceptedLimitations.every((item) => item.status === 'INCOMPLETE' && item.accepted));
  assert.equal(r.eligibilityForHumanDeploymentReview, true); await assertNoOwnerAuthorization(r);
});

test('owner-attested acceptance: missing acceptance keeps human review ineligible', async (t) => {
  const f = await ownerFixture(t); const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.acceptanceRecord.status, 'MISSING'); assert.equal(r.eligibilityForHumanDeploymentReview, false); await assertNoOwnerAuthorization(r);
});

for (const [name, patch, expected] of [
  ['wrong Worker version', { production_version: oldVersion }, 'MISMATCH'],
  ['wrong baseline hash', { baseline_sha256: 'f'.repeat(64) }, 'MISMATCH'],
  ['expired record', { approved_at: '2020-01-01', review_by: '2020-01-02' }, 'EXPIRED'],
  ['revoked record', { status: 'REVOKED' }, 'REVOKED'],
  ['extra accepted limitation', { accepted_limitations: [...ACCEPTABLE_BASELINE_LIMITATIONS, 'new-gap'] }, 'INVALID'],
  ['missing approver', { approver: '' }, 'INVALID'],
  ['incorrect placeholder approver', { approver: 'unknown' }, 'INVALID'],
  ['incorrect approver role', { approver_role: 'reviewer' }, 'INVALID'],
]) {
  test(`owner-attested acceptance: ${name} is rejected`, async (t) => {
    const f = await ownerFixture(t); await addOwnerAcceptance(f, patch);
    const r = await runUnifiedPreflight(f.options, f.dependencies);
    assert.equal(r.acceptanceRecord.status, expected); assert.equal(r.eligibilityForHumanDeploymentReview, false); await assertNoOwnerAuthorization(r);
  });
}

test('owner-attested acceptance cannot excuse an unexpected candidate modification', async (t) => {
  const f = await ownerFixture(t); await addOwnerAcceptance(f);
  await writeFile(join(f.candidatePath, 'site-copy', 'index.html'), '<h1>Unexpected</h1>');
  const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.fileComparisonResult, 'MISMATCH'); assert.equal(r.eligibilityForHumanDeploymentReview, false); assert.equal(r.unexpectedDifferences.length, 1); await assertNoOwnerAuthorization(r);
});

for (const [name, path, contents] of [
  ['configuration', 'wrangler.toml', 'name = "newpurely"\ncompatibility_date = "2026-07-01"\n'],
  ['redirect', 'site-copy/_redirects', '/old /elsewhere 302\n'],
]) {
  test(`owner-attested acceptance cannot excuse an unapproved ${name} change`, async (t) => {
    const f = await ownerFixture(t); await addOwnerAcceptance(f);
    await writeFile(join(f.candidatePath, ...path.split('/')), contents);
    const r = await runUnifiedPreflight(f.options, f.dependencies);
    assert.equal(r.fileComparisonResult, 'MISMATCH'); assert.equal(r.eligibilityForHumanDeploymentReview, false); await assertNoOwnerAuthorization(r);
  });
}

test('owner-attested acceptance cannot excuse fresh production version mismatch', async (t) => {
  const f = await ownerFixture(t, { observedVersion: oldVersion }); await addOwnerAcceptance(f);
  const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.cloudflareVerification.status, 'MISMATCH'); assert.equal(r.eligibilityForHumanDeploymentReview, false); await assertNoOwnerAuthorization(r);
});

test('owner-attested mode: identical candidate has PASS comparison but INCOMPLETE evidence and no authorization', async (t) => {
  const f = await ownerFixture(t); const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.comparisonResult, 'PASS', r.text); assert.equal(r.evidenceStatus, 'INCOMPLETE'); assert.equal(r.status, 'INCOMPLETE');
  assert.equal(r.baselineClassification, 'OWNER-ATTESTED'); await assertNoOwnerAuthorization(r);
});

test('owner-attested mode: explicitly approved single-file change passes comparison only', async (t) => {
  const f = await ownerFixture(t); const path = 'site-copy/index.html'; const beforeContent = f.relativeFiles[path]; const afterContent = '<h1>Approved</h1>';
  const before = `${Buffer.byteLength(beforeContent)}:${sha(Buffer.from(beforeContent))}`; const after = `${Buffer.byteLength(afterContent)}:${sha(Buffer.from(afterContent))}`;
  await writeFile(join(f.candidatePath, 'site-copy', 'index.html'), afterContent);
  await writeFile(f.allowlistPath, JSON.stringify({ schema: 'pcm-approved-changes/v1', changes: [{ path, before, after, reason: 'reviewed synthetic content change' }] }));
  const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.comparisonResult, 'PASS'); assert.equal(r.approvedChanges.length, 1); assert.equal(r.approvedChanges[0].path, path); await assertNoOwnerAuthorization(r);
});

for (const [name, path, content] of [
  ['unapproved modification', 'site-copy/index.html', '<h1>Changed</h1>'],
  ['added asset', 'site-copy/new.html', '<h1>New</h1>'],
  ['redirect change', 'site-copy/_redirects', '/old /other 301\n'],
  ['Worker source change', 'worker/index.mjs', 'export default { fetch() { return new Response("changed"); } };\n'],
  ['Worker configuration change', 'wrangler.toml', 'name = "newpurely"\ncompatibility_date = "2026-07-01"\n'],
]) {
  test(`owner-attested mode: ${name} is reported as MISMATCH`, async (t) => {
    const f = await ownerFixture(t); const target = join(f.candidatePath, ...path.split('/')); await mkdir(dirnameForTest(target), { recursive: true }); await writeFile(target, content);
    const r = await runUnifiedPreflight(f.options, f.dependencies);
    assert.equal(r.comparisonResult, 'MISMATCH'); assert.equal(r.unexpectedDifferences.length, 1); await assertNoOwnerAuthorization(r);
  });
}

test('owner-attested mode: deleted asset is reported as MISMATCH', async (t) => {
  const f = await ownerFixture(t); await rm(join(f.candidatePath, 'site-copy', 'index.html'));
  const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.comparisonResult, 'MISMATCH'); assert.equal(r.unexpectedDifferences[0].before, `${Buffer.byteLength(f.relativeFiles['site-copy/index.html'])}:${sha(Buffer.from(f.relativeFiles['site-copy/index.html']))}`); assert.equal(r.unexpectedDifferences[0].after, null); await assertNoOwnerAuthorization(r);
});

test('owner-attested mode: unexpected files outside package inputs cannot be allowlisted', async (t) => {
  const f = await ownerFixture(t); await writeFile(join(f.candidatePath, 'notes.txt'), 'unexpected');
  const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.comparisonResult, 'MISMATCH'); assert.equal(r.unexpectedDifferences[0].category, 'unexpected file'); await assertNoOwnerAuthorization(r);
});

test('owner-attested mode: baseline hash mismatch blocks before comparing candidate', async (t) => {
  const f = await ownerFixture(t); await writeFile(join(f.baselineRoot, 'worker', 'index.mjs'), 'changed after baseline\n');
  const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.comparisonResult, 'MISMATCH'); assert.equal(r.comparisonEvaluated, false); assert.equal(r.evidenceStatus, 'INCOMPLETE'); await assertNoOwnerAuthorization(r);
  const report = JSON.parse(await readFile(f.reportPath, 'utf8')); assert.match(report.comparisonDetail, /hash or size mismatch/);
});

test('owner-attested mode: baseline missing a required file record is rejected', async (t) => {
  const f = await ownerFixture(t); const baseline = JSON.parse(await readFile(f.baselinePath, 'utf8'));
  baseline.file_hashes = baseline.file_hashes.filter((item) => item.path !== 'worker/index.mjs');
  await writeFile(f.baselinePath, JSON.stringify(baseline));
  const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.comparisonResult, 'MISMATCH'); assert.equal(r.comparisonEvaluated, false); assert.match(r.comparisonDetail, /missing required file record/); await assertNoOwnerAuthorization(r);
});

test('owner-attested mode: incorrect expected Worker version is rejected', async (t) => {
  const f = await ownerFixture(t, { workerVersion: oldVersion });
  await assert.rejects(runUnifiedPreflight(f.options, f.dependencies), /explicit version differs/);
});

test('owner-attested mode: fresh production version mismatch prevents candidate evaluation', async (t) => {
  const f = await ownerFixture(t, { observedVersion: oldVersion }); const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.comparisonResult, 'MISMATCH'); assert.equal(r.comparisonEvaluated, false); assert.equal(r.cloudflareVerification.status, 'MISMATCH'); await assertNoOwnerAuthorization(r);
});

test('owner-attested mode: missing fresh verifier evidence prevents candidate evaluation', async (t) => {
  const f = await ownerFixture(t, { writeEvidence: false }); const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.comparisonResult, 'MISMATCH'); assert.equal(r.comparisonEvaluated, false); assert.equal(r.evidenceStatus, 'INCOMPLETE'); await assertNoOwnerAuthorization(r);
});

test('owner-attested mode: malformed or overly broad allowlist is rejected', async (t) => {
  const f = await ownerFixture(t);
  await writeFile(f.allowlistPath, JSON.stringify({ schema: 'pcm-approved-changes/v1', changes: [{ path: 'site-copy/*', before: null, after: `1:${'a'.repeat(64)}`, reason: 'too broad', wildcard: true }] }));
  const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.comparisonResult, 'MISMATCH'); assert.equal(r.comparisonEvaluated, false); assert.match(r.comparisonDetail, /only path, reason, before, and after/); await assertNoOwnerAuthorization(r);
});

test('owner-attested mode: omitted compatibility flags stay INCOMPLETE after an identical comparison', async (t) => {
  const f = await ownerFixture(t, { flagsStatus: 'BLOCKED' }); const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.comparisonResult, 'PASS'); assert.equal(r.compatibilityFlags.status, 'INCOMPLETE'); assert.equal(r.evidenceStatus, 'INCOMPLETE'); await assertNoOwnerAuthorization(r);
});

test('owner-attested mode never grants authorization even when all available synthetic checks pass', async (t) => {
  const f = await ownerFixture(t, { flagsStatus: 'PASS' }); const r = await runUnifiedPreflight(f.options, f.dependencies);
  assert.equal(r.comparisonResult, 'PASS'); assert.equal(r.evidenceStatus, 'INCOMPLETE'); assert.equal(r.deploymentAuthorization, 'NOT GRANTED'); assert.equal(r.deploymentReady, false);
});
