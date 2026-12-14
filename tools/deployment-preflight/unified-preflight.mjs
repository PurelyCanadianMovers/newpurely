import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACCEPTABLE_BASELINE_LIMITATIONS, compatibilityFlagsMatchEvidence, inspectOwnerBaseline, compareOwnerAttestedBaseline, validateBaselineAcceptance, readBaselineIdentity, readAcceptedSelection } from './owner-attested-baseline.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const VERIFIER = resolve(HERE, '../deployment-verifier/Verify-Cloudflare-Production.ps1');
const EXISTING_PREFLIGHT = resolve(HERE, 'preflight.mjs');
const WORKER_NAME = 'newpurely';

function fail(message) { throw new Error(message); }
function cleanText(value) { return String(value ?? '').replace(/\u001b\[[0-9;]*m/g, '').trim(); }
function requiredPath(value, label) {
  if (typeof value !== 'string' || !value.trim() || !isAbsolute(value)) fail(`${label} must be an explicit absolute path`);
  return resolve(value);
}
function isPathInside(path, parent) {
  const rel = relativeSafe(parent, path);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}
function relativeSafe(parent, path) {
  // Keep path containment logic platform-native while avoiding a second path API import.
  const p = resolve(parent).toLowerCase(); const c = resolve(path).toLowerCase();
  if (p === c) return '';
  return c.startsWith(p.endsWith(sep) ? p : p + sep) ? c.slice((p.endsWith(sep) ? p : p + sep).length) : '..';
}
async function assertOutsideGitCheckout(candidate) {
  let cursor = resolve(candidate);
  while (true) {
    try { await access(join(cursor, '.git')); fail('candidate package is inside a Git checkout; use an isolated package directory'); } catch (error) {
      if (error instanceof Error && error.message.startsWith('candidate package is inside')) throw error;
    }
    const parent = dirname(cursor);
    if (parent === cursor || cursor === parse(cursor).root) break;
    cursor = parent;
  }
}
async function ensureInputs(options) {
  const paths = {
    packagePath: requiredPath(options.packagePath, 'candidate package'),
    manifestPath: requiredPath(options.manifestPath, 'production asset manifest'),
    provenancePath: requiredPath(options.provenancePath, 'production manifest provenance evidence'),
    allowlistPath: requiredPath(options.allowlistPath, 'approved-change allowlist'),
    reportPath: requiredPath(options.reportPath, 'output report'),
  };
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(options.workerVersion ?? '')) fail('expected active Worker version must be an explicit UUID');
  if (options.workerName !== WORKER_NAME) fail(`Worker must be ${WORKER_NAME}`);
  const candidateStat = await lstat(paths.packagePath).catch(() => null);
  if (!candidateStat?.isDirectory() || candidateStat.isSymbolicLink() || candidateStat.isReparsePoint?.()) fail('candidate package must be an existing, ordinary directory');
  paths.packagePath = await realpath(paths.packagePath);
  await assertOutsideGitCheckout(paths.packagePath);
  const missingInputs = [];
  for (const [key, label] of [['manifestPath', 'production asset manifest'], ['provenancePath', 'manifest provenance evidence'], ['allowlistPath', 'approved-change allowlist']]) {
    try { await access(paths[key]); } catch { missingInputs.push(`${label} is missing or unreadable: ${paths[key]}`); }
  }
  const reportParent = dirname(paths.reportPath);
  const parentStat = await lstat(reportParent).catch(() => null);
  if (!parentStat?.isDirectory()) fail('output report directory must already exist');
  if (isPathInside(paths.reportPath, paths.packagePath)) fail('report path cannot be inside the read-only candidate package');
  if (await access(paths.reportPath).then(() => true, () => false)) fail('report already exists; choose a new path');
  const workerEvidencePath = `${paths.reportPath}.worker-verification.json`;
  if (await access(workerEvidencePath).then(() => true, () => false)) fail('worker verification evidence path already exists; refusing to overwrite it');
  if (isPathInside(workerEvidencePath, paths.packagePath)) fail('worker evidence path cannot be inside the candidate package');
  return { ...paths, missingInputs, workerVersion: options.workerVersion.toLowerCase(), workerName: options.workerName, workerEvidencePath };
}
function runVerifier(paths) {
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', VERIFIER,
    '-ExpectedVersionId', paths.workerVersion, '-WorkerName', WORKER_NAME, '-ExpectedTrafficPercentage', '100',
    '-EvidencePath', paths.workerEvidencePath];
  if (paths.expectedSettings) args.push('-ExpectedConfigurationBase64', Buffer.from(JSON.stringify(paths.expectedSettings)).toString('base64'));
  if (paths.rollbackVersion) args.push('-ExpectedRollbackVersionId', paths.rollbackVersion);
  const result = spawnSync('powershell.exe', args, { encoding: 'utf8', windowsHide: true, timeout: 120000 });
  if (result.error) return { exitCode: null, stdout: '', stderr: '', launchErrorType: result.error.name };
  return { exitCode: result.status, stdout: cleanText(result.stdout), stderr: cleanText(result.stderr), launchErrorType: null };
}
function runExistingPreflight(paths) {
  const args = [EXISTING_PREFLIGHT, '--package', paths.packagePath, '--manifest', paths.manifestPath,
    '--evidence', paths.provenancePath, '--allowlist', paths.allowlistPath, '--worker-version', paths.workerVersion];
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', windowsHide: true, timeout: 120000 });
  if (result.error) return { exitCode: null, stdout: '', stderr: '', launchErrorType: result.error.name };
  return { exitCode: result.status, stdout: cleanText(result.stdout), stderr: cleanText(result.stderr), launchErrorType: null };
}
function parseAllowlist(text) {
  const doc = JSON.parse(text);
  if (!doc || doc.schema !== 'pcm-approved-changes/v1' || !Array.isArray(doc.changes)) fail('allowlist schema or changes list is invalid');
  for (const item of doc.changes) {
    if (!item || typeof item.path !== 'string' || typeof item.reason !== 'string' || !item.reason.trim() || !Object.hasOwn(item, 'before') || !Object.hasOwn(item, 'after')) fail('allowlist contains an incomplete approval entry');
  }
  return doc.changes.map(({ path, reason, before, after }) => ({ path, reason, before, after }));
}
function readVerificationEvidence(evidence) {
  if (!evidence) return null;
  return {
    result: evidence.result ?? 'INCOMPLETE',
    worker: evidence.worker ?? null,
    observedVersion: evidence.observed_version_id ?? null,
    allocations: Array.isArray(evidence.observed_production_allocations) ? evidence.observed_production_allocations.map((a) => ({
      versionId: a?.version_id?.value ?? null,
      percentage: a?.percentage?.value ?? null,
    })) : [],
    checks: Array.isArray(evidence.checks) ? evidence.checks.map((c) => ({ name: c.name, status: c.status, detail: c.detail })) : [],
    verifiedAtUtc: evidence.verified_at_utc ?? null,
  };
}
function classifyVerification(evidence, exitCode, launchErrorType) {
  if (launchErrorType || !evidence) return { status: 'INCOMPLETE', detail: launchErrorType ? `Could not launch Windows PowerShell verifier (${launchErrorType}).` : 'Verifier did not produce readable evidence.' };
  const checks = evidence.checks ?? [];
  const versionCheck = checks.find((c) => c.name === 'active version and traffic');
  const identity = checks.find((c) => c.name === 'version identity');
  const mismatch = checks.find((c) => c.status === 'MISMATCH');
  if (mismatch || versionCheck?.status === 'MISMATCH' || identity?.status === 'MISMATCH') return { status: 'MISMATCH', detail: mismatch?.detail ?? versionCheck?.detail ?? identity?.detail ?? 'Production version/traffic differs from expectation.' };
  if (exitCode !== 0 || checks.some((c) => c.status !== 'PASS')) return { status: 'INCOMPLETE', detail: 'One or more required Cloudflare checks did not pass.' };
  return { status: 'PASS', detail: 'Exact production version and 100% traffic, plus all available versioned checks, passed.' };
}
function extractDifferences(preflight) {
  const lines = `${preflight.stdout}\n${preflight.stderr}`.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  return lines.filter((line) => /^(APPROVED|BLOCKED) .+ \| /.test(line)).map((line) => ({ approved: line.startsWith('APPROVED '), summary: line }));
}
function reconcileApprovals(differences, approvals) {
  const used = new Set();
  return differences.map((diff) => {
    if (!diff.approved) return diff;
    const line = diff.summary;
    const exact = approvals.findIndex((item, index) => {
      const before = item.before === null ? 'ABSENT' : item.before;
      const after = item.after === null ? 'ABSENT' : item.after;
      const pathAndCategory = line.startsWith('APPROVED ') && line.slice(9).split(' | ')[0].endsWith(` ${item.path}`);
      const fingerprints = line.includes(` | ${before} -> ${after}`);
      if (pathAndCategory && fingerprints && !used.has(index)) { used.add(index); return true; }
      return false;
    });
    if (exact >= 0) return { ...diff, path: approvals[exact].path, reason: approvals[exact].reason, before: approvals[exact].before, after: approvals[exact].after };
    return { ...diff, approved: false, summary: `BLOCKED approval did not match the exact allowlist: ${line}` };
  });
}
function classifyPreflight(preflight, differences) {
  if (preflight.launchErrorType) return { status: 'INCOMPLETE', detail: `Could not launch the existing deployment preflight (${preflight.launchErrorType}).` };
  if (differences.some((d) => !d.approved)) return { status: 'MISMATCH', detail: 'The existing preflight found changes that are not exactly approved.' };
  if (preflight.exitCode === 0) return { status: 'PASS', detail: 'The existing deployment preflight accepted the manifest, evidence, package, and allowlist.' };
  const output = `${preflight.stdout}\n${preflight.stderr}`.trim();
  return { status: 'INCOMPLETE', detail: output ? output.split(/\r?\n/).find((line) => line.startsWith('BLOCKED:')) ?? 'The existing deployment preflight did not pass.' : 'The existing deployment preflight did not pass.' };
}
function overallStatus(verification, preflight, flagsStatus) {
  const statuses = [verification.status, preflight.status, flagsStatus];
  if (statuses.includes('MISMATCH')) return 'MISMATCH';
  if (statuses.includes('INCOMPLETE')) return 'INCOMPLETE';
  return 'PASS';
}
function renderReport(report) {
  const lines = [
    `OVERALL: ${report.status}`,
    `Worker: ${report.worker}`,
    `Active production version: ${report.production.observedVersion ?? 'unverified'}`,
    `Production traffic: ${report.production.allocations.map((a) => `${a.versionId ?? 'unknown'}=${a.percentage ?? 'unknown'}%`).join(', ') || 'unverified'}`,
    `Candidate package: ${report.candidatePackage}`,
    `Preflight: ${report.preflight.status} — ${report.preflight.detail}`,
    `Cloudflare verification: ${report.cloudflareVerification.status} — ${report.cloudflareVerification.detail}`,
    `Compatibility flags: ${report.compatibilityFlags.status} — ${report.compatibilityFlags.detail}`,
    `File comparison result: ${report.fileComparisonResult}`,
    `Evidence verification status: ${report.evidenceVerificationStatus}`,
    `Acceptance record: ${report.acceptanceRecord?.status ?? 'NOT CHECKED'} — ${report.acceptanceRecord?.detail ?? 'not supplied'}`,
    `Accepted limitations: ${report.acceptedLimitations?.filter((item) => item.accepted).map((item) => item.id).join(', ') || '(none)'}`,
    `Exact approved changes: ${report.approvedChanges.length ? report.approvedChanges.map((c) => c.path).join(', ') : '(none)'}`,
    `Unexpected differences: ${report.unexpectedDifferences.length ? report.unexpectedDifferences.map((d) => d.summary).join(' ; ') : '(none reported)'}`,
    `Missing evidence: ${report.missingEvidence.length ? report.missingEvidence.join(' ; ') : '(none reported)'}`,
    `Known rollback version: ${report.rollbackVersion}`,
    `Ready for human review: ${report.readyForHumanReview ? 'YES' : 'NO'}`,
    'Deployment-ready: NO (promotion requires separate explicit approval and all safeguards to pass)',
  ];
  return lines.join('\n');
}

