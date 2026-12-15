import { protectOperation, markOperationEffect } from './operation-coordinator.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { fileURLToPath } from 'node:url';
import { baselineAcceptedLimitations, compatibilityFlagsMatchEvidence, GCVL_CTA_BEHAVIORAL_LIMITATION, inspectOwnerBaseline, readAcceptedSelection, validateBaselineAcceptance } from './owner-attested-baseline.mjs';
import { replaceAcceptedSelection, recoverInterruptedSelection } from './baseline-selection.mjs';

const WORKER = 'newpurely';
const ACCOUNT_ID = '87d37152261b38bd2744258ef6120ec7';
const ACTIVE_VERSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/i;
const NO_HISTORY = Object.freeze([
  'historical guarded release plan and release-plan hash',
  'historical guarded post-promotion release state',
  'historical guarded upload and promotion owner-authorization records',
  'historical formal pcm-release-smoke/v1 production confirmation',
]);

export function classifyRecoveryEvidence({metadataVerification,payloadIntegrity,behavioralVerification,ownerAcceptedLimited=false,confirmedBehavioralFailure=false}={}) {
  if(confirmedBehavioralFailure||[metadataVerification,payloadIntegrity,behavioralVerification].includes('FAIL'))return 'FAILED_VERIFICATION';
  if(metadataVerification==='PASS'&&payloadIntegrity==='PASS'&&behavioralVerification==='PASS')return 'FULLY_VERIFIED';
  if(metadataVerification==='PASS'&&payloadIntegrity==='PASS'&&behavioralVerification==='INCOMPLETE'&&ownerAcceptedLimited===true)return 'OWNER_ACCEPTED_LIMITED';
  return 'UNVERIFIED';
}
const LIMITED_RECOVERY_SCHEMA = 'pcm-controlled-limited-production-recovery-baseline/v1';
const LIMITED_RECOVERY_OPERATION = 'OWNER_ACCEPTED_LIMITED_PRODUCTION_BASELINE_RECOVERY';
const PRODUCTION_CHECKS = ['active version and traffic','version identity','compatibility date','compatibility flags','binding names and types','version source fingerprint','versioned configuration scope','rollback version identity'];
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const jsonBytes = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
const fail = (message) => { throw new Error(message); };
const iso = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));

async function readJson(path) { const bytes = await readFile(path); return { bytes, hash: sha(bytes), value: JSON.parse(bytes.toString('utf8')) }; }
function ageMs(timestamp, now = Date.now()) { return now - Date.parse(timestamp); }
function safeEvidenceName(path) { const name = path.replace(/[\\/]/g, '_').replace(/[^a-zA-Z0-9._-]/g, '_'); if (!name || name === '.' || name === '..') fail('unsafe evidence filename'); return name; }

async function assertOutsideGit(path) {
  for (let cursor = resolve(path); ; cursor = dirname(cursor)) {
    const git = await lstat(join(cursor, '.git')).catch((error) => { if (error.code === 'ENOENT') return null; throw error; });
    if (git) fail('recovery data must be outside every Git checkout');
    if (dirname(cursor) === cursor) break;
  }
}

