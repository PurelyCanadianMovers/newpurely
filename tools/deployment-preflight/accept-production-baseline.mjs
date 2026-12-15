import { protectOperation, markOperationEffect } from './operation-coordinator.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { ACCEPTABLE_BASELINE_LIMITATIONS, baselineAcceptedLimitations, compatibilityFlagsMatchEvidence, inspectOwnerBaseline, readAcceptedSelection, validateBaselineAcceptance } from './owner-attested-baseline.mjs';
import { replaceAcceptedSelection } from './baseline-selection.mjs';
import { validatePreparedWorkflowEvidence } from './workflow-evidence-reconciliation.mjs';
import { validatePostPromotionStateFile } from './post-promotion-recovery.mjs';
import { BROWSER_CHECKS } from './smoke-evidence.mjs';

const WORKER = 'newpurely';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const must = (condition, message) => { if (!condition) throw new Error(message); };
const APPROVAL_PREFIX = 'ACCEPT PRODUCTION BASELINE';
const POLICY_CHECKS = new Set(['http', 'browser', 'submission', 'callback', 'email', 'worker-redirect']);
const HIGH_RISK_BROWSER_CHECKS = [...BROWSER_CHECKS];
const jsonBytes = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');

export function baselineApprovalPhrase({ version, baselineSha256, limitations = ACCEPTABLE_BASELINE_LIMITATIONS }) {
  return `${APPROVAL_PREFIX} ${WORKER} ${version} ${baselineSha256} ACKNOWLEDGE ALL DOCUMENTED LIMITATIONS ${[...limitations].sort().join(',')}`;
}

export function baselineApprovalPhraseForDraft({ version, baselineSha256, baseline }) {
  return baselineApprovalPhrase({ version, baselineSha256, limitations: baselineAcceptedLimitations(baseline) });
}

function validateConfirmationEvidence(value, { version, manifestSha256, requiredChecks }) {
  must(value?.schema === 'pcm-release-smoke/v1' && value.phase === 'production' && value.worker === WORKER,
    'production confirmation evidence has the wrong schema, phase, or Worker');
  must(value.versionId === version && value.candidateManifestSha256 === manifestSha256,
    'production confirmation evidence version or manifest does not match the approved baseline');
  must(typeof value.verifiedAtUtc === 'string' && Number.isFinite(Date.parse(value.verifiedAtUtc)), 'production confirmation timestamp is invalid');
  must(Array.isArray(value.checks), 'production confirmation evidence checks are missing or malformed');
  const names = value.checks.map((item) => item?.name);
  must(names.every((name) => typeof name === 'string' && POLICY_CHECKS.has(name)) && new Set(names).size === names.length,
    'production confirmation evidence contains unknown or duplicate checks');
  for (const item of value.checks) must(item && item.status === 'PASS',
    `production confirmation evidence contains a non-passing ${item?.name ?? 'unnamed'} check`);
  for (const name of requiredChecks) must(value.checks.filter((item) => item.name === name && item.status === 'PASS').length === 1,
    `production confirmation evidence is missing passing ${name} evidence`);
}