async function ensureOwnerInputs(options) {
  let selectionHash = null;
  if (options.selectionPath) {
    if (options.baselinePath || options.acceptancePath || options.workerVersion) fail('selection cannot be combined with baseline, acceptance, or version overrides');
    selectionHash = createHash('sha256').update(await readFile(requiredPath(options.selectionPath, 'explicit selection'))).digest('hex');
    options = { ...options, ...await readAcceptedSelection(requiredPath(options.selectionPath, 'explicit selection')) };
  }
  const paths = {
    packagePath: requiredPath(options.packagePath, 'candidate package'),
    baselinePath: requiredPath(options.baselinePath, 'owner-attested baseline'),
    allowlistPath: requiredPath(options.allowlistPath, 'approved-change allowlist'),
    reportPath: requiredPath(options.reportPath, 'output report'),
  };
  if (options.acceptancePath !== undefined) paths.acceptancePath = requiredPath(options.acceptancePath, 'baseline acceptance record');
  const identity = await readBaselineIdentity(paths.baselinePath);
  if (options.workerVersion !== undefined && options.workerVersion !== identity.version) fail('explicit version differs from the selected baseline');
  options.workerVersion = identity.version;
  if (options.workerName !== WORKER_NAME) fail(`Worker must be ${WORKER_NAME}`);
  const candidateStat = await lstat(paths.packagePath).catch(() => null);
  if (!candidateStat?.isDirectory() || candidateStat.isSymbolicLink() || candidateStat.isReparsePoint?.()) fail('candidate package must be an existing, ordinary directory');
  paths.packagePath = await realpath(paths.packagePath);
  await assertOutsideGitCheckout(paths.packagePath);
  const baselineStat = await lstat(paths.baselinePath).catch(() => null);
  if (!baselineStat?.isFile() || baselineStat.isSymbolicLink() || baselineStat.isReparsePoint?.()) fail('owner-attested baseline must be an existing, ordinary file');
  paths.baselinePath = await realpath(paths.baselinePath);
  if (paths.acceptancePath) {
    const acceptanceStat = await lstat(paths.acceptancePath).catch(() => null);
    if (!acceptanceStat?.isFile() || acceptanceStat.isSymbolicLink() || acceptanceStat.isReparsePoint?.()) fail('baseline acceptance record must be an existing, ordinary file');
    paths.acceptancePath = await realpath(paths.acceptancePath);
    if (isPathInside(paths.acceptancePath, paths.packagePath)) fail('acceptance record cannot be inside the candidate package');
  }
  if (isPathInside(paths.baselinePath, paths.packagePath)) fail('baseline record cannot be inside the read-only candidate package');
  try {
    const hint = JSON.parse(await readFile(paths.baselinePath, 'utf8'));
    if (typeof hint?.package?.root === 'string' && isAbsolute(hint.package.root)) {
      const hintedRoot = resolve(hint.package.root);
      if (isPathInside(paths.reportPath, hintedRoot) || isPathInside(`${paths.reportPath}.worker-verification.json`, hintedRoot)) fail('report and verifier evidence paths cannot be inside the read-only owner baseline package');
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('report and verifier evidence paths')) throw error;
    // Baseline validation reports malformed JSON after checking any recoverable root hint.
  }
  try { await access(paths.allowlistPath); } catch { fail(`approved-change allowlist is missing or unreadable: ${paths.allowlistPath}`); }
  const allowlistStat = await lstat(paths.allowlistPath).catch(() => null);
  if (!allowlistStat?.isFile() || allowlistStat.isSymbolicLink() || allowlistStat.isReparsePoint?.()) fail('approved-change allowlist must be an existing, ordinary file');
  const reportParent = dirname(paths.reportPath);
  const parentStat = await lstat(reportParent).catch(() => null);
  if (!parentStat?.isDirectory()) fail('output report directory must already exist');
  if (isPathInside(paths.reportPath, paths.packagePath)) fail('report path cannot be inside the read-only candidate package');
  if (await access(paths.reportPath).then(() => true, () => false)) fail('report already exists; choose a new path');
  paths.workerEvidencePath = `${paths.reportPath}.worker-verification.json`;
  if (await access(paths.workerEvidencePath).then(() => true, () => false)) fail('worker verification evidence path already exists; refusing to overwrite it');
  if (isPathInside(paths.workerEvidencePath, paths.packagePath)) fail('worker evidence path cannot be inside the candidate package');
  return { ...paths, workerVersion: options.workerVersion.toLowerCase(), workerName: options.workerName, selectionPath: options.selectionPath, selectionHash };
}