function parsePackageSettings(configText, redirectsSha256) {
  const name = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(configText)?.[1];
  const compatibilityDate = /^\s*compatibility_date\s*=\s*["']([^"']+)["']/m.exec(configText)?.[1];
  const flagArray = /^\s*compatibility_flags\s*=\s*\[([^\]]*)\]/m.exec(configText);
  if (name !== WORKER || !compatibilityDate || !flagArray) fail('package Worker name, compatibility date, or explicit flags are malformed');
  const compatibilityFlags = [...flagArray[1].matchAll(/["']([^"']+)["']/g)].map((match) => match[1]).sort();
  const lines = configText.split(/\r?\n/); const assetStart = lines.findIndex((line) => line.trim() === '[assets]');
  const asset = {};
  if (assetStart < 0) fail('package Wrangler configuration has no [assets] section');
  for (let i = assetStart + 1; i < lines.length && !/^\s*\[/.test(lines[i]); i++) {
    const match = /^\s*(html_handling|not_found_handling|base_path|run_worker_first)\s*=\s*(.+?)\s*$/.exec(lines[i]);
    if (!match) continue;
    let value = match[2];
    if (value === 'true' || value === 'false') value = value === 'true';
    else if (/^["'].*["']$/.test(value)) value = value.slice(1, -1);
    else fail(`unsupported package asset setting: ${match[1]}`);
    asset[match[1]] = value;
  }
  const assetBinding = /^\s*binding\s*=\s*["']([^"']+)["']/m.exec(lines.slice(assetStart + 1).join('\n'))?.[1];
  if (!assetBinding || ['html_handling','not_found_handling','base_path','run_worker_first'].some((key) => !Object.hasOwn(asset, key))) fail('package asset binding/settings are incomplete');
  const bindings = [{ name: assetBinding, type: 'assets' }];
  for (const block of configText.matchAll(/\[\[secrets_store_secrets\]\]([\s\S]*?)(?=\n\[|$)/g)) {
    const binding = /^\s*binding\s*=\s*["']([^"']+)["']/m.exec(block[1])?.[1];
    if (!binding) fail('package secret-store binding is malformed');
    bindings.push({ name: binding, type: 'secrets_store_secret' });
  }
  if (new Set(bindings.map((item) => item.name)).size !== bindings.length) fail('package contains duplicate Worker bindings');
  return { compatibility_date: compatibilityDate, compatibility_flags: compatibilityFlags, asset_binding: `${assetBinding}:assets`,
    secret_binding_names_types: bindings.filter((item) => item.type !== 'assets').map((item) => `${item.name}:${item.type}`).sort(),
    assets_config: asset, redirects_sha256: redirectsSha256, script_etag: null };
}

export async function verifyManifestPackage(packagePath, manifestPath, expectedSha256, expectedCount) {
  const root = resolve(packagePath); const manifestFile = await readJson(manifestPath);
  const rootStat=await lstat(root);if(!rootStat.isDirectory()||rootStat.isSymbolicLink())fail('accepted package root must be a plain directory');
  if (manifestFile.hash !== expectedSha256) fail('accepted package manifest SHA-256 mismatch');
  const manifest = manifestFile.value;
  if (manifest.schema !== 'pcm-release-candidate-manifest/v1' || !Array.isArray(manifest.files) || manifest.files.length !== expectedCount) fail('accepted package manifest schema or file count mismatch');
  const listed = new Map();
  for (const entry of manifest.files) {
    if (typeof entry.path !== 'string' || entry.path.includes('\\') || entry.path.startsWith('/') || /^[a-z]:/i.test(entry.path)
      || entry.path.split('/').some((part) => !part || part === '.' || part === '..') || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || !SHA256.test(entry.sha256 ?? '')
      || listed.has(entry.path.toLowerCase())) fail('manifest contains an unsafe, malformed, or duplicate payload entry');
    listed.set(entry.path.toLowerCase(), entry);
    let cursor = root;
    for (const part of entry.path.split('/')) { cursor = join(cursor, part); if ((await lstat(cursor)).isSymbolicLink()) fail('package links are not accepted'); }
    const bytes = await readFile(cursor);
    if (bytes.length !== entry.bytes || sha(bytes) !== entry.sha256.toLowerCase()) fail(`package payload differs from accepted manifest: ${entry.path}`);
  }
  const actual = [];
  async function walk(directory, prefix = '') {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const relativePath = prefix ? `${prefix}/${item.name}` : item.name;
      const full = join(directory, item.name);
      if (item.isSymbolicLink()) fail('links in accepted packages are forbidden');
      if (item.isDirectory()) await walk(full, relativePath);
      else if (item.isFile()) actual.push(relativePath.replaceAll('\\', '/'));
      else fail('accepted package contains a special filesystem entry');
    }
  }
  await walk(root);
  const manifestNames = new Set([...listed.values()].map((entry) => entry.path.toLowerCase()));
  for (const required of ['worker/index.mjs','site-copy/_redirects','wrangler.toml']) if (!manifestNames.has(required)) fail(`accepted manifest is missing required payload ${required}`);
  const extras = actual.filter((path) => !manifestNames.has(path.toLowerCase()));
  const actualNames = new Set(actual.map((path) => path.toLowerCase()));
  const missing = [...manifestNames].filter((path) => !actualNames.has(path));
  if (missing.length || extras.length > 1 || extras.some((path) => path !== '.wrangler/cache/wrangler-account.json')) fail('accepted package contains missing or unexpected unmanifested files');
  const cachePath = join(root, '.wrangler', 'cache', 'wrangler-account.json');
  const cacheExists = extras.includes('.wrangler/cache/wrangler-account.json') && await lstat(cachePath).then((st) => st.isFile(), (error) => { if (error.code === 'ENOENT') return false; throw error; });
  if (listed.has('.wrangler/cache/wrangler-account.json')) fail('unmanifested Wrangler cache file must not appear in the accepted manifest');
  const config = (await readFile(join(root, 'wrangler.toml'))).toString('utf8');
  const redirects = listed.get('site-copy/_redirects'.toLowerCase());
  if (!redirects) fail('manifest does not contain site-copy/_redirects');
  const settings = parsePackageSettings(config, redirects.sha256.toLowerCase());
  return { root, manifest, manifestHash: manifestFile.hash, files: [...listed.values()], settings, cacheExcluded: cacheExists };
}

function productionDeployment(evidence) {
  const row = evidence?.api_evidence?.find((item) => /\/workers\/scripts\/[^/]+\/deployments(?:\?|$)/.test(item.endpoint ?? ''));
  const latest = row?.result?.deployments?.value?.[0];
  return { row, latest, deploymentId: latest?.id?.value, versions: latest?.versions?.value };
}

export function validateRecoveryProductionEvidence(evidence, expected, settings, { now = Date.now(), maxAgeMs = 5 * 60_000 } = {}) {
  if (evidence?.schema !== 'pcm-cloudflare-production-verification/v1' || evidence.result !== 'PASS' || evidence.worker !== WORKER
    || evidence.expected_version_id !== expected.versionId || evidence.expected_traffic_percentage !== 100 || evidence.observed_version_id !== expected.versionId
    || !iso(evidence.verified_at_utc) || ageMs(evidence.verified_at_utc, now) < 0 || ageMs(evidence.verified_at_utc, now) > maxAgeMs) fail('fresh production verifier evidence is missing, stale, or identifies a different Worker version');
  const checks = Array.isArray(evidence.checks) ? evidence.checks : [];
  if (checks.length !== PRODUCTION_CHECKS.length || PRODUCTION_CHECKS.some((name) => checks.filter((item) => item.name === name && item.status === 'PASS').length !== 1)
    || checks.some((item) => item.status !== 'PASS')) fail('fresh production verifier did not PASS all eight required checks exactly once');
  if (!compatibilityFlagsMatchEvidence(evidence, settings.compatibility_flags)) fail('exact-version compatibility flags do not match the accepted package');
  const deployment = productionDeployment(evidence);
  if (deployment.row?.http_status !== 200 || deployment.row?.success !== true || deployment.deploymentId !== expected.deploymentId
    || !Array.isArray(deployment.versions) || deployment.versions.length !== 1 || deployment.versions[0]?.version_id?.value !== expected.versionId
    || deployment.versions[0]?.percentage?.value !== 100 || evidence.observed_production_allocations?.length !== 1
    || evidence.observed_production_allocations[0]?.version_id?.value !== expected.versionId || evidence.observed_production_allocations[0]?.percentage?.value !== 100) fail('fresh production deployment identity or traffic allocation differs from the approved recovery target');
  const version = evidence.api_evidence.find((item) => item.endpoint?.endsWith(`/versions/${expected.versionId}`));
  const rollback = evidence.api_evidence.find((item) => item.endpoint?.endsWith(`/versions/${expected.rollbackVersion}`));
  if (!version?.endpoint?.startsWith(`https://api.cloudflare.com/client/v4/accounts/${expected.accountId ?? ACCOUNT_ID}/`)
    || version.http_status !== 200 || version.success !== true || version.result?.id?.value !== expected.versionId
    || rollback?.http_status !== 200 || rollback.success !== true || rollback.result?.id?.value !== expected.rollbackVersion) fail('exact production version or available rollback version is not independently verified');
  const result = version.result;
  const bindingPairs = Array.isArray(result.bindings) ? result.bindings.map((item) => `${item.name?.value}:${item.type?.value}`).sort() : [];
  const expectedBindings = [settings.asset_binding, ...settings.secret_binding_names_types].sort();
  if (result.compatibility_date?.value !== settings.compatibility_date || result.script_etag?.value !== settings.script_etag
    || JSON.stringify(bindingPairs) !== JSON.stringify(expectedBindings) || Object.entries(settings.assets_config).some(([key, value]) => result.asset_settings?.[key]?.value !== value)
    || result.redirects_sha256?.value !== settings.redirects_sha256) fail('exact-version configuration, bindings, script fingerprint, asset settings, or redirects do not match the accepted package');
  return { deploymentId: deployment.deploymentId, scriptEtag: result.script_etag.value, versionNumber: result.number?.value, rollbackVersion: expected.rollbackVersion };
}

function timestampedRecoveryEvidence(evidence, schema, expected, maxAgeMs = 30 * 60_000) {
  if (evidence?.schema !== schema || evidence.evidenceClass !== 'NEW_RECOVERY_EVIDENCE' || evidence.status !== 'PASS'
    || evidence.versionId !== expected.versionId || evidence.deploymentId !== expected.deploymentId || evidence.manifestSha256 !== expected.manifestSha256
    || expected.manifestFileCount !== undefined && evidence.manifestFileCount !== expected.manifestFileCount
    || !iso(evidence.collectedAtUtc) || ageMs(evidence.collectedAtUtc) < 0 || ageMs(evidence.collectedAtUtc) > maxAgeMs) fail(`${schema} is missing, stale, or not bound to this recovery/version/deployment/manifest`);
  return true;
}

export function validateRecoverySmoke(evidence, expected) {
  timestampedRecoveryEvidence(evidence, 'pcm-production-recovery-smoke/v1', expected);
  const required = ['http','canonical-robots','sitemap','browser-console','functional-smoke'];
  if (!Array.isArray(evidence.checks) || required.some(name => evidence.checks.filter(item => item.name === name && item.status === 'PASS').length !== 1)
    || evidence.checks.some(item => item.status !== 'PASS') || !Array.isArray(evidence.routes) || evidence.routes.length < 1
    || evidence.routes.some(row => row.status !== 'PASS' || row.httpStatus !== 200 || row.canonical !== row.url || row.robots !== 'index,follow')
    || !evidence.browserEnvironment || ['browser','version','platform'].some(key => typeof evidence.browserEnvironment[key] !== 'string' || !evidence.browserEnvironment[key].trim())
    || evidence.productionMutationAttempted !== false || evidence.submissionAttempted !== false
    || evidence.trackingRequests !== 0 || evidence.trackingStorageWrites !== 0) fail('new production smoke evidence is incomplete, non-indexable, or indicates tracking, submission, or production mutation');
  return evidence.evidenceFiles;
}

export function validateBehavioralLimitation(record) {
  const exactKeys = ['schema','id','status','checkName','summary','affectedRoutes','affectedPaths','knownOutcome','confirmedFailure',
    'availableEvidence','unknowns','ownerObservations','residualRisks','authorizedScope','renewalConditions'];
  const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join('|') === [...keys].sort().join('|');
  const strings = value => Array.isArray(value) && value.length > 0 && value.every(item => typeof item === 'string' && item.trim());
  if (!exact(record, exactKeys) || record.schema !== 'pcm-production-behavioral-limitation/v1'
    || record.id !== GCVL_CTA_BEHAVIORAL_LIMITATION || record.status !== 'INCOMPLETE'
    || record.checkName !== 'estimate-cta-navigation' || record.confirmedFailure !== false
    || !strings(record.affectedRoutes) || !record.affectedRoutes.includes('/great-canadian-vanlines-agent/')
    || !record.affectedRoutes.includes('/contact/') || !strings(record.affectedPaths)
    || !record.affectedPaths.includes('site-copy/great-canadian-vanlines-agent/index.html')
    || !record.affectedPaths.includes('site-copy/contact/index.html')
    || !record.affectedPaths.includes('site-copy/assets/conversion-boost.js')
    || record.knownOutcome !== 'BLOCKED_REQUEST_IDENTITY_UNKNOWN'
    || !Array.isArray(record.availableEvidence) || !record.availableEvidence.length
    || !strings(record.unknowns) || !strings(record.ownerObservations) || !strings(record.residualRisks)
    || record.authorizedScope !== 'BASELINE_STATE_ONLY' || !strings(record.renewalConditions)) {
    fail('behavioral limitation record is malformed, unsupported, or represents a confirmed failure');
  }
  return record;
}

function collectFileRefs(value, rows = []) {
  if (!value || typeof value !== 'object') return rows;
  if (!Array.isArray(value) && typeof value.path === 'string' && SHA256.test(value.sha256 ?? '')) rows.push({ path: value.path, sha256: value.sha256.toLowerCase() });
  for (const item of Array.isArray(value) ? value : Object.values(value)) collectFileRefs(item, rows);
  return rows;
}

async function validateProtectedPreview(preview, expected, affectedRoute, maxBeforeUtc) {
  if (preview?.schema !== 'pcm-release-smoke/v1' || preview.phase !== 'preview' || preview.worker !== WORKER
    || preview.versionId !== expected.versionId || preview.candidateManifestSha256 !== expected.manifestSha256
    || !iso(preview.verifiedAtUtc) || Date.parse(preview.verifiedAtUtc) > Date.parse(maxBeforeUtc)
    || !Array.isArray(preview.checks) || preview.checks.length < 2 || preview.checks.some(item => item.status !== 'PASS')) fail('protected preview evidence is not a successful, pre-promotion check bound to this candidate');
  const browserRef = preview.checks.find(item => item.name === 'browser')?.artifact;
  if (!browserRef?.path || !SHA256.test(browserRef.sha256 ?? '')) fail('protected preview is missing its hash-bound browser artifact');
  const browserBytes = await readFile(browserRef.path);
  if (sha(browserBytes) !== browserRef.sha256.toLowerCase()) fail('protected preview browser artifact hash mismatch');
  const browser = JSON.parse(browserBytes.toString('utf8'));
  const cta = browser.tests?.find(item => item.name === 'estimate-cta-navigation' && item.route === affectedRoute);
  let target;
  try { target = new URL(cta?.destinationUrl); } catch { fail('protected preview CTA destination is invalid'); }
  const previewOrigin=new URL(preview.origin);
  if (browser.versionId !== expected.versionId || browser.candidateManifestSha256 !== expected.manifestSha256 || browser.status !== 'PASS'
    || !Array.isArray(browser.routes) || !browser.routes.includes(affectedRoute) || !Array.isArray(browser.tests)
    || browser.tests.some(item => item.status !== 'PASS') || !cta?.navigationSucceeded || cta.requestMethod !== 'GET'
    || cta.responseStatus !== 200 || cta.estimateSubmitted !== false || cta.customerDataTransmitted !== false
    || target.origin!==previewOrigin.origin||target.pathname!=='/contact/'||target.search||target.hash
    || cta.requestUrl!==cta.destinationUrl||cta.href!==cta.destinationUrl) fail('protected preview lacks a passing, non-mutating same-origin CTA navigation check for the limited route');
  const refs = collectFileRefs({ preview, browser });
  const unique = new Map();
  for (const ref of refs) {
    if (!isAbsolute(ref.path)) fail('protected preview references a non-absolute evidence path');
    const actual = await readFile(ref.path);
    if (sha(actual) !== ref.sha256) fail(`protected preview evidence file hash mismatch: ${basename(ref.path)}`);
    unique.set(resolve(ref.path), { path: resolve(ref.path), sha256: ref.sha256, bytes: actual.length });
  }
  return [...unique.values()];
}

function gitRead(sourceRoot, ...args) {
  const result = spawnSync('git', ['-C', sourceRoot, ...args], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) fail(`Git source identity check failed: ${String(result.stderr ?? '').trim() || args.join(' ')}`);
  return String(result.stdout ?? '').trim();
}

export async function verifyReconciledGitPayload(sourceRoot, expectedCommit, packageInfo, { now = new Date() } = {}) {
  if (!isAbsolute(sourceRoot ?? '') || !/^[0-9a-f]{40}$/i.test(expectedCommit ?? '')) fail('reconciled source root and exact 40-character commit are required');
  const root = await realpath(resolve(sourceRoot));
  const gitRoot = await realpath(gitRead(root, 'rev-parse', '--show-toplevel'));
  const normalizePath = (path) => {
    const normalized=resolve(path);
    return process.platform==='win32' ? normalized.toLocaleLowerCase('en-US') : normalized;
  };
  if (normalizePath(gitRoot) !== normalizePath(root)) fail('reconciled source path is not the exact Git worktree root');
  const commit = gitRead(root, 'rev-parse', 'HEAD');
  if (commit.toLowerCase() !== expectedCommit.toLowerCase()) fail('reconciled source HEAD does not match the approved commit');
  if (gitRead(root, 'status', '--porcelain=v1', '--untracked-files=all')) fail('reconciled source worktree is not clean');
  for (const entry of packageInfo.files) {
    const path = join(root, ...entry.path.split('/'));
    const bytes = await readFile(path).catch(() => fail(`reconciled Git payload is missing: ${entry.path}`));
    if (bytes.length !== entry.bytes || sha(bytes) !== entry.sha256.toLowerCase()) fail(`reconciled Git payload differs from the candidate manifest: ${entry.path}`);
  }
  return { schema: 'pcm-reconciled-git-payload/v1', sourceRoot: root, commit, status: 'PASS', worktree: 'CLEAN',
    manifestSha256: packageInfo.manifestHash, manifestFileCount: packageInfo.files.length, verifiedAtUtc: now.toISOString() };
}

function validateOriginalAuthorization(value, phase, expected, plan) {
  if (value?.schema !== 'pcm-worker-deployment-authorization/v2' || value.status !== 'APPROVED' || value.phase !== phase
    || value.worker !== WORKER || value.candidate_manifest_sha256 !== expected.manifestSha256
    || value.release_plan_sha256 !== plan.releasePlanSha256 || value.baseline_sha256!==plan.baselineSha256
    || value.production_version !== expected.predecessorVersion
    || !iso(value.approved_at) || !iso(value.expires_at) || Date.parse(value.expires_at) < Date.parse(value.approved_at)) fail(`original ${phase.toLowerCase()} authorization is missing, malformed, or bound to different release inputs`);
  const expectedRollback=phase==='UPLOAD'?plan.rollbackVersion:expected.predecessorVersion;
  if(value.rollback_version!==expectedRollback)fail(`original ${phase.toLowerCase()} authorization rollback binding differs from the release plan`);
  if (phase === 'PROMOTE' && (value.expected_active_version !== expected.predecessorVersion || value.target_version !== expected.versionId || value.traffic_percentage !== 100)) fail('original promotion authorization does not bind the promoted version and 100% target');
  if (phase === 'UPLOAD' && (value.expected_active_version !== null || value.target_version !== null || value.traffic_percentage !== null)) fail('original upload authorization contains promotion scope');
  return value;
}

export function validateTrackingEvidence(evidence, expected) {
  timestampedRecoveryEvidence(evidence, 'pcm-tracking-exclusion-recovery/v1', expected);
  if (!['CLOUDFLARE_DASHBOARD','CLOUDFLARE_API'].includes(evidence.collectionMethod)
    || !Array.isArray(evidence.evidenceFiles) || !evidence.evidenceFiles.length) fail('tracking exclusion verification needs dated, hashable Cloudflare dashboard/API evidence');
  if (evidence.rule?.id !== '1b65efc58e19483288c285a13851a027' || evidence.rule.status !== 'ACTIVE'
    || evidence.rule.disableRum !== true || evidence.rule.disableZaraz !== true
    || evidence.rule.hostname !== 'purelycanadianmovers.com' || evidence.configurationChanged !== false) fail('fresh tracking exclusion evidence does not confirm the active production safeguards');
  return evidence.evidenceFiles;
}

async function copyAuxiliaryEvidenceFiles(rows, evidenceDir, prefix) {
  if (!Array.isArray(rows) || !rows.length) fail(`${prefix} must include at least one evidence file`);
  const copied=[];
  for (let i=0;i<rows.length;i++) {
    const row=rows[i];
    if (!isAbsolute(row?.path ?? '') || !SHA256.test(row.sha256 ?? '')) fail(`${prefix} evidence-file references need absolute paths and SHA-256 values`);
    const bytes=await readFile(row.path);
    if (sha(bytes)!==row.sha256.toLowerCase()) fail(`${prefix} evidence-file hash mismatch: ${row.path}`);
    const name=`${prefix}-${String(i+1).padStart(2,'0')}-${safeEvidenceName(basename(row.path))}`;
    const target=join(evidenceDir,name); await writeFile(target,bytes,{flag:'wx'});
    copied.push({path:relative(dirname(evidenceDir),target).replaceAll('\\','/'),sha256:sha(bytes),bytes:bytes.length,sourcePath:row.path});
  }
  return copied;
}

function verifyHistoricalUploadLinkage(upload, baselineCheck, expected) {
  const uploadedId = upload.uploadedCandidate?.id ?? upload.candidateVersion?.id ?? upload.versionId;
  const candidateId = baselineCheck.candidateVersion?.id ?? baselineCheck.candidate?.id ?? upload.uploadedCandidate?.id ?? upload.candidateVersion?.id;
  const source = upload.uploadedCandidate?.metadata?.source ?? upload.candidateVersion?.metadata?.source;
  const manifestHash = baselineCheck.candidateManifestSha256 ?? baselineCheck.manifestSha256 ?? baselineCheck.expectedManifestSha256;
  const fileCount = baselineCheck.candidateFileCount ?? baselineCheck.manifestFileCount;
  if (uploadedId !== expected.versionId || candidateId !== expected.versionId || source !== 'wrangler' || manifestHash !== expected.manifestSha256
    || fileCount !== expected.manifestFileCount || baselineCheck.actualPackageFileCount !== undefined && baselineCheck.actualPackageFileCount !== fileCount
      && !(expected.cacheExcluded === true && baselineCheck.actualPackageFileCount === fileCount + 1)
    || baselineCheck.fileMismatches?.length || baselineCheck.packageMismatches?.length) fail('authentic retained upload/version and package records do not link the accepted manifest to the exact Cloudflare version');
}

function verifyPredecessorLinkage(predecessorEvidence, predecessor, expected) {
  const active = predecessorEvidence?.latestDeployment?.versions ?? predecessorEvidence?.latest_production_deployment?.versions;
  const deploymentId = predecessorEvidence?.latestDeployment?.id ?? predecessorEvidence?.deploymentId;
  const manifestHash = predecessorEvidence?.baselineManifestSha256 ?? predecessorEvidence?.manifestSha256;
  const fileCount = predecessorEvidence?.baselineFileCount ?? predecessorEvidence?.manifestFileCount;
  if (predecessorEvidence?.worker && predecessorEvidence.worker !== WORKER || !Array.isArray(active) || active.length !== 1
    || (active[0]?.version_id ?? active[0]?.versionId) !== expected.predecessorVersion
    || (active[0]?.percentage ?? active[0]?.trafficPercentage) !== 100 || deploymentId !== expected.predecessorDeploymentId
    || manifestHash !== predecessor.manifestHash || fileCount !== predecessor.files.length
    || predecessorEvidence.packageMismatches?.length || predecessorEvidence.fileMismatches?.length) fail('verified predecessor package is not linked to the exact available rollback production version');
}

export function verifyLimitedPredecessorLinkage(evidence, acceptedBaseline, predecessor, expected) {
  const deployment=productionDeployment(evidence);
  const checks=Array.isArray(evidence?.checks)?evidence.checks:[];
  const manifest=acceptedBaseline?.production_evidence?.retained_release?.manifest;
  const versionEvidence=evidence?.api_evidence?.find(row=>row.endpoint?.endsWith(`/versions/${expected.predecessorVersion}`));
  if(evidence?.schema!=='pcm-cloudflare-production-verification/v1'||evidence.result!=='PASS'||evidence.worker!==WORKER
    ||evidence.expected_version_id!==expected.predecessorVersion||evidence.observed_version_id!==expected.predecessorVersion
    ||evidence.expected_traffic_percentage!==100||checks.length!==PRODUCTION_CHECKS.length
    ||PRODUCTION_CHECKS.some(name=>checks.filter(row=>row.name===name&&row.status==='PASS').length!==1)||checks.some(row=>row.status!=='PASS')
    ||acceptedBaseline?.worker?.name!==WORKER||acceptedBaseline.worker.active_version!==expected.predecessorVersion
    ||acceptedBaseline.worker.active_traffic_percent!==100||acceptedBaseline.worker.production_deployment_id!==expected.predecessorDeploymentId
    ||manifest?.sha256!==predecessor.manifestHash||acceptedBaseline.file_hashes?.length!==predecessor.files.length
    ||deployment.row?.http_status!==200||deployment.row?.success!==true||deployment.deploymentId!==expected.predecessorDeploymentId
    ||!Array.isArray(deployment.versions)||deployment.versions.length!==1
    ||deployment.versions[0]?.version_id?.value!==expected.predecessorVersion||deployment.versions[0]?.percentage?.value!==100
    ||evidence.observed_production_allocations?.length!==1
    ||evidence.observed_production_allocations[0]?.version_id?.value!==expected.predecessorVersion
    ||evidence.observed_production_allocations[0]?.percentage?.value!==100
    ||versionEvidence?.http_status!==200||versionEvidence.success!==true||versionEvidence.result?.id?.value!==expected.predecessorVersion){
    fail('accepted predecessor verifier, selection baseline, and complete package do not link to the exact prior production version/deployment at 100%');
  }
  return {versionId:expected.predecessorVersion,deploymentId:expected.predecessorDeploymentId,manifestSha256:predecessor.manifestHash,fileCount:predecessor.files.length};
}

export function verifyLimitedUploadLinkage(upload, assetVerification, expected) {
  const ids=[...String(upload?.stdout??'').matchAll(/Worker Version ID:\s*([0-9a-f-]{36})/gi)].map(match=>match[1]);
  if(upload?.exitCode!==0||ids.length!==1||ids[0]!==expected.versionId||!String(upload.stdout).includes('wrangler')
    ||!String(upload.stdout).includes('Uploaded newpurely')||assetVerification?.status!=='PASS'
    ||assetVerification.candidateManifestSha256!==expected.manifestSha256||!Array.isArray(assetVerification.requestedPaths)
    ||!Number.isSafeInteger(assetVerification.manifestPaths)||assetVerification.manifestPaths<1){
    fail('retained Wrangler upload and hash-bound asset verification do not link the exact uploaded version and candidate manifest');
  }
  return {versionId:ids[0],manifestSha256:expected.manifestSha256,manifestFileCount:expected.manifestFileCount,source:'wrangler'};
}

export function validateLimitedReleasePlan(plan, expected, selection, acceptedBaseline) {
  const {releasePlanSha256,...unsignedPlan}=plan??{};
  if(plan?.schema!=='pcm-guarded-release-plan/v1')fail('original release plan schema is invalid');
  if(releasePlanSha256!==plan.releasePlanSha256||releasePlanSha256!==sha(jsonBytes(unsignedPlan)))fail('original release plan canonical digest is invalid');
  if(plan.worker!==WORKER)fail('original release plan Worker does not match');
  if(plan.productionVersion!==expected.predecessorVersion)fail('original release plan production version does not match the accepted predecessor');
  if(plan.candidateManifestSha256!==expected.manifestSha256)fail('original release plan candidate manifest does not match');
  if(plan.baselineSha256!==selection.baselineSha256)fail('original release plan baseline digest does not match the accepted predecessor selection');
  if(plan.rollbackVersion!==acceptedBaseline.worker?.previous_rollback_version)fail('original release plan historical fallback does not match the accepted predecessor baseline');
  return true;
}

async function comparePackagesAndReadChanges(candidate, predecessor, predecessorVersion, expected) {
  if (predecessor.manifest.schema !== 'pcm-release-candidate-manifest/v1') fail('predecessor package manifest is malformed');
  const prevMap = new Map(predecessor.files.map((entry) => [entry.path.toLowerCase(), entry]));
  const nextMap = new Map(candidate.files.map((entry) => [entry.path.toLowerCase(), entry]));
  const added = [...nextMap.keys()].filter((key) => !prevMap.has(key));
  const removed = [...prevMap.keys()].filter((key) => !nextMap.has(key));
  const changed = [...nextMap.values()].filter((entry) => {
    const before = prevMap.get(entry.path.toLowerCase()); return before && (before.bytes !== entry.bytes || before.sha256.toLowerCase() !== entry.sha256.toLowerCase());
  });
  if (added.length || removed.length) fail('recovery package adds or removes payload paths relative to its verified predecessor; explicit deeper linkage evidence is required');
  const payloadReadbacks = [];
  for (const entry of [...changed].sort((a,b)=>a.path.localeCompare(b.path))) {
    if (entry.path === 'site-copy/_redirects') {
      payloadReadbacks.push({ path: entry.path, source: 'exact-version Cloudflare API redirects_sha256', sha256: entry.sha256.toLowerCase(), candidateVersionId: expected.versionId, deploymentId: expected.deploymentId });
      continue;
    }
    if (!entry.path.startsWith('site-copy/')) fail(`changed non-public payload requires independent exact-version content readback: ${entry.path}`);
    const url = new URL(`/${entry.path.slice('site-copy/'.length)}`, expected.origin);
    const response = await (expected.fetch ?? fetch)(url, { redirect: 'manual', cache: 'no-store' });
    if (response.status !== 200 || response.redirected || response.url && response.url !== url.href) fail(`production payload readback was not a direct HTTP 200 for ${entry.path}`);
    const body = Buffer.from(await response.arrayBuffer());
    if (body.length !== entry.bytes || sha(body) !== entry.sha256.toLowerCase()) fail(`production payload bytes do not match the accepted package: ${entry.path}`);
    payloadReadbacks.push({ path: entry.path, url: url.href, status: 200, bytes: body.length, sha256: sha(body), candidateVersionId: expected.versionId, deploymentId: expected.deploymentId });
  }
  const changedPaths = changed.map((entry) => entry.path).sort();
  if (!changedPaths.length) fail('recovery candidate does not contain a package delta to bind to the deployed version');
  return { changed, changedPaths, payloadReadbacks, predecessorVersion };
}

async function copyEvidence(sourcePath, evidenceDir, destinationName) {
  const source = await readJson(sourcePath); const name = destinationName ?? safeEvidenceName(sourcePath);
  const path = join(evidenceDir, name); await writeFile(path, source.bytes, { flag: 'wx' });
  return { path, sha256: source.hash, bytes: source.bytes.length };
}

async function snapshotSelection(selectionPath) {
  const bytes = await readFile(selectionPath); const selected = await readAcceptedSelection(selectionPath);
  return { bytes, hash: sha(bytes), version: selected.workerVersion, baselinePath: selected.baselinePath, baselineSha256:sha(await readFile(selected.baselinePath)), acceptancePath: selected.acceptancePath };
}

export function recoveryApprovalPhrase({ worker = WORKER, versionId, deploymentId, manifestSha256, baselineSha256, priorSelectionSha256, missingRecords }) {
  return `RECOVER NO-DEPLOY BASELINE ${worker} ${versionId} ${deploymentId} ${manifestSha256} ${baselineSha256} PREVIOUS_SELECTION ${priorSelectionSha256} ACKNOWLEDGE UNAVAILABLE ${[...missingRecords].sort().join(';')}`;
}

export async function prepareProductionBaselineRecovery(options, dependencies = {}) {
  for (const key of ['packagePath','manifestPath','predecessorPackagePath','predecessorManifestPath','uploadEvidencePath','prepromotionEvidencePath','productionVerificationPath','smokeEvidencePath','trackingEvidencePath','selectionPath','outputDir']) {
    if (typeof options[key] !== 'string' || !isAbsolute(options[key])) fail(`${key} must be an explicit absolute path`);
  }
  const expected = { worker: options.worker ?? WORKER, versionId: options.versionId, deploymentId: options.deploymentId,
    manifestSha256: options.manifestSha256, manifestFileCount: options.manifestFileCount, rollbackVersion: options.rollbackVersion,
    predecessorVersion: options.predecessorVersion, predecessorDeploymentId: options.predecessorDeploymentId,
    accountId: options.accountId ?? ACCOUNT_ID, origin: options.origin ?? 'https://purelycanadianmovers.com', fetch: dependencies.fetch };
  if (expected.worker !== WORKER || !ACTIVE_VERSION.test(expected.versionId ?? '') || !ACTIVE_VERSION.test(expected.deploymentId ?? '')
    || !ACTIVE_VERSION.test(expected.rollbackVersion ?? '') || expected.versionId === expected.rollbackVersion || !SHA256.test(expected.manifestSha256 ?? '')
    || !ACTIVE_VERSION.test(expected.predecessorVersion ?? '') || !ACTIVE_VERSION.test(expected.predecessorDeploymentId ?? '')
    || !Number.isSafeInteger(expected.manifestFileCount) || expected.manifestFileCount < 1) fail('recovery target identity is incomplete or malformed');
  if (await lstat(resolve(options.outputDir)).then(() => true, (error) => { if (error.code === 'ENOENT') return false; throw error; })) fail('recovery output directory already exists; existing recovery data is never replaced');
  await assertOutsideGit(options.outputDir);
  const packageInfo = await verifyManifestPackage(options.packagePath, options.manifestPath, expected.manifestSha256, expected.manifestFileCount);
  const predecessor = await verifyManifestPackage(options.predecessorPackagePath, options.predecessorManifestPath,
    options.predecessorManifestSha256, options.predecessorManifestFileCount);
  if (!ACTIVE_VERSION.test(options.predecessorVersion ?? '') || options.predecessorVersion !== expected.rollbackVersion) fail('package predecessor and immediately available rollback version must be the same exact version');
  if (!isAbsolute(options.predecessorVerificationPath ?? '')) fail('predecessorVerificationPath must be an explicit absolute path');
  const predecessorVerification = await readJson(options.predecessorVerificationPath);
  verifyPredecessorLinkage(predecessorVerification.value, predecessor, expected);
  packageInfo.settings.script_etag = null;
  const verification = await readJson(options.productionVerificationPath);
  const productionIdentity = validateRecoveryProductionEvidence(verification.value, expected, { ...packageInfo.settings, script_etag: verification.value.api_evidence?.find((row) => row.endpoint?.endsWith(`/versions/${expected.versionId}`))?.result?.script_etag?.value });
  const uploadEvidence = await readJson(options.uploadEvidencePath);
  const prepromotionEvidence = await readJson(options.prepromotionEvidencePath);
  verifyHistoricalUploadLinkage(uploadEvidence.value, prepromotionEvidence.value, { ...expected, cacheExcluded: packageInfo.cacheExcluded });
  const smoke = await readJson(options.smokeEvidencePath);
  const smokeFiles = validateRecoverySmoke(smoke.value, expected);
  const tracking = await readJson(options.trackingEvidencePath);
  const trackingFiles = validateTrackingEvidence(tracking.value, expected);
  const selection = await snapshotSelection(options.selectionPath);
  const linkage = await comparePackagesAndReadChanges(packageInfo, predecessor, options.predecessorVersion, expected);
  if (linkage.changed.some((entry) => entry.path === 'worker/index.mjs')) fail('Worker source changed; recovery requires a version-specific source-module readback workflow not available in this release');
  const now = (dependencies.now ?? (() => new Date()))();
  const outputDir = resolve(options.outputDir); await mkdir(outputDir, { recursive: false });
  const evidenceDir = join(outputDir, 'recovery-evidence'); await mkdir(evidenceDir);
  const packageCopy = join(outputDir, 'package'); await mkdir(packageCopy);
  for (const entry of packageInfo.files) { const target = join(packageCopy, entry.path); await mkdir(dirname(target), { recursive: true }); await copyFile(join(packageInfo.root, entry.path), target); }
  const manifestCopy = join(outputDir, 'candidate-manifest.json'); await copyFile(options.manifestPath, manifestCopy);
  const refs = {};
  refs.productionVerification = await copyEvidence(options.productionVerificationPath, evidenceDir, 'production-verification.json');
  refs.uploadVersionRecord = await copyEvidence(options.uploadEvidencePath, evidenceDir, 'historical-upload-version-record.json');
  refs.prePromotionPackageLink = await copyEvidence(options.prepromotionEvidencePath, evidenceDir, 'historical-prepromotion-package-link.json');
  refs.predecessorProductionLink = await copyEvidence(options.predecessorVerificationPath, evidenceDir, 'historical-predecessor-production-package-link.json');
  refs.predecessorManifest = await copyEvidence(options.predecessorManifestPath, evidenceDir, 'verified-predecessor-manifest.json');
  refs.productionSmoke = await copyEvidence(options.smokeEvidencePath, evidenceDir, 'new-production-smoke.json');
  refs.trackingExclusion = await copyEvidence(options.trackingEvidencePath, evidenceDir, 'new-tracking-exclusion-verification.json');
  const auxiliaryEvidenceFiles = [
    ...await copyAuxiliaryEvidenceFiles(smokeFiles, evidenceDir, 'smoke-proof'),
    ...await copyAuxiliaryEvidenceFiles(trackingFiles, evidenceDir, 'tracking-proof'),
  ];
  const unavailable = [...new Set(options.unavailableHistoricalRecords ?? NO_HISTORY)];
  if (!unavailable.length || unavailable.some((item) => typeof item !== 'string' || !item.trim())) fail('unavailable historical records must be explicitly listed');
  const evidenceIndex = { schema: 'pcm-production-baseline-recovery-evidence-index/v1', evidenceClass: 'NEW_RECOVERY_EVIDENCE', createdAtUtc: now.toISOString(),
    worker: WORKER, versionId: expected.versionId, deploymentId: productionIdentity.deploymentId, manifestSha256: packageInfo.manifestHash,
    predecessorSelection: { sha256: selection.hash, workerVersion: selection.version }, unavailableHistoricalRecords: unavailable,
    evidence: Object.fromEntries(Object.entries(refs).map(([key, ref]) => [key, { path: relative(outputDir, ref.path).replaceAll('\\','/'), sha256: ref.sha256, bytes: ref.bytes }])),
    auxiliaryEvidenceFiles,
    payloadLinkage: { method: 'VERIFIED_PREDECESSOR_MANIFEST_PLUS_EXACT_VERSION_CLOUDFLARE_READS_AND_CHANGED_PRODUCTION_PAYLOAD_BYTES',
      predecessorVersion: options.predecessorVersion, predecessorManifestSha256: predecessor.manifestHash,
      predecessorFileCount: predecessor.files.length, predecessorManifestEvidenceSha256: refs.predecessorManifest.sha256,
      predecessorDeploymentId: options.predecessorDeploymentId, predecessorProductionVerificationSha256: refs.predecessorProductionLink.sha256,
      manifestEntryCount: packageInfo.files.length, packageDelta: linkage.changedPaths,
      packageChanges: linkage.changed.map(entry=>({path:entry.path,before:{bytes:predecessor.files.find(old=>old.path.toLowerCase()===entry.path.toLowerCase()).bytes,sha256:predecessor.files.find(old=>old.path.toLowerCase()===entry.path.toLowerCase()).sha256.toLowerCase()},after:{bytes:entry.bytes,sha256:entry.sha256.toLowerCase()}})),
      changedPayloadReadbacks: linkage.payloadReadbacks, redirectsSha256MatchedByExactVersionApi: packageInfo.settings.redirects_sha256 === verification.value.api_evidence.find((row) => row.endpoint?.endsWith(`/versions/${expected.versionId}`))?.result?.redirects_sha256?.value,
      workerSourceChanged: false, exactVersionApiScriptEtag: productionIdentity.scriptEtag,
      cacheFileExcluded: packageInfo.cacheExcluded,
      uploadVersionRecordSha256: refs.uploadVersionRecord.sha256, prePromotionPackageLinkSha256: refs.prePromotionPackageLink.sha256 },
  };
  if (evidenceIndex.payloadLinkage.redirectsSha256MatchedByExactVersionApi !== true) fail('Cloudflare exact-version redirect hash does not match the accepted package');
  const evidenceIndexBytes = jsonBytes(evidenceIndex); await writeFile(join(outputDir, 'evidence-index.json'), evidenceIndexBytes, { flag: 'wx' });
  const assetMap = Object.fromEntries(packageInfo.files.filter(entry=>entry.path.startsWith('site-copy/')&&entry.path!=='site-copy/_redirects').map(entry=>[`/${entry.path.slice('site-copy/'.length)}`,{size:entry.bytes,sha256:entry.sha256.toLowerCase()}]));
  const assetManifestPath=join(outputDir,'local-asset-manifest.json');const assetManifestBytes=jsonBytes(assetMap);await writeFile(assetManifestPath,assetManifestBytes,{flag:'wx'});
  const baseline = { schema: 'pcm-controlled-production-recovery-baseline/v1', recoveryClassification: 'UNVERIFIED', created_at_utc: now.toISOString(), record_status: 'INCOMPLETE: no-deploy production recovery; historical guarded release approvals and post-promotion state are unavailable.',
    lifecycle: 'NO_DEPLOY_PRODUCTION_BASELINE_RECOVERY', deployment_authorization: 'NOT GRANTED',
    worker: { name: WORKER, active_version: expected.versionId, version_number: productionIdentity.versionNumber, active_traffic_percent: 100,
      production_deployment_id: expected.deploymentId, traffic_verified_at_utc: verification.value.verified_at_utc, previous_rollback_version: expected.rollbackVersion },
    package: { root: packageCopy, linked_version_id: expected.versionId, association_classification: evidenceIndex.payloadLinkage.method },
    file_hashes: packageInfo.files.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256: sha256.toLowerCase() })),
    asset_manifest: { path: assetManifestPath, sha256: sha(assetManifestBytes), entry_count: Object.keys(assetMap).length, local_package_comparison: 'PASS: exact package asset hashes verified against the recovery manifest' },
    expected_settings: { ...packageInfo.settings, script_etag: productionIdentity.scriptEtag },
    evidence_classifications: { unverified: { status: 'INCOMPLETE' }, independently_verified: { compatibility_flags: { status: 'PASS', source: 'exact-version Cloudflare production verifier' } } },
    recovery: { operation: 'NO_DEPLOY_PRODUCTION_BASELINE_RECOVERY', evidenceClass: 'NEW_RECOVERY_EVIDENCE', recoveryStartedAtUtc: now.toISOString(), evidenceIndexPath: join(outputDir, 'evidence-index.json'), evidenceIndexSha256: sha(evidenceIndexBytes),
      predecessorSelection: { path: resolve(options.selectionPath), sha256: selection.hash, workerVersion: selection.version }, unavailableHistoricalRecords: unavailable,
      rollbackVersionVerified: expected.rollbackVersion, rollbackPerformed: false, uploadPerformed: false, promotionPerformed: false,
      deploymentAuthorization: 'NOT GRANTED', trackingExclusionVerified: true },
    production_evidence: { verification: { path: refs.productionVerification.path, sha256: refs.productionVerification.sha256 },
      retained_release: { manifest: { path: manifestCopy, sha256: packageInfo.manifestHash } } },
    limitations: ['Historical guarded release approvals and release state are unavailable; this record does not claim they occurred.',
      'This is a no-deploy recovery record. It grants no upload or deployment authorization.'] };
  const baselineBytes = jsonBytes(baseline); await writeFile(join(outputDir, 'baseline.DRAFT.json'), baselineBytes, { flag: 'wx' });
  const state = { schema: 'pcm-production-baseline-recovery-state/v1', status: 'READY_FOR_OWNER_REVIEW', createdAtUtc: now.toISOString(),
    worker: WORKER, versionId: expected.versionId, deploymentId: expected.deploymentId, manifestSha256: packageInfo.manifestHash,
    expectedTrafficPercentage: 100, rollbackVersion: expected.rollbackVersion, baselineDraftSha256: sha(baselineBytes), evidenceIndexSha256: sha(evidenceIndexBytes),
    selectionPath: resolve(options.selectionPath), predecessorSelectionSha256: selection.hash, predecessorVersion: selection.version,
    unavailableHistoricalRecords: unavailable, deploymentAuthorization: 'NOT GRANTED', uploaded: false, promoted: false };
  await writeFile(join(outputDir, 'recovery-state.json'), jsonBytes(state), { flag: 'wx' });
  return { status: state.status, outputDir, worker: WORKER, versionId: expected.versionId, deploymentId: expected.deploymentId,
    manifestSha256: packageInfo.manifestHash, manifestFileCount: packageInfo.files.length, predecessorSelectionSha256: selection.hash,
    predecessorVersion: selection.version, changedFiles: linkage.changedPaths, cacheFileExcluded: packageInfo.cacheExcluded,
    evidenceIndexSha256: state.evidenceIndexSha256, baselineDraftSha256: state.baselineDraftSha256, deploymentAuthorization: 'NOT GRANTED' };
}