async function validateReleasePolicy({ io, options, version, manifestSha256, predecessorBaselineSha256 }) {
  must(typeof options.releasePlanPath === 'string' && typeof options.releasePlanSha256 === 'string'
      && /^[0-9a-f]{64}$/i.test(options.releasePlanSha256) && typeof options.releaseStatePath === 'string',
    'integrity-verified release-policy inputs are required');
  const plan = JSON.parse((await io.readFile(resolve(options.releasePlanPath))).toString('utf8'));
  const { releasePlanSha256, ...unsignedPlan } = plan;
  must(plan.schema === 'pcm-guarded-release-plan/v1' && plan.status === 'READY_FOR_OWNER_REVIEW'
      && releasePlanSha256 === options.releasePlanSha256 && sha(jsonBytes(unsignedPlan)) === releasePlanSha256,
    'release policy is missing, malformed, or fails its integrity hash');
  must(plan.worker === WORKER && plan.productionVersion === options.expectedCurrentVersion
      && plan.baselineSha256 === predecessorBaselineSha256 && plan.candidateManifestSha256 === manifestSha256
      && Array.isArray(plan.approvedChanges) && plan.approvedChanges.length > 0
      && typeof plan.rollbackVersion === 'string' && /^[0-9a-f-]{36}$/i.test(plan.rollbackVersion)
      && plan.rollbackVersion !== version,
    'release policy identity or baseline/candidate binding conflicts with the acceptance request');
  must(typeof plan.baselinePath === 'string', 'release policy is missing its hash-bound predecessor baseline path');
  const predecessorBytes=await io.readFile(resolve(plan.baselinePath));
  must(sha(predecessorBytes)===plan.baselineSha256,'release policy predecessor baseline hash does not match its binding');
  const predecessor=JSON.parse(predecessorBytes.toString('utf8'));
  const historicalFallbackVersion=predecessor.worker?.historical_fallback_version??null;
  must(predecessor.worker?.active_version===plan.productionVersion
      && predecessor.worker?.previous_rollback_version===plan.rollbackVersion
      && (historicalFallbackVersion===null||(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(historicalFallbackVersion)
        && historicalFallbackVersion!==plan.productionVersion&&historicalFallbackVersion!==plan.rollbackVersion))
      && (plan.historicalFallbackVersion===undefined||plan.historicalFallbackVersion===historicalFallbackVersion),
    'release policy rollback identities do not match the hash-bound predecessor baseline');
  const statePath=resolve(options.releaseStatePath),stateBytes=await io.readFile(statePath),state=JSON.parse(stateBytes.toString('utf8'));
  const recoverySelection=await validatePostPromotionStateFile(dirname(statePath),statePath,state,stateBytes);
  if(!recoverySelection.recovered){
    const recoveredPath=join(dirname(statePath),'release-state-post-promotion-recovered.json');
    await io.readFile(recoveredPath).then(()=>must(false,'a recovered promotion state exists; use its guarded selected state path for baseline acceptance'),error=>{if(error.code!=='ENOENT')throw error;});
  }
  must(state.schema === 'pcm-guarded-release-state/v1' && state.stage === 'PROMOTED_VERIFIED'
      && state.worker === WORKER && state.versionId === version
      && state.productionVersionBeforeUpload === plan.productionVersion
      && state.productionVersionAfterPromotion === version && state.postPromotionTrafficVerified === true
      && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(state.productionDeploymentIdAfterPromotion ?? '')
      // The promoted state records the immediate rollback (the pre-promotion
      // production version); the historical fallback remains separately bound
      // to the predecessor baseline, distinct from its previous rollback field.
      && state.rollbackVersion === plan.productionVersion
      && state.historicalFallbackVersion === historicalFallbackVersion
      && state.candidateManifestSha256 === manifestSha256 && state.releasePlanSha256 === releasePlanSha256,
    'promoted release state is missing, malformed, or conflicts with the integrity-verified release policy');
  if(plan.workflow){
    const runDir=dirname(dirname(resolve(options.releasePlanPath)));
    const workflow=JSON.parse((await io.readFile(join(runDir,'workflow.json'))).toString('utf8'));
    await validatePreparedWorkflowEvidence({runDir,workflow,plan});
  }
  const policy = plan.smokeRequirements;
  must(policy && ['HIGH-RISK FUNCTIONAL','LOW-RISK CONTENT'].includes(policy.classification)
      && Array.isArray(policy.checks) && policy.checks.length > 0
      && policy.checks.every((name) => typeof name === 'string' && POLICY_CHECKS.has(name))
      && new Set(policy.checks).size === policy.checks.length
      && policy.checks.includes('http') && policy.checks.includes('browser')
      && (!policy.checks.some((name) => name === 'callback' || name === 'email') || policy.checks.includes('submission')),
    'release policy smoke requirements are missing, malformed, or internally conflicting');
  must(Array.isArray(policy.browserChecks) && policy.browserChecks.every((name) => typeof name === 'string')
      && new Set(policy.browserChecks).size === policy.browserChecks.length,
    'release policy browser checks are missing, malformed, or duplicated');
  if (policy.classification === 'HIGH-RISK FUNCTIONAL') {
    must(HIGH_RISK_BROWSER_CHECKS.every((name) => policy.browserChecks.includes(name)),
      'high-risk release policy omits required browser interaction checks');
  } else {
    must(policy.riskAssessment?.classification === 'LOW-RISK CONTENT' && policy.riskAssessment.verified === true
        && typeof policy.riskAssessment.owner?.sourcePath === 'string' && typeof policy.riskAssessment.content?.kind === 'string',
      'low-risk release policy lacks verified source-ownership and content-risk evidence');
  }
  return { requiredChecks: policy.checks, state, plan };
}