function classifyOwnerCloudflare(evidence, run, version, startedAt, completedAt, baselineSummary) {
  if (run?.launchErrorType || !evidence) return { status: 'INCOMPLETE', canCompare: false, detail: run?.launchErrorType ? `Could not launch the authenticated Cloudflare verifier (${run.launchErrorType}).` : 'Fresh Cloudflare verification evidence is missing or unreadable.' };
  const checks = evidence.checks ?? [];
  const check = (name) => checks.find((item) => item.name === name);
  const mismatches = checks.filter((item) => item.status === 'MISMATCH');
  const versionApi = (evidence.api_evidence ?? []).find((item) => typeof item.endpoint === 'string' && item.endpoint.includes(`/workers/scripts/${WORKER_NAME}/versions/${version}`));
  const deploymentsApi = (evidence.api_evidence ?? []).find((item) => typeof item.endpoint === 'string' && item.endpoint.includes(`/workers/scripts/${WORKER_NAME}/deployments`));
  const apiOk = (item) => item?.endpoint?.startsWith('https://api.cloudflare.com/client/v4/accounts/') && item.http_status === 200 && item.success === true;
  const allocations = evidence.observed_production_allocations;
  const exactTraffic = Array.isArray(allocations) && allocations.length === 1
    && allocations[0]?.version_id?.presence === 'present' && allocations[0]?.version_id?.type === 'string'
    && allocations[0]?.version_id?.value === version && allocations[0]?.percentage?.presence === 'present'
    && allocations[0]?.percentage?.type === 'number' && allocations[0]?.percentage?.value === 100;
  const timestamp = Date.parse(evidence.verified_at_utc ?? '');
  const fresh = Number.isFinite(timestamp) && timestamp >= startedAt.getTime() - 5 * 60_000 && timestamp <= completedAt.getTime() + 60_000;
  const requiredChecks = ['active version and traffic', 'version identity', 'compatibility date', 'binding names and types', 'version source fingerprint', 'versioned configuration scope'];
  const missingChecks = requiredChecks.filter((name) => check(name)?.status !== 'PASS');
  const identityExact = evidence.worker === WORKER_NAME && evidence.expected_version_id === version && evidence.expected_traffic_percentage === 100 && evidence.observed_version_id === version;
  const verifierEvidenceOk = typeof evidence.provenance === 'string' && evidence.provenance.includes('Cloudflare v4 API GET')
    && apiOk(versionApi) && apiOk(deploymentsApi) && versionApi.result?.id?.value === version;
  const versionResult = versionApi?.result;
  const expectedSettings = baselineSummary.expectedSettings;
  const expectedBindings = [expectedSettings.asset_binding, ...expectedSettings.secret_binding_names_types].sort();
  const actualBindings = Array.isArray(versionResult?.bindings) ? versionResult.bindings.map((item) => `${item?.name?.value}:${item?.type?.value}`).sort() : [];
  const versionedSettingsAgree = versionResult?.compatibility_date?.presence === 'present'
    && versionResult.compatibility_date.type === 'string' && versionResult.compatibility_date.value === expectedSettings.compatibility_date
    && versionResult?.script_etag?.presence === 'present' && versionResult.script_etag.type === 'string'
    && versionResult.script_etag.value === baselineSummary.step15VersionResult?.script_etag?.value
    && actualBindings.length === expectedBindings.length && actualBindings.every((item, index) => item === expectedBindings[index]);
  const wrongProduction = (evidence.observed_version_id && evidence.observed_version_id !== version)
    || (Array.isArray(allocations) && allocations.some((item) => item?.version_id?.value !== version || item?.percentage?.value !== 100))
    || mismatches.some((item) => item.name === 'active version and traffic' || item.name === 'version identity');
  if (wrongProduction) return { status: 'MISMATCH', canCompare: false, detail: 'Fresh Cloudflare evidence reports a production version or traffic allocation different from the requested baseline.' };
  if (evidence.result === 'MISMATCH') return { status: 'MISMATCH', canCompare: false, detail: 'Fresh Cloudflare verifier reported a production mismatch.' };
  if (!['PASS', 'BLOCKED'].includes(evidence.result)) return { status: 'INCOMPLETE', canCompare: false, detail: 'Fresh Cloudflare verifier result is missing or malformed.' };
  const requiredMismatch = mismatches.find((item) => requiredChecks.includes(item.name));
  if (requiredMismatch) return { status: 'MISMATCH', canCompare: false, detail: `Fresh Cloudflare check mismatch: ${requiredMismatch.name} — ${requiredMismatch.detail}` };
  if (fresh && identityExact && exactTraffic && verifierEvidenceOk && !versionedSettingsAgree) return { status: 'MISMATCH', canCompare: false, detail: 'Fresh versioned Worker settings or script fingerprint do not match the retained baseline evidence.' };
  if (baselineSummary.retained && fresh && identityExact && exactTraffic && verifierEvidenceOk) {
    const flags = versionResult?.compatibility_flags;
    const documentedOmission = compatibilityFlagsMatchEvidence(evidence, expectedSettings.compatibility_flags);
    const explicitFlags = flags?.presence === 'present' && flags.type === 'array' && Array.isArray(flags.value) && flags.value.every((f) => typeof f === 'string' && f.trim());
    if (flags?.presence === 'missing' && flags.path === 'resources.script_runtime.compatibility_flags'
      && flags.omitted_interpreted_as_empty !== true && flags?.value == null
      && flags?.type === 'missing' && evidence.checks?.find((item) => item.name === 'compatibility flags')?.status === 'BLOCKED'
      && Array.isArray(expectedSettings.compatibility_flags) && expectedSettings.compatibility_flags.length === 0) {
      // Retained historical records may preserve an older blocked verification. A fresh corrected PASS is independently classified below.
    } else if (!documentedOmission && !explicitFlags) return { status: 'INCOMPLETE', canCompare: false, detail: 'Exact-version compatibility flags are malformed or missing outside the corrected verifier evidence contract.' };
    if (evidence.checks?.find((item) => item.name === 'compatibility flags')?.status === 'PASS' && !documentedOmission && !explicitFlags) return { status: 'INCOMPLETE', canCompare: false, detail: 'Verifier PASS does not bind valid exact-version compatibility-flags evidence.' };
    if (explicitFlags && JSON.stringify([...flags.value].sort()) !== JSON.stringify([...expectedSettings.compatibility_flags].sort())) return { status: 'MISMATCH', canCompare: false, detail: 'Exact-version compatibility flags differ from baseline intent.' };
    if (documentedOmission && evidence.checks?.find((item) => item.name === 'compatibility flags')?.status !== 'PASS') return { status: 'INCOMPLETE', canCompare: false, detail: 'Documented omission was not accepted by the corrected production verifier.' };
    const assets = versionResult?.asset_settings;
    const config = expectedSettings.assets_config;
    if (!assets || !versionResult.redirects_sha256?.value) return { status: 'INCOMPLETE', canCompare: false, detail: 'Fresh exact-version asset settings or redirect evidence is missing.' };
    if (Object.entries(config).some(([key, value]) => assets[key]?.presence !== 'present' || assets[key].value !== value)
      || versionResult.redirects_sha256.value !== expectedSettings.redirects_sha256) return { status: 'MISMATCH', canCompare: false, detail: 'Fresh asset settings or redirect hash differ from the baseline.' };
    const rollback = evidence.api_evidence?.find((e) => e.endpoint?.endsWith(`/versions/${baselineSummary.rollbackVersion}`));
    if (!apiOk(rollback) || rollback.result?.id?.value !== baselineSummary.rollbackVersion) return { status: 'INCOMPLETE', canCompare: false, detail: 'Fresh rollback version identity is missing or inconsistent.' };
  }
  const flags = check('compatibility flags');
  const exitCodeOk = run.exitCode === 0 || (run.exitCode === 3 && flags?.status === 'BLOCKED');
  if (!fresh || !identityExact || !exactTraffic || !verifierEvidenceOk || missingChecks.length || !exitCodeOk) {
    return { status: 'INCOMPLETE', canCompare: false, detail: `Fresh authenticated version/traffic verification is incomplete${missingChecks.length ? `; required checks not passed: ${missingChecks.join(', ')}` : ''}.` };
  }
  if (mismatches.length) return { status: 'MISMATCH', canCompare: true, detail: mismatches.map((item) => `${item.name}: ${item.detail}`).join('; ') };
  const flagsIncomplete = flags?.status !== 'PASS';
  return { status: 'PASS', canCompare: true, detail: `Fresh authenticated Cloudflare GET evidence confirms the requested version at 100% traffic and required versioned checks.${flagsIncomplete ? ' Compatibility flags are omitted at the documented API path and remain unverified under the matching retained baseline limitation.' : ''}`, flagsStatus: flagsIncomplete ? 'INCOMPLETE' : 'PASS', flagsDetail: flags?.detail ?? 'Compatibility flags were not verified.' };
}