export function limitedRecoveryApprovalPhrase({versionId,deploymentId,manifestSha256,evidenceIndexSha256,predecessorSelectionSha256,predecessorBaselineSha256,proposedBaselineSha256,limitationSha256}) {
  return `ACCEPT LIMITED PRODUCTION BASELINE ${WORKER} ${versionId} ${deploymentId} ${manifestSha256} EVIDENCE ${evidenceIndexSha256} PREVIOUS_SELECTION ${predecessorSelectionSha256} PREVIOUS_BASELINE ${predecessorBaselineSha256} PROPOSED_BASELINE ${proposedBaselineSha256} LIMITATION ${limitationSha256} ACKNOWLEDGE BEHAVIORAL_VERIFICATION_INCOMPLETE`;
}

export async function prepareLimitedProductionBaselineRecovery(options, dependencies = {}) {
  const requiredPaths=['packagePath','manifestPath','predecessorPackagePath','predecessorManifestPath','predecessorVerificationPath','uploadEvidencePath','prepromotionEvidencePath',
    'uploadAuthorizationPath','promotionAuthorizationPath','uploadedVersionVerificationPath','releasePlanPath','releaseStatePath','productionVerificationPath','previewEvidencePath',
    'limitationRecordPath','sourceRoot','selectionPath','outputDir'];
  for (const key of requiredPaths) if (!isAbsolute(options[key] ?? '')) fail(`${key} must be an explicit absolute path`);
  const expected={worker:options.worker??WORKER,versionId:options.versionId,deploymentId:options.deploymentId,manifestSha256:options.manifestSha256,
    manifestFileCount:options.manifestFileCount,rollbackVersion:options.rollbackVersion,predecessorVersion:options.predecessorVersion,
    predecessorDeploymentId:options.predecessorDeploymentId,accountId:options.accountId??ACCOUNT_ID,origin:options.origin??'https://purelycanadianmovers.com',fetch:dependencies.fetch};
  if(expected.worker!==WORKER||!ACTIVE_VERSION.test(expected.versionId??'')||!ACTIVE_VERSION.test(expected.deploymentId??'')||!ACTIVE_VERSION.test(expected.rollbackVersion??'')
    ||expected.versionId===expected.rollbackVersion||!SHA256.test(expected.manifestSha256??'')||!ACTIVE_VERSION.test(expected.predecessorVersion??'')
    ||!ACTIVE_VERSION.test(expected.predecessorDeploymentId??'')||expected.predecessorVersion!==expected.rollbackVersion
    ||!Number.isSafeInteger(expected.manifestFileCount)||expected.manifestFileCount<1)fail('limited recovery identity or exact predecessor/rollback binding is incomplete');
  if(await lstat(resolve(options.outputDir)).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;}))fail('recovery output directory already exists; existing recovery data is never replaced');
  await assertOutsideGit(options.outputDir);
  const packageInfo=await verifyManifestPackage(options.packagePath,options.manifestPath,expected.manifestSha256,expected.manifestFileCount);
  const predecessor=await verifyManifestPackage(options.predecessorPackagePath,options.predecessorManifestPath,options.predecessorManifestSha256,options.predecessorManifestFileCount);
  if(!isAbsolute(options.predecessorManifestPath)||!isAbsolute(options.predecessorVerificationPath))fail('predecessor manifest and verification evidence paths are required');
  const selection=await snapshotSelection(options.selectionPath);
  if(sha(await readFile(options.selectionPath))!==selection.hash)fail('accepted baseline selection changed while recovery identity was being captured');
  const selected=await readAcceptedSelection(options.selectionPath);
  if(selected.workerVersion!==expected.predecessorVersion||selection.version!==expected.predecessorVersion)fail('accepted predecessor selection is not the exact immediate production predecessor');
  await inspectOwnerBaseline({baselinePath:selected.baselinePath,workerVersion:expected.predecessorVersion});
  const selectedBaseline=JSON.parse(await readFile(selected.baselinePath,'utf8'));
  const acceptedFiles=[...selectedBaseline.file_hashes].sort((a,b)=>a.path.localeCompare(b.path));
  const predecessorFiles=[...predecessor.files].sort((a,b)=>a.path.localeCompare(b.path));
  if(sha(await readFile(selected.baselinePath))!==selection.baselineSha256||acceptedFiles.length!==predecessorFiles.length
    ||acceptedFiles.some((item,index)=>item.path!==predecessorFiles[index].path||item.bytes!==predecessorFiles[index].bytes||item.sha256.toLowerCase()!==predecessorFiles[index].sha256.toLowerCase()))
    fail('accepted predecessor baseline package does not match the independently verified immediate rollback manifest');
  const predecessorVerification=await readJson(options.predecessorVerificationPath);
  const predecessorRef=selectedBaseline.production_evidence?.verification;
  if(resolve(options.predecessorVerificationPath)!==resolve(predecessorRef?.path??'')||predecessorVerification.hash!==predecessorRef?.sha256)
    fail('predecessor verifier evidence is not the exact hash-bound record in the accepted selection baseline');
  verifyLimitedPredecessorLinkage(predecessorVerification.value,selectedBaseline,predecessor,expected);
  packageInfo.settings.script_etag=null;
  const production=await readJson(options.productionVerificationPath);
  const productionIdentity=validateRecoveryProductionEvidence(production.value,expected,{...packageInfo.settings,
    script_etag:production.value.api_evidence?.find(row=>row.endpoint?.endsWith(`/versions/${expected.versionId}`))?.result?.script_etag?.value});
  const planFile=await readJson(options.releasePlanPath),plan=planFile.value;
  validateLimitedReleasePlan(plan,expected,selection,selectedBaseline);
  const releasePlanSha256=plan.releasePlanSha256;
  const releaseState=(await readJson(options.releaseStatePath)).value;
  if(releaseState.schema!=='pcm-guarded-release-state/v1'||releaseState.stage!=='PROMOTED_VERIFIED'||releaseState.worker!==WORKER
    ||releaseState.versionId!==expected.versionId||releaseState.productionVersionBeforeUpload!==expected.predecessorVersion
    ||releaseState.productionVersionAfterPromotion!==expected.versionId||releaseState.productionDeploymentIdAfterPromotion!==expected.deploymentId
    ||releaseState.rollbackVersion!==expected.predecessorVersion||releaseState.candidateManifestSha256!==expected.manifestSha256
    ||releaseState.releasePlanSha256!==releasePlanSha256||releaseState.postPromotionTrafficVerified!==true)fail('original promoted release state does not bind the requested production identity');
  const uploadAuthFile=await readJson(options.uploadAuthorizationPath),promotionAuthFile=await readJson(options.promotionAuthorizationPath);
  validateOriginalAuthorization(uploadAuthFile.value,'UPLOAD',expected,plan);
  validateOriginalAuthorization(promotionAuthFile.value,'PROMOTE',expected,plan);
  if(sha(uploadAuthFile.bytes)!==releaseState.uploadAuthorizationSha256||sha(promotionAuthFile.bytes)!==releaseState.promotionAuthorizationSha256)fail('original upload or promotion authorization hash differs from retained promoted state');
  const uploadEvidence=await readJson(options.uploadEvidencePath),prepromotion=await readJson(options.prepromotionEvidencePath);
  if(resolve(options.prepromotionEvidencePath)!==resolve(releaseState.assetUploadVerificationPath??'')
    ||prepromotion.hash!==releaseState.assetUploadVerificationSha256)fail('asset upload verification is not the exact hash-bound record in promoted release state');
  verifyLimitedUploadLinkage(uploadEvidence.value,prepromotion.value,expected);
  if(sha(uploadEvidence.bytes)!==releaseState.uploadOutputSha256)fail('original upload output hash differs from retained promoted state');
  const uploadedVerification=await readJson(options.uploadedVersionVerificationPath);
  if(uploadedVerification.value.status!=='PASS'||uploadedVerification.value.evidence?.status!=='PASS'||uploadedVerification.value.evidence?.versionId!==expected.versionId
    ||uploadedVerification.value.evidence?.compatibilityDate!==packageInfo.settings.compatibility_date
    ||JSON.stringify(uploadedVerification.value.evidence?.compatibilityFlags)!==JSON.stringify(packageInfo.settings.compatibility_flags))fail('retained uploaded-version verification does not match the candidate package');
  const preview=await readJson(options.previewEvidencePath);
  const approvedAt=promotionAuthFile.value.approved_at;
  const previewFiles=await validateProtectedPreview(preview.value,expected,'/great-canadian-vanlines-agent/',approvedAt);
  if(sha(preview.bytes)!==releaseState.previewSmokeSha256||preview.value.versionId!==expected.versionId)fail('protected preview evidence hash differs from promoted release state');
  const limitationFile=await readJson(options.limitationRecordPath),limitation=validateBehavioralLimitation(limitationFile.value);
  const sourceProof=await verifyReconciledGitPayload(options.sourceRoot,options.sourceCommit,packageInfo,{now:(dependencies.now??(()=>new Date()))()});
  const linkage=await comparePackagesAndReadChanges(packageInfo,predecessor,expected.predecessorVersion,expected);
  if(linkage.changed.some(entry=>entry.path==='worker/index.mjs'))fail('Worker source changed; limited recovery requires a version-specific source-module readback workflow not available in this release');
  const now=(dependencies.now??(()=>new Date()))(),outputDir=resolve(options.outputDir);
  await mkdir(outputDir,{recursive:false});const evidenceDir=join(outputDir,'recovery-evidence');await mkdir(evidenceDir);
  const packageCopy=join(outputDir,'package');await mkdir(packageCopy);
  for(const entry of packageInfo.files){const target=join(packageCopy,...entry.path.split('/'));await mkdir(dirname(target),{recursive:true});await copyFile(join(packageInfo.root,...entry.path.split('/')),target);}
  const manifestCopy=join(outputDir,'candidate-manifest.json');await copyFile(options.manifestPath,manifestCopy);
  const refs={};
  refs.productionVerification=await copyEvidence(options.productionVerificationPath,evidenceDir,'fresh-production-verification.json');
  refs.uploadAuthorization=await copyEvidence(options.uploadAuthorizationPath,evidenceDir,'original-upload-authorization.json');
  refs.promotionAuthorization=await copyEvidence(options.promotionAuthorizationPath,evidenceDir,'original-promotion-authorization.json');
  refs.uploadVersionRecord=await copyEvidence(options.uploadedVersionVerificationPath,evidenceDir,'original-uploaded-version-verification.json');
  refs.uploadOutput=await copyEvidence(options.uploadEvidencePath,evidenceDir,'original-upload-output.json');
  refs.prePromotionPackageLink=await copyEvidence(options.prepromotionEvidencePath,evidenceDir,'original-prepromotion-package-link.json');
  refs.predecessorProductionLink=await copyEvidence(options.predecessorVerificationPath,evidenceDir,'accepted-predecessor-production-link.json');
  refs.predecessorManifest=await copyEvidence(options.predecessorManifestPath,evidenceDir,'accepted-predecessor-manifest.json');
  refs.protectedPreview=await copyEvidence(options.previewEvidencePath,evidenceDir,'candidate-bound-protected-preview.json');
  refs.releasePlan=await copyEvidence(options.releasePlanPath,evidenceDir,'original-release-plan.json');
  refs.releaseState=await copyEvidence(options.releaseStatePath,evidenceDir,'original-promoted-release-state.json');
  const predecessorSelectionPath=join(evidenceDir,'predecessor-baseline-selection.json');await writeFile(predecessorSelectionPath,selection.bytes,{flag:'wx'});
  refs.predecessorSelection={path:predecessorSelectionPath,sha256:selection.hash,bytes:selection.bytes.length};
  const limitationPath=join(evidenceDir,'behavioral-limitation.json');await writeFile(limitationPath,limitationFile.bytes,{flag:'wx'});
  refs.behavioralLimitation={path:limitationPath,sha256:sha(limitationFile.bytes),bytes:limitationFile.bytes.length};
  const gitPath=join(evidenceDir,'reconciled-git-payload.json'),gitBytes=jsonBytes(sourceProof);await writeFile(gitPath,gitBytes,{flag:'wx'});
  refs.gitReconciliation={path:gitPath,sha256:sha(gitBytes),bytes:gitBytes.length};
  const previewEvidenceFiles=(await copyAuxiliaryEvidenceFiles(previewFiles,evidenceDir,'preview-proof')).map(item=>({...item,path:join(outputDir,...item.path.split('/'))}));
  const evidenceIndex={schema:'pcm-limited-production-baseline-recovery-evidence-index/v1',evidenceClass:'NEW_RECOVERY_EVIDENCE',createdAtUtc:now.toISOString(),
    worker:WORKER,versionId:expected.versionId,deploymentId:expected.deploymentId,manifestSha256:packageInfo.manifestHash,metadataVerification:'PASS',payloadIntegrity:'PASS',behavioralVerification:'INCOMPLETE',
    predecessorSelection:{sha256:selection.hash,workerVersion:selection.version,baselineSha256:selection.baselineSha256},releasePlanSha256,releaseStateSha256:sha(await readFile(options.releaseStatePath)),
    evidence:Object.fromEntries(Object.entries(refs).map(([key,ref])=>[key,{path:ref.path,sha256:ref.sha256,bytes:ref.bytes}])),previewEvidenceFiles,
    payloadLinkage:{method:'VERIFIED_PREDECESSOR_MANIFEST_PLUS_EXACT_VERSION_CLOUDFLARE_READS_AND_CHANGED_PRODUCTION_PAYLOAD_BYTES',
      predecessorVersion:expected.predecessorVersion,predecessorManifestSha256:predecessor.manifestHash,predecessorFileCount:predecessor.files.length,
      changedPaths:linkage.changedPaths,changedPayloadReadbacks:linkage.payloadReadbacks,manifestFileCount:packageInfo.files.length,workerSourceChanged:false},
    limitationId:limitation.id,sourceCommit:sourceProof.commit};
  const indexBytes=jsonBytes(evidenceIndex),indexPath=join(outputDir,'evidence-index.json');await writeFile(indexPath,indexBytes,{flag:'wx'});
  const assets=Object.fromEntries(packageInfo.files.filter(entry=>entry.path.startsWith('site-copy/')&&entry.path!=='site-copy/_redirects').map(entry=>[`/${entry.path.slice('site-copy/'.length)}`,{size:entry.bytes,sha256:entry.sha256.toLowerCase()}]));
  const assetPath=join(outputDir,'local-asset-manifest.json'),assetBytes=jsonBytes(assets);await writeFile(assetPath,assetBytes,{flag:'wx'});
  const baseline={schema:LIMITED_RECOVERY_SCHEMA,recoveryClassification:classifyRecoveryEvidence({metadataVerification:'PASS',payloadIntegrity:'PASS',behavioralVerification:'INCOMPLETE',ownerAcceptedLimited:true}),created_at_utc:now.toISOString(),record_status:'OWNER_ACCEPTED_LIMITED',lifecycle:'OWNER_ACCEPTED_LIMITED_PRODUCTION_BASELINE_RECOVERY',
    verification:{classification:'OWNER_ACCEPTED_LIMITED',metadataVerification:'PASS',payloadIntegrity:'PASS',behavioralVerification:'INCOMPLETE',deploymentAuthorization:'NOT GRANTED'},
    deployment_authorization:'NOT GRANTED',worker:{name:WORKER,active_version:expected.versionId,version_number:productionIdentity.versionNumber,active_traffic_percent:100,
      production_deployment_id:expected.deploymentId,traffic_verified_at_utc:production.value.verified_at_utc,previous_rollback_version:expected.rollbackVersion},
    package:{root:packageCopy,linked_version_id:expected.versionId,association_classification:evidenceIndex.payloadLinkage.method},
    file_hashes:packageInfo.files.map(({path,bytes,sha256})=>({path,bytes,sha256:sha256.toLowerCase()})),
    asset_manifest:{path:assetPath,sha256:sha(assetBytes),entry_count:Object.keys(assets).length,local_package_comparison:'PASS: exact package asset hashes verified against the candidate manifest'},
    expected_settings:{...packageInfo.settings,script_etag:productionIdentity.scriptEtag},
    evidence_classifications:{unverified:{status:'INCOMPLETE',reason:'Automated production behavioral verification for the estimate CTA is incomplete.'},independently_verified:{compatibility_flags:{status:'PASS',source:'fresh exact-version Cloudflare production verifier'}}},
    behavioralLimitations:[limitation],recovery:{operation:LIMITED_RECOVERY_OPERATION,evidenceClass:'NEW_RECOVERY_EVIDENCE',status:'OWNER_ACCEPTED_LIMITED',recoveryStartedAtUtc:now.toISOString(),
      evidenceIndex:{path:indexPath,sha256:sha(indexBytes)},limitationRecord:{path:limitationPath,sha256:sha(limitationFile.bytes)},
      predecessorSelection:{path:resolve(options.selectionPath),sha256:selection.hash,workerVersion:selection.version,baselinePath:selection.baselinePath,baselineSha256:selection.baselineSha256},rollbackVersionVerified:expected.rollbackVersion,
      uploadPerformed:false,promotionPerformed:false,rollbackPerformed:false,deploymentAuthorization:'NOT GRANTED',sourceCommit:sourceProof.commit},
    production_evidence:{verification:{path:refs.productionVerification.path,sha256:refs.productionVerification.sha256},retained_release:{manifest:{path:manifestCopy,sha256:packageInfo.manifestHash}}},
    limitations:[limitation.id,'historical-asset-inventory-owner-attested']};
  const baselineBytes=jsonBytes(baseline);await writeFile(join(outputDir,'baseline.DRAFT.json'),baselineBytes,{flag:'wx'});
  const state={schema:'pcm-limited-production-baseline-recovery-state/v1',status:'READY_FOR_OWNER_REVIEW',createdAtUtc:now.toISOString(),worker:WORKER,versionId:expected.versionId,
    deploymentId:expected.deploymentId,manifestSha256:packageInfo.manifestHash,expectedTrafficPercentage:100,rollbackVersion:expected.rollbackVersion,
    baselineDraftSha256:sha(baselineBytes),evidenceIndexSha256:sha(indexBytes),limitationSha256:sha(limitationFile.bytes),selectionPath:resolve(options.selectionPath),
    predecessorSelectionSha256:selection.hash,predecessorBaselineSha256:selection.baselineSha256,predecessorVersion:selection.version,deploymentAuthorization:'NOT GRANTED',uploaded:false,promoted:false};
  await writeFile(join(outputDir,'recovery-state.json'),jsonBytes(state),{flag:'wx'});
  return {status:state.status,classification:'OWNER_ACCEPTED_LIMITED',verification:{metadataVerification:'PASS',payloadIntegrity:'PASS',behavioralVerification:'INCOMPLETE'},
    outputDir,worker:WORKER,versionId:expected.versionId,deploymentId:expected.deploymentId,manifestSha256:packageInfo.manifestHash,manifestFileCount:packageInfo.files.length,
    predecessorSelectionSha256:selection.hash,predecessorVersion:selection.version,changedFiles:linkage.changedPaths,evidenceIndexSha256:state.evidenceIndexSha256,
    baselineDraftSha256:state.baselineDraftSha256,deploymentAuthorization:'NOT GRANTED'};
}

