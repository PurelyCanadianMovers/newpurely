import { createHash } from 'node:crypto';
import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';

const BASELINE_SCHEMA = 'pcm-controlled-deployment-baseline/v1';
const RETAINED_SCHEMA = 'pcm-controlled-deployment-baseline/v2';
const RECOVERY_SCHEMA = 'pcm-controlled-production-recovery-baseline/v1';
const LIMITED_RECOVERY_SCHEMA = 'pcm-controlled-limited-production-recovery-baseline/v1';
export const GCVL_CTA_BEHAVIORAL_LIMITATION = 'gcvl-agent-estimate-cta-production-verification-incomplete';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX256 = /^[0-9a-f]{64}$/i;
const REQUIRED_FILES = ['site-copy/_redirects', 'worker/index.mjs', 'wrangler.toml'];

function fail(message) { throw new Error(message); }
function plainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null); }
function hash(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function fingerprint(record) { return record ? `${record.size}:${record.sha256}` : null; }

export function validateLimitedOriginalReleasePlan(plan, index, baseline, predecessorBaseline) {
  const { releasePlanSha256, ...unsignedPlan } = plan ?? {};
  const failLimited = message => fail(`limited recovered baseline original release plan ${message}`);
  if (plan?.schema !== 'pcm-guarded-release-plan/v1') failLimited('schema is invalid');
  if (releasePlanSha256 !== index?.releasePlanSha256) failLimited('declared digest differs from its evidence index');
  if (hash(Buffer.from(`${JSON.stringify(unsignedPlan, null, 2)}\n`)) !== releasePlanSha256) failLimited('canonical digest is invalid');
  if (plan.worker !== 'newpurely') failLimited('Worker does not match');
  if (plan.candidateManifestSha256 !== index?.manifestSha256) failLimited('candidate manifest does not match');
  if (plan.productionVersion !== baseline?.recovery?.predecessorSelection?.workerVersion) failLimited('production version does not match the accepted predecessor');
  if (plan.baselineSha256 !== baseline?.recovery?.predecessorSelection?.baselineSha256) failLimited('baseline digest does not match the accepted predecessor');
  const expectedHistoricalFallback = predecessorBaseline?.worker?.previous_rollback_version;
  if (!UUID.test(expectedHistoricalFallback ?? '') || plan.rollbackVersion !== expectedHistoricalFallback)
    failLimited('historical fallback does not match the accepted predecessor baseline');
  return true;
}

function validRelativePath(value, label) {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\\') || value.startsWith('/') || /^[a-z]:/i.test(value) || value.split('/').some((part) => !part || part === '.' || part === '..')) fail(`${label} must be a normalized relative POSIX path`);
  return value;
}

function rejectDuplicateJsonKeys(text, label) {
  let i = 0;
  const ws = () => { while (i < text.length && /\s/.test(text[i])) i++; };
  function readString() {
    const start = i++;
    while (i < text.length) {
      if (text[i] === '\\') { i += 2; continue; }
      if (text[i++] === '"') break;
    }
    if (text[i - 1] !== '"') fail(`${label} contains malformed JSON`);
    try { return JSON.parse(text.slice(start, i)); } catch { fail(`${label} contains malformed JSON`); }
  }
  function value() {
    ws();
    if (text[i] === '{') {
      i++; ws(); const keys = new Set();
      if (text[i] === '}') { i++; return; }
      while (i < text.length) {
        ws(); if (text[i] !== '"') fail(`${label} contains malformed JSON`);
        const key = readString(); if (keys.has(key)) fail(`${label} contains duplicate JSON keys`); keys.add(key);
        ws(); if (text[i++] !== ':') fail(`${label} contains malformed JSON`);
        value(); ws(); const c = text[i++]; if (c === '}') return; if (c !== ',') fail(`${label} contains malformed JSON`);
      }
      fail(`${label} contains malformed JSON`);
    }
    if (text[i] === '[') {
      i++; ws(); if (text[i] === ']') { i++; return; }
      while (i < text.length) { value(); ws(); const c = text[i++]; if (c === ']') return; if (c !== ',') fail(`${label} contains malformed JSON`); }
      fail(`${label} contains malformed JSON`);
    }
    if (text[i] === '"') { readString(); return; }
    const match = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i));
    if (!match) fail(`${label} contains malformed JSON`);
    i += match[0].length;
  }
  value(); ws(); if (i !== text.length) fail(`${label} contains trailing JSON data`);
}

async function readJson(path, label) {
  let bytes;
  try { bytes = await readFile(path); } catch { fail(`${label} is missing or unreadable`); }
  const text = bytes.toString('utf8');
  rejectDuplicateJsonKeys(text, label);
  try { return { bytes, value: JSON.parse(text) }; } catch { fail(`${label} is malformed JSON`); }
}

async function walkFiles(root) {
  const files = new Map();
  async function walk(folder, prefix = '') {
    let entries;
    try { entries = await readdir(folder, { withFileTypes: true }); } catch { fail(`baseline or candidate directory is unreadable: ${prefix || root}`); }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));
    for (const entry of entries) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      validRelativePath(path, 'package file path');
      const full = join(folder, entry.name);
      const st = await lstat(full);
      if (st.isSymbolicLink() || st.isReparsePoint?.()) fail(`package contains a link or reparse point: ${path}`);
      if (st.isDirectory()) await walk(full, path);
      else if (st.isFile()) {
        const folded = path.toLocaleLowerCase('en-US');
        if ([...files.keys()].some((existing) => existing.toLocaleLowerCase('en-US') === folded)) fail(`package has a case-ambiguous path: ${path}`);
        const bytes = await readFile(full);
        files.set(path, { size: bytes.length, sha256: hash(bytes) });
      } else fail(`package contains a special file: ${path}`);
    }
  }
  await walk(root);
  return files;
}