function ownerEvidenceStatus(cloudflare, classification = 'OWNER-ATTESTED') {
  const flags = cloudflare.flagsStatus === 'PASS' ? 'compatibility flags were explicitly verified' : `compatibility flags are incomplete (${cloudflare.flagsDetail ?? 'not explicitly returned'})`;
  const assetDetail = classification === 'RECOVERED-PRODUCTION'
    ? 'RECOVERED-PRODUCTION package hashes are linked by recovery evidence but are not an independently retrieved Cloudflare asset inventory'
    : 'OWNER-ATTESTED local asset baseline is not an independently retrieved Cloudflare inventory';
  return { status: 'INCOMPLETE', detail: `${assetDetail}; ${flags}.` };
}

function renderOwnerReport(report) {
  return [
    `Overall: ${report.status}`,
    `Comparison result: ${report.comparisonResult}`,
    `Evidence status: ${report.evidenceStatus}`,
    `Worker/version: ${report.worker} / ${report.expectedProductionVersion}`,
    `Active production version: ${report.production.observedVersion ?? 'unverified'}`,
    `Production traffic: ${report.production.allocations.map((item) => `${item.versionId ?? 'unknown'}=${item.percentage ?? 'unknown'}%`).join(', ') || 'unverified'}`,
    `Baseline classification: ${report.baselineClassification}`,
    `Candidate package: ${report.candidatePackage}`,
    `File comparison result: ${report.fileComparisonResult}`,
    `Cloudflare verification: ${report.cloudflareVerification.status} — ${report.cloudflareVerification.detail}`,
    `Evidence verification status: ${report.evidenceVerificationStatus}`,
    `Evidence: ${report.evidenceStatus} — ${report.evidenceDetail}`,
    `Compatibility flags: ${report.compatibilityFlags.status} — ${report.compatibilityFlags.detail}`,
    `Acceptance record: ${report.acceptanceRecord.status} — ${report.acceptanceRecord.detail}`,
    `Accepted limitations: ${report.acceptedLimitations.filter((item) => item.accepted).map((item) => item.id).join(', ') || '(none)'}`,
    `Eligible for human deployment review: ${report.eligibilityForHumanDeploymentReview ? 'YES' : 'NO'}`,
    `Approved changes: ${report.approvedChanges.length ? report.approvedChanges.map((item) => item.path).join(', ') : '(none)'}`,
    `Unexpected differences: ${report.unexpectedDifferences.length ? report.unexpectedDifferences.map((item) => `${item.category} ${item.path} ${item.before ?? 'ABSENT'} -> ${item.after ?? 'ABSENT'}`).join(' ; ') : '(none)'}`,
    `Missing evidence: ${report.missingEvidence.length ? report.missingEvidence.join(' ; ') : '(none reported)'}`,
    `Explicit user approval required to proceed with known limitations: ${report.explicitUserApprovalRequired ? 'YES' : 'NO'}`,
    'Deployment authorization: NOT GRANTED',
  ].join('\n');
}