const PRODUCTION_VERIFIER_TIMEOUT_MS = 120_000;
const sanitizeVerifierOutput = (value) => String(value ?? '')
  .replace(/Bearer\s+\S+/gi,'Bearer [REDACTED]')
  .replace(/(token|secret|password|api[_-]?key)(\s*[=:]\s*)[^\s,;]+/gi,'$1$2[REDACTED]')
  .slice(0,12_000);

export function runVerifierSubprocess(executable, args, { spawn = spawnSync, timeoutMs = PRODUCTION_VERIFIER_TIMEOUT_MS, now = process.hrtime.bigint } = {}) {
  const started = now();
  let result;
  try { result = spawn(executable, args, { encoding: 'utf8', windowsHide: true, timeout: timeoutMs }); }
  catch (error) { result = { status: null, signal: null, error, stdout: '', stderr: '' }; }
  const durationMs = Number(now() - started) / 1e6;
  return { exitCode: result.status, signal: result.signal ?? null, errorCode: result.error?.code ?? null, errorType: result.error?.name ?? null,
    errorMessage: sanitizeVerifierOutput(result.error?.message), timedOut: result.error?.code === 'ETIMEDOUT', durationMs: Math.round(durationMs), stdout: sanitizeVerifierOutput(result.stdout), stderr: sanitizeVerifierOutput(result.stderr) };
}