function freshProductionTraffic(evidence, version, expectedSettings, rollbackVersion, expectedDeploymentId) {
  const allocations = evidence?.observed_production_allocations;
  const rows = Array.isArray(evidence?.api_evidence) ? evidence.api_evidence : [];
  const deployment = rows.find((row) => /\/deployments(?:\?|$)/.test(row.endpoint ?? ''));
  const latest = deployment?.result?.deployments?.value?.[0];
  const deploymentId = latest?.id?.value;
  const activeVersions = latest?.versions?.value;
  const versionApi = rows.find((row) => row.endpoint?.endsWith(`/versions/${version}`));
  const rollbackApi = rows.find((row) => row.endpoint?.endsWith(`/versions/${rollbackVersion}`));
  const versionResult = versionApi?.result;
  const checks = Array.isArray(evidence?.checks) ? evidence.checks : [];
  const required = ['active version and traffic','version identity','compatibility date','compatibility flags','binding names and types','version source fingerprint','versioned configuration scope','rollback version identity'];
  const bindings = Array.isArray(versionResult?.bindings) ? versionResult.bindings.map((item) => `${item?.name?.value}:${item?.type?.value}`).sort() : [];
  const expectedBindings = [expectedSettings?.asset_binding, ...(expectedSettings?.secret_binding_names_types ?? [])].sort();
  const assets = versionResult?.asset_settings;
  return evidence?.schema === 'pcm-cloudflare-production-verification/v1'
    && evidence.result === 'PASS'
    && evidence.worker === WORKER && evidence.expected_version_id === version
    && evidence.expected_traffic_percentage === 100 && evidence.observed_version_id === version
    && Array.isArray(allocations) && allocations.length === 1
    && allocations[0]?.version_id?.value === version && allocations[0]?.percentage?.value === 100
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(deploymentId ?? '')
    && (!expectedDeploymentId || deploymentId === expectedDeploymentId)
    && Array.isArray(activeVersions) && activeVersions.length === 1
    && activeVersions[0]?.version_id?.value === version && activeVersions[0]?.percentage?.value === 100
    && rows.length >= 3 && rows.every((row) => row.http_status === 200 && row.success === true)
    && versionApi?.endpoint?.startsWith('https://api.cloudflare.com/client/v4/accounts/') && versionResult?.id?.value === version
    && rollbackApi?.endpoint?.startsWith('https://api.cloudflare.com/client/v4/accounts/') && rollbackApi.result?.id?.value === rollbackVersion
    && required.every((name) => checks.filter((check) => check?.name === name && check.status === 'PASS').length === 1)
    && !checks.some((check) => check.status !== 'PASS')
    && compatibilityFlagsMatchEvidence(evidence, expectedSettings?.compatibility_flags)
    && versionResult?.compatibility_date?.value === expectedSettings?.compatibility_date
    && versionResult?.script_etag?.value === expectedSettings?.script_etag
    && expectedBindings.length > 0 && JSON.stringify(bindings) === JSON.stringify(expectedBindings)
    && Object.entries(expectedSettings?.assets_config ?? {}).every(([key, value]) => assets?.[key]?.value === value)
    && versionResult?.redirects_sha256?.value === expectedSettings?.redirects_sha256
    && evidence.provenance?.includes('Cloudflare v4 API GET responses');
}