async function assertOutsideGitCheckout(root) {
  let cursor = resolve(root);
  while (true) {
    try { await lstat(join(cursor, '.git')); fail('owner-attested baseline package is inside a Git checkout'); } catch (error) {
      if (error instanceof Error && error.message.startsWith('owner-attested baseline package is inside')) throw error;
      if (error?.code !== 'ENOENT') fail('cannot establish that baseline package is outside Git');
    }
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
}

function checkedHashRecord(record, label) {
  if (!plainObject(record) || !Number.isSafeInteger(record.bytes) || record.bytes < 0 || typeof record.sha256 !== 'string' || !HEX256.test(record.sha256)) fail(`${label} has an invalid size or SHA-256`);
  return { size: record.bytes, sha256: record.sha256.toLowerCase() };
}

async function verifyHashedReference(path, expectedHash, label) {
  if (typeof path !== 'string' || !isAbsolute(path) || typeof expectedHash !== 'string' || !HEX256.test(expectedHash)) fail(`${label} reference is incomplete`);
  let bytes;
  try { bytes = await readFile(path); } catch { fail(`${label} is missing or unreadable`); }
  if (hash(bytes) !== expectedHash.toLowerCase()) fail(`${label} hash does not match the baseline record`);
  return bytes;
}

function checkAllowlist(doc) {
  if (!plainObject(doc) || doc.schema !== 'pcm-approved-changes/v1' || !Array.isArray(doc.changes)) fail('allowlist schema or changes list is invalid');
  const approvals = new Map();
  for (const item of doc.changes) {
    if (!plainObject(item) || typeof item.path !== 'string' || typeof item.reason !== 'string' || !item.reason.trim() || !Object.hasOwn(item, 'before') || !Object.hasOwn(item, 'after')) fail('each allowlist entry needs path, before, after, and a reason');
    if (Object.keys(item).some((key) => !['path', 'reason', 'before', 'after'].includes(key))) fail('allowlist entries may contain only path, reason, before, and after');
    validRelativePath(item.path, 'allowlist path');
    for (const side of ['before', 'after']) if (item[side] !== null && (typeof item[side] !== 'string' || !/^\d+:[0-9a-f]{64}$/i.test(item[side]))) fail(`allowlist ${side} fingerprint is invalid for ${item.path}`);
    const folded = item.path.toLocaleLowerCase('en-US');
    if (approvals.has(folded)) fail(`allowlist contains a duplicate or case-ambiguous path: ${item.path}`);
    approvals.set(folded, { ...item });
  }
  return approvals;
}

function categoryFor(path) {
  if (path === 'worker/index.mjs') return 'Worker source';
  if (path === 'wrangler.toml') return 'Worker configuration';
  if (path === 'site-copy/_redirects') return 'redirects';
  if (path.startsWith('site-copy/')) return 'asset';
  return 'unexpected file';
}

async function validateBaseline(baselinePath, expectedVersion) {
  if (!UUID.test(expectedVersion ?? '')) fail('expected Worker version must be a valid UUID');
  const { value: baseline } = await readJson(baselinePath, 'owner-attested baseline');
  if (!plainObject(baseline) || ![BASELINE_SCHEMA, RETAINED_SCHEMA, RECOVERY_SCHEMA, LIMITED_RECOVERY_SCHEMA].includes(baseline.schema)) fail('unsupported controlled baseline schema');
  const retained = baseline.schema === RETAINED_SCHEMA;
  const limited = baseline.schema === LIMITED_RECOVERY_SCHEMA;
  const recovered = baseline.schema === RECOVERY_SCHEMA || limited;
  if (limited ? baseline.record_status !== 'OWNER_ACCEPTED_LIMITED' : baseline.record_status?.startsWith('INCOMPLETE:') !== true) fail('baseline must preserve its explicit evidence status');
  if (baseline.worker?.name !== 'newpurely' || baseline.worker?.active_version !== expectedVersion) fail('baseline Worker or expected version does not match the requested production version');
  if (baseline.package?.linked_version_id !== expectedVersion) fail('baseline package is linked to a different version');
  if (!UUID.test(baseline.worker?.previous_rollback_version ?? '') || baseline.worker.previous_rollback_version === expectedVersion) fail('baseline rollback reference is missing or invalid');
  if (!retained && !recovered) {
  if (baseline.package?.association_classification?.startsWith('owner-attested') !== true) fail('baseline does not declare owner-attested linkage to the expected version');
  const owner = baseline.production_evidence?.owner_attested_deployment;
  if (owner?.classification !== 'owner-attested, not independently retained Wrangler output' || owner?.wrangler_reported_version_id !== expectedVersion || owner?.upload_exit_code !== 0) fail('owner-attested upload provenance is missing or inconsistent');
  if (baseline.evidence_classifications?.owner_attested_deployment?.status !== 'OWNER_ATTESTED' || baseline.evidence_classifications?.unverified?.status !== 'INCOMPLETE') fail('baseline evidence classifications are missing or inconsistent');
  }
  if (baseline.evidence_classifications?.unverified?.status !== 'INCOMPLETE') fail('local historical inventory must remain INCOMPLETE');
  const flagsIndependentlyVerified = baseline.evidence_classifications?.independently_verified?.compatibility_flags?.status === 'PASS';
  if (flagsIndependentlyVerified) {
    if (baseline.evidence_classifications.unverified.never_interpret_missing_flags_as_empty === true) fail('baseline cannot mark compatibility flags both verified and unverified');
  } else if (baseline.evidence_classifications.unverified.never_interpret_missing_flags_as_empty !== true) {
    fail('baseline must explicitly retain the historical omitted-flags limitation unless flags are independently verified');
  }
  if (typeof baseline.package?.root !== 'string' || !isAbsolute(baseline.package.root) || !Array.isArray(baseline.file_hashes) || !baseline.file_hashes.length) fail('baseline package path or file hash inventory is missing');

  const baselineRootStat = await lstat(resolve(baseline.package.root)).catch(() => null);
  if (!baselineRootStat?.isDirectory() || baselineRootStat.isSymbolicLink() || baselineRootStat.isReparsePoint?.()) fail('baseline package root must be an existing, ordinary directory');
  const baselineRoot = await realpath(resolve(baseline.package.root)).catch(() => fail('baseline package directory is missing or unreadable'));
  await assertOutsideGitCheckout(baselineRoot);
  const declared = new Map();
  for (const item of baseline.file_hashes) {
    validRelativePath(item?.path, 'baseline file path');
    const folded = item.path.toLocaleLowerCase('en-US');
    if (declared.has(folded)) fail(`baseline file inventory has duplicate or case-ambiguous path: ${item.path}`);
    declared.set(folded, { path: item.path, record: checkedHashRecord(item, `baseline file ${item.path}`) });
  }
  for (const required of REQUIRED_FILES) if (!declared.has(required.toLocaleLowerCase('en-US'))) fail(`baseline is missing required file record: ${required}`);

  const actualBaseline = await walkFiles(baselineRoot);
  if (actualBaseline.size !== declared.size) fail('baseline package file count does not match its recorded inventory');
  for (const [folded, item] of declared) {
    const actual = actualBaseline.get(item.path);
    if (!actual) fail(`baseline package file is missing: ${item.path}`);
    if (actual.size !== item.record.size || actual.sha256 !== item.record.sha256) fail(`baseline package hash or size mismatch: ${item.path}`);
    if (![...actualBaseline.keys()].some((path) => path === item.path && path.toLocaleLowerCase('en-US') === folded)) fail(`baseline package path casing is inconsistent: ${item.path}`);
  }

  const manifest = baseline.asset_manifest;
  if (!plainObject(manifest) || !Number.isSafeInteger(manifest.entry_count) || manifest.entry_count < 1 || !/PASS:/i.test(manifest.local_package_comparison ?? '')) fail('baseline local asset manifest record is incomplete');
  const manifestBytes = await verifyHashedReference(manifest.path, manifest.sha256, 'local asset manifest');
  const { value: assetMap } = await readJsonBytes(manifestBytes, 'local asset manifest');
  if (!plainObject(assetMap) || Object.keys(assetMap).length !== manifest.entry_count) fail('local asset manifest entry count is inconsistent');
  const assetRecords = new Map();
  for (const [rawPath, item] of Object.entries(assetMap)) {
    if (typeof rawPath !== 'string' || !rawPath.startsWith('/') || rawPath.includes('\\')) fail('local asset manifest has an invalid path');
    const path = `site-copy/${rawPath.replace(/^\/+/, '')}`;
    validRelativePath(path, 'local asset manifest path');
    const folded = path.toLocaleLowerCase('en-US');
    if (assetRecords.has(folded) || !Number.isSafeInteger(item?.size) || item.size < 0 || typeof item.sha256 !== 'string' || !HEX256.test(item.sha256)) fail(`local asset manifest entry is invalid: ${rawPath}`);
    assetRecords.set(folded, { path, record: { size: item.size, sha256: item.sha256.toLowerCase() } });
  }
  const recordedAssets = [...declared.values()].filter((x) => x.path.startsWith('site-copy/') && x.path !== 'site-copy/_redirects');
  if (recordedAssets.length !== manifest.entry_count || assetRecords.size !== recordedAssets.length) fail('baseline asset file inventory and manifest count disagree');
  for (const asset of recordedAssets) {
    const manifestAsset = assetRecords.get(asset.path.toLocaleLowerCase('en-US'));
    if (!manifestAsset || manifestAsset.path !== asset.path || manifestAsset.record.size !== asset.record.size || manifestAsset.record.sha256 !== asset.record.sha256) fail(`baseline asset record disagrees with local manifest: ${asset.path}`);
  }

  const behavioralLimitations=baseline.behavioralLimitations??[];
  if(!Array.isArray(behavioralLimitations)||behavioralLimitations.some(item=>!plainObject(item)||item.id!==GCVL_CTA_BEHAVIORAL_LIMITATION||item.status!=='INCOMPLETE')
    ||new Set(behavioralLimitations.map(item=>item.id)).size!==behavioralLimitations.length)fail('baseline behavioral limitation inventory is malformed or unsupported');
  const resolvedLimitations=baseline.resolvedBehavioralLimitations??[];
  if(!Array.isArray(resolvedLimitations)||resolvedLimitations.some(item=>!plainObject(item)||item.id!==GCVL_CTA_BEHAVIORAL_LIMITATION||item.status!=='RESOLVED'
    ||item.resolutionEvidence?.status!=='PASS'||item.resolutionEvidence?.versionId!==expectedVersion
    ||item.resolutionEvidence?.candidateManifestSha256!==baseline.production_evidence?.retained_release?.manifest?.sha256
    ||item.resolutionEvidence?.route!=='/great-canadian-vanlines-agent/'||item.resolutionEvidence?.destination!=='/contact/'
    ||item.resolutionEvidence?.method!=='GET'||item.resolutionEvidence?.responseStatus!==200)
    ||new Set(resolvedLimitations.map(item=>item.id)).size!==resolvedLimitations.length)fail('baseline behavioral resolution inventory is malformed or misbound');
  if(behavioralLimitations.some(item=>resolvedLimitations.some(resolved=>resolved.id===item.id)))fail('a behavioral limitation cannot be both unresolved and retired');
  for(const item of resolvedLimitations){
    const smokeRef=item.resolutionEvidence.smokeEvidence,browserRef=item.resolutionEvidence.browserEvidence;
    const smokeBytes=await verifyHashedReference(smokeRef?.path,smokeRef?.sha256,'retired behavioral limitation smoke evidence');
    const browserBytes=await verifyHashedReference(browserRef?.path,browserRef?.sha256,'retired behavioral limitation browser evidence');
    const smoke=(await readJsonBytes(smokeBytes,'retired behavioral limitation smoke evidence')).value;
    const browser=(await readJsonBytes(browserBytes,'retired behavioral limitation browser evidence')).value;
    const cta=browser.tests?.filter(test=>test.name==='estimate-cta-navigation'&&test.route==='/great-canadian-vanlines-agent/')??[];
    if(smoke.schema!=='pcm-release-smoke/v1'||smoke.phase!=='production'||smoke.versionId!==expectedVersion
      ||smoke.candidateManifestSha256!==item.resolutionEvidence.candidateManifestSha256||smoke.checks?.some(check=>check.status!=='PASS')
      ||browser.kind!=='browser'||browser.status!=='PASS'||browser.versionId!==expectedVersion
      ||browser.candidateManifestSha256!==item.resolutionEvidence.candidateManifestSha256||cta.length!==1||cta[0].status!=='PASS'
      ||cta[0].navigationSucceeded!==true||cta[0].requestMethod!=='GET'||cta[0].responseStatus!==200
      ||cta[0].estimateSubmitted!==false||cta[0].customerDataTransmitted!==false
      ||!Array.isArray(browser.evidenceFiles)||!browser.evidenceFiles.length)fail('behavioral limitation retirement lacks successful exact-version route evidence');
    for(const proof of browser.evidenceFiles)await verifyHashedReference(proof?.path,proof?.sha256,'behavioral limitation retirement browser attachment');
  }

  if (limited) return validateLimitedRecoveredEvidence(baseline, expectedVersion, { baselineRoot, declared, assetCount: manifest.entry_count });
  if (recovered) return validateRecoveredEvidence(baseline, expectedVersion, { baselineRoot, declared, assetCount: manifest.entry_count });
  if (retained) return validateRetainedEvidence(baseline, expectedVersion, { baselineRoot, declared, assetCount: manifest.entry_count });

  const step15 = baseline.production_evidence?.step15;
  if (!step15 || step15.result !== 'BLOCKED' || step15.cloudflare_confirmed?.version_id !== expectedVersion || step15.cloudflare_confirmed?.traffic_allocation_percent !== 100) fail('baseline Step 15 production evidence is missing or inconsistent');
  const step15Record = baseline.retained_deployment_records?.find((entry) => entry.path === step15.path);
  if (!step15Record || step15Record.sha256 !== step15.sha256) fail('baseline Step 15 evidence reference is inconsistent');
  const step15Bytes = await verifyHashedReference(step15.path, step15.sha256, 'Step 15 Cloudflare verification evidence');
  const { value: step15Doc } = await readJsonBytes(step15Bytes, 'Step 15 Cloudflare verification evidence');
  if (step15Doc.observed_version_id !== expectedVersion || step15Doc.worker !== 'newpurely') fail('Step 15 evidence does not identify the expected Worker version');
  const traffic = step15Doc.observed_production_allocations;
  if (!Array.isArray(traffic) || traffic.length !== 1 || traffic[0]?.version_id?.value !== expectedVersion || traffic[0]?.percentage?.value !== 100) fail('Step 15 traffic evidence is inconsistent');
  if (step15Doc.checks?.find((check) => check.name === 'compatibility flags')?.status !== 'BLOCKED') fail('Step 15 compatibility-flags limitation is not preserved');
  if (typeof step15Doc.provenance !== 'string' || !step15Doc.provenance.includes('Cloudflare v4 API GET') || !Array.isArray(step15Doc.api_evidence)) fail('Step 15 Cloudflare API provenance is missing');
  const versionApi = step15Doc.api_evidence.find((item) => typeof item.endpoint === 'string' && item.endpoint.includes(`/workers/scripts/newpurely/versions/${expectedVersion}`));
  const deploymentApi = step15Doc.api_evidence.find((item) => typeof item.endpoint === 'string' && item.endpoint.includes('/workers/scripts/newpurely/deployments'));
  if (![versionApi, deploymentApi].every((item) => item?.endpoint?.startsWith('https://api.cloudflare.com/client/v4/accounts/') && item.http_status === 200 && item.success === true)) fail('Step 15 API evidence does not contain successful version and deployment GET responses');
  const versionResult = versionApi.result;
  const expectedSettings = baseline.expected_settings;
  if (versionResult?.id?.value !== expectedVersion || versionResult?.compatibility_date?.value !== expectedSettings?.compatibility_date) fail('Step 15 version identity or compatibility date disagrees with the baseline settings');
  const expectedEtag = step15.cloudflare_confirmed?.version_script_etag;
  if (!HEX256.test(expectedEtag ?? '') || versionResult?.script_etag?.value !== expectedEtag) fail('Step 15 script fingerprint is missing or inconsistent');
  const expectedBindings = [expectedSettings?.asset_binding, ...(expectedSettings?.secret_binding_names_types ?? [])].sort();
  const actualBindings = Array.isArray(versionResult?.bindings) ? versionResult.bindings.map((item) => `${item?.name?.value}:${item?.type?.value}`).sort() : [];
  if (!expectedBindings.length || actualBindings.length !== expectedBindings.length || actualBindings.some((item, index) => item !== expectedBindings[index])) fail('Step 15 binding metadata disagrees with the baseline settings');
  for (const entry of baseline.retained_deployment_records) await verifyHashedReference(entry.path, entry.sha256, 'retained deployment evidence');
  if (baseline.related_v950_source_hash) await verifyHashedReference(baseline.related_v950_source_hash.path, baseline.related_v950_source_hash.sha256, 'retained v950 source reference');

  const localWorker = declared.get('worker/index.mjs'.toLocaleLowerCase('en-US'))?.record.sha256;
  if (localWorker !== baseline.evidence_classifications?.locally_verified?.corrected_worker_sha256 || baseline.evidence_classifications.locally_verified.matches_expected_hash !== true) fail('owner-attested corrected Worker hash is inconsistent with the local package inventory');
  const step19 = baseline.production_evidence?.step19;
  if (step19?.requested_version !== expectedVersion || step19?.response_version_match !== true || step19?.compatibility_flags_presence !== 'missing') fail('Step 19 exact-version evidence or flags limitation is inconsistent');

  return { baseline, baselineRoot, declared, assetCount: manifest.entry_count, step15Doc, step15VersionResult: versionResult, expectedSettings };
}

async function readJsonBytes(bytes, label) {
  const text = bytes.toString('utf8');
  rejectDuplicateJsonKeys(text, label);
  try { return { value: JSON.parse(text) }; } catch { fail(`${label} is malformed JSON`); }
}

function parseAllowlistText(text) {
  rejectDuplicateJsonKeys(text, 'allowlist');
  let value;
  try { value = JSON.parse(text); } catch { fail('allowlist is malformed JSON'); }
  return checkAllowlist(value);
}

export async function compareOwnerAttestedBaseline({ candidatePath, baselinePath, allowlistPath, workerVersion }) {
  const { baseline, baselineRoot, declared, assetCount } = await validateBaseline(baselinePath, workerVersion);
  let allowlistText;
  try { allowlistText = await readFile(allowlistPath, 'utf8'); } catch { fail('allowlist is missing or unreadable'); }
  const approvals = parseAllowlistText(allowlistText);
  const candidateRoot = resolve(candidatePath);
  const candidateFiles = await walkFiles(candidateRoot);

  const allPaths = new Set([...declared.values()].map((item) => item.path));
  for (const path of candidateFiles.keys()) allPaths.add(path);
  const differences = [];
  const usedApprovals = new Set();
  for (const path of [...allPaths].sort((a, b) => a.localeCompare(b, 'en'))) {
    const baselineEntry = declared.get(path.toLocaleLowerCase('en-US'));
    const beforeRecord = baselineEntry?.record ?? null;
    const afterRecord = candidateFiles.get(path) ?? null;
    const before = fingerprint(beforeRecord); const after = fingerprint(afterRecord);
    if (before === after) continue;
    const category = categoryFor(path);
    const eligible = category !== 'unexpected file' && !((REQUIRED_FILES.includes(path)) && afterRecord === null);
    const key = path.toLocaleLowerCase('en-US');
    const approval = approvals.get(key);
    const exact = eligible && approval && approval.path === path && approval.before === before && approval.after === after;
    if (exact) usedApprovals.add(key);
    differences.push({ path, category, before, after, approved: Boolean(exact), allowlistEligible: eligible, reason: exact ? approval.reason : null });
  }
  const staleApprovals = [...approvals.values()].filter((item) => !usedApprovals.has(item.path.toLocaleLowerCase('en-US'))).map((item) => item.path);
  const unexpected = differences.filter((item) => !item.approved);
  const result = differences.every((item) => item.approved) && staleApprovals.length === 0 ? 'PASS' : 'MISMATCH';
  return {
    result,
    evaluated: true,
    detail: result === 'PASS' ? `All ${differences.length} observed differences match the exact allowlist.` : 'One or more changes are unapproved, structurally unexpected, or the allowlist contains stale entries.',
    differences,
    unexpected,
    staleAllowlistPaths: staleApprovals,
    approvedChanges: differences.filter((item) => item.approved).map(({ path, category, before, after, reason }) => ({ path, category, before, after, reason })),
    baseline: { classification: baseline.schema === LIMITED_RECOVERY_SCHEMA ? 'OWNER_ACCEPTED_LIMITED' : baseline.schema === RECOVERY_SCHEMA ? 'RECOVERED-PRODUCTION' : 'OWNER-ATTESTED', recovered: baseline.schema === RECOVERY_SCHEMA || baseline.schema === LIMITED_RECOVERY_SCHEMA, workerVersion, packageRoot: baselineRoot, filesVerified: declared.size, assetsVerifiedAgainstLocalManifest: assetCount, ...(baseline.behavioralLimitations?.length ? { limitations: baseline.behavioralLimitations } : {}) },
  };
}

export async function inspectOwnerBaseline({ baselinePath, workerVersion }) {
  const result = await validateBaseline(baselinePath, workerVersion);
  const limited=result.baseline.schema===LIMITED_RECOVERY_SCHEMA;
  const recovered=result.baseline.schema===RECOVERY_SCHEMA||limited;
  return { classification: limited?'OWNER_ACCEPTED_LIMITED':recovered?'RECOVERED-PRODUCTION':'OWNER-ATTESTED', recovered, limited,
    limitations: result.baseline.behavioralLimitations ?? [], workerVersion, packageRoot: result.baselineRoot, filesVerified: result.declared.size,
    assetsVerifiedAgainstLocalManifest: result.assetCount, step15VersionResult: result.step15VersionResult, expectedSettings: result.expectedSettings,
    rollbackVersion: result.baseline.worker.previous_rollback_version, retained: result.baseline.schema === RETAINED_SCHEMA||recovered };
}

// Version-neutral retained evidence. These are local, hash-bound records, never
// a native Cloudflare asset inventory or a replacement for owner acceptance.
async function validateRetainedEvidence(baseline, version, common) {
  const load = async (ref, label) => {
    const bytes = await verifyHashedReference(ref?.path, ref?.sha256, label);
    return (await readJsonBytes(bytes, label)).value;
  };
  const observed = await load(baseline.production_evidence?.verification, 'production verification');
  const expected = baseline.expected_settings;
  const configText = await readFile(join(common.baselineRoot, 'wrangler.toml'), 'utf8');
  const rootText = configText.split(/^\s*\[/m)[0];
  const stringSetting = (text, key) => {
    const matches = [...text.matchAll(new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']+)["']\\s*$`, 'gm'))];
    return matches.length === 1 ? matches[0][1] : null;
  };
  const assetText = /^\[assets\]\s*\r?\n([\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(configText)?.[1];
  if (stringSetting(rootText, 'name') !== 'newpurely' || !['./worker/index.mjs', 'worker/index.mjs'].includes(stringSetting(rootText, 'main'))
    || stringSetting(rootText, 'compatibility_date') !== expected?.compatibility_date || !assetText
    || !['./site-copy','site-copy'].includes(stringSetting(assetText, 'directory')) || stringSetting(assetText, 'binding') !== 'ASSETS') fail('local Wrangler configuration does not match baseline expectations');
  for (const [key, value] of Object.entries(expected.assets_config ?? {})) {
    if (typeof value === 'boolean') {
      const found = [...assetText.matchAll(new RegExp(`^\\s*${key}\\s*=\\s*(true|false)\\s*$`, 'gm'))];
      if (found.length !== 1 || (found[0][1] === 'true') !== value) fail(`local asset setting mismatch: ${key}`);
    } else if (stringSetting(assetText, key) !== value) fail(`local asset setting mismatch: ${key}`);
  }
  const flagLines = [...rootText.matchAll(/^\s*compatibility_flags\s*=\s*(\[[^\r\n]*\])\s*$/gm)];
  let localFlags;
  try { localFlags = flagLines.length === 1 ? JSON.parse(flagLines[0][1]) : null; } catch { fail('unsupported local compatibility flags syntax'); }
  if (!Array.isArray(localFlags) || !Array.isArray(expected?.compatibility_flags) || JSON.stringify([...localFlags].sort()) !== JSON.stringify([...expected.compatibility_flags].sort())) fail('local compatibility flags differ from intended baseline');
  const localBindings = ['ASSETS:assets', ...[...configText.matchAll(/^\[\[secrets_store_secrets\]\]\s*\r?\n([\s\S]*?)(?=^\[|$(?![\s\S]))/gm)].map((m) => `${stringSetting(m[1], 'binding')}:secrets_store_secret`)].sort();
  if (JSON.stringify(localBindings) !== JSON.stringify([expected.asset_binding, ...(expected.secret_binding_names_types ?? [])].sort())) fail('local binding configuration mismatch');
  const api = observed.api_evidence?.find((e) => e.endpoint?.endsWith(`/workers/scripts/newpurely/versions/${version}`));
  const deployment = observed.api_evidence?.find((e) => e.endpoint?.includes('/workers/scripts/newpurely/deployments'));
  if (observed.worker !== 'newpurely' || observed.observed_version_id !== version || observed.expected_version_id !== version
    || !['BLOCKED', 'PASS'].includes(observed.result) || !Number.isFinite(Date.parse(observed.verified_at_utc))
    || !observed.provenance?.includes('Cloudflare v4 API GET')
    || ![api, deployment].every((e) => e?.endpoint?.startsWith('https://api.cloudflare.com/client/v4/accounts/') && e.http_status === 200 && e.success === true)) fail('retained production verification is incomplete or inconsistent');
  const allocations = observed.observed_production_allocations;
  if (!Array.isArray(allocations) || allocations.length !== 1 || allocations[0]?.version_id?.value !== version || allocations[0]?.percentage?.value !== 100) fail('retained production allocation is inconsistent');
  const deploymentList = deployment.result?.deployments?.value;
  const deploymentId = deploymentList?.[0]?.id?.value;
  const deploymentVersions = deploymentList?.[0]?.versions?.value;
  if (!UUID.test(deploymentId ?? '') || !Array.isArray(deploymentVersions) || deploymentVersions.length !== 1
    || deploymentVersions[0]?.version_id?.value !== version || deploymentVersions[0]?.percentage?.value !== 100) fail('retained production deployment identity or traffic allocation is inconsistent');
  const checks = Array.isArray(observed.checks) ? observed.checks : [];
  const required = ['active version and traffic', 'version identity', 'compatibility date', 'binding names and types', 'version source fingerprint', 'versioned configuration scope'];
  if (required.some((n) => checks.filter((c) => c?.name === n && c.status === 'PASS').length !== 1)
    || checks.some((c) => c.status === 'MISMATCH' || (c.status === 'BLOCKED' && c.name !== 'compatibility flags'))) fail('retained production checks did not pass');
  const result = api.result;
  const bindings = [expected?.asset_binding, ...(expected?.secret_binding_names_types ?? [])].sort();
  const actual = result?.bindings?.map((b) => `${b.name?.value}:${b.type?.value}`).sort();
  if (result?.id?.value !== version || result?.compatibility_date?.value !== expected?.compatibility_date
    || !HEX256.test(expected?.script_etag ?? '') || result?.script_etag?.value !== expected.script_etag
    || !actual || JSON.stringify(bindings) !== JSON.stringify(actual)) fail('retained configuration or Worker fingerprint is inconsistent');
  if (!Array.isArray(expected.compatibility_flags) || expected.compatibility_flags.some((f) => typeof f !== 'string' || !f)) fail('expected flags are malformed');
  const flags = result.compatibility_flags;
  const flagsChecks = checks.filter((c) => c?.name === 'compatibility flags');
  if (observed.result === 'PASS') {
    if (flagsChecks.length !== 1 || flagsChecks[0].status !== 'PASS'
      || !compatibilityFlagsMatchEvidence(observed, expected.compatibility_flags)
      || baseline.evidence_classifications?.independently_verified?.compatibility_flags?.status !== 'PASS') fail('retained PASS evidence does not independently verify compatibility flags');
  } else if (observed.result === 'BLOCKED') {
    if (baseline.evidence_classifications?.unverified?.never_interpret_missing_flags_as_empty !== true
      || baseline.evidence_classifications?.independently_verified?.compatibility_flags
      || expected.compatibility_flags.length !== 0 || flagsChecks.length !== 1 || flagsChecks[0].status !== 'BLOCKED'
      || flags?.presence !== 'missing' || flags.type !== 'missing' || flags.path !== 'resources.script_runtime.compatibility_flags'
      || flags.omitted_interpreted_as_empty === true) fail('retained BLOCKED flags evidence is not the supported historical omitted-field limitation');
  } else fail('retained verifier result is unsupported');

  const config = await load(baseline.production_evidence?.configuration, 'configuration and rollback evidence');
  const current = config.versions?.find((v) => v.id === version);
  const rollback = config.versions?.find((v) => v.id === baseline.worker.previous_rollback_version);
  if (!current || current.http_status !== 200 || current.script_etag !== expected.script_etag
    || !rollback || rollback.http_status !== 200 || rollback.requested_id !== rollback.id) fail('retained configuration/rollback reference is inconsistent');
  for (const [key, value] of Object.entries(expected.assets_config ?? {})) {
    if (current.assets?.[key === 'run_worker_first' ? 'raw_run_worker_first' : key] !== value) fail(`retained asset setting mismatch: ${key}`);
  }
  const redirects = await load(baseline.production_evidence?.redirects, 'redirect evidence');
  const redirectHash = common.declared.get('site-copy/_redirects').record.sha256;
  if (redirects.version !== version || redirects.http_status !== 200 || redirects.exact_match !== true
    || redirects.api_sha256 !== redirectHash || redirects.local_sha256 !== redirectHash) fail('retained redirect evidence is inconsistent');
  if (!expected.assets_config || !['html_handling','not_found_handling','run_worker_first','base_path'].every((k) => Object.hasOwn(expected.assets_config, k))) fail('asset configuration is incomplete');

  const release = baseline.production_evidence?.retained_release;
  const manifest = await load(release?.manifest, 'retained candidate manifest');
  if (manifest.schema !== 'pcm-release-candidate-manifest/v1' || !Array.isArray(manifest.files)
    || manifest.files.length !== common.declared.size) fail('retained release inventory is incomplete');
  const seen = new Set();
  for (const file of manifest.files) {
    if (seen.has(file.path)) fail('duplicate release manifest path'); seen.add(file.path);
    const recorded = common.declared.get(file.path?.toLowerCase());
    if (!recorded || recorded.path !== file.path || recorded.record.size !== file.bytes || recorded.record.sha256 !== file.sha256) fail('release manifest and package hashes disagree');
  }
  const upload = await load(release?.upload_output, 'retained upload output');
  const promotion = await load(release?.promotion_output, 'retained promotion output');
  if (upload.exitCode !== 0 || promotion.exitCode !== 0
    || !upload.stdout?.includes(`Worker Version ID: ${version}`)
    || !promotion.stdout?.includes(`Deployed newpurely version ${version} at 100%`)) fail('retained upload/promotion output does not identify this release');
  const linkage = await load(release?.linkage, 'sanitized release linkage');
  if (linkage.worker !== 'newpurely' || linkage.version !== version || linkage.previous_version !== baseline.worker.previous_rollback_version
    || linkage.candidate_manifest_sha256 !== release.manifest.sha256 || linkage.approval_hash_bindings_verified !== true
    || linkage.classification !== 'LOCAL_RETAINED_RELEASE_METADATA_NOT_AUTHORIZATION') fail('retained release linkage or rollback mismatch');
  const paths = [...upload.stdout.matchAll(/^\+ (\/[^\r\n]+)/gm)].map((m) => m[1]).sort();
  if (!Array.isArray(linkage.uploaded_paths) || JSON.stringify(paths) !== JSON.stringify([...linkage.uploaded_paths].sort())) fail('retained uploaded paths disagree');
  for (const ref of baseline.retained_deployment_records ?? []) await verifyHashedReference(ref.path, ref.sha256, 'retained evidence');
  if (expected.worker_source_sha256 !== common.declared.get('worker/index.mjs').record.sha256) fail('retained Worker source hash mismatch');
  return { baseline, ...common, step15VersionResult: result, expectedSettings: expected };
}

async function validateRecoveredEvidence(baseline, version, common) {
  const failRecovery = message => fail(`recovered baseline ${message}`);
  const recovery=baseline.recovery,expected=baseline.expected_settings;
  if (baseline.record_status?.startsWith('INCOMPLETE:')!==true || baseline.lifecycle!=='NO_DEPLOY_PRODUCTION_BASELINE_RECOVERY'
    || baseline.deployment_authorization!=='NOT GRANTED' || recovery?.operation!=='NO_DEPLOY_PRODUCTION_BASELINE_RECOVERY'
    || recovery.evidenceClass!=='NEW_RECOVERY_EVIDENCE' || recovery.status!=='RECOVERED_PRODUCTION_BASELINE_ACCEPTED'
    || recovery.deploymentAuthorization!=='NOT GRANTED' || recovery.uploadPerformed!==false || recovery.promotionPerformed!==false
    || recovery.rollbackPerformed!==false || recovery.trackingExclusionVerified!==true
    || baseline.evidence_classifications?.unverified?.status!=='INCOMPLETE'
    || baseline.evidence_classifications?.independently_verified?.compatibility_flags?.status!=='PASS'
    || baseline.package?.association_classification!=='VERIFIED_PREDECESSOR_MANIFEST_PLUS_EXACT_VERSION_CLOUDFLARE_READS_AND_CHANGED_PRODUCTION_PAYLOAD_BYTES'
    || baseline.worker?.active_traffic_percent!==100 || !UUID.test(baseline.worker?.production_deployment_id??'')) failRecovery('classification or no-deploy invariants are missing or altered');
  if (baseline.production_evidence?.owner_attested_deployment || Object.keys(baseline.production_evidence?.retained_release??{}).some(key=>key!=='manifest')) failRecovery('fabricates normal guarded deployment history');
  if (!Array.isArray(recovery.unavailableHistoricalRecords)||!recovery.unavailableHistoricalRecords.length
    || new Set(recovery.unavailableHistoricalRecords).size!==recovery.unavailableHistoricalRecords.length
    || recovery.unavailableHistoricalRecords.some(item=>typeof item!=='string'||!item.trim())) failRecovery('does not explicitly list unavailable historical records');
  if (!Array.isArray(expected.compatibility_flags)||!HEX256.test(expected.script_etag??'')||!plainObject(expected.assets_config)||!HEX256.test(expected.redirects_sha256??'')) failRecovery('has malformed expected Worker settings');
  if (recovery.predecessorSelection?.workerVersion!==baseline.recovery.predecessorSelection.workerVersion
    || !UUID.test(recovery.predecessorSelection?.workerVersion??'') || !HEX256.test(recovery.predecessorSelection?.sha256??'')
    || !isAbsolute(recovery.predecessorSelection?.path??'') || recovery.rollbackVersionVerified!==baseline.worker.previous_rollback_version) failRecovery('predecessor selection or rollback binding is invalid');

  const manifestRef=baseline.production_evidence?.retained_release?.manifest;
  if (!isAbsolute(manifestRef?.path??'')||!HEX256.test(manifestRef?.sha256??'')) failRecovery('candidate manifest reference is malformed');
  const manifestBytes=await verifyHashedReference(manifestRef.path,manifestRef.sha256,'recovery candidate manifest');
  const {value:manifest}=await readJsonBytes(manifestBytes,'recovery candidate manifest');
  if(manifest.schema!=='pcm-release-candidate-manifest/v1'||!Array.isArray(manifest.files)||manifest.files.length!==baseline.file_hashes.length)failRecovery('candidate manifest is incomplete');
  const manifestFiles=new Map(manifest.files.map(item=>[item.path?.toLowerCase(),item]));
  if(manifestFiles.size!==common.declared.size)failRecovery('candidate manifest has duplicate or missing paths');
  for(const [folded,item] of common.declared){const entry=manifestFiles.get(folded);if(!entry||entry.path!==item.path||entry.bytes!==item.record.size||entry.sha256?.toLowerCase()!==item.record.sha256)failRecovery(`candidate manifest differs from the recovered payload: ${item.path}`);}

  const indexPath=resolve(recovery.evidenceIndexPath);const indexStat=await lstat(indexPath).catch(()=>null);
  if(!indexStat?.isFile()||indexStat.isSymbolicLink()||indexStat.isReparsePoint?.())failRecovery('evidence index is missing or linked');
  const indexBytes=await readFile(indexPath);if(hash(indexBytes)!==recovery.evidenceIndexSha256)failRecovery('evidence index hash mismatch');
  const {value:index}=await readJsonBytes(indexBytes,'recovery evidence index');
  if(index.schema!=='pcm-production-baseline-recovery-evidence-index/v1'||index.evidenceClass!=='NEW_RECOVERY_EVIDENCE'
    ||index.worker!=='newpurely'||index.versionId!==version||index.deploymentId!==baseline.worker.production_deployment_id
    ||index.manifestSha256!==manifestRef.sha256||index.createdAtUtc!==recovery.recoveryStartedAtUtc
    ||index.predecessorSelection?.sha256!==recovery.predecessorSelection.sha256||index.predecessorSelection?.workerVersion!==recovery.predecessorSelection.workerVersion
    ||JSON.stringify(index.unavailableHistoricalRecords)!==JSON.stringify(recovery.unavailableHistoricalRecords))failRecovery('evidence index identity or recovery-history binding mismatch');
  const evidenceKeys=['productionVerification','uploadVersionRecord','prePromotionPackageLink','predecessorProductionLink','predecessorManifest','productionSmoke','trackingExclusion'];
  if(!plainObject(index.evidence)||Object.keys(index.evidence).sort().join('|')!==[...evidenceKeys].sort().join('|'))failRecovery('required evidence index entries are missing or unexpected');
  const indexRoot=dirname(indexPath);
  async function readIndexRef(ref,label,parseJson=true){
    if(!plainObject(ref)||!Number.isSafeInteger(ref.bytes)||ref.bytes<0||!HEX256.test(ref.sha256??''))failRecovery(`${label} reference is malformed`);
    validRelativePath(ref.path,`${label} path`);let cursor=indexRoot;
    for(const part of ref.path.split('/')){cursor=join(cursor,part);const st=await lstat(cursor).catch(()=>null);if(!st||st.isSymbolicLink()||st.isReparsePoint?.())failRecovery(`${label} is missing or traverses a link`);}
    if(!cursor.startsWith(`${indexRoot}${sep}`))failRecovery(`${label} path escapes the accepted evidence directory`);
    const bytes=await readFile(cursor);if(bytes.length!==ref.bytes||hash(bytes)!==ref.sha256.toLowerCase())failRecovery(`${label} hash mismatch`);
    return {bytes,value:parseJson?(await readJsonBytes(bytes,label)).value:null,path:cursor};
  }
  const source={};for(const key of evidenceKeys)source[key]=await readIndexRef(index.evidence[key],key);
  if(!Array.isArray(index.auxiliaryEvidenceFiles)||index.auxiliaryEvidenceFiles.length<2)failRecovery('hash-bound smoke/tracking supporting files are missing');
  const auxBySource=new Map();
  for(const row of index.auxiliaryEvidenceFiles){
    if(!plainObject(row)||typeof row.sourcePath!=='string'||!isAbsolute(row.sourcePath)||!HEX256.test(row.sha256??'')||!Number.isSafeInteger(row.bytes)||row.bytes<0)failRecovery('supporting evidence file reference is malformed');
    await readIndexRef({path:row.path,sha256:row.sha256,bytes:row.bytes},'supporting evidence',false);
    if(auxBySource.has(row.sourcePath)&&auxBySource.get(row.sourcePath)!==row.sha256.toLowerCase())failRecovery('conflicting supporting evidence hashes use the same source path');auxBySource.set(row.sourcePath,row.sha256.toLowerCase());
  }
  const smoke=source.productionSmoke.value,tracking=source.trackingExclusion.value;
  const boundEvidence=(doc,schema)=>doc?.schema===schema&&doc.evidenceClass==='NEW_RECOVERY_EVIDENCE'&&doc.status==='PASS'
    &&doc.versionId===version&&doc.deploymentId===baseline.worker.production_deployment_id&&doc.manifestSha256===manifestRef.sha256
    &&doc.manifestFileCount===manifest.files.length&&Number.isFinite(Date.parse(doc.collectedAtUtc));
  if(!boundEvidence(smoke,'pcm-production-recovery-smoke/v1')||!Array.isArray(smoke.checks)
    ||['http','canonical-robots','sitemap','browser-console','functional-smoke'].some(name=>smoke.checks.filter(c=>c.name===name&&c.status==='PASS').length!==1)
    ||smoke.checks.some(c=>c.status!=='PASS')||!Array.isArray(smoke.routes)||!smoke.routes.length
    ||smoke.routes.some(row=>row.status!=='PASS'||row.httpStatus!==200||row.canonical!==row.url||row.robots!=='index,follow'||!/^https:\/\/purelycanadianmovers\.com\//.test(row.url??''))
    ||['browser','version','platform'].some(key=>typeof smoke.browserEnvironment?.[key]!=='string'||!smoke.browserEnvironment[key].trim())
    ||smoke.productionMutationAttempted!==false||smoke.submissionAttempted!==false||smoke.trackingRequests!==0||smoke.trackingStorageWrites!==0)failRecovery('production smoke evidence is incomplete or unsafe');
  if(!boundEvidence(tracking,'pcm-tracking-exclusion-recovery/v1')||!['CLOUDFLARE_DASHBOARD','CLOUDFLARE_API'].includes(tracking.collectionMethod)
    ||tracking.configurationChanged!==false||tracking.rule?.id!=='1b65efc58e19483288c285a13851a027'||tracking.rule.status!=='ACTIVE'
    ||tracking.rule.disableRum!==true||tracking.rule.disableZaraz!==true||tracking.rule.hostname!=='purelycanadianmovers.com')failRecovery('tracking exclusion evidence does not verify the production safeguard');
  for(const doc of [smoke,tracking]){
    if(!Array.isArray(doc.evidenceFiles)||!doc.evidenceFiles.length)failRecovery('smoke/tracking evidence has no supporting proof files');
    for(const ref of doc.evidenceFiles)if(!auxBySource.has(ref.path)||auxBySource.get(ref.path)!==ref.sha256?.toLowerCase())failRecovery('smoke/tracking supporting-file hash is not retained in the evidence index');
  }

  const payload=index.payloadLinkage;
  if(payload?.method!=='VERIFIED_PREDECESSOR_MANIFEST_PLUS_EXACT_VERSION_CLOUDFLARE_READS_AND_CHANGED_PRODUCTION_PAYLOAD_BYTES'
    ||payload.predecessorVersion!==baseline.worker.previous_rollback_version||payload.predecessorManifestEvidenceSha256!==index.evidence.predecessorManifest.sha256
    ||payload.predecessorProductionVerificationSha256!==index.evidence.predecessorProductionLink.sha256
    ||payload.uploadVersionRecordSha256!==index.evidence.uploadVersionRecord.sha256||payload.prePromotionPackageLinkSha256!==index.evidence.prePromotionPackageLink.sha256
    ||payload.manifestEntryCount!==manifest.files.length||payload.workerSourceChanged!==false||payload.redirectsSha256MatchedByExactVersionApi!==true
    ||payload.exactVersionApiScriptEtag!==expected.script_etag||!Array.isArray(payload.packageDelta)||!payload.packageDelta.length||!Array.isArray(payload.packageChanges))failRecovery('package-to-deployed-version linkage evidence is incomplete');
  const predecessorManifest=source.predecessorManifest.value;
  if(predecessorManifest.schema!=='pcm-release-candidate-manifest/v1'||!Array.isArray(predecessorManifest.files)
    ||predecessorManifest.files.length!==payload.predecessorFileCount||payload.predecessorManifestSha256!==index.evidence.predecessorManifest.sha256)failRecovery('verified predecessor manifest identity is inconsistent');
  const oldFiles=new Map(predecessorManifest.files.map(item=>[item.path?.toLowerCase(),item]));
  if(oldFiles.size!==manifestFiles.size||[...oldFiles.keys()].some(key=>!manifestFiles.has(key)))failRecovery('candidate package paths differ from the verified predecessor package');
  const actualChanges=[];
  for(const [key,item] of manifestFiles){const old=oldFiles.get(key);if(old.bytes!==item.bytes||old.sha256.toLowerCase()!==item.sha256.toLowerCase())actualChanges.push({path:item.path,old,item});}
  actualChanges.sort((a,b)=>a.path.localeCompare(b.path));
  if(JSON.stringify(actualChanges.map(row=>row.path))!==JSON.stringify(payload.packageDelta)||actualChanges.length!==payload.packageChanges.length)failRecovery('recorded recovery package delta differs from the two manifests');
  for(let i=0;i<actualChanges.length;i++){
    const actual=actualChanges[i],record=payload.packageChanges[i];
    if(record.path!==actual.path||record.before?.bytes!==actual.old.bytes||record.before?.sha256?.toLowerCase()!==actual.old.sha256.toLowerCase()
      ||record.after?.bytes!==actual.item.bytes||record.after?.sha256?.toLowerCase()!==actual.item.sha256.toLowerCase()||actual.path==='worker/index.mjs')failRecovery('package delta record is inconsistent or changes Worker source');
  }
  if(!Array.isArray(payload.changedPayloadReadbacks)||payload.changedPayloadReadbacks.length!==actualChanges.length)failRecovery('exact-version changed-payload readbacks are incomplete');
  for(let i=0;i<actualChanges.length;i++){
    const {path,item}=actualChanges[i],proof=payload.changedPayloadReadbacks[i];
    if(proof.path!==path||proof.candidateVersionId!==version||proof.deploymentId!==baseline.worker.production_deployment_id||proof.sha256?.toLowerCase()!==item.sha256.toLowerCase())failRecovery('changed payload readback is not bound to the recovered version/package');
    if(path==='site-copy/_redirects'){if(proof.source!=='exact-version Cloudflare API redirects_sha256')failRecovery('redirect package linkage is not from the exact-version API');}
    else if(!path.startsWith('site-copy/')||proof.status!==200||proof.bytes!==item.bytes||proof.url!==`https://purelycanadianmovers.com/${path.slice('site-copy/'.length)}`)failRecovery(`changed payload was not directly verified: ${path}`);
  }
  const upload=source.uploadVersionRecord.value,prepromotion=source.prePromotionPackageLink.value;
  const uploadedId=upload.uploadedCandidate?.id??upload.candidateVersion?.id??upload.versionId;
  const candidateId=prepromotion.candidateVersion?.id??prepromotion.candidate?.id??upload.uploadedCandidate?.id??upload.candidateVersion?.id;
  const sourceName=upload.uploadedCandidate?.metadata?.source??upload.candidateVersion?.metadata?.source;
  if(uploadedId!==version||candidateId!==version||sourceName!=='wrangler'
    ||(prepromotion.candidateManifestSha256??prepromotion.manifestSha256??prepromotion.expectedManifestSha256)!==manifestRef.sha256
    ||(prepromotion.candidateFileCount??prepromotion.manifestFileCount)!==manifest.files.length
    ||prepromotion.fileMismatches?.length||prepromotion.packageMismatches?.length)failRecovery('authentic upload/pre-promotion records do not link this package to the Worker version');
  if(prepromotion.actualPackageFileCount!==undefined&&prepromotion.actualPackageFileCount!==manifest.files.length
    &&!(payload.cacheFileExcluded===true&&prepromotion.actualPackageFileCount===manifest.files.length+1))failRecovery('historical package count mismatch is not limited to the documented Wrangler cache file');
  const predecessor=source.predecessorProductionLink.value,active=predecessor.latestDeployment?.versions??predecessor.latest_production_deployment?.versions;
  const predecessorDeployment=predecessor.latestDeployment?.id??predecessor.deploymentId;
  if(!Array.isArray(active)||active.length!==1||(active[0].version_id??active[0].versionId)!==baseline.worker.previous_rollback_version
    ||(active[0].percentage??active[0].trafficPercentage)!==100||predecessorDeployment!==payload.predecessorDeploymentId
    ||(predecessor.baselineManifestSha256??predecessor.manifestSha256)!==payload.predecessorManifestSha256
    ||(predecessor.baselineFileCount??predecessor.manifestFileCount)!==predecessorManifest.files.length
    ||predecessor.packageMismatches?.length||predecessor.fileMismatches?.length)failRecovery('verified predecessor package does not match the immediately available rollback version');

  function verifySnapshot(doc,label){
    const checks=Array.isArray(doc.checks)?doc.checks:[],names=['active version and traffic','version identity','compatibility date','compatibility flags','binding names and types','version source fingerprint','versioned configuration scope','rollback version identity'];
    const deploymentRow=doc.api_evidence?.find(row=>/\/workers\/scripts\/[^/]+\/deployments(?:\?|$)/.test(row.endpoint??''));
    const versionRow=doc.api_evidence?.find(row=>row.endpoint?.endsWith(`/versions/${version}`));
    const rollbackRow=doc.api_evidence?.find(row=>row.endpoint?.endsWith(`/versions/${baseline.worker.previous_rollback_version}`));
    const result=versionRow?.result,allocation=doc.observed_production_allocations;
    const bindings=Array.isArray(result?.bindings)?result.bindings.map(row=>`${row.name?.value}:${row.type?.value}`).sort():[];
    const expectedBindings=[expected.asset_binding,...expected.secret_binding_names_types].sort();
    const latest=deploymentRow?.result?.deployments?.value?.[0];
    if(doc.schema!=='pcm-cloudflare-production-verification/v1'||doc.result!=='PASS'||doc.worker!=='newpurely'||doc.expected_version_id!==version
      ||doc.expected_traffic_percentage!==100||doc.observed_version_id!==version||!Number.isFinite(Date.parse(doc.verified_at_utc))
      ||checks.length!==names.length||names.some(name=>checks.filter(row=>row.name===name&&row.status==='PASS').length!==1)||checks.some(row=>row.status!=='PASS')
      ||allocation?.length!==1||allocation[0].version_id?.value!==version||allocation[0].percentage?.value!==100
      ||deploymentRow?.http_status!==200||deploymentRow.success!==true||latest?.id?.value!==baseline.worker.production_deployment_id
      ||latest.versions?.value?.length!==1||latest.versions.value[0]?.version_id?.value!==version||latest.versions.value[0]?.percentage?.value!==100
      ||versionRow?.http_status!==200||versionRow.success!==true||result?.id?.value!==version||result.number?.value!==baseline.worker.version_number
      ||result.script_etag?.value!==expected.script_etag||result.compatibility_date?.value!==expected.compatibility_date
      ||JSON.stringify(bindings)!==JSON.stringify(expectedBindings)||!compatibilityFlagsMatchEvidence(doc,expected.compatibility_flags)
      ||Object.entries(expected.assets_config).some(([key,value])=>result.asset_settings?.[key]?.value!==value)
      ||result.redirects_sha256?.value!==expected.redirects_sha256||rollbackRow?.http_status!==200||rollbackRow.success!==true
      ||rollbackRow.result?.id?.value!==baseline.worker.previous_rollback_version)failRecovery(`${label} is not a complete PASS for the exact version/deployment/configuration/rollback`);
    return result;
  }
  const finalRef=recovery.finalAcceptanceVerification;
  if(finalRef?.evidenceClass!=='NEW_RECOVERY_EVIDENCE'||!isAbsolute(finalRef.path??'')||!HEX256.test(finalRef.sha256??'')
    ||!Number.isFinite(Date.parse(finalRef.verifiedAtUtc??''))||finalRef.identity?.deploymentId!==baseline.worker.production_deployment_id
    ||finalRef.identity?.scriptEtag!==expected.script_etag)failRecovery('final owner-acceptance production verification binding is missing');
  const finalBytes=await verifyHashedReference(finalRef.path,finalRef.sha256,'final recovery acceptance production evidence');
  if(baseline.production_evidence?.verification?.path!==finalRef.path||baseline.production_evidence.verification.sha256!==finalRef.sha256)failRecovery('final production verification reference differs from the recovery acceptance record');
  const finalDoc=(await readJsonBytes(finalBytes,'final recovery acceptance production evidence')).value;
  if(finalRef.verifiedAtUtc!==finalDoc.verified_at_utc||Date.parse(finalRef.verifiedAtUtc)>Date.parse(recovery.acceptedAtUtc))failRecovery('final production evidence timestamp is not bounded by recovery acceptance');
  const initialResult=verifySnapshot(source.productionVerification.value,'preparation-time Cloudflare evidence');
  const finalResult=verifySnapshot(finalDoc,'final Cloudflare evidence');
  if(initialResult.script_etag.value!==finalResult.script_etag.value)failRecovery('Worker script identity changed between recovery preparation and acceptance');
  return {baseline,...common,step15VersionResult:finalResult,expectedSettings:expected,recovered:true};
}

async function validateLimitedRecoveredEvidence(baseline, version, common) {
  const failLimited = message => fail(`limited recovered baseline ${message}`);
  const verification = baseline.verification;
  const recovery = baseline.recovery;
  const limitation = baseline.behavioralLimitations?.[0];
  if (verification?.classification !== 'OWNER_ACCEPTED_LIMITED' || verification.metadataVerification !== 'PASS'
    || verification.payloadIntegrity !== 'PASS' || verification.behavioralVerification !== 'INCOMPLETE'
    || verification.deploymentAuthorization !== 'NOT GRANTED' || baseline.lifecycle !== 'OWNER_ACCEPTED_LIMITED_PRODUCTION_BASELINE_RECOVERY'
    || baseline.recoveryClassification!=='OWNER_ACCEPTED_LIMITED'||recovery?.operation !== 'OWNER_ACCEPTED_LIMITED_PRODUCTION_BASELINE_RECOVERY'
    || recovery.status !== 'OWNER_ACCEPTED_LIMITED' || recovery.deploymentAuthorization !== 'NOT GRANTED'
    || recovery.uploadPerformed !== false || recovery.promotionPerformed !== false || recovery.rollbackPerformed !== false
    || baseline.evidence_classifications?.unverified?.status !== 'INCOMPLETE'
    || baseline.evidence_classifications?.independently_verified?.compatibility_flags?.status !== 'PASS'
    || baseline.worker?.active_traffic_percent !== 100 || !UUID.test(baseline.worker?.production_deployment_id ?? '')) {
    failLimited('classification, identity, or no-deploy invariants are missing or altered');
  }
  if (!plainObject(limitation) || limitation.id !== GCVL_CTA_BEHAVIORAL_LIMITATION || limitation.status !== 'INCOMPLETE'
    || limitation.confirmedFailure !== false || !Array.isArray(limitation.affectedRoutes)
    || !limitation.affectedRoutes.includes('/great-canadian-vanlines-agent/')
    || !Array.isArray(limitation.affectedPaths) || !limitation.affectedPaths.includes('site-copy/assets/conversion-boost.js')
    || !Array.isArray(limitation.unknowns) || !limitation.unknowns.length
    || !Array.isArray(limitation.residualRisks) || !limitation.residualRisks.length) failLimited('behavioral limitation is incomplete or misclassified');
  const limitationRef = recovery.limitationRecord;
  if (!isAbsolute(limitationRef?.path ?? '') || !HEX256.test(limitationRef?.sha256 ?? '')) failLimited('behavioral limitation reference is malformed');
  const limitationBytes = await verifyHashedReference(limitationRef.path, limitationRef.sha256, 'limited baseline behavioral limitation');
  const limitationDoc = (await readJsonBytes(limitationBytes, 'limited baseline behavioral limitation')).value;
  if (JSON.stringify(limitationDoc) !== JSON.stringify(limitation)) failLimited('behavioral limitation record differs from the baseline copy');

  const indexRef = recovery.evidenceIndex;
  if (!isAbsolute(indexRef?.path ?? '') || !HEX256.test(indexRef?.sha256 ?? '')) failLimited('recovery evidence index reference is malformed');
  const indexBytes = await verifyHashedReference(indexRef.path, indexRef.sha256, 'limited baseline recovery evidence index');
  const index = (await readJsonBytes(indexBytes, 'limited baseline recovery evidence index')).value;
  const requiredEvidence = ['productionVerification','uploadAuthorization','promotionAuthorization','uploadVersionRecord','uploadOutput','prePromotionPackageLink','predecessorProductionLink','predecessorManifest','predecessorSelection','protectedPreview','releasePlan','releaseState','behavioralLimitation','gitReconciliation'];
  if (index.schema !== 'pcm-limited-production-baseline-recovery-evidence-index/v1' || index.evidenceClass !== 'NEW_RECOVERY_EVIDENCE'
    || index.worker !== 'newpurely' || index.versionId !== version || index.deploymentId !== baseline.worker.production_deployment_id
    || index.manifestSha256 !== baseline.production_evidence?.retained_release?.manifest?.sha256
    || index.behavioralVerification !== 'INCOMPLETE' || index.metadataVerification !== 'PASS' || index.payloadIntegrity !== 'PASS'
    || !index.predecessorSelection || index.predecessorSelection.workerVersion !== recovery.predecessorSelection?.workerVersion
    || index.predecessorSelection.sha256 !== recovery.predecessorSelection?.sha256
    || index.predecessorSelection.baselineSha256 !== recovery.predecessorSelection?.baselineSha256
    || Object.keys(index.evidence ?? {}).sort().join('|') !== [...requiredEvidence].sort().join('|')) failLimited('recovery evidence index is incomplete or misbound');
  for (const [name, ref] of Object.entries(index.evidence)) {
    if (!plainObject(ref) || !isAbsolute(ref.path ?? '') || !HEX256.test(ref.sha256 ?? '')) failLimited(`${name} evidence reference is malformed`);
    await verifyHashedReference(ref.path, ref.sha256, `${name} limited recovery evidence`);
  }
  const priorSelectionBytes=await verifyHashedReference(index.evidence.predecessorSelection.path,recovery.predecessorSelection?.sha256,'previous accepted selection');
  const priorSelection=(await readJsonBytes(priorSelectionBytes,'previous accepted selection')).value;
  if(priorSelection.schema!=='pcm-baseline-selection/v1'||priorSelection.baseline?.sha256!==recovery.predecessorSelection?.baselineSha256
    ||priorSelection.baseline?.path!==recovery.predecessorSelection?.baselinePath||recovery.predecessorSelection?.path===index.evidence.predecessorSelection.path)
    failLimited('previous accepted baseline selection is not explicitly preserved and bound');
  const priorBaselineBytes=await verifyHashedReference(priorSelection.baseline.path,priorSelection.baseline.sha256,'previous accepted baseline');
  const priorBaseline=(await readJsonBytes(priorBaselineBytes,'previous accepted baseline')).value;
  const preview = (await readJson(index.evidence.protectedPreview.path, 'protected preview evidence')).value;
  if (preview.schema !== 'pcm-release-smoke/v1' || preview.phase !== 'preview' || preview.worker !== 'newpurely'
    || preview.versionId !== version || preview.candidateManifestSha256 !== index.manifestSha256
    || !Array.isArray(preview.checks) || preview.checks.some(item => item.status !== 'PASS')) failLimited('candidate-bound protected preview is missing or incomplete');
  const smoke = index.evidence.behavioralLimitation;
  if (smoke.sha256 !== limitationRef.sha256 || smoke.path !== limitationRef.path) failLimited('limitation evidence does not match the baseline limitation record');
  const acceptance = recovery.ownerAcceptance;
  if (!plainObject(acceptance) || acceptance.status !== 'OWNER_ACCEPTED_LIMITED' || acceptance.behavioralVerification !== 'INCOMPLETE'
    || acceptance.deploymentAuthorization !== 'NOT GRANTED' || acceptance.approverRole !== 'business-owner' || acceptance.versionId !== version
    || acceptance.deploymentId !== baseline.worker.production_deployment_id || acceptance.manifestSha256 !== index.manifestSha256
    || acceptance.evidenceIndexSha256 !== indexRef.sha256 || acceptance.limitationSha256 !== limitationRef.sha256
    || acceptance.predecessorSelectionSha256 !== recovery.predecessorSelection?.sha256
    || acceptance.predecessorBaselineSha256 !== recovery.predecessorSelection?.baselineSha256
    || !['OWNER_ACCEPTED_LIMITED'].includes(acceptance.status) || !Number.isFinite(Date.parse(acceptance.approvedAtUtc ?? ''))
    || typeof acceptance.approver !== 'string' || acceptance.approver.trim().length < 3) failLimited('owner acceptance proof is missing or does not bind the limited baseline');
  const finalRef=recovery.finalAcceptanceVerification;
  if(!plainObject(finalRef)||!isAbsolute(finalRef.path??'')||!HEX256.test(finalRef.sha256??'')||finalRef.deploymentId!==baseline.worker.production_deployment_id
    ||baseline.production_evidence?.verification?.path!==finalRef.path||baseline.production_evidence.verification.sha256!==finalRef.sha256)failLimited('fresh final acceptance verification is missing or unbound');
  const finalBytes=await verifyHashedReference(finalRef.path,finalRef.sha256,'limited recovery final production verification');
  const finalDoc=(await readJsonBytes(finalBytes,'limited recovery final production verification')).value;
  const finalChecks=['active version and traffic','version identity','compatibility date','compatibility flags','binding names and types','version source fingerprint','versioned configuration scope','rollback version identity'];
  const finalDeployment=finalDoc.api_evidence?.find(row=>/\/workers\/scripts\/[^/]+\/deployments(?:\?|$)/.test(row.endpoint??''))?.result?.deployments?.value?.[0];
  const finalVersion=finalDoc.api_evidence?.find(row=>row.endpoint?.endsWith(`/versions/${version}`))?.result;
  const finalBindings=Array.isArray(finalVersion?.bindings)?finalVersion.bindings.map(row=>`${row.name?.value}:${row.type?.value}`).sort():[];
  const expectedBindings=[baseline.expected_settings.asset_binding,...baseline.expected_settings.secret_binding_names_types].sort();
  if(finalDoc.schema!=='pcm-cloudflare-production-verification/v1'||finalDoc.result!=='PASS'||finalDoc.worker!=='newpurely'
    ||finalDoc.expected_version_id!==version||finalDoc.observed_version_id!==version||finalDoc.expected_traffic_percentage!==100
    ||finalDoc.observed_production_allocations?.length!==1||finalDoc.observed_production_allocations[0]?.version_id?.value!==version
    ||finalDoc.observed_production_allocations[0]?.percentage?.value!==100||finalDoc.verified_at_utc!==finalRef.verifiedAtUtc
    ||finalDoc.checks?.length!==finalChecks.length||finalChecks.some(name=>finalDoc.checks.filter(row=>row.name===name&&row.status==='PASS').length!==1)
    ||finalDoc.checks.some(row=>row.status!=='PASS')||finalDeployment?.id?.value!==baseline.worker.production_deployment_id
    ||finalDeployment?.versions?.value?.length!==1||finalDeployment.versions.value[0]?.version_id?.value!==version||finalDeployment.versions.value[0]?.percentage?.value!==100
    ||finalVersion?.id?.value!==version||finalVersion.number?.value!==baseline.worker.version_number
    ||finalVersion.script_etag?.value!==baseline.expected_settings.script_etag||finalVersion.compatibility_date?.value!==baseline.expected_settings.compatibility_date
    ||JSON.stringify(finalBindings)!==JSON.stringify(expectedBindings)||!compatibilityFlagsMatchEvidence(finalDoc,baseline.expected_settings.compatibility_flags)
    ||Object.entries(baseline.expected_settings.assets_config).some(([key,value])=>finalVersion.asset_settings?.[key]?.value!==value)
    ||finalVersion.redirects_sha256?.value!==baseline.expected_settings.redirects_sha256
    ||!finalDoc.api_evidence.some(row=>row.endpoint?.endsWith(`/versions/${baseline.worker.previous_rollback_version}`)&&row.http_status===200&&row.success===true&&row.result?.id?.value===baseline.worker.previous_rollback_version)
    ||Date.parse(finalRef.verifiedAtUtc)>Date.parse(recovery.acceptedAtUtc??''))failLimited('final acceptance verification is incomplete or was recorded after owner acceptance');
  const upload=index.evidence.uploadAuthorization, promotion=index.evidence.promotionAuthorization;
  const uploadDoc=(await readJson(upload.path,'original upload authorization')).value;
  const promotionDoc=(await readJson(promotion.path,'original promotion authorization')).value;
  if(uploadDoc.schema!=='pcm-worker-deployment-authorization/v2'||uploadDoc.phase!=='UPLOAD'||uploadDoc.status!=='APPROVED'
    ||uploadDoc.worker!=='newpurely'||uploadDoc.candidate_manifest_sha256!==index.manifestSha256||promotionDoc.schema!=='pcm-worker-deployment-authorization/v2'
    ||promotionDoc.phase!=='PROMOTE'||promotionDoc.status!=='APPROVED'||promotionDoc.worker!=='newpurely'
    ||promotionDoc.candidate_manifest_sha256!==index.manifestSha256||promotionDoc.target_version!==version
    ||promotionDoc.expected_active_version!==recovery.predecessorSelection?.workerVersion||promotionDoc.traffic_percentage!==100)failLimited('original upload or promotion authorization is not bound to this candidate');
  const plan=(await readJson(index.evidence.releasePlan.path,'original release plan')).value;
  validateLimitedOriginalReleasePlan(plan,index,baseline,priorBaseline);
  const releaseStateRef=index.evidence.releaseState;
  if(hash(await readFile(releaseStateRef.path))!==index.releaseStateSha256)failLimited('original promoted release-state hash differs from the evidence index');
  const releaseState=(await readJson(releaseStateRef.path,'original promoted release state')).value;
  if(releaseState.schema!=='pcm-guarded-release-state/v1'||releaseState.stage!=='PROMOTED_VERIFIED'||releaseState.versionId!==version
    ||releaseState.productionVersionBeforeUpload!==recovery.predecessorSelection?.workerVersion||releaseState.productionDeploymentIdAfterPromotion!==baseline.worker.production_deployment_id
    ||releaseState.candidateManifestSha256!==index.manifestSha256||releaseState.releasePlanSha256!==index.releasePlanSha256
    ||releaseState.previewSmokeSha256!==index.evidence.protectedPreview.sha256
    ||releaseState.uploadAuthorizationSha256!==index.evidence.uploadAuthorization.sha256
    ||releaseState.promotionAuthorizationSha256!==index.evidence.promotionAuthorization.sha256
    ||releaseState.uploadOutputSha256!==index.evidence.uploadOutput.sha256)failLimited('original promoted release state does not bind the retained candidate and authorizations');
  const uploadVersion=(await readJson(index.evidence.uploadVersionRecord.path,'original uploaded-version verification')).value;
  if(uploadVersion.status!=='PASS'||uploadVersion.evidence?.status!=='PASS'||uploadVersion.evidence?.versionId!==version
    ||!Array.isArray(uploadVersion.evidence.compatibilityFlags)||uploadVersion.evidence.compatibilityDate!==baseline.expected_settings.compatibility_date)
    failLimited('original uploaded-version identity or configuration check is incomplete');
  if(index.payloadLinkage?.method!=='VERIFIED_PREDECESSOR_MANIFEST_PLUS_EXACT_VERSION_CLOUDFLARE_READS_AND_CHANGED_PRODUCTION_PAYLOAD_BYTES'
    ||index.payloadLinkage.workerSourceChanged!==false||index.payloadLinkage.manifestFileCount!==baseline.file_hashes.length
    ||!Array.isArray(index.payloadLinkage.changedPaths)||!index.payloadLinkage.changedPaths.length
    ||!Array.isArray(index.payloadLinkage.changedPayloadReadbacks)||index.payloadLinkage.changedPayloadReadbacks.length!==index.payloadLinkage.changedPaths.length
    ||JSON.stringify(index.payloadLinkage.changedPayloadReadbacks.map(item=>item.path).sort())!==JSON.stringify([...index.payloadLinkage.changedPaths].sort())
    ||index.payloadLinkage.changedPayloadReadbacks.some(item=>{
      if(!HEX256.test(item.sha256??''))return true;
      if(item.path==='site-copy/_redirects')return item.source!=='exact-version Cloudflare API redirects_sha256'||item.sha256!==baseline.expected_settings.redirects_sha256;
      return item.status!==200||item.bytes<1||item.candidateVersionId!==version||item.deploymentId!==baseline.worker.production_deployment_id;
    }))failLimited('changed-payload production readback linkage is incomplete');
  const predecessorManifest=(await readJson(index.evidence.predecessorManifest.path,'accepted predecessor package manifest')).value;
  if(predecessorManifest.schema!=='pcm-release-candidate-manifest/v1'||!Array.isArray(predecessorManifest.files)
    ||predecessorManifest.files.length!==index.payloadLinkage.predecessorFileCount
    ||index.payloadLinkage.predecessorManifestSha256!==index.evidence.predecessorManifest.sha256)failLimited('immediate predecessor manifest and payload linkage are inconsistent');
  const acceptedPrior=[...(priorBaseline.file_hashes??[])].sort((a,b)=>a.path.localeCompare(b.path)),manifestPrior=[...predecessorManifest.files].sort((a,b)=>a.path.localeCompare(b.path));
  if(priorBaseline.worker?.active_version!==recovery.predecessorSelection?.workerVersion||acceptedPrior.length!==manifestPrior.length
    ||acceptedPrior.some((item,index)=>item.path!==manifestPrior[index].path||item.bytes!==manifestPrior[index].bytes||item.sha256.toLowerCase()!==manifestPrior[index].sha256.toLowerCase()))
    failLimited('previous accepted baseline package is not byte-identical to the verified rollback package');
  const gitProof=(await readJson(index.evidence.gitReconciliation.path,'reconciled Git payload proof')).value;
  if(gitProof.schema!=='pcm-reconciled-git-payload/v1'||gitProof.status!=='PASS'||gitProof.worktree!=='CLEAN'
    ||gitProof.commit!==recovery.sourceCommit||gitProof.manifestSha256!==index.manifestSha256||gitProof.manifestFileCount!==baseline.file_hashes.length)failLimited('reconciled Git payload proof does not match the accepted package');
  const browserRef=preview.checks.find(item=>item.name==='browser')?.artifact;
  if(!browserRef?.path||!HEX256.test(browserRef.sha256??''))failLimited('protected preview browser artifact is missing');
  const browserBytes=await verifyHashedReference(browserRef.path,browserRef.sha256,'limited recovery protected preview browser artifact');
  const browser=(await readJsonBytes(browserBytes,'limited recovery protected preview browser artifact')).value;
  const cta=browser.tests?.find(item=>item.name==='estimate-cta-navigation'&&item.route==='/great-canadian-vanlines-agent/');
  if(browser.versionId!==version||browser.candidateManifestSha256!==index.manifestSha256||browser.status!=='PASS'||!cta||cta.status!=='PASS'
    ||cta.navigationSucceeded!==true||cta.requestMethod!=='GET'||cta.responseStatus!==200||cta.estimateSubmitted!==false||cta.customerDataTransmitted!==false)failLimited('protected preview does not verify the non-mutating CTA navigation');
  for(const item of index.previewEvidenceFiles??[]){if(!isAbsolute(item.path??'')||!HEX256.test(item.sha256??''))failLimited('protected preview supporting file reference is malformed');await verifyHashedReference(item.path,item.sha256,'limited recovery protected preview supporting file');}
  return { baseline, ...common, step15VersionResult: finalVersion, expectedSettings: baseline.expected_settings, recovered: true,
    limited: true, limitations: baseline.behavioralLimitations };
}

export async function readBaselineIdentity(baselinePath) {
  const { value: baseline, bytes } = await readJson(baselinePath, 'selected baseline');
  if (!UUID.test(baseline.worker?.active_version ?? '') || baseline.worker.name !== 'newpurely') fail('selected baseline Worker/version is invalid');
  const classification = baseline.schema === LIMITED_RECOVERY_SCHEMA ? 'OWNER_ACCEPTED_LIMITED'
    : baseline.schema === RECOVERY_SCHEMA ? 'RECOVERED-PRODUCTION' : 'CONTROLLED-PRODUCTION';
  return { version: baseline.worker.active_version, hash: hash(bytes), rollbackVersion: baseline.worker.previous_rollback_version, classification };
}

export async function readAcceptedSelection(selectionPath) {
  const { value: selection } = await readJson(selectionPath, 'explicit baseline selection');
  if (selection.schema !== 'pcm-baseline-selection/v1') fail('unsupported baseline selection');
  for (const [label, ref] of [['baseline', selection.baseline], ['acceptance', selection.acceptance]]) await verifyHashedReference(ref?.path, ref?.sha256, `selected ${label}`);
  const baselineBytes = await readFile(selection.baseline.path);
  const identity = await readBaselineIdentity(selection.baseline.path);
  const acceptance = validateBaselineAcceptance({ bytes: await readFile(selection.acceptance.path), baselineBytes, baselineHash: identity.hash, workerName: 'newpurely', workerVersion: identity.version });
  if (acceptance.status !== 'ACCEPTED') fail(`selected baseline acceptance is ${acceptance.status}`);
  return { baselinePath: selection.baseline.path, acceptancePath: selection.acceptance.path, workerVersion: identity.version, baselineClassification:identity.classification, recovered:identity.classification==='RECOVERED-PRODUCTION'||identity.classification==='OWNER_ACCEPTED_LIMITED', limited:identity.classification==='OWNER_ACCEPTED_LIMITED' };
}

export const ACCEPTABLE_BASELINE_LIMITATIONS = Object.freeze([
  'historical-asset-inventory-owner-attested',
  'compatibility-flags-unavailable',
]);
export const HISTORICAL_ASSET_INVENTORY_LIMITATION = ACCEPTABLE_BASELINE_LIMITATIONS[0];
export const COMPATIBILITY_FLAGS_LIMITATION = ACCEPTABLE_BASELINE_LIMITATIONS[1];

export function baselineAcceptedLimitations(baseline) {
  const flags = baseline?.evidence_classifications?.independently_verified?.compatibility_flags;
  const limitations = flags?.status === 'PASS'
    ? [HISTORICAL_ASSET_INVENTORY_LIMITATION]
    : [...ACCEPTABLE_BASELINE_LIMITATIONS];
  for (const item of baseline?.behavioralLimitations ?? []) if (item?.status === 'INCOMPLETE' && typeof item.id === 'string' && !limitations.includes(item.id)) limitations.push(item.id);
  return limitations;
}

export function compatibilityFlagsMatchEvidence(evidence, expectedFlags) {
  if (!Array.isArray(expectedFlags) || expectedFlags.some((flag) => typeof flag !== 'string' || !flag.trim())) return false;
  const checks = Array.isArray(evidence?.checks) ? evidence.checks.filter((item) => item?.name === 'compatibility flags') : [];
  if (checks.length !== 1 || checks[0].status !== 'PASS') return false;
  const versionApi = Array.isArray(evidence?.api_evidence)
    ? evidence.api_evidence.find((item) => item?.endpoint?.endsWith(`/versions/${evidence.expected_version_id}`))
    : null;
  if (!versionApi?.endpoint?.startsWith('https://api.cloudflare.com/client/v4/accounts/')
    || versionApi.http_status !== 200 || versionApi.success !== true) return false;
  const flags = versionApi?.result?.compatibility_flags;
  const matches = (actual) => Array.isArray(actual) && actual.every((flag) => typeof flag === 'string' && flag.trim())
    && JSON.stringify([...actual].sort()) === JSON.stringify([...expectedFlags].sort());
  if (flags?.presence === 'present' && flags.type === 'array' && flags.omitted_interpreted_as_empty !== true) return matches(flags.value);
  return flags?.presence === 'missing'
    && flags.type === 'missing'
    && flags.path === 'resources.script_runtime.compatibility_flags'
    && flags.omitted_interpreted_as_empty === true
    && Array.isArray(flags.value) && flags.value.length === 0
    && expectedFlags.length === 0;
}

function validatePublicHtmlEvidence(value, baselineBytes) {
  const invalid = (detail) => ({ status: 'INVALID', detail: `Public HTML evidence is invalid: ${detail}` });
  const exact = (object, keys) => plainObject(object) && Object.keys(object).sort().join('|') === [...keys].sort().join('|');
  if (!exact(value, ['schema', 'status', 'verified_at_utc', 'request', 'samples', 'historical_mismatches'])) return invalid('fields do not match pcm-public-html-evidence/v1.');
  if (value.schema !== 'pcm-public-html-evidence/v1' || value.status !== 'PARTIAL_VERIFICATION') return invalid('schema or status is unsupported.');
  if (typeof value.verified_at_utc !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value.verified_at_utc) || !Number.isFinite(Date.parse(value.verified_at_utc))) return invalid('verification timestamp must be an ISO UTC timestamp.');
  if (!exact(value.request, ['accept_encoding', 'cache_control']) || value.request.accept_encoding !== 'identity' || value.request.cache_control !== 'no-cache') return invalid('the recorded sample request must use identity encoding and no-cache.');
  if (!Array.isArray(value.samples) || value.samples.length < 1) return invalid('at least one response sample is required.');
  let baseline;
  try { baseline = JSON.parse(Buffer.from(baselineBytes ?? []).toString('utf8')); } catch { return invalid('a parseable matching baseline is required when this field is present.'); }
  if (!Array.isArray(baseline.file_hashes)) return invalid('the matching baseline has no file hash inventory.');
  const baselineFiles = new Map(baseline.file_hashes.map((item) => [item.path, item]));
  const seen = new Set();
  let historicalSampleCount = 0;
  let currentMatches = 0;
  for (const sample of value.samples) {
    if (!exact(sample, ['url', 'package_path', 'http_status', 'content_type', 'content_encoding', 'cf_cache_status', 'response_bytes', 'package_sha256', 'response_sha256', 'historical_response_sha256'])) return invalid('sample fields are incomplete or unsupported.');
    let url;
    try { url = new URL(sample.url); } catch { return invalid('sample URL is invalid.'); }
    if (url.protocol !== 'https:' || url.hostname !== 'purelycanadianmovers.com' || url.search || url.hash || !url.pathname.endsWith('/')) return invalid('sample URL must be a canonical HTTPS public page URL.');
    const expectedPath = `site-copy${url.pathname}index.html`;
    if (sample.package_path !== expectedPath || seen.has(sample.package_path)) return invalid('sample path must map uniquely to its canonical package HTML asset.');
    seen.add(sample.package_path);
    const packageRecord = baselineFiles.get(sample.package_path);
    if (!packageRecord || !Number.isSafeInteger(packageRecord.bytes) || packageRecord.bytes < 0 || !HEX256.test(packageRecord.sha256 ?? '')) return invalid('sample package asset is absent from the selected baseline.');
    if (sample.http_status !== 200 || typeof sample.content_type !== 'string' || sample.content_type.split(';')[0].trim().toLowerCase() !== 'text/html') return invalid('sample must be a successful HTML response.');
    if (sample.content_encoding !== null) return invalid('encoded response bytes are not accepted as raw-byte comparison evidence.');
    if (typeof sample.cf_cache_status !== 'string' || !sample.cf_cache_status.trim()) return invalid('Cloudflare cache status must be recorded.');
    if (!Number.isSafeInteger(sample.response_bytes) || sample.response_bytes < 0 || !HEX256.test(sample.package_sha256 ?? '') || !HEX256.test(sample.response_sha256 ?? '') || !HEX256.test(sample.historical_response_sha256 ?? '')) return invalid('sample sizes and SHA-256 values are malformed.');
    if (sample.package_sha256.toLowerCase() !== packageRecord.sha256.toLowerCase() || sample.response_bytes !== packageRecord.bytes) return invalid('sample package hash or byte count does not match the selected baseline.');
    const currentlyMatches = sample.response_sha256.toLowerCase() === sample.package_sha256.toLowerCase() && sample.response_bytes === packageRecord.bytes;
    if (sample.historical_response_sha256.toLowerCase() !== sample.package_sha256.toLowerCase()) historicalSampleCount++;
    if (currentlyMatches) currentMatches++;
  }
  const history = value.historical_mismatches;
  if (!exact(history, ['status', 'source_path', 'source_sha256', 'reported_count', 'sampled_prior_mismatch_count', 'sampled_now_matching_count', 'unexamined_count'])) return invalid('historical mismatch fields are incomplete or unsupported.');
  if (history.status !== 'UNRESOLVED' || typeof history.source_path !== 'string' || !history.source_path.startsWith('docs/audit/') || !HEX256.test(history.source_sha256 ?? '')) return invalid('historical mismatches must cite a hashed audit source and remain UNRESOLVED.');
  if (![history.reported_count, history.sampled_prior_mismatch_count, history.sampled_now_matching_count, history.unexamined_count].every(Number.isSafeInteger) || history.reported_count < 1 || history.sampled_prior_mismatch_count !== historicalSampleCount || history.sampled_now_matching_count !== currentMatches || history.unexamined_count !== history.reported_count - history.sampled_prior_mismatch_count) return invalid('historical counts do not reconcile with the sample evidence.');
  if (history.sampled_prior_mismatch_count > value.samples.length) return invalid('historical sample count exceeds the supplied samples.');
  return { status: 'ACCEPTED' };
}

export function validateBaselineAcceptance({ bytes, baselineBytes, baselineHash, workerName, workerVersion, now = new Date() }) {
  let record;
  try { rejectDuplicateJsonKeys(bytes.toString('utf8'), 'baseline acceptance record'); record = JSON.parse(bytes.toString('utf8')); } catch { return { status: 'INVALID', detail: 'Acceptance record is malformed JSON or contains duplicate keys.', acceptedLimitations: [] }; }
  const exactKeys = ['schema', 'status', 'worker', 'production_version', 'baseline_sha256', 'accepted_limitations', 'approver', 'approver_role', 'approved_at', 'review_by'];
  const recordKeys = plainObject(record) ? Object.keys(record) : [];
  let baselineForAcceptance;
  try { baselineForAcceptance=JSON.parse(Buffer.from(baselineBytes??[]).toString('utf8')); } catch { return { status:'INVALID',detail:'Acceptance is not bound to a parseable baseline.',acceptedLimitations:[] }; }
  const recovered=baselineForAcceptance?.schema===RECOVERY_SCHEMA;
  const limited=baselineForAcceptance?.schema===LIMITED_RECOVERY_SCHEMA;
  const allowed=[...exactKeys,'public_html_evidence',...(recovered?['recovery_acceptance']:[]),...(limited?['limited_recovery_acceptance']:[])];
  if (!plainObject(record) || recordKeys.some((key) => !allowed.includes(key)) || exactKeys.some((key) => !recordKeys.includes(key))
    ||recovered&&!recordKeys.includes('recovery_acceptance')||!recovered&&recordKeys.includes('recovery_acceptance')
    ||limited&&!recordKeys.includes('limited_recovery_acceptance')||!limited&&recordKeys.includes('limited_recovery_acceptance')) return { status: 'INVALID', detail: 'Acceptance record has missing or unexpected fields.', acceptedLimitations: [] };
  if (record.schema !== 'pcm-controlled-baseline-acceptance/v1') return { status: 'INVALID', detail: 'Acceptance record schema is unsupported.', acceptedLimitations: [] };
  if (record.status === 'REVOKED') return { status: 'REVOKED', detail: 'Acceptance record has been revoked.', acceptedLimitations: [] };
  if (record.status !== 'ACCEPTED') return { status: 'INVALID', detail: 'Acceptance status must be ACCEPTED or REVOKED.', acceptedLimitations: [] };
  if (record.worker !== workerName || record.production_version !== workerVersion || record.baseline_sha256 !== baselineHash) return { status: 'MISMATCH', detail: 'Acceptance record does not match the exact Worker, production version, and baseline file hash.', acceptedLimitations: [] };
  if (typeof record.approver !== 'string' || record.approver.trim().length < 3 || record.approver !== record.approver.trim() || /^(unknown|n\/?a|none|test|placeholder)$/i.test(record.approver)) return { status: 'INVALID', detail: 'Acceptance record approver is missing or invalid.', acceptedLimitations: [] };
  if (record.approver_role !== 'business-owner') return { status: 'INVALID', detail: 'Acceptance approver role must be business-owner.', acceptedLimitations: [] };
  const baseline=baselineForAcceptance;
  if(recovered){
    const proof=record.recovery_acceptance;const keys=['schema','operation','evidenceClass','versionId','deploymentId','manifestSha256','evidenceIndexSha256','acceptedAtUtc','approvalPhraseSha256','deploymentAuthorization','uploadPerformed','promotionPerformed'];
    if(!plainObject(proof)||Object.keys(proof).sort().join('|')!==keys.sort().join('|')||proof.schema!=='pcm-no-deploy-recovery-acceptance/v1'
      ||proof.operation!=='NO_DEPLOY_PRODUCTION_BASELINE_RECOVERY'||proof.evidenceClass!=='NEW_RECOVERY_EVIDENCE'
      ||proof.versionId!==baseline.worker?.active_version||proof.deploymentId!==baseline.worker?.production_deployment_id
      ||proof.manifestSha256!==baseline.production_evidence?.retained_release?.manifest?.sha256
      ||proof.evidenceIndexSha256!==baseline.recovery?.evidenceIndexSha256||proof.acceptedAtUtc!==baseline.recovery?.acceptedAtUtc
      ||!HEX256.test(proof.approvalPhraseSha256??'')||proof.deploymentAuthorization!=='NOT GRANTED'||proof.uploadPerformed!==false||proof.promotionPerformed!==false)
      return {status:'INVALID',detail:'Recovery acceptance proof is incomplete or does not bind this no-deploy baseline.',acceptedLimitations:[]};
  }
  if(limited){
    const proof=record.limited_recovery_acceptance;
    const keys=['schema','operation','evidenceClass','status','versionId','deploymentId','manifestSha256','evidenceIndexSha256','limitationSha256','predecessorSelectionSha256','predecessorBaselineSha256','proposedBaselineSha256','acceptedAtUtc','approvalPhraseSha256','behavioralVerification','deploymentAuthorization','uploadPerformed','promotionPerformed'];
    if(!plainObject(proof)||Object.keys(proof).sort().join('|')!==keys.sort().join('|')
      ||proof.schema!=='pcm-limited-baseline-acceptance/v1'||proof.operation!=='OWNER_ACCEPTED_LIMITED_PRODUCTION_BASELINE_RECOVERY'
      ||proof.evidenceClass!=='NEW_RECOVERY_EVIDENCE'||proof.status!=='OWNER_ACCEPTED_LIMITED'
      ||proof.versionId!==baseline.worker?.active_version||proof.deploymentId!==baseline.worker?.production_deployment_id
      ||proof.manifestSha256!==baseline.production_evidence?.retained_release?.manifest?.sha256
      ||proof.evidenceIndexSha256!==baseline.recovery?.evidenceIndex?.sha256
      ||proof.limitationSha256!==baseline.recovery?.limitationRecord?.sha256
      ||proof.predecessorSelectionSha256!==baseline.recovery?.predecessorSelection?.sha256
      ||proof.predecessorBaselineSha256!==baseline.recovery?.predecessorSelection?.baselineSha256
      ||proof.proposedBaselineSha256!==baselineHash||proof.acceptedAtUtc!==baseline.recovery?.acceptedAtUtc
      ||!HEX256.test(proof.approvalPhraseSha256??'')||proof.behavioralVerification!=='INCOMPLETE'
      ||proof.deploymentAuthorization!=='NOT GRANTED'||proof.uploadPerformed!==false||proof.promotionPerformed!==false){
      return {status:'INVALID',detail:'Limited recovery acceptance does not bind the exact incomplete behavioral limitation and proposed baseline.',acceptedLimitations:[]};
    }
  }
  const expectedLimitations = baselineAcceptedLimitations(baseline);
  if (!Array.isArray(record.accepted_limitations) || record.accepted_limitations.length !== expectedLimitations.length
    || new Set(record.accepted_limitations).size !== record.accepted_limitations.length
    || expectedLimitations.some((item) => !record.accepted_limitations.includes(item))) return { status: 'INVALID', detail: 'Acceptance must list exactly the limitations still unresolved in this baseline.', acceptedLimitations: [] };
  if (Object.hasOwn(record, 'public_html_evidence')) {
    const evidence = validatePublicHtmlEvidence(record.public_html_evidence, baselineBytes);
    if (evidence.status !== 'ACCEPTED') return { ...evidence, acceptedLimitations: [] };
  }
  const validDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if (!validDate(record.approved_at) || !validDate(record.review_by) || record.review_by < record.approved_at) return { status: 'INVALID', detail: 'Approval and review dates must be valid ISO dates in chronological order.', acceptedLimitations: [] };
  const today = now.toISOString().slice(0, 10);
  if (record.approved_at > today) return { status: 'INVALID', detail: 'Acceptance approval date is in the future.', acceptedLimitations: [] };
  if (record.review_by < today) return { status: 'EXPIRED', detail: 'Acceptance record has passed its review-by date.', acceptedLimitations: [] };
  return { status: 'ACCEPTED', detail: 'Declared business-owner acceptance matches this exact baseline and is within its review period.', acceptedLimitations: [...record.accepted_limitations], approver: record.approver, approverRole: record.approver_role, approvedAt: record.approved_at, reviewBy: record.review_by };
}