export function verifierFailureDetail(result, stage, evidencePath) {
  const output = [result?.stdout && `stdout=${result.stdout}`, result?.stderr && `stderr=${result.stderr}`].filter(Boolean).join(' ');
  return `fresh exact-version Cloudflare verification failed at ${stage}; exitCode=${result?.exitCode ?? 'null'}; signal=${result?.signal ?? 'none'}; errorCode=${result?.errorCode ?? 'none'}; errorType=${result?.errorType ?? 'none'}; errorMessage=${result?.errorMessage ?? 'none'}; timedOut=${result?.timedOut === true}; durationMs=${Number.isFinite(result?.durationMs) ? result.durationMs : 'unknown'}; evidencePath=${evidencePath}${output ? `; ${output}` : ''}`;
}

export async function acceptanceVerifierEvidence(result, evidencePath, expected, expectedSettings, stage) {
  if (result?.exitCode !== 0) fail(verifierFailureDetail(result, stage, evidencePath));
  const verification = await readJson(evidencePath).catch(() => fail(`fresh Cloudflare verifier completed at ${stage} but did not write readable sanitized evidence: ${evidencePath}`));
  const identity = validateRecoveryProductionEvidence(verification.value, expected, expectedSettings);
  return { verification, identity };
}

async function invokeAcceptanceVerifier(verify, args, evidencePath, expected, expectedSettings, stage) {
  let result;
  try { result = await verify({ ...args, evidencePath, stage }); }
  catch (error) { fail(`fresh exact-version Cloudflare verification could not run at ${stage}; errorType=${error?.name ?? 'unknown'}; errorCode=${error?.code ?? 'none'}; detail=${sanitizeVerifierOutput(error?.message ?? error)}`); }
  return acceptanceVerifierEvidence(result, evidencePath, expected, expectedSettings, stage);
}