async function acceptProductionBaselineUnprotected(options, dependencies = {}) {
  const io = { mkdir, readFile, rename, rm, writeFile, ...(dependencies.fs ?? {}) };
  const draftDir = resolve(options.draftDir);
  const selectionPath = resolve(options.selectionPath);
  const outputDir = resolve(options.outputDir);
  const baselineDraftPath = join(draftDir, 'baseline.DRAFT.json');
  const manifestPath = join(draftDir, 'candidate-manifest.json');
  const confirmationPath = resolve(options.confirmationEvidencePath);
  const baselineBytes = await io.readFile(baselineDraftPath);
  must(sha(baselineBytes) === options.baselineSha256, 'approved baseline draft SHA-256 mismatch');
  const baseline = JSON.parse(baselineBytes.toString('utf8'));
  const version = baseline.worker?.active_version;
  must(baseline.schema === 'pcm-controlled-deployment-baseline/v2' && baseline.worker?.name === WORKER,
    'draft is not a retained v2 production baseline');
  must(baseline.record_status?.startsWith('INCOMPLETE:') && baseline.evidence_classifications?.unverified?.status === 'INCOMPLETE',
    'baseline verification limitations are missing or were altered');
  must(baseline.production_evidence?.verification && baseline.production_evidence?.retained_release?.manifest,
    'baseline evidence bindings are incomplete');
  const manifestBytes = await io.readFile(manifestPath);
  must(sha(manifestBytes) === options.manifestSha256
    && baseline.production_evidence.retained_release.manifest.sha256 === options.manifestSha256,
  'approved production manifest SHA-256 mismatch');
  const confirmationBytes = await io.readFile(confirmationPath);
  must(sha(confirmationBytes) === options.confirmationSha256, 'production confirmation evidence SHA-256 mismatch');
  must(baseline.production_evidence.verification.sha256 === options.verificationEvidenceSha256,
    'baseline Cloudflare verification evidence binding changed');
  const verificationBytes = await io.readFile(baseline.production_evidence.verification.path);
  must(sha(verificationBytes) === options.verificationEvidenceSha256, 'baseline Cloudflare verification evidence hash mismatch');
  const recordedVerifier = JSON.parse(verificationBytes.toString('utf8'));
  const recordedFlags = baseline.evidence_classifications?.independently_verified?.compatibility_flags;
  if (recordedVerifier.result === 'PASS') {
    must(recordedFlags?.status === 'PASS'
      && compatibilityFlagsMatchEvidence(recordedVerifier, baseline.expected_settings?.compatibility_flags),
    'recorded PASS evidence does not independently verify the expected compatibility flags');
  } else {
    const flagCheck = recordedVerifier.checks?.filter((item) => item?.name === 'compatibility flags') ?? [];
    const flagEvidence = recordedVerifier.api_evidence?.find((row) => row.endpoint?.endsWith(`/versions/${version}`))?.result?.compatibility_flags;
    must(recordedVerifier.result === 'BLOCKED' && !recordedFlags
      && baseline.evidence_classifications?.unverified?.never_interpret_missing_flags_as_empty === true
      && baseline.expected_settings?.compatibility_flags?.length === 0
      && flagCheck.length === 1 && flagCheck[0].status === 'BLOCKED'
      && flagEvidence?.presence === 'missing' && flagEvidence.type === 'missing'
      && flagEvidence.path === 'resources.script_runtime.compatibility_flags'
      && flagEvidence.omitted_interpreted_as_empty !== true,
    'recorded incomplete evidence is not a supported historical missing-flags limitation');
  }
  await (dependencies.inspectBaseline ?? inspectOwnerBaseline)({ baselinePath: baselineDraftPath, workerVersion: version });

  const selectionBefore = await io.readFile(selectionPath);
  const current = await (dependencies.readSelection ?? readAcceptedSelection)(selectionPath);
  must(current.workerVersion === options.expectedCurrentVersion, 'current selected baseline changed or is not the expected predecessor');
  must(current.workerVersion !== version, 'proposed baseline is already selected');
  const currentBaselineBytes = await io.readFile(current.baselinePath);
  const releasePolicy = await validateReleasePolicy({ io, options, version, manifestSha256: options.manifestSha256,
    predecessorBaselineSha256: sha(currentBaselineBytes) });
  validateConfirmationEvidence(JSON.parse(confirmationBytes.toString('utf8')),
    { version, manifestSha256: options.manifestSha256, requiredChecks: releasePolicy.requiredChecks });

  const evidenceOut = join(draftDir, `acceptance-cloudflare-check-${randomUUID()}.json`);
  const verify = dependencies.verifyProduction ?? (await import('./guarded-deployment-runner.mjs')).productionVerifyActive;
  let verifyResult;
  let freshEvidence;
  try {
    verifyResult = await verify({ versionId: version, evidencePath: evidenceOut, worker: WORKER,
      expectedSettings: baseline.expected_settings, rollbackVersion: baseline.worker.previous_rollback_version,
      accountId: releasePolicy.plan.account?.id });
    freshEvidence = JSON.parse((await io.readFile(evidenceOut)).toString('utf8'));
  } finally {
    await io.rm(evidenceOut, { force: true }).catch(() => {});
  }
  must(verifyResult?.exitCode === 0 && freshEvidence.result === 'PASS'
    && freshProductionTraffic(freshEvidence, version, baseline.expected_settings,
      baseline.worker.previous_rollback_version, releasePolicy.state.productionDeploymentIdAfterPromotion),
  'fresh authenticated Cloudflare evidence did not confirm the exact version, deployment, configuration, flags, rollback, and 100% traffic');
  const verifierStatus = freshEvidence.result;
  const limitations = baselineAcceptedLimitations(baseline);

  const phrase = baselineApprovalPhrase({ version, baselineSha256: options.baselineSha256, limitations });
  must(options.approver === 'Edward Kita' && options.approverRole === 'business-owner'
    && options.approvedAt && options.reviewBy, 'business-owner approval identity and dates are required');
  must(options.approvalPhrase === phrase, `exact owner approval phrase is required: ${phrase}`);

  const acceptance = {
    schema: 'pcm-controlled-baseline-acceptance/v1', status: 'ACCEPTED', worker: WORKER,
    production_version: version, baseline_sha256: options.baselineSha256,
    accepted_limitations: limitations, approver: options.approver, approver_role: options.approverRole,
    approved_at: options.approvedAt, review_by: options.reviewBy,
  };
  const acceptanceBytes = Buffer.from(`${JSON.stringify(acceptance, null, 2)}\n`);
  const acceptanceValidation = validateBaselineAcceptance({ bytes: acceptanceBytes, baselineBytes,
    baselineHash: options.baselineSha256, workerName: WORKER, workerVersion: version,
    now: dependencies.now ?? new Date() });
  must(acceptanceValidation.status === 'ACCEPTED', `owner acceptance failed validation: ${acceptanceValidation.detail}`);
  const finalBaseline = baselineBytes;
  const acceptanceHash = sha(acceptanceBytes);
  const selection = { schema: 'pcm-baseline-selection/v1', baseline: {
    path: join(outputDir, 'baseline.json'), sha256: options.baselineSha256,
  }, acceptance: { path: join(outputDir, 'acceptance.json'), sha256: acceptanceHash } };
  const selectionBytes = Buffer.from(`${JSON.stringify(selection, null, 2)}\n`);

  await markOperationEffect();
  let stageDir;
  try {
    await io.mkdir(dirname(outputDir), { recursive: true });
    stageDir = `${outputDir}.${randomUUID()}.tmp`;
    await io.mkdir(stageDir, { recursive: false });
    await io.writeFile(join(stageDir, 'baseline.json'), finalBaseline, { flag: 'wx' });
    await io.writeFile(join(stageDir, 'acceptance.json'), acceptanceBytes, { flag: 'wx' });
    await io.rename(stageDir, outputDir);
    stageDir = null;
    await replaceAcceptedSelection({ selectionPath, previousSelectionBytes: selectionBefore, nextSelectionBytes: selectionBytes,
      expectedPreviousSelectionSha256: sha(selectionBefore), expectedPreviousVersion: current.workerVersion, nextVersion: version,
      nextBaselinePath: join(outputDir, 'baseline.json'), nextAcceptancePath: join(outputDir, 'acceptance.json'), recoveryDir:outputDir },
    { fs: io, readSelection: dependencies.readSelection ?? readAcceptedSelection });
    return { status: 'ACCEPTED_AND_SELECTED', workerVersion: version, baselineSha256: options.baselineSha256,
      acceptanceSha256: acceptanceHash, selectionPath, predecessorVersion: current.workerVersion,
      freshProductionTraffic: 'PASS', cloudflareVerifierResult: verifierStatus,
      limitations, deploymentAuthorization: 'NOT GRANTED' };
  } finally {
    if (stageDir) await io.rm(stageDir, { recursive: true, force: true }).catch(() => {});
  }
}

// Authoritative entry points share the environment-wide operation boundary.
export async function acceptProductionBaseline(options, dependencies = {}) {
  must(typeof options.releasePlanPath === 'string' && options.releasePlanPath.length > 0, 'integrity-verified release-policy inputs are required');
  return protectOperation({ kind: 'BASELINE_ACCEPT', releaseDir: dirname(options.releasePlanPath), selectionPath: options.selectionPath, identityEvidencePath:options.draftDir?join(options.draftDir,'baseline.DRAFT.json'):null, identity: {outputDir:options.outputDir??null,baselineSha256: options.baselineSha256 ?? null, manifestSha256: options.manifestSha256 ?? null,approver:options.approver??null,reviewBy:options.reviewBy??null,approvalSha256:typeof options.approvalPhrase==='string'?sha(Buffer.from(options.approvalPhrase)):null} , expectedCandidateId: options.expectedCandidateId ?? null }, () => acceptProductionBaselineUnprotected(options, dependencies));
}
