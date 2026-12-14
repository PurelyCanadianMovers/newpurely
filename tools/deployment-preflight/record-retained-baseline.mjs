// Draft-only extension of the existing baseline tools. No Cloudflare calls,
// credentials, adoption, upload, promotion, or approval creation is supported.
import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { baselineAcceptedLimitations, compatibilityFlagsMatchEvidence, inspectOwnerBaseline } from './owner-attested-baseline.mjs';
import { scanCandidate } from './guarded-deployment-runner.mjs';
import { readPostPromotionState } from './post-promotion-recovery.mjs';
import { validateSmoke } from './smoke-evidence.mjs';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const json = (v) => Buffer.from(JSON.stringify(v, null, 2)+'\n');
const fail = (s) => { throw Error(s); };
const load = async (p) => { const bytes = await readFile(p); return { bytes, value: JSON.parse(bytes), hash: sha(bytes) }; };
const must = (ok, message) => { if (!ok) fail(message); };
const uuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v ?? '');

export async function recordRetainedBaseline({ releaseDir, verificationPath, outputDir, behavioralSmokeEvidencePath = null }) {
  for (const p of [releaseDir, verificationPath, outputDir]) must(typeof p === 'string' && isAbsolute(p), 'all paths must be explicit absolute paths');
  // The destination must be new/empty and outside every Git checkout.
  for (let p = resolve(outputDir); ; p = dirname(p)) {
    const git = await lstat(join(p,'.git')).catch((e) => { if (e.code !== 'ENOENT') throw e; return null; });
    must(!git, 'baseline draft data must be outside Git');
    const st = await lstat(p).catch((e) => { if (e.code !== 'ENOENT') throw e; return null; });
    must(!st?.isSymbolicLink(), 'baseline data paths must not contain links');
    if (dirname(p) === p) break;
  }
  const planFile = await load(join(releaseDir,'release-plan.json'));
  const { releasePlanSha256, ...unsigned } = planFile.value; const plan = planFile.value;
  must(sha(json(unsigned)) === releasePlanSha256, 'retained release plan hash mismatch');
  const manifest = await load(join(releaseDir,'candidate-manifest.json'));
  const previewState=await lstat(join(releaseDir,'release-state-preview.json')).then(()=>true,e=>{if(e.code!=='ENOENT')throw e;return false;});
  const state = await load(join(releaseDir,previewState?'release-state-preview.json':'release-state.json'));
  const selectedPost = await readPostPromotionState(releaseDir);
  const post = { value:selectedPost.state, bytes:selectedPost.stateBytes, hash:sha(selectedPost.stateBytes) };
  const upload = await load(join(releaseDir,'wrangler-upload-output.json'));
  const promotion = await load(join(releaseDir,'wrangler-promotion-output.json'));
  const upApproval = await load(join(releaseDir,'upload-authorization.json'));
  const proApproval = await load(join(releaseDir,'promotion-authorization.json'));
  const version = post.value.versionId; const rollback = post.value.productionVersionBeforeUpload;
  let behavioralSmokeFresh = false;
  if (behavioralSmokeEvidencePath) {
    try {
      behavioralSmokeFresh = (await validateSmoke({ evidencePath: behavioralSmokeEvidencePath, plan, state: post.value, phase: 'production', sourceOwners: plan.workflow?.owners, releaseDir })).status === 'PASS';
    } catch { behavioralSmokeFresh = false; }
  }
  const priorBaseline=plan.baselinePath?JSON.parse(await readFile(plan.baselinePath,'utf8')):{};
  const inheritedBehavioral=(priorBaseline.behavioralLimitations??[]).filter(item=>item.status==='INCOMPLETE');
  const unresolvedBehavioral=[],resolvedBehavioral=[];
  for(const limitation of inheritedBehavioral){
    let proof=null;
    if(limitation.id==='gcvl-agent-estimate-cta-production-verification-incomplete'&&behavioralSmokeEvidencePath){
      const smokeBytes=await readFile(behavioralSmokeEvidencePath),smoke=JSON.parse(smokeBytes.toString('utf8'));
      const browserRows=smoke.checks?.filter(item=>item.name==='browser')??[],browserRef=browserRows[0]?.artifact;
      if(behavioralSmokeFresh&&smoke.schema==='pcm-release-smoke/v1'&&smoke.phase==='production'&&smoke.worker==='newpurely'
        &&smoke.versionId===version&&smoke.candidateManifestSha256===plan.candidateManifestSha256
        &&browserRows.length===1&&browserRows[0].status==='PASS'&&smoke.checks?.every(item=>item.status==='PASS')
        &&smoke.probes?.some(item=>item.path==='/great-canadian-vanlines-agent/'&&item.status===200)){
        const browserBytes=await readFile(browserRef?.path??'').catch(()=>null);
        if(browserBytes&&sha(browserBytes)===browserRef.sha256){
          const browser=JSON.parse(browserBytes.toString('utf8'));
          const matches=browser.tests?.filter(item=>item.name==='estimate-cta-navigation'&&item.route==='/great-canadian-vanlines-agent/');
          const cta=matches?.[0];
          if(browser.kind==='browser'&&browser.status==='PASS'&&browser.versionId===version
            &&browser.candidateManifestSha256===plan.candidateManifestSha256&&matches?.length===1&&cta.status==='PASS'
            &&cta.navigationSucceeded===true&&cta.destinationUrl?.endsWith('/contact/')&&cta.requestMethod==='GET'
            &&cta.responseStatus===200&&cta.estimateSubmitted===false&&cta.customerDataTransmitted===false
            &&Array.isArray(browser.evidenceFiles)&&browser.evidenceFiles.length>0){
            proof={status:'PASS',versionId:version,candidateManifestSha256:plan.candidateManifestSha256,
              smokeEvidence:{path:resolve(behavioralSmokeEvidencePath),sha256:sha(smokeBytes)},browserEvidence:{path:resolve(browserRef.path),sha256:browserRef.sha256},
              route:'/great-canadian-vanlines-agent/',destination:'/contact/',method:'GET',responseStatus:200};
          }
        }
      }
    }
    if(proof)resolvedBehavioral.push({id:limitation.id,status:'RESOLVED',resolutionEvidence:proof});else unresolvedBehavioral.push(limitation);
  }
  must(uuid(version) && uuid(rollback) && rollback !== version && rollback === plan.productionVersion && post.value.rollbackVersion === rollback, 'release rollback identity mismatch');
  must(plan.worker === 'newpurely' && post.value.worker === 'newpurely' && post.value.postPromotionTrafficVerified === true && post.value.productionVersionAfterPromotion === version, 'release has no verified promotion record');
  must(manifest.hash === plan.candidateManifestSha256 && manifest.hash === state.value.candidateManifestSha256 && manifest.hash === post.value.candidateManifestSha256, 'retained candidate manifest binding mismatch');
  for (const a of [upApproval.value, proApproval.value]) {
    if(plan.account)must(a.schema==='pcm-worker-deployment-authorization/v2'&&a.cloudflare_account_id===plan.account.id,'historical approval account binding mismatch');
    must(a.status === 'APPROVED' && a.worker === 'newpurely' && a.candidate_package === plan.candidatePackage && a.candidate_manifest_sha256 === manifest.hash
      && a.release_plan_sha256 === releasePlanSha256 && a.baseline_sha256 === plan.baselineSha256 && a.allowlist_sha256 === plan.allowlistSha256 && a.production_version === rollback, 'historical approval binding mismatch');
  }
  must(upApproval.value.phase === 'UPLOAD' && proApproval.value.phase === 'PROMOTE' && proApproval.value.target_version === version && proApproval.value.expected_active_version === rollback
    && proApproval.value.rollback_version === rollback && proApproval.value.traffic_percentage === 100 && proApproval.value.release_state_sha256 === state.hash
    && post.value.uploadAuthorizationSha256 === upApproval.hash && post.value.promotionAuthorizationSha256 === proApproval.hash, 'historical promotion/state binding mismatch');
  must(upload.value.exitCode === 0 && promotion.value.exitCode === 0 && upload.value.stdout?.includes(`Worker Version ID: ${version}`)
    && promotion.value.stdout?.includes(`Deployed newpurely version ${version} at 100%`), 'retained Wrangler evidence is incomplete');
  const printed = [...upload.value.stdout.matchAll(/^\+ (\/[^\r\n]+)/gm)].map((m) => m[1]).sort();
  const allowed=plan.approvedChanges.filter(c=>c.path.startsWith('site-copy/')).map(c=>c.path.replace(/^site-copy/, '')).sort();
  let uploaded=printed,assetGuardHash=null;
  if(state.value.assetUploadVerificationSha256){
    const guarded=await load(state.value.assetUploadVerificationPath);assetGuardHash=guarded.hash;
    must(guarded.hash===state.value.assetUploadVerificationSha256&&guarded.value.status==='PASS'&&guarded.value.candidateManifestSha256===manifest.hash&&Array.isArray(guarded.value.requestedPaths),'asset upload verification binding mismatch');
    uploaded=[...guarded.value.requestedPaths].sort();
    must(new Set(uploaded).size===uploaded.length&&uploaded.every(p=>allowed.includes(p))&&printed.every(p=>uploaded.includes(p)),'actual asset upload paths exceed approved scope');
  }else must(JSON.stringify(uploaded) === JSON.stringify(allowed), 'uploaded paths do not match approved release scope');
  const verification = await load(verificationPath); const cf = verification.value;
  must(cf.worker === 'newpurely' && cf.expected_version_id === version && cf.observed_version_id === version && cf.checks?.find((c) => c.name === 'active version and traffic')?.status === 'PASS', 'production evidence identifies a different release');
  const versionApi = cf.api_evidence?.find((e) => e.endpoint?.endsWith(`/versions/${version}`));
  const rollbackApi = cf.api_evidence?.find((e) => e.endpoint?.endsWith(`/versions/${rollback}`));
  must([versionApi,rollbackApi].every((e) => e?.http_status === 200 && e.success === true) && rollbackApi.result?.id?.value === rollback, 'configuration or rollback GET evidence is incomplete');
  const result = versionApi.result;
  const requiredAssetKeys = ['html_handling','not_found_handling','run_worker_first','base_path'];
  must(requiredAssetKeys.every((k) => result.asset_settings?.[k]?.presence === 'present') && result.redirects_sha256?.presence === 'present', 'exact-version asset configuration evidence is incomplete');
  must(manifest.value.schema === 'pcm-release-candidate-manifest/v1' && Array.isArray(manifest.value.files), 'retained inventory is malformed');
  const files = manifest.value.files; const seen = new Set();
  for (const protectedRoot of [releaseDir,plan.candidatePackage]) {
    const rel = relative(resolve(protectedRoot),resolve(outputDir));
    must(rel === '..' || rel.startsWith('..'+sep) || isAbsolute(rel), 'draft output cannot be inside retained release/package');
  }
  const completePackage = await scanCandidate(plan.candidatePackage);
  const manifestPaths = new Set(files.map((file) => file.path));
  const actualPaths = new Set(completePackage.files.map((file) => file.path));
  const missingFiles = files.filter((file) => !actualPaths.has(file.path));
  const extraFiles = completePackage.files.filter((file) => !manifestPaths.has(file.path)).map((file) => file.path);
  must(missingFiles.length === 0, 'retained package is missing manifest-listed files');
  must(extraFiles.length === 0 || (extraFiles.length === 1 && extraFiles[0] === '.wrangler/cache/wrangler-account.json'), 'retained package has unexpected unmanifested files');
  for (const f of files) {
    must(typeof f.path === 'string' && !f.path.includes('\\') && !f.path.startsWith('/') && !/^[a-z]:/i.test(f.path) && !f.path.split('/').some((p)=>!p||p==='.'||p==='..') && !seen.has(f.path.toLowerCase()), 'unsafe or duplicate retained path'); seen.add(f.path.toLowerCase());
    let cursor = plan.candidatePackage;
    for (const part of f.path.split('/')) { cursor = join(cursor,part); must(!(await lstat(cursor)).isSymbolicLink(), 'links in retained package are forbidden'); }
    const bytes = await readFile(cursor); must(bytes.length === f.bytes && sha(bytes) === f.sha256, 'retained package hash mismatch: '+f.path);
  }
  const existing = await readdir(outputDir).catch((e) => { if(e.code !== 'ENOENT') throw e; return null; });
  must(!existing || existing.length === 0, 'draft destination must be empty; existing records are never replaced');
  if (!existing) await mkdir(outputDir);
  const save = async (name, data) => { const p = join(outputDir,name); const bytes = json(data); await writeFile(p,bytes,{flag:'wx'}); return {path:p,sha256:sha(bytes)}; };
  const packageRoot = join(outputDir,'package'); await mkdir(packageRoot);
  for (const f of files) { const dest=join(packageRoot,f.path); await mkdir(dirname(dest),{recursive:true}); await copyFile(join(plan.candidatePackage,f.path),dest); }
  const manifestRef = await save('candidate-manifest.json',manifest.value);
  const verificationRef = await save('production-verification.json',cf);
  const assets = Object.fromEntries(files.filter((f)=>f.path.startsWith('site-copy/')&&f.path!=='site-copy/_redirects').map((f)=>['/'+f.path.slice(10),{size:f.bytes,sha256:f.sha256}]));
  const assetRef=await save('local-asset-manifest.json',assets);
  // Receipts contain only allowlisted deployment facts. No approval contents,
  // owner names, credentials, or raw terminal diagnostics are copied.
  const uploadRef=await save('upload-receipt.json',{exitCode:0,stdout:`Worker Version ID: ${version}\n`+uploaded.map((p)=>'+ '+p+'\n').join(''),source_sha256:upload.hash,scope:'Sanitized retained upload facts; not a new upload or authorization.'});
  const promoteRef=await save('promotion-receipt.json',{exitCode:0,stdout:`Deployed newpurely version ${version} at 100%`,source_sha256:promotion.hash,scope:'Sanitized retained promotion facts; not a new promotion or authorization.'});
  const linkageRef=await save('release-linkage.json',{classification:'LOCAL_RETAINED_RELEASE_METADATA_NOT_AUTHORIZATION',worker:'newpurely',version,previous_version:rollback,candidate_manifest_sha256:manifestRef.sha256,approval_hash_bindings_verified:true,uploaded_paths:uploaded,source_asset_guard_sha256:assetGuardHash,source_manifest_sha256:manifest.hash,source_plan_sha256:releasePlanSha256,source_state_sha256:state.hash,source_upload_approval_sha256:upApproval.hash,source_promotion_approval_sha256:proApproval.hash,source_release_directory:releaseDir,scope:'Unsigned sanitized local evidence; historical approvals were checked but not copied or reused.'});
  const assetSettings=Object.fromEntries(requiredAssetKeys.map((k)=>[k,result.asset_settings[k].value]));
  const configurationRef=await save('configuration-and-rollback.json',{versions:[{id:version,requested_id:version,http_status:200,script_etag:result.script_etag.value,assets:{...assetSettings,raw_run_worker_first:assetSettings.run_worker_first}},{id:rollback,requested_id:rollback,http_status:200}]});
  const redirect=files.find((f)=>f.path==='site-copy/_redirects');
  const redirectsRef=await save('redirect-verification.json',{version,http_status:200,exact_match:result.redirects_sha256.value===redirect?.sha256,api_sha256:result.redirects_sha256.value,local_sha256:redirect?.sha256});
  const config=await readFile(join(packageRoot,'wrangler.toml'),'utf8');
  const flags=JSON.parse(/^\s*compatibility_flags\s*=\s*(\[[^\r\n]*\])/m.exec(config)?.[1]??'null');
  const flagCheck = cf.checks?.filter((check) => check.name === 'compatibility flags') ?? [];
  const flagsVerified = cf.result === 'PASS' && compatibilityFlagsMatchEvidence(cf, flags)
    && flagCheck.length === 1 && flagCheck[0].status === 'PASS';
  const flagsHistoricalIncomplete = cf.result === 'BLOCKED' && flags.length === 0
    && flagCheck.length === 1 && flagCheck[0].status === 'BLOCKED'
    && result.compatibility_flags?.presence === 'missing' && result.compatibility_flags.type === 'missing'
    && result.compatibility_flags.path === 'resources.script_runtime.compatibility_flags'
    && result.compatibility_flags.omitted_interpreted_as_empty !== true;
  must(flagsVerified || flagsHistoricalIncomplete, 'retained compatibility-flags evidence is neither a complete verified result nor a supported historical omission');
  const deploymentId = cf.api_evidence.find((e) => e.endpoint?.includes('/workers/scripts/newpurely/deployments'))?.result?.deployments?.value?.[0]?.id?.value;
  must(uuid(deploymentId), 'retained production deployment identity is missing or malformed');
  const limitations = [
    'Complete local asset inventory is not an independently retrieved native Cloudflare inventory.',
    ...(!flagsVerified ? ['Missing exact-version compatibility flags are not assumed empty; local flags are intended configuration only.'] : []),
    'ETag is metadata, not claimed equality to local Worker SHA-256; exact Worker source readback was not performed.',
    'External zone routing/header rules and full browser/callback/email behavior were not verified.',
    'Retained release facts and historical approval hashes are unsigned local evidence, not proof of approver identity.',
    'Snapshot verification is timestamped; fresh preflight and separate release approval remain required.',
  ];
  const baseline={schema:'pcm-controlled-deployment-baseline/v2',created_at_utc:new Date().toISOString(),record_status:'INCOMPLETE: local retained inventory is not a native Cloudflare inventory.',lifecycle:'PROPOSED_REQUIRES_EXPLICIT_OWNER_ACCEPTANCE',deployment_authorization:'NOT GRANTED',worker:{name:'newpurely',active_version:version,version_number:result.number?.value,active_traffic_percent:100,traffic_verified_at_utc:cf.verified_at_utc,production_deployment_id:deploymentId,previous_rollback_version:rollback,previous_rollback_version_number:rollbackApi.result.number?.value,historical_fallback_version:post.value.historicalFallbackVersion},package:{root:packageRoot,linked_version_id:version,association_classification:'Local retained release corroborated by fresh metadata; not native asset inventory'},file_hashes:files,asset_manifest:{...assetRef,entry_count:Object.keys(assets).length,local_package_comparison:'PASS: complete local path/size/SHA-256 comparison'},expected_settings:{compatibility_date:result.compatibility_date.value,compatibility_flags:flags,asset_binding:'ASSETS:assets',secret_binding_names_types:result.bindings.filter((b)=>b.name.value!=='ASSETS').map((b)=>`${b.name.value}:${b.type.value}`),script_etag:result.script_etag.value,worker_source_sha256:files.find((f)=>f.path==='worker/index.mjs')?.sha256,redirects_sha256:redirect?.sha256,assets_config:assetSettings},production_evidence:{verification:verificationRef,configuration:configurationRef,redirects:redirectsRef,retained_release:{manifest:manifestRef,upload_output:uploadRef,promotion_output:promoteRef,linkage:linkageRef}},evidence_classifications:{unverified:{status:'INCOMPLETE',...(!flagsVerified?{never_interpret_missing_flags_as_empty:true}:{})},...(flagsVerified?{independently_verified:{compatibility_flags:{status:'PASS',source:'exact-version-cloudflare-production-verifier'}}}:{})},behavioralLimitations:unresolvedBehavioral,resolvedBehavioralLimitations:resolvedBehavioral,limitations};
  const baselineRef=await save('baseline.DRAFT.json',baseline);
  await inspectOwnerBaseline({baselinePath:baselineRef.path,workerVersion:version});
  const acceptance=await save('acceptance.DRAFT.json',{schema:'pcm-controlled-baseline-acceptance/v1',status:'DRAFT',worker:'newpurely',production_version:version,baseline_sha256:baselineRef.sha256,accepted_limitations:baselineAcceptedLimitations(baseline),approver:null,approver_role:'business-owner',approved_at:null,review_by:null});
  await save('zero-change-allowlist.json',{schema:'pcm-approved-changes/v1',changes:[]});
  return {status:'DRAFT_NOT_ACCEPTED',baseline:baselineRef,acceptance,packageRoot,files:files.length,selectionCreated:false,deploymentAuthorization:'NOT GRANTED'};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const args={};const allowed=['--release-dir','--verification','--output-dir'];
  try {for(let i=2;i<process.argv.length;i+=2){const k=process.argv[i],v=process.argv[i+1];must(allowed.includes(k)&&v&&!v.startsWith('--')&&!Object.hasOwn(args,k),'unsupported, duplicate or missing draft argument');args[k]=v;}must(allowed.every((k)=>args[k]),'release-dir, verification and output-dir are required');console.log(JSON.stringify(await recordRetainedBaseline({releaseDir:args['--release-dir'],verificationPath:args['--verification'],outputDir:args['--output-dir']}),null,2));}catch(e){console.error('BLOCKED: '+e.message);process.exitCode=1;}
}