function powershellVerifier({ versionId, rollbackVersion, expectedSettings, evidencePath, accountId = ACCOUNT_ID }) {
  const scriptPath = resolve(process.env.PCM_DEPLOYMENT_ROOT ?? 'C:/Users/HP/PCM-deployment', 'tools/deployment-verifier/Verify-Cloudflare-Production.ps1');
  const expected = { compatibility_date: expectedSettings.compatibility_date, compatibility_flags: expectedSettings.compatibility_flags,
    asset_binding: expectedSettings.asset_binding, secret_binding_names_types: expectedSettings.secret_binding_names_types };
  const args = ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',scriptPath,'-ExpectedVersionId',versionId,'-WorkerName',WORKER,
    '-ExpectedTrafficPercentage','100','-ExpectedRollbackVersionId',rollbackVersion,'-AccountId',accountId,
    '-ExpectedConfigurationBase64',Buffer.from(JSON.stringify(expected)).toString('base64'),'-EvidencePath',evidencePath];
  return runVerifierSubprocess('powershell.exe', args);
}

async function acceptRecoveredProductionBaselineUnprotected(options, dependencies = {}) {
  const draftDir = resolve(options.draftDir); const statePath = join(draftDir, 'recovery-state.json');
  const stateFile = await readJson(statePath); const state = stateFile.value;
  if (state.schema !== 'pcm-production-baseline-recovery-state/v1' || state.status !== 'READY_FOR_OWNER_REVIEW'
    || state.deploymentAuthorization !== 'NOT GRANTED' || state.uploaded !== false || state.promoted !== false) fail('operation is not an explicitly prepared no-deploy recovery');
  const baselineDraftBytes = await readFile(join(draftDir, 'baseline.DRAFT.json'));
  if (sha(baselineDraftBytes) !== state.baselineDraftSha256 || sha(await readFile(join(draftDir, 'evidence-index.json'))) !== state.evidenceIndexSha256) fail('recovery draft or evidence index changed after preparation');
  const index = JSON.parse((await readFile(join(draftDir, 'evidence-index.json'))).toString('utf8'));
  if (index.schema !== 'pcm-production-baseline-recovery-evidence-index/v1' || index.evidenceClass !== 'NEW_RECOVERY_EVIDENCE'
    || index.versionId !== state.versionId || index.deploymentId !== state.deploymentId || index.manifestSha256 !== state.manifestSha256) fail('recovery evidence index identity changed');
  for (const [name, ref] of Object.entries(index.evidence ?? {})) {
    const path = resolve(draftDir, ref.path);
    if (!path.startsWith(`${draftDir}${sep}`)) fail(`evidence index path escapes the recovery package: ${name}`);
    const bytes = await readFile(path);
    if (sha(bytes) !== ref.sha256 || bytes.length !== ref.bytes) fail(`recovery evidence hash changed: ${name}`);
  }
  const baseline = JSON.parse(baselineDraftBytes.toString('utf8'));
  if (baseline.schema !== 'pcm-controlled-production-recovery-baseline/v1' || baseline.recovery?.operation !== 'NO_DEPLOY_PRODUCTION_BASELINE_RECOVERY'
    || baseline.recovery?.deploymentAuthorization !== 'NOT GRANTED') fail('baseline draft is not a no-deploy recovery record');
  const selectionPath = resolve(options.selectionPath ?? state.selectionPath);
  if (selectionPath !== state.selectionPath) fail('recovery approval cannot change the prepared selection path');
  const selectionBefore = await readFile(selectionPath);
  if (sha(selectionBefore) !== state.predecessorSelectionSha256) fail('baseline selection changed since recovery preparation');
  const predecessor = await readAcceptedSelection(selectionPath);
  if (predecessor.workerVersion !== state.predecessorVersion) fail('selected predecessor version changed since recovery preparation');
  const verificationPath = join(draftDir, 'recovery-evidence', 'final-acceptance-production-verification.json');
  const verify = dependencies.verifyProduction ?? powershellVerifier;
  let result;
  try { result = await verify({ versionId: state.versionId, rollbackVersion: state.rollbackVersion, expectedSettings: baseline.expected_settings, evidencePath: verificationPath, accountId: options.accountId ?? ACCOUNT_ID }); }
  catch (error) { fail(`fresh read-only Cloudflare verification could not run: ${error.message}`); }
  if (result?.exitCode !== 0) fail(`fresh read-only Cloudflare verification did not PASS${result?.errorType ? ` (${result.errorType})` : ''}`);
  const finalVerification = await readJson(verificationPath).catch(() => fail('fresh production verifier did not write sanitized evidence'));
  const expected = { versionId: state.versionId, deploymentId: state.deploymentId, rollbackVersion: state.rollbackVersion, accountId: options.accountId ?? ACCOUNT_ID,
    manifestSha256: state.manifestSha256, manifestFileCount: baseline.file_hashes.length };
  const finalIdentity = validateRecoveryProductionEvidence(finalVerification.value, expected, baseline.expected_settings);
  await rm(verificationPath, { force: true });
  const smoke = await readJson(join(draftDir, 'recovery-evidence', 'new-production-smoke.json'));
  const smokeFiles=validateRecoverySmoke(smoke.value, expected);
  const tracking = await readJson(join(draftDir, 'recovery-evidence', 'new-tracking-exclusion-verification.json'));
  const trackingFiles=validateTrackingEvidence(tracking.value, expected);
  for (const ref of [...smokeFiles,...trackingFiles]) if (!index.auxiliaryEvidenceFiles?.some(item=>item.sourcePath===ref.path&&item.sha256===ref.sha256)) fail(`supporting recovery evidence was not preserved and hash-bound: ${ref.path}`);
  for (const item of index.auxiliaryEvidenceFiles ?? []) {
    const path=resolve(draftDir,item.path);
    if (!path.startsWith(`${draftDir}${sep}`)) fail('supporting recovery evidence path escapes the recovery directory');
    const bytes=await readFile(path);if(bytes.length!==item.bytes||sha(bytes)!==item.sha256)fail(`supporting recovery evidence hash changed: ${item.path}`);
  }
  const packageInfo = await verifyManifestPackage(join(draftDir, 'package'), join(draftDir, 'candidate-manifest.json'), state.manifestSha256, baseline.file_hashes.length);
  const acceptedAt = (dependencies.now ?? (() => new Date()))();
  const acceptanceDir = resolve(options.outputDir);
  if (await lstat(acceptanceDir).then(() => true, (error) => { if (error.code === 'ENOENT') return false; throw error; })) fail('acceptance output directory already exists; existing records are never replaced');
  await assertOutsideGit(acceptanceDir);
  await mkdir(acceptanceDir, { recursive: false });
  const acceptedPackage = join(acceptanceDir, 'package'); await mkdir(acceptedPackage);
  for (const item of baseline.file_hashes) { const dest = join(acceptedPackage, item.path); await mkdir(dirname(dest), { recursive: true }); await copyFile(join(draftDir, 'package', item.path), dest); }
  const acceptedManifest = join(acceptanceDir, 'candidate-manifest.json'); await copyFile(join(draftDir, 'candidate-manifest.json'), acceptedManifest);
  const acceptedAssetManifest=join(acceptanceDir,'local-asset-manifest.json');await copyFile(baseline.asset_manifest.path,acceptedAssetManifest);
  const assetManifestBytes=await readFile(acceptedAssetManifest);if(sha(assetManifestBytes)!==baseline.asset_manifest.sha256)fail('recovery local asset manifest hash changed during acceptance');
  for (const [name, ref] of Object.entries(index.evidence)) {
    const source = join(draftDir, ref.path); const target = join(acceptanceDir, ref.path);
    await mkdir(dirname(target), { recursive: true }); await copyFile(source, target);
  }
  for (const item of index.auxiliaryEvidenceFiles ?? []) {
    const source=resolve(draftDir,item.path);const target=resolve(acceptanceDir,item.path);
    if (!source.startsWith(`${draftDir}${sep}`)||!target.startsWith(`${acceptanceDir}${sep}`)) fail('supporting evidence copy path escapes its controlled recovery directory');
    await mkdir(dirname(target),{recursive:true});await copyFile(source,target);
    const copied=await readFile(target);if(copied.length!==item.bytes||sha(copied)!==item.sha256)fail(`copied supporting recovery evidence failed read-back: ${item.path}`);
  }
  const acceptedIndexPath = join(acceptanceDir, 'evidence-index.json'); await copyFile(join(draftDir, 'evidence-index.json'), acceptedIndexPath);
  await verifyManifestPackage(acceptedPackage, acceptedManifest, state.manifestSha256, baseline.file_hashes.length);
  const finalBaseline = { ...baseline,
    package: { ...baseline.package, root: acceptedPackage },
    asset_manifest: { ...baseline.asset_manifest, path: acceptedAssetManifest },
    production_evidence: { ...baseline.production_evidence, verification: { path: join(acceptanceDir, 'final-acceptance-production-verification.json'), sha256: finalVerification.hash },
      retained_release: { manifest: { path: acceptedManifest, sha256: state.manifestSha256 } } },
    recovery: { ...baseline.recovery, evidenceIndexPath: acceptedIndexPath,
    finalAcceptanceVerification: { evidenceClass: 'NEW_RECOVERY_EVIDENCE', path: join(acceptanceDir, 'final-acceptance-production-verification.json'), verifiedAtUtc: finalVerification.value.verified_at_utc, sha256: finalVerification.hash,
      identity: finalIdentity }, acceptedAtUtc: acceptedAt.toISOString(), status: 'RECOVERED_PRODUCTION_BASELINE_ACCEPTED' } };
  const finalBaselineBytes = jsonBytes(finalBaseline); const baselineHash = sha(finalBaselineBytes);
  const limitations = baselineAcceptedLimitations(finalBaseline);
  const phrase = recoveryApprovalPhrase({ versionId: state.versionId, deploymentId: state.deploymentId,
    manifestSha256: state.manifestSha256, baselineSha256: baselineHash, priorSelectionSha256: state.predecessorSelectionSha256,
    missingRecords: state.unavailableHistoricalRecords });
  const enteredPhrase = options.approvalPhrase ?? await interactivePhrase(phrase, dependencies);
  if (typeof options.approver !== 'string' || options.approver.trim().length < 3 || options.approver !== options.approver.trim()
    || options.approverRole !== 'business-owner' || !options.approvedAt || !options.reviewBy || enteredPhrase !== phrase) {
    await writeFile(join(acceptanceDir, 'approval-attempt.json'), jsonBytes({ schema: 'pcm-no-deploy-recovery-approval-attempt/v1', status: 'NOT_ACCEPTED',
      operation: 'NO_DEPLOY_PRODUCTION_BASELINE_RECOVERY', baselineSha256: baselineHash, phraseMatched: enteredPhrase === phrase,
      createdAtUtc: acceptedAt.toISOString(), deploymentAuthorization: 'NOT GRANTED' }), { flag: 'wx' });
    fail(`exact interactive business-owner recovery approval is required: ${phrase}`);
  }
  const acceptance = { schema: 'pcm-controlled-baseline-acceptance/v1', status: 'ACCEPTED', worker: WORKER,
    production_version: state.versionId, baseline_sha256: baselineHash, accepted_limitations: limitations,
    approver: options.approver, approver_role: options.approverRole, approved_at: options.approvedAt, review_by: options.reviewBy,
    recovery_acceptance: { schema:'pcm-no-deploy-recovery-acceptance/v1', operation:'NO_DEPLOY_PRODUCTION_BASELINE_RECOVERY', evidenceClass:'NEW_RECOVERY_EVIDENCE',
      versionId:state.versionId, deploymentId:state.deploymentId, manifestSha256:state.manifestSha256, evidenceIndexSha256:state.evidenceIndexSha256,
      acceptedAtUtc:acceptedAt.toISOString(), approvalPhraseSha256:sha(Buffer.from(phrase)), deploymentAuthorization:'NOT GRANTED', uploadPerformed:false, promotionPerformed:false } };
  const acceptanceBytes = jsonBytes(acceptance);
  const valid = validateBaselineAcceptance({ bytes: acceptanceBytes, baselineBytes: finalBaselineBytes, baselineHash, workerName: WORKER,
    workerVersion: state.versionId, now: acceptedAt });
  if (valid.status !== 'ACCEPTED') { await writeFile(join(acceptanceDir, 'acceptance-validation-failure.json'), jsonBytes({ status: valid.status, detail: valid.detail }), { flag: 'wx' }); fail(`recovery acceptance record failed validation: ${valid.detail}`); }
  try {
    await markOperationEffect();
    const baselinePath = join(acceptanceDir, 'baseline.json'); const acceptancePath = join(acceptanceDir, 'acceptance.json');
    await writeFile(baselinePath, finalBaselineBytes, { flag: 'wx' }); await writeFile(acceptancePath, acceptanceBytes, { flag: 'wx' });
    await writeFile(join(acceptanceDir, 'final-acceptance-production-verification.json'), finalVerification.bytes, { flag: 'wx' });
    const selection = { schema: 'pcm-baseline-selection/v1', baseline: { path: baselinePath, sha256: baselineHash }, acceptance: { path: acceptancePath, sha256: sha(acceptanceBytes) } };
    const selectionBytes = jsonBytes(selection);
    const write = dependencies.replaceSelection ?? replaceAcceptedSelection;
    const selected = await write({ selectionPath, previousSelectionBytes: selectionBefore, nextSelectionBytes: selectionBytes,
      expectedPreviousSelectionSha256: state.predecessorSelectionSha256, expectedPreviousVersion: state.predecessorVersion,
      nextVersion: state.versionId, nextBaselinePath: baselinePath, nextAcceptancePath: acceptancePath, recoveryDir: acceptanceDir,
      beforeReplace: async () => {
        const latest = await verify({ versionId: state.versionId, rollbackVersion: state.rollbackVersion, expectedSettings: baseline.expected_settings,
          evidencePath: verificationPath, accountId: options.accountId ?? ACCOUNT_ID });
        if (latest?.exitCode !== 0) fail('production identity changed or fresh re-verification failed before selection write');
        const evidence = (await readJson(verificationPath)).value; validateRecoveryProductionEvidence(evidence, expected, baseline.expected_settings);
        await rm(verificationPath, { force: true });
      },
      afterReplace: async () => {
        const after = await verify({ versionId: state.versionId, rollbackVersion: state.rollbackVersion, expectedSettings: baseline.expected_settings,
          evidencePath: verificationPath, accountId: options.accountId ?? ACCOUNT_ID });
        if (after?.exitCode !== 0) fail('production changed immediately after selection write; prior selection will be restored');
        const evidence = (await readJson(verificationPath)).value; validateRecoveryProductionEvidence(evidence, expected, baseline.expected_settings);
        await rm(verificationPath, { force: true });
      } }, { fs: dependencies.fs, readSelection: dependencies.readSelection });
    await writeFile(join(acceptanceDir, 'recovery-acceptance-result.json'), jsonBytes({ schema: 'pcm-no-deploy-recovery-acceptance-result/v1', status: 'ACCEPTED_AND_SELECTED',
      operation: 'NO_DEPLOY_PRODUCTION_BASELINE_RECOVERY', worker: WORKER, versionId: state.versionId, deploymentId: state.deploymentId,
      baselineSha256: baselineHash, acceptanceSha256: sha(acceptanceBytes), evidenceIndexSha256: state.evidenceIndexSha256,
      predecessorSelectionSha256: state.predecessorSelectionSha256, selectedSelectionSha256: selected.selectionSha256,
      acceptedAtUtc: acceptedAt.toISOString(), approver: options.approver, deploymentAuthorization: 'NOT GRANTED', uploadPerformed: false, promotionPerformed: false }), { flag: 'wx' });
    return { status: 'RECOVERED_AND_SELECTED', worker: WORKER, versionId: state.versionId, deploymentId: state.deploymentId,
      baselineSha256: baselineHash, acceptanceSha256: sha(acceptanceBytes), selectionPath, deploymentAuthorization: 'NOT GRANTED', uploadPerformed: false, promotionPerformed: false };
  } catch (error) {
    // The selection helper preserves/rolls back the prior selection. Keep any
    // partially-written owner evidence directory so interruption is auditable.
    throw error;
  }
}