async function runOwnerAttestedPreflight(options, dependencies) {
  const paths = await ensureOwnerInputs(options);
  let baselineValidation;
  let baselineSummary;
  try {
    baselineValidation = await inspectOwnerBaseline({ baselinePath: paths.baselinePath, workerVersion: paths.workerVersion });
    const baselineBytes = await readFile(paths.baselinePath);
    baselineSummary = { classification: baselineValidation.classification, recovered: baselineValidation.recovered === true, limited: baselineValidation.limited === true,
      limitations: baselineValidation.limitations ?? [], workerVersion: baselineValidation.workerVersion, packageRoot: baselineValidation.packageRoot,
      filesVerified: baselineValidation.filesVerified, assetsVerifiedAgainstLocalManifest: baselineValidation.assetsVerifiedAgainstLocalManifest,
      baselineSha256: createHash('sha256').update(baselineBytes).digest('hex') };
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Owner-attested baseline validation failed.';
    const report = {
      schema: 'pcm-unified-deployment-preflight-owner-attested/v1', generatedAtUtc: new Date().toISOString(), status: 'MISMATCH',
      comparisonResult: 'MISMATCH', comparisonEvaluated: false, comparisonDetail: `Candidate comparison was not run: ${detail}`,
      evidenceStatus: 'INCOMPLETE', evidenceDetail: 'The baseline record or its package hashes did not validate.',
      baseline: { classification: 'OWNER-ATTESTED' }, baselineClassification: 'OWNER-ATTESTED', worker: WORKER_NAME,
      expectedProductionVersion: paths.workerVersion, candidatePackage: paths.packagePath,
      production: { observedVersion: null, allocations: [] }, cloudflareVerification: { status: 'INCOMPLETE', detail: 'Fresh API check was skipped because the baseline failed local integrity validation.' },
      compatibilityFlags: { status: 'INCOMPLETE', detail: 'No fresh Cloudflare evidence was requested.' }, approvedChanges: [], unexpectedDifferences: [], observedDifferences: [],
      fileComparisonResult: 'MISMATCH', evidenceVerificationStatus: 'INCOMPLETE', acceptedLimitations: ACCEPTABLE_BASELINE_LIMITATIONS.map((id) => ({ id, status: 'INCOMPLETE', accepted: false })),
      acceptanceRecord: { status: options.acceptancePath ? 'NOT_CHECKED' : 'MISSING', detail: 'Acceptance was not evaluated because baseline integrity validation failed.' },
      missingEvidence: [detail], explicitUserApprovalRequired: true, deploymentAuthorization: 'NOT GRANTED',
      eligibilityForHumanDeploymentReview: false, readyForHumanReviewWithLimitations: false, deploymentReady: false, rollbackVersion: null,
      workerVerificationEvidencePath: paths.workerEvidencePath, verifierOutput: { exitCode: null, checks: [], diagnosticText: '' },
    };
    await writeFile(paths.reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
    const text = renderOwnerReport(report); if (dependencies.print !== false) console.log(text);
    return { ...report, reportPath: paths.reportPath, text };
  }
  if (isPathInside(paths.reportPath, baselineSummary.packageRoot) || isPathInside(paths.workerEvidencePath, baselineSummary.packageRoot)) fail('report and verifier evidence paths cannot be inside the read-only owner baseline package');
  if (paths.acceptancePath && isPathInside(paths.acceptancePath, baselineSummary.packageRoot)) fail('acceptance record cannot be inside the read-only owner baseline package');
  let acceptance = { status: 'MISSING', detail: 'No human acceptance record was supplied.', acceptedLimitations: [] };
  let acceptanceHash = null;
  if (paths.acceptancePath) {
    try {
      const acceptanceBytes = await readFile(paths.acceptancePath);
      acceptanceHash = createHash('sha256').update(acceptanceBytes).digest('hex');
      acceptance = validateBaselineAcceptance({
        bytes: acceptanceBytes,
        baselineBytes: await readFile(paths.baselinePath),
        baselineHash: baselineSummary.baselineSha256,
        workerName: WORKER_NAME,
        workerVersion: paths.workerVersion,
      });
    } catch {
      acceptance = { status: 'INVALID', detail: 'Acceptance record is unreadable.', acceptedLimitations: [] };
    }
  }
  paths.expectedSettings = baselineValidation.expectedSettings;
  paths.rollbackVersion = baselineValidation.rollbackVersion;
  const startedAt = new Date();
  const runCloudflare = dependencies.runVerifier ?? runVerifier;
  const verificationRun = await runCloudflare(paths);
  const completedAt = new Date();
  let rawEvidence = null;
  try { rawEvidence = JSON.parse(await readFile(paths.workerEvidencePath, 'utf8')); } catch { /* report incomplete below */ }
  const production = readVerificationEvidence(rawEvidence);
  const cloudflare = classifyOwnerCloudflare(rawEvidence, verificationRun, paths.workerVersion, startedAt, completedAt, baselineValidation);
  let comparison = { result: 'MISMATCH', evaluated: false, detail: 'Candidate comparison was not run because fresh Cloudflare version and traffic verification did not pass.', differences: [], unexpected: [], staleAllowlistPaths: [], approvedChanges: [], baseline: baselineSummary };
  let baselineError = null;
  if (cloudflare.canCompare) {
    try {
      comparison = await compareOwnerAttestedBaseline({ candidatePath: paths.packagePath, baselinePath: paths.baselinePath, allowlistPath: paths.allowlistPath, workerVersion: paths.workerVersion });
    } catch (error) {
      baselineError = error instanceof Error ? error.message : 'Owner-attested baseline validation failed.';
      comparison = { ...comparison, detail: baselineError, evaluated: false };
    }
  }
  if (createHash('sha256').update(await readFile(paths.baselinePath)).digest('hex') !== baselineSummary.baselineSha256) {
    comparison = { ...comparison, result: 'MISMATCH', evaluated: false, detail: 'Baseline changed during verification.' };
    baselineError = 'Baseline changed during verification.';
    acceptance = { status: 'MISMATCH', detail: baselineError, acceptedLimitations: [] };
  }
  if (paths.acceptancePath) {
    const finalBytes = await readFile(paths.acceptancePath).catch(() => null);
    if (!finalBytes || createHash('sha256').update(finalBytes).digest('hex') !== acceptanceHash) {
      acceptance = { status: 'MISMATCH', detail: 'Acceptance changed during verification.', acceptedLimitations: [] };
    } else if (!baselineError) {
      acceptance = validateBaselineAcceptance({ bytes: finalBytes, baselineBytes: await readFile(paths.baselinePath), baselineHash: baselineSummary.baselineSha256, workerName: WORKER_NAME, workerVersion: paths.workerVersion });
    }
  }
  if (paths.selectionPath && createHash('sha256').update(await readFile(paths.selectionPath)).digest('hex') !== paths.selectionHash) {
    acceptance = { status: 'MISMATCH', detail: 'Baseline selection changed during verification.', acceptedLimitations: [] };
  }
  const flagsCheck = rawEvidence?.checks?.find((item) => item.name === 'compatibility flags');
  const flagsVerified = flagsCheck?.status === 'PASS' && cloudflare.status === 'PASS'
    && compatibilityFlagsMatchEvidence(rawEvidence, baselineValidation.expectedSettings.compatibility_flags);
  const compatibilityFlags = { status: flagsVerified ? 'PASS' : 'INCOMPLETE', detail: flagsCheck?.detail ?? cloudflare.flagsDetail ?? 'Exact-version compatibility flags were not explicitly verified.' };
  const evidenceStatus = 'INCOMPLETE';
  const status = comparison.result === 'MISMATCH' || cloudflare.status === 'MISMATCH' ? 'MISMATCH' : 'INCOMPLETE';
  const missingEvidence = [baselineSummary.recovered
    ? 'Baseline asset hashes are package-linked local records, not an independently retrieved Cloudflare asset inventory.'
    : 'Baseline asset hashes are owner-attested local records, not an independently retrieved Cloudflare asset inventory.'];
  if (baselineSummary.limitations.length) missingEvidence.push('Behavioral verification remains INCOMPLETE for accepted route-specific limitations.');
  if (compatibilityFlags.status === 'INCOMPLETE') missingEvidence.push('Compatibility flags remain INCOMPLETE unless an exact-version Cloudflare response explicitly verifies them.');
  if (cloudflare.status !== 'PASS') missingEvidence.push(cloudflare.detail);
  if (baselineError) missingEvidence.push(`Owner-attested baseline was rejected: ${baselineError}`);
  if (compatibilityFlags.status === 'INCOMPLETE') missingEvidence.push(`Compatibility flags: ${compatibilityFlags.detail}`);
  if (comparison.staleAllowlistPaths?.length) missingEvidence.push(`Stale allowlist entries: ${comparison.staleAllowlistPaths.join(', ')}`);
  const limitationIds = compatibilityFlags.status === 'INCOMPLETE'
    ? [...ACCEPTABLE_BASELINE_LIMITATIONS]
    : ACCEPTABLE_BASELINE_LIMITATIONS.filter((id) => id !== 'compatibility-flags-unavailable');
  limitationIds.push(...baselineSummary.limitations.filter(item=>item.status==='INCOMPLETE').map((item) => item.id));
  const acceptedLimitations = limitationIds.map((id) => ({
    id, status: 'INCOMPLETE', accepted: acceptance.status === 'ACCEPTED' && acceptance.acceptedLimitations.includes(id),
  }));
  const nonAcceptedGaps = missingEvidence.filter((item) => !item.startsWith('Baseline asset hashes are owner-attested')
    && !item.startsWith('Baseline asset hashes are package-linked')
    && !(baselineSummary.limitations.length && item === 'Behavioral verification remains INCOMPLETE for accepted route-specific limitations.'
      && baselineSummary.limitations.every(limitation=>acceptedLimitations.some(accepted=>accepted.id===limitation.id&&accepted.accepted)))
    && !item.startsWith('Compatibility flags remain INCOMPLETE') && !item.startsWith('Compatibility flags:'));
  const eligibleForHumanReview = acceptance.status === 'ACCEPTED'
    && comparison.result === 'PASS' && comparison.evaluated && cloudflare.status === 'PASS'
    && acceptedLimitations.every((item) => item.status === 'PASS' || item.accepted) && nonAcceptedGaps.length === 0;
  const report = {
    schema: 'pcm-unified-deployment-preflight-owner-attested/v1',
    generatedAtUtc: new Date().toISOString(),
    status,
    comparisonResult: comparison.result,
    comparisonEvaluated: comparison.evaluated,
    comparisonDetail: comparison.detail,
    evidenceStatus,
    evidenceDetail: ownerEvidenceStatus(cloudflare, baselineSummary.classification).detail,
    baseline: { ...comparison.baseline, classification: baselineSummary.classification, recovered: baselineSummary.recovered, limited: baselineSummary.limited,
      limitations: baselineSummary.limitations, baselineSha256: baselineSummary.baselineSha256 },
    baselineLimitations: baselineSummary.limitations.length ? { behavioralVerification: 'INCOMPLETE', items: baselineSummary.limitations } : { behavioralVerification: 'NOT LIMITED', items: [] },
    baselineClassification: baselineSummary.classification,
    worker: WORKER_NAME,
    expectedProductionVersion: paths.workerVersion,
    candidatePackage: paths.packagePath,
    production: production ?? { observedVersion: null, allocations: [] },
    cloudflareVerification: { status: cloudflare.status, detail: cloudflare.detail },
    compatibilityFlags,
    fileComparisonResult: comparison.result,
    evidenceVerificationStatus: 'INCOMPLETE',
    acceptedLimitations,
    acceptanceRecord: { status: acceptance.status, detail: acceptance.detail, approver: acceptance.approver ?? null, approverRole: acceptance.approverRole ?? null, approvedAt: acceptance.approvedAt ?? null, reviewBy: acceptance.reviewBy ?? null },
    approvedChanges: comparison.approvedChanges ?? [],
    unexpectedDifferences: comparison.unexpected ?? [],
    observedDifferences: comparison.differences ?? [],
    staleAllowlistPaths: comparison.staleAllowlistPaths ?? [],
    missingEvidence,
    explicitUserApprovalRequired: true,
    deploymentAuthorization: 'NOT GRANTED',
    eligibilityForHumanDeploymentReview: eligibleForHumanReview,
    readyForHumanReviewWithLimitations: eligibleForHumanReview,
    deploymentReady: false,
    rollbackVersion: cloudflare.status === 'PASS' && rawEvidence?.api_evidence?.some((e) => e.endpoint?.endsWith(`/versions/${baselineValidation.rollbackVersion}`) && e.http_status === 200 && e.success === true && e.result?.id?.value === baselineValidation.rollbackVersion) ? baselineValidation.rollbackVersion : null,
    recordedRollbackVersion: baselineValidation.rollbackVersion,
    technicalVerificationResult: comparison.result === 'PASS' && cloudflare.status === 'PASS' ? 'PASS' : status,
    baselineAuthoritative: acceptance.status === 'ACCEPTED',
    approvalRequested: false,
    verifierEvidenceStatus: rawEvidence?.result ?? 'INCOMPLETE',
    workerVerificationEvidencePath: paths.workerEvidencePath,
    verifierOutput: { exitCode: verificationRun.exitCode ?? null, checks: production?.checks ?? [], diagnosticText: cleanText(verificationRun.stdout ?? '') },
  };
  await writeFile(paths.reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  const text = renderOwnerReport(report);
  if (dependencies.print !== false) console.log(text);
  return { ...report, reportPath: paths.reportPath, text };
}

export async function runUnifiedPreflight(options, dependencies = {}) {
  if (options.baselineMode === 'owner-attested') return runOwnerAttestedPreflight(options, dependencies);
  if (options.baselineMode !== undefined) fail('baseline mode must be owner-attested when explicitly selected');
  const paths = await ensureInputs(options);
  if (paths.missingInputs.length) {
    const report = {
      schema: 'pcm-unified-deployment-preflight/v1', generatedAtUtc: new Date().toISOString(), status: 'INCOMPLETE',
      worker: WORKER_NAME, expectedProductionVersion: paths.workerVersion, candidatePackage: paths.packagePath,
      production: { observedVersion: null, allocations: [] },
      cloudflareVerification: { status: 'INCOMPLETE', detail: 'Skipped because required baseline inputs are missing or unreadable.' },
      preflight: { status: 'INCOMPLETE', detail: 'Existing preflight was not run without required evidence.' },
      compatibilityFlags: { status: 'INCOMPLETE', detail: 'No version-linked compatibility-flags evidence was available.' },
      approvedChanges: [], unexpectedDifferences: [], observedDifferences: [], missingEvidence: paths.missingInputs,
      manifestAuthentication: 'not established; no local manifest is treated as authenticated', rollbackVersion: null,
      readyForHumanReview: false, deploymentReady: false,
      workerVerificationEvidencePath: paths.workerEvidencePath,
      verifierOutput: { exitCode: null, checks: [], diagnosticText: '' }, existingPreflightOutput: { exitCode: null, diagnosticText: '' },
    };
    await writeFile(paths.reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
    const text = renderReport(report); if (dependencies.print !== false) console.log(text);
    return { ...report, reportPath: paths.reportPath, text };
  }
  const runCloudflare = dependencies.runVerifier ?? runVerifier;
  const runChecker = dependencies.runPreflight ?? runExistingPreflight;
  const verificationRun = await runCloudflare(paths);
  let rawEvidence = null;
  try { rawEvidence = JSON.parse(await readFile(paths.workerEvidencePath, 'utf8')); } catch { }
  const production = readVerificationEvidence(rawEvidence);
  const verification = classifyVerification(production, verificationRun.exitCode, verificationRun.launchErrorType);
  const preflightRun = await runChecker(paths);
  let differences = extractDifferences(preflightRun);
  let approvedChanges = [];
  let allowlistStatus = 'PASS';
  try { approvedChanges = parseAllowlist(await readFile(paths.allowlistPath, 'utf8')); }
  catch (error) { allowlistStatus = 'INCOMPLETE'; approvedChanges = []; }
  differences = reconcileApprovals(differences, approvedChanges);
  const preflight = classifyPreflight(preflightRun, differences);
  const flagsCheck = production?.checks.find((c) => c.name === 'compatibility flags');
  const compatibilityFlags = flagsCheck?.status === 'PASS' && compatibilityFlagsMatchEvidence(rawEvidence, [])
    ? { status: 'PASS', detail: flagsCheck.detail }
    : { status: 'INCOMPLETE', detail: flagsCheck?.detail ?? 'No version-linked compatibility-flags evidence was available.' };
  const missingEvidence = [];
  if (preflight.status === 'INCOMPLETE') missingEvidence.push(preflight.detail);
  if (preflight.status === 'INCOMPLETE') missingEvidence.push('Production asset manifest provenance is not authenticated to the exact active version by the configured trust anchor.');
  if (verification.status === 'INCOMPLETE') missingEvidence.push(verification.detail);
  if (compatibilityFlags.status === 'INCOMPLETE') missingEvidence.push('Compatibility flags are omitted by the exact-version API and are not assumed empty.');
  if (allowlistStatus !== 'PASS') missingEvidence.push('The allowlist is malformed or incomplete.');
  const status = overallStatus(verification, preflight, compatibilityFlags);
  const ready = status === 'PASS' && allowlistStatus === 'PASS' && differences.every((d) => d.approved);
  const report = {
    schema: 'pcm-unified-deployment-preflight/v1',
    generatedAtUtc: new Date().toISOString(),
    status,
    worker: WORKER_NAME,
    expectedProductionVersion: paths.workerVersion,
    candidatePackage: paths.packagePath,
    production: production ?? { observedVersion: null, allocations: [] },
    cloudflareVerification: verification,
    preflight,
    compatibilityFlags,
    approvedChanges: differences.filter((d) => d.approved).map((d) => ({ path: d.path, reason: d.reason, before: d.before, after: d.after })),
    unexpectedDifferences: differences.filter((d) => !d.approved),
    observedDifferences: differences,
    missingEvidence,
    manifestAuthentication: preflight.status === 'PASS' ? 'verified by existing preflight' : 'not established; no local manifest is treated as authenticated',
    rollbackVersion: null,
    readyForHumanReview: ready,
    deploymentReady: false,
    workerVerificationEvidencePath: paths.workerEvidencePath,
    verifierOutput: { exitCode: verificationRun.exitCode, checks: production?.checks ?? [], diagnosticText: verificationRun.stdout ?? '' },
    existingPreflightOutput: { exitCode: preflightRun.exitCode, diagnosticText: `${preflightRun.stdout ?? ''}\n${preflightRun.stderr ?? ''}`.trim() },
  };
  const json = `${JSON.stringify(report, null, 2)}\n`;
  await writeFile(paths.reportPath, json, { flag: 'wx' });
  const text = renderReport(report);
  if (dependencies.print !== false) console.log(text);
  return { ...report, reportPath: paths.reportPath, text };
}

function parseArgs(argv) {
  const allowed = new Set(['--package', '--worker-version', '--worker', '--allowlist', '--manifest', '--provenance', '--report', '--baseline-mode', '--baseline', '--acceptance', '--selection']);
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    if (!allowed.has(key) || !argv[i + 1] || argv[i + 1].startsWith('--') || Object.hasOwn(args, key)) fail(`invalid or duplicate argument: ${key}`);
    args[key] = argv[i + 1];
  }
  if (args['--baseline-mode'] === 'owner-attested') {
    const required = ['--package', '--worker', '--allowlist', '--report', '--baseline-mode'];
    if (!args['--selection'] && !args['--baseline']) fail('an explicit --baseline or accepted --selection is required');
    for (const key of required) if (!args[key]) fail(`required argument missing: ${key}`);
    if (args['--manifest'] || args['--provenance']) fail('--manifest and --provenance are not accepted in owner-attested mode');
    return { selectionPath: args['--selection'], baselineMode: 'owner-attested', packagePath: args['--package'], workerVersion: args['--worker-version'], workerName: args['--worker'], allowlistPath: args['--allowlist'], baselinePath: args['--baseline'], acceptancePath: args['--acceptance'], reportPath: args['--report'] };
  }
  if (args['--baseline-mode'] || args['--baseline'] || args['--acceptance'] || args['--selection']) fail('owner-attested baseline inputs require --baseline-mode owner-attested');
  const required = ['--package', '--worker-version', '--worker', '--allowlist', '--manifest', '--provenance', '--report'];
  for (const key of required) if (!args[key]) fail(`required argument missing: ${key}`);
  for (const key of Object.keys(args)) if (!required.includes(key)) fail(`unknown argument: ${key}`);
  return { packagePath: args['--package'], workerVersion: args['--worker-version'], workerName: args['--worker'], allowlistPath: args['--allowlist'], manifestPath: args['--manifest'], provenancePath: args['--provenance'], reportPath: args['--report'] };
}

const invoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  if (process.argv.includes('--help')) {
    console.log('Signed mode: node unified-preflight.mjs --package ABS_DIR --worker newpurely --worker-version UUID --allowlist ABS_FILE --manifest ABS_FILE --provenance ABS_FILE --report ABS_FILE\nOwner-attested mode: node unified-preflight.mjs --baseline-mode owner-attested --package ABS_DIR --worker newpurely --allowlist ABS_FILE --baseline ABS_FILE [--worker-version UUID] [--acceptance ABS_FILE] --report ABS_FILE\nAccepted selection: replace --baseline/--acceptance/--worker-version with --selection ABS_FILE');
  } else {
    runUnifiedPreflight(parseArgs(process.argv.slice(2))).then((report) => { if (report.status !== 'PASS') process.exitCode = 1; }).catch((error) => { console.error(`INCOMPLETE: ${error.message}`); process.exitCode = 1; });
  }
}