async function acceptLimitedRecoveredProductionBaselineUnprotected(options, dependencies = {}) {
  for(const key of ['draftDir','selectionPath','outputDir'])if(!isAbsolute(options[key]??''))fail(`${key} must be an explicit absolute path`);
  const draftDir=resolve(options.draftDir),selectionPath=resolve(options.selectionPath),outputDir=resolve(options.outputDir);
  const stateFile=await readJson(join(draftDir,'recovery-state.json')),state=stateFile.value;
  if(state.schema!=='pcm-limited-production-baseline-recovery-state/v1'||state.status!=='READY_FOR_OWNER_REVIEW'||state.deploymentAuthorization!=='NOT GRANTED'
    ||state.uploaded!==false||state.promoted!==false)fail('limited recovery draft is not a no-deploy owner-review state');
  if(state.selectionPath!==selectionPath||state.predecessorVersion===state.versionId)fail('limited recovery approval cannot change its selection path or predecessor identity');
  const selectionBefore=await readFile(selectionPath);
  if(sha(selectionBefore)!==state.predecessorSelectionSha256)fail('accepted baseline selection changed since limited recovery preparation');
  const selected=await readAcceptedSelection(selectionPath);
  if(selected.workerVersion!==state.predecessorVersion)fail('accepted predecessor version changed since limited recovery preparation');
  if(sha(await readFile(selected.baselinePath))!==state.predecessorBaselineSha256)fail('accepted predecessor baseline bytes changed since limited recovery preparation');
  const baselineDraftFile=await readJson(join(draftDir,'baseline.DRAFT.json')),baseline=baselineDraftFile.value;
  if(baselineDraftFile.hash!==state.baselineDraftSha256||baseline.schema!==LIMITED_RECOVERY_SCHEMA||baseline.record_status!=='OWNER_ACCEPTED_LIMITED'
    ||baseline.verification?.behavioralVerification!=='INCOMPLETE')fail('limited baseline draft changed or misstates its verification status');
  const indexFile=await readJson(join(draftDir,'evidence-index.json'));
  if(indexFile.hash!==state.evidenceIndexSha256||indexFile.value.schema!=='pcm-limited-production-baseline-recovery-evidence-index/v1'
    ||indexFile.value.behavioralVerification!=='INCOMPLETE')fail('limited recovery evidence index changed or misstates behavioral verification');
  const limitation=validateBehavioralLimitation(baseline.behavioralLimitations?.[0]);
  if(sha(await readFile(baseline.recovery.limitationRecord.path))!==state.limitationSha256)fail('behavioral limitation evidence changed since preparation');
  const plan=JSON.parse(await readFile(indexFile.value.evidence.releasePlan.path,'utf8'));
  const promotionAuth=JSON.parse(await readFile(indexFile.value.evidence.promotionAuthorization.path,'utf8'));
  const preview=JSON.parse(await readFile(indexFile.value.evidence.protectedPreview.path,'utf8'));
  const expected={versionId:state.versionId,deploymentId:state.deploymentId,rollbackVersion:state.rollbackVersion,accountId:options.accountId??ACCOUNT_ID,
    manifestSha256:state.manifestSha256,manifestFileCount:baseline.file_hashes.length};
  if(plan.releasePlanSha256!==indexFile.value.releasePlanSha256||promotionAuth.phase!=='PROMOTE')fail('hash-bound original plan or promotion authorization is missing');
  const previewRefs=await validateProtectedPreview(preview,expected,'/great-canadian-vanlines-agent/',promotionAuth.approved_at);
  for(const ref of previewRefs)if(!indexFile.value.previewEvidenceFiles?.some(item=>item.sourcePath===ref.path&&item.sha256===ref.sha256))fail(`protected preview supporting evidence is not preserved in the recovery index: ${basename(ref.path)}`);
  const verifierPath=join(draftDir,'recovery-evidence',`final-acceptance-production-verification-${randomUUID()}.json`);
  const verify=dependencies.verifyProduction??powershellVerifier;
  const {verification:finalVerification,identity:finalIdentity}=await invokeAcceptanceVerifier(verify,{versionId:state.versionId,rollbackVersion:state.rollbackVersion,
    expectedSettings:baseline.expected_settings,accountId:expected.accountId},verifierPath,expected,baseline.expected_settings,'initial acceptance');
  const packageInfo=await verifyManifestPackage(join(draftDir,'package'),join(draftDir,'candidate-manifest.json'),state.manifestSha256,baseline.file_hashes.length);
  const acceptedAt=(dependencies.now??(()=>new Date()))();
  if(await lstat(outputDir).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;}))fail('limited acceptance output directory already exists; existing recovery data is never replaced');
  await assertOutsideGit(outputDir);await mkdir(outputDir,{recursive:false});
  const acceptedPackage=join(outputDir,'package');await mkdir(acceptedPackage);
  for(const item of baseline.file_hashes){const dest=join(acceptedPackage,...item.path.split('/'));await mkdir(dirname(dest),{recursive:true});await copyFile(join(draftDir,'package',...item.path.split('/')),dest);}
  const acceptedManifest=join(outputDir,'candidate-manifest.json');await copyFile(join(draftDir,'candidate-manifest.json'),acceptedManifest);
  const acceptedAssetManifest=join(outputDir,'local-asset-manifest.json');await copyFile(baseline.asset_manifest.path,acceptedAssetManifest);
  if(sha(await readFile(acceptedAssetManifest))!==baseline.asset_manifest.sha256)fail('limited recovery asset manifest changed during acceptance');
  await verifyManifestPackage(acceptedPackage,acceptedManifest,state.manifestSha256,baseline.file_hashes.length);
  const verificationPath=join(outputDir,'final-acceptance-production-verification.json');await writeFile(verificationPath,finalVerification.bytes,{flag:'wx'});
  const finalBaseline={...baseline,package:{...baseline.package,root:acceptedPackage},asset_manifest:{...baseline.asset_manifest,path:acceptedAssetManifest},
    production_evidence:{...baseline.production_evidence,verification:{path:verificationPath,sha256:finalVerification.hash},
      retained_release:{manifest:{path:acceptedManifest,sha256:state.manifestSha256}}},
    recovery:{...baseline.recovery,acceptedAtUtc:acceptedAt.toISOString(),ownerAcceptance:{status:'OWNER_ACCEPTED_LIMITED',approvedAtUtc:acceptedAt.toISOString(),
      approver:options.approver,approverRole:'business-owner',versionId:state.versionId,deploymentId:state.deploymentId,manifestSha256:state.manifestSha256,
      evidenceIndexSha256:state.evidenceIndexSha256,limitationSha256:state.limitationSha256,predecessorSelectionSha256:state.predecessorSelectionSha256,
      predecessorBaselineSha256:state.predecessorBaselineSha256,
      behavioralVerification:'INCOMPLETE',deploymentAuthorization:'NOT GRANTED'},
      finalAcceptanceVerification:{path:verificationPath,sha256:finalVerification.hash,verifiedAtUtc:finalVerification.value.verified_at_utc,
        deploymentId:finalIdentity.deploymentId,scriptEtag:finalIdentity.scriptEtag}}};
  const finalBaselineBytes=jsonBytes(finalBaseline),baselineSha256=sha(finalBaselineBytes),limitations=baselineAcceptedLimitations(finalBaseline);
  const phrase=limitedRecoveryApprovalPhrase({versionId:state.versionId,deploymentId:state.deploymentId,manifestSha256:state.manifestSha256,
    evidenceIndexSha256:state.evidenceIndexSha256,predecessorSelectionSha256:state.predecessorSelectionSha256,predecessorBaselineSha256:state.predecessorBaselineSha256,
    proposedBaselineSha256:baselineSha256,limitationSha256:state.limitationSha256});
  const entered=options.approvalPhrase??await interactivePhrase(phrase,dependencies);
  if(typeof options.approver!=='string'||options.approver.trim().length<3||options.approver!==options.approver.trim()||options.approverRole!=='business-owner'
    ||!options.approvedAt||!options.reviewBy||entered!==phrase){
    await writeFile(join(outputDir,'approval-attempt.json'),jsonBytes({schema:'pcm-limited-baseline-approval-attempt/v1',status:'NOT_ACCEPTED',
      versionId:state.versionId,deploymentId:state.deploymentId,proposedBaselineSha256:baselineSha256,phraseMatched:entered===phrase,
      createdAtUtc:acceptedAt.toISOString(),behavioralVerification:'INCOMPLETE',deploymentAuthorization:'NOT GRANTED'}),{flag:'wx'});
    fail(`exact interactive business-owner limited-baseline approval is required: ${phrase}`);
  }
  const acceptance={schema:'pcm-controlled-baseline-acceptance/v1',status:'ACCEPTED',worker:WORKER,production_version:state.versionId,
    baseline_sha256:baselineSha256,accepted_limitations:limitations,approver:options.approver,approver_role:'business-owner',approved_at:options.approvedAt,review_by:options.reviewBy,
    limited_recovery_acceptance:{schema:'pcm-limited-baseline-acceptance/v1',operation:LIMITED_RECOVERY_OPERATION,evidenceClass:'NEW_RECOVERY_EVIDENCE',status:'OWNER_ACCEPTED_LIMITED',
      versionId:state.versionId,deploymentId:state.deploymentId,manifestSha256:state.manifestSha256,evidenceIndexSha256:state.evidenceIndexSha256,
      limitationSha256:state.limitationSha256,predecessorSelectionSha256:state.predecessorSelectionSha256,predecessorBaselineSha256:state.predecessorBaselineSha256,proposedBaselineSha256:baselineSha256,
      acceptedAtUtc:acceptedAt.toISOString(),approvalPhraseSha256:sha(Buffer.from(phrase)),behavioralVerification:'INCOMPLETE',deploymentAuthorization:'NOT GRANTED',uploadPerformed:false,promotionPerformed:false}};
  const acceptanceBytes=jsonBytes(acceptance),valid=validateBaselineAcceptance({bytes:acceptanceBytes,baselineBytes:finalBaselineBytes,baselineHash:baselineSha256,workerName:WORKER,workerVersion:state.versionId,now:acceptedAt});
  if(valid.status!=='ACCEPTED')fail(`limited baseline acceptance record failed validation: ${valid.detail}`);
  await markOperationEffect();
  const baselinePath=join(outputDir,'baseline.json'),acceptancePath=join(outputDir,'acceptance.json');
  await writeFile(baselinePath,finalBaselineBytes,{flag:'wx'});await writeFile(acceptancePath,acceptanceBytes,{flag:'wx'});
  await inspectOwnerBaseline({baselinePath,workerVersion:state.versionId});
  const nextSelection={schema:'pcm-baseline-selection/v1',baseline:{path:baselinePath,sha256:baselineSha256},acceptance:{path:acceptancePath,sha256:sha(acceptanceBytes)}};
  const replace=dependencies.replaceSelection??replaceAcceptedSelection;
  let preSelectionEvidence,postSelectionEvidence;
  const chosen=await replace({selectionPath,previousSelectionBytes:selectionBefore,nextSelectionBytes:jsonBytes(nextSelection),expectedPreviousSelectionSha256:state.predecessorSelectionSha256,
    expectedPreviousVersion:state.predecessorVersion,nextVersion:state.versionId,nextBaselinePath:baselinePath,nextAcceptancePath:acceptancePath,recoveryDir:outputDir,
    beforeReplace:async()=>{const checkPath=join(outputDir,`pre-selection-production-verification-${randomUUID()}.json`);
      const checked=await invokeAcceptanceVerifier(verify,{versionId:state.versionId,rollbackVersion:state.rollbackVersion,
        expectedSettings:finalBaseline.expected_settings,accountId:expected.accountId},checkPath,expected,finalBaseline.expected_settings,'pre-selection');
      preSelectionEvidence={path:checkPath,sha256:checked.verification.hash,verifiedAtUtc:checked.verification.value.verified_at_utc};},
    afterReplace:async()=>{const checkPath=join(outputDir,`post-selection-production-verification-${randomUUID()}.json`);
      const checked=await invokeAcceptanceVerifier(verify,{versionId:state.versionId,rollbackVersion:state.rollbackVersion,
        expectedSettings:finalBaseline.expected_settings,accountId:expected.accountId},checkPath,expected,finalBaseline.expected_settings,'post-selection');
      postSelectionEvidence={path:checkPath,sha256:checked.verification.hash,verifiedAtUtc:checked.verification.value.verified_at_utc};
      return {path:checkPath,sha256:checked.verification.hash};},
    },{fs:dependencies.fs,readSelection:dependencies.readSelection});
  await writeFile(join(outputDir,'limited-recovery-acceptance-result.json'),jsonBytes({schema:'pcm-limited-baseline-acceptance-result/v1',status:'OWNER_ACCEPTED_LIMITED_AND_SELECTED',
    worker:WORKER,versionId:state.versionId,deploymentId:state.deploymentId,manifestSha256:state.manifestSha256,baselineSha256,acceptanceSha256:sha(acceptanceBytes),
    evidenceIndexSha256:state.evidenceIndexSha256,limitationSha256:state.limitationSha256,predecessorSelectionSha256:state.predecessorSelectionSha256,
    selectedSelectionSha256:chosen.selectionSha256,verificationStages:{initial:{path:verificationPath,sha256:finalVerification.hash,verifiedAtUtc:finalVerification.value.verified_at_utc},preSelection:preSelectionEvidence,postSelection:postSelectionEvidence},
    behavioralVerification:'INCOMPLETE',deploymentAuthorization:'NOT GRANTED',uploadPerformed:false,promotionPerformed:false,approver:options.approver}),{flag:'wx'});
  return {status:'OWNER_ACCEPTED_LIMITED_AND_SELECTED',classification:'OWNER_ACCEPTED_LIMITED',worker:WORKER,versionId:state.versionId,deploymentId:state.deploymentId,
    baselineSha256,acceptanceSha256:sha(acceptanceBytes),selectionPath,metadataVerification:'PASS',payloadIntegrity:'PASS',behavioralVerification:'INCOMPLETE',deploymentAuthorization:'NOT GRANTED'};
}

async function recoverProductionBaselineSelectionUnprotected(options, dependencies = {}) {
  return recoverInterruptedSelection(options, dependencies);
}

async function interactivePhrase(prompt, dependencies = {}) {
  if (dependencies.promptPhrase) return dependencies.promptPhrase(prompt);
  if (!stdin.isTTY || !stdout.isTTY) fail('recovery acceptance requires a real interactive terminal; no noninteractive approval option exists');
  const rl = createInterface({ input: stdin, output: stdout });
  try { return await rl.question(`${prompt}\nType the exact recovery phrase: `); } finally { rl.close(); }
}

export async function runRecoveryCli(argv, dependencies = {}) {
  const [action, ...rest] = argv; const args = {};
  for (let i = 0; i < rest.length; i += 2) { const key = rest[i], value = rest[i + 1]; if (!key?.startsWith('--') || !value || value.startsWith('--') || Object.hasOwn(args, key)) fail('invalid, duplicate, or missing recovery argument'); args[key] = value; }
  if (action === 'prepare') {
    const required = ['--package','--manifest','--manifest-sha256','--manifest-count','--predecessor-package','--predecessor-manifest','--predecessor-manifest-sha256','--predecessor-manifest-count','--predecessor-version','--predecessor-deployment-id','--predecessor-verification','--upload-evidence','--prepromotion-evidence','--production-verification','--smoke-evidence','--tracking-evidence','--selection','--output-dir','--version-id','--deployment-id','--rollback-version'];
    if (required.some((key) => !args[key]) || Object.keys(args).some((key) => !required.includes(key) && key !== '--historical-gaps')) fail('recovery prepare arguments are incomplete or unsupported');
    return prepareProductionBaselineRecovery({ packagePath: args['--package'], manifestPath: args['--manifest'], manifestSha256: args['--manifest-sha256'], manifestFileCount: Number(args['--manifest-count']),
      predecessorPackagePath: args['--predecessor-package'], predecessorManifestPath: args['--predecessor-manifest'], predecessorManifestSha256: args['--predecessor-manifest-sha256'],
      predecessorManifestFileCount: Number(args['--predecessor-manifest-count']), predecessorVersion: args['--predecessor-version'], predecessorDeploymentId: args['--predecessor-deployment-id'],
      predecessorVerificationPath: args['--predecessor-verification'], uploadEvidencePath: args['--upload-evidence'], prepromotionEvidencePath: args['--prepromotion-evidence'],
      productionVerificationPath: args['--production-verification'], smokeEvidencePath: args['--smoke-evidence'], trackingEvidencePath: args['--tracking-evidence'], selectionPath: args['--selection'], outputDir: args['--output-dir'],
      versionId: args['--version-id'], deploymentId: args['--deployment-id'], rollbackVersion: args['--rollback-version'], unavailableHistoricalRecords: args['--historical-gaps']?.split('|') }, dependencies);
  }
  if (action === 'prepare-limited') {
    const required=['--package','--manifest','--manifest-sha256','--manifest-count','--predecessor-package','--predecessor-manifest','--predecessor-manifest-sha256','--predecessor-manifest-count',
      '--predecessor-version','--predecessor-deployment-id','--predecessor-verification','--upload-evidence','--prepromotion-evidence','--upload-authorization','--promotion-authorization',
      '--uploaded-version-verification','--release-plan','--release-state','--production-verification','--preview-evidence','--limitation-record','--source-root','--source-commit',
      '--selection','--output-dir','--version-id','--deployment-id','--rollback-version'];
    if(required.some(key=>!args[key])||Object.keys(args).some(key=>!required.includes(key)))fail('limited recovery prepare arguments are incomplete or unsupported');
    return prepareLimitedProductionBaselineRecovery({packagePath:args['--package'],manifestPath:args['--manifest'],manifestSha256:args['--manifest-sha256'],manifestFileCount:Number(args['--manifest-count']),
      predecessorPackagePath:args['--predecessor-package'],predecessorManifestPath:args['--predecessor-manifest'],predecessorManifestSha256:args['--predecessor-manifest-sha256'],
      predecessorManifestFileCount:Number(args['--predecessor-manifest-count']),predecessorVersion:args['--predecessor-version'],predecessorDeploymentId:args['--predecessor-deployment-id'],
      predecessorVerificationPath:args['--predecessor-verification'],uploadEvidencePath:args['--upload-evidence'],prepromotionEvidencePath:args['--prepromotion-evidence'],
      uploadAuthorizationPath:args['--upload-authorization'],promotionAuthorizationPath:args['--promotion-authorization'],uploadedVersionVerificationPath:args['--uploaded-version-verification'],
      releasePlanPath:args['--release-plan'],releaseStatePath:args['--release-state'],productionVerificationPath:args['--production-verification'],previewEvidencePath:args['--preview-evidence'],
      limitationRecordPath:args['--limitation-record'],sourceRoot:args['--source-root'],sourceCommit:args['--source-commit'],selectionPath:args['--selection'],outputDir:args['--output-dir'],
      versionId:args['--version-id'],deploymentId:args['--deployment-id'],rollbackVersion:args['--rollback-version']},dependencies);
  }
  if (action === 'accept') {
    const required = ['--draft-dir','--selection','--output-dir','--approver','--approved-at','--review-by'];
    if (required.some((key) => !args[key]) || Object.keys(args).some((key) => !required.includes(key))) fail('recovery accept arguments are incomplete or unsupported');
    return acceptRecoveredProductionBaseline({ draftDir: args['--draft-dir'], selectionPath: args['--selection'], outputDir: args['--output-dir'], approver: args['--approver'],
      approverRole: 'business-owner', approvedAt: args['--approved-at'], reviewBy: args['--review-by'] }, dependencies);
  }
  if(action==='accept-limited'){
    const required=['--draft-dir','--selection','--output-dir','--approver','--approved-at','--review-by'];
    if(required.some(key=>!args[key])||Object.keys(args).some(key=>!required.includes(key)))fail('limited recovery accept arguments are incomplete or unsupported');
    return acceptLimitedRecoveredProductionBaseline({draftDir:args['--draft-dir'],selectionPath:args['--selection'],outputDir:args['--output-dir'],
      approver:args['--approver'],approverRole:'business-owner',approvedAt:args['--approved-at'],reviewBy:args['--review-by']},dependencies);
  }
  if (action === 'recover-interrupted') {
    if (Object.keys(args).sort().join(',') !== '--recovery-dir,--selection') fail('recover-interrupted requires only --recovery-dir and --selection');
    return recoverProductionBaselineSelection({ recoveryDir: args['--recovery-dir'], selectionPath: args['--selection'] }, dependencies);
  }
  fail('recovery action must be prepare, accept, prepare-limited, accept-limited, or recover-interrupted');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runRecoveryCli(process.argv.slice(2)).then((result) => console.log(JSON.stringify(result, null, 2))).catch((error) => { console.error(`BLOCKED: ${error.message}`); process.exitCode = 1; });
}

function recoveryOperationIdentity(options) {
  return {draftDir:options.draftDir??null,recoveryDir:options.recoveryDir??null,outputDir:options.outputDir??null,
    approver:options.approver??null,approvedAt:options.approvedAt??null,reviewBy:options.reviewBy??null,
    approvalSha256:typeof options.approvalPhrase==='string'?sha(Buffer.from(options.approvalPhrase)):null};
}

// Authoritative entry points share the environment-wide operation boundary.
export async function acceptRecoveredProductionBaseline(options, dependencies = {}) {
  return protectOperation({ kind: 'BASELINE_RECOVER', selectionPath: options.selectionPath, identityEvidencePath:options.draftDir?join(options.draftDir,'recovery-state.json'):null, identity: recoveryOperationIdentity(options) }, () => acceptRecoveredProductionBaselineUnprotected(options, dependencies));
}
export async function acceptLimitedRecoveredProductionBaseline(options, dependencies = {}) {
  return protectOperation({ kind: 'BASELINE_RECOVER', selectionPath: options.selectionPath, identityEvidencePath:options.draftDir?join(options.draftDir,'recovery-state.json'):null, identity: recoveryOperationIdentity(options) }, () => acceptLimitedRecoveredProductionBaselineUnprotected(options, dependencies));
}
export async function recoverProductionBaselineSelection(options, dependencies = {}) {
  return protectOperation({ kind: 'BASELINE_RECOVER', selectionPath: options.selectionPath, identityEvidencePath:options.recoveryDir?join(options.recoveryDir,'selection-operation.json'):null, identity: {...recoveryOperationIdentity(options),recoveryDir:options.recoveryDir??null} }, () => recoverProductionBaselineSelectionUnprotected(options, dependencies));
}
