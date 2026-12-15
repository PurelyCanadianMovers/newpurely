import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRecoveryProductionEvidence, validateRecoverySmoke, validateTrackingEvidence, verifyManifestPackage, verifyReconciledGitPayload, prepareProductionBaselineRecovery, acceptRecoveredProductionBaseline, recoveryApprovalPhrase, runRecoveryCli, classifyRecoveryEvidence, limitedRecoveryApprovalPhrase, verifyLimitedPredecessorLinkage, verifyLimitedUploadLinkage, validateLimitedReleasePlan, runVerifierSubprocess, verifierFailureDetail, acceptanceVerifierEvidence } from './production-baseline-recovery.mjs';
import { validateLimitedOriginalReleasePlan } from './owner-attested-baseline.mjs';
import { replaceAcceptedSelection as rawReplace, recoverInterruptedSelection as rawRecover } from './baseline-selection.mjs';
import { protectOperation } from './operation-coordinator.mjs';
import { inspectOwnerBaseline, readAcceptedSelection } from './owner-attested-baseline.mjs';
import { runUnifiedPreflight } from './unified-preflight.mjs';
import { prepareWorkflow, uploadWorkflow, previewWorkflow, promoteWorkflow, confirmWorkflow, closeoutWorkflow } from './deployment-workflow.mjs';
import { acceptProductionBaseline, baselineApprovalPhrase } from './accept-production-baseline.mjs';
import { writeMockSmoke } from './smoke-fixture.mjs';
import { fixture } from './test-fixture.mjs';

// Exercise selection through its required guarded parent in isolated fixtures.
const replaceAcceptedSelection=(options,deps)=>protectOperation({kind:'BASELINE_RECOVER',selectionPath:options.selectionPath},()=>rawReplace(options,deps));
const recoverInterruptedSelection=(options,deps)=>protectOperation({kind:'BASELINE_RECOVER',selectionPath:options.selectionPath},()=>rawRecover(options,deps));
const sha = b => createHash('sha256').update(b).digest('hex');
const version = '2b8d4fce-be35-4ac0-9953-4bc96c9bb311';
const rollback = '545b03e8-470e-412f-96ce-25b94ace089c';
const deployment = 'e0242aeb-7d79-47ee-a64c-a9c7e882db31';
const candidateVersion = '99999999-9999-4999-8999-999999999999';
const candidateDeployment = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const candidateEtag = 'd'.repeat(64);
const etag = 'a'.repeat(64), redirects = 'b'.repeat(64);
const settings = { compatibility_date:'2026-06-01', compatibility_flags:[], script_etag:etag,
  asset_binding:'ASSETS:assets', secret_binding_names_types:['ESTIMATE_NOTIFY_FROM:secrets_store_secret','ESTIMATE_NOTIFY_TO:secrets_store_secret','RESEND_API_KEY:secrets_store_secret'],
  assets_config:{html_handling:'none',not_found_handling:'none',base_path:'/',run_worker_first:false}, redirects_sha256:redirects };
function evidence(overrides = {}) {
  const names=['active version and traffic','version identity','compatibility date','compatibility flags','binding names and types','version source fingerprint','versioned configuration scope','rollback version identity'];
  return { schema:'pcm-cloudflare-production-verification/v1', result:'PASS', worker:'newpurely', expected_version_id:version,
    expected_traffic_percentage:100, observed_version_id:version, verified_at_utc:new Date().toISOString(), checks:names.map(name=>({name,status:'PASS'})),
    observed_production_allocations:[{version_id:{value:version},percentage:{value:100}}], api_evidence:[
      {endpoint:`https://api.cloudflare.com/client/v4/accounts/87d37152261b38bd2744258ef6120ec7/workers/scripts/newpurely/deployments`,http_status:200,success:true,result:{deployments:{value:[{id:{value:deployment},versions:{value:[{version_id:{value:version},percentage:{value:100}}]}}]}}},
      {endpoint:`https://api.cloudflare.com/client/v4/accounts/87d37152261b38bd2744258ef6120ec7/workers/scripts/newpurely/versions/${version}`,http_status:200,success:true,result:{id:{value:version},number:{value:1003},script_etag:{value:etag},compatibility_date:{value:settings.compatibility_date},compatibility_flags:{path:'resources.script_runtime.compatibility_flags',presence:'present',type:'array',value:[]},bindings:[settings.asset_binding,...settings.secret_binding_names_types].map(item=>{const [name,type]=item.split(':');return {name:{value:name},type:{value:type}}}),asset_settings:Object.fromEntries(Object.entries(settings.assets_config).map(([k,v])=>[k,{value:v}])),redirects_sha256:{value:redirects}}},
      {endpoint:`https://api.cloudflare.com/client/v4/accounts/87d37152261b38bd2744258ef6120ec7/workers/scripts/newpurely/versions/${rollback}`,http_status:200,success:true,result:{id:{value:rollback}}}],...overrides };
}
const expected={versionId:version,deploymentId:deployment,rollbackVersion:rollback,manifestSha256:'c'.repeat(64),manifestFileCount:364};

test('recovery classification distinguishes fully verified, owner-accepted limited, failed and unverified states',()=>{
  assert.equal(classifyRecoveryEvidence({metadataVerification:'PASS',payloadIntegrity:'PASS',behavioralVerification:'PASS'}),'FULLY_VERIFIED');
  assert.equal(classifyRecoveryEvidence({metadataVerification:'PASS',payloadIntegrity:'PASS',behavioralVerification:'INCOMPLETE',ownerAcceptedLimited:true}),'OWNER_ACCEPTED_LIMITED');
  assert.equal(classifyRecoveryEvidence({metadataVerification:'PASS',payloadIntegrity:'PASS',behavioralVerification:'FAIL'}),'FAILED_VERIFICATION');
  assert.equal(classifyRecoveryEvidence({metadataVerification:'PASS',payloadIntegrity:'PASS',behavioralVerification:'INCOMPLETE'}),'UNVERIFIED');
  assert.equal(classifyRecoveryEvidence({metadataVerification:'PASS',payloadIntegrity:'PASS',behavioralVerification:'INCOMPLETE',ownerAcceptedLimited:true,confirmedBehavioralFailure:true}),'FAILED_VERIFICATION');
});
test('limited owner challenge binds the predecessor baseline as well as selection and limitation',()=>{
  const phrase=limitedRecoveryApprovalPhrase({versionId:version,deploymentId:deployment,manifestSha256:'a'.repeat(64),evidenceIndexSha256:'b'.repeat(64),
    predecessorSelectionSha256:'c'.repeat(64),predecessorBaselineSha256:'d'.repeat(64),proposedBaselineSha256:'e'.repeat(64),limitationSha256:'f'.repeat(64)});
  assert.match(phrase,/PREVIOUS_BASELINE d{64}/);assert.match(phrase,/ACKNOWLEDGE BEHAVIORAL_VERIFICATION_INCOMPLETE/);
});

async function writeJson(path,value){await mkdir(dirname(path),{recursive:true});const bytes=Buffer.from(JSON.stringify(value,null,2)+'\n');await writeFile(path,bytes);return {path,sha256:sha(bytes),bytes};}
async function makePackage(root,html){
  await mkdir(join(root,'site-copy'),{recursive:true});await mkdir(join(root,'worker'),{recursive:true});
  const files={
    'site-copy/index.html':html,
    'site-copy/_redirects':'/old /new 301\n',
    'worker/index.mjs':'export default { fetch(){ return new Response("ok"); } };\n',
    'wrangler.toml':'name = "newpurely"\nmain = "worker/index.mjs"\ncompatibility_date = "2026-06-01"\ncompatibility_flags = []\n\n[assets]\ndirectory = "site-copy"\nbinding = "ASSETS"\nhtml_handling = "none"\nnot_found_handling = "none"\nbase_path = "/"\nrun_worker_first = false\n\n[[secrets_store_secrets]]\nbinding = "ESTIMATE_NOTIFY_FROM"\n\n[[secrets_store_secrets]]\nbinding = "ESTIMATE_NOTIFY_TO"\n\n[[secrets_store_secrets]]\nbinding = "RESEND_API_KEY"\n'
  };
  const entries=[];for(const path of Object.keys(files).sort()){const bytes=Buffer.from(files[path]);const full=join(root,...path.split('/'));await mkdir(dirname(full),{recursive:true});await writeFile(full,bytes);entries.push({path,bytes:bytes.length,sha256:sha(bytes)});}
  const manifest=Buffer.from(JSON.stringify({schema:'pcm-release-candidate-manifest/v1',files:entries},null,2)+'\n');const manifestPath=join(dirname(root),`${basename(root)}-manifest.json`);await writeFile(manifestPath,manifest);
  return {root,entries,manifestPath,manifestHash:sha(manifest)};
}
function recoveryEvidenceFiles(){
  const ver=evidence();ver.provenance='Cloudflare v4 API GET synthetic fixture';
  for(const allocation of ver.observed_production_allocations){allocation.version_id={presence:'present',type:'string',value:version};allocation.percentage={presence:'present',type:'number',value:100};}
  const versionResult=ver.api_evidence.find(row=>row.endpoint.endsWith(`/versions/${version}`)).result;
  versionResult.compatibility_date={presence:'present',type:'string',value:settings.compatibility_date};
  versionResult.script_etag={presence:'present',type:'string',value:etag};
  versionResult.asset_settings=Object.fromEntries(Object.entries(settings.assets_config).map(([key,value])=>[key,{presence:'present',type:typeof value,value}]));
  versionResult.redirects_sha256={presence:'present',type:'string',value:sha(Buffer.from('/old /new 301\n'))};return ver;
}
function nextProductionEvidence(){
  const ver=evidence();ver.provenance='Cloudflare v4 API GET responses; synthetic fixture';ver.expected_version_id=candidateVersion;ver.observed_version_id=candidateVersion;
  ver.observed_production_allocations=[{version_id:{presence:'present',type:'string',value:candidateVersion},percentage:{presence:'present',type:'number',value:100}}];
  const deployments=ver.api_evidence.find(row=>row.endpoint.endsWith('/deployments'));
  deployments.result.deployments.value=[{id:{presence:'present',type:'string',value:candidateDeployment},versions:{presence:'present',type:'array',value:[{version_id:{presence:'present',type:'string',value:candidateVersion},percentage:{presence:'present',type:'number',value:100}}]}}];
  const active=ver.api_evidence.find(row=>row.endpoint.endsWith(`/versions/${version}`));active.endpoint=active.endpoint.replace(version,candidateVersion);active.result.id.value=candidateVersion;active.result.script_etag.value=candidateEtag;active.result.asset_settings=Object.fromEntries(Object.entries(settings.assets_config).map(([key,value])=>[key,{presence:'present',type:typeof value,value}]));active.result.redirects_sha256={presence:'present',type:'string',value:sha(Buffer.from('/old /new 301\n'))};active.result.compatibility_flags={path:'resources.script_runtime.compatibility_flags',presence:'present',type:'array',value:[]};
  const predecessor=ver.api_evidence.find(row=>row.endpoint.endsWith(`/versions/${rollback}`));predecessor.endpoint=predecessor.endpoint.replace(rollback,version);predecessor.result.id.value=version;
  return ver;
}

test('fresh exact-version PASS evidence verifies identity, configuration, traffic, and rollback',()=>{
  assert.deepEqual(validateRecoveryProductionEvidence(evidence(),expected,settings),{deploymentId:deployment,scriptEtag:etag,versionNumber:1003,rollbackVersion:rollback});
});
test('verifier subprocess diagnostics retain Windows arguments, sanitized output, timing and timeout state',()=>{
  const args=['-NoProfile','-ExecutionPolicy','Bypass','-File','C:\\PCM deployment\\Verify.ps1','-EvidencePath','C:\\PCM deployment\\evidence.json'];let received;
  let ticks=0n;const result=runVerifierSubprocess('powershell.exe',args,{spawn:(exe,actual,options)=>{received={exe,actual,options};return {status:0,signal:null,stdout:'RESULT PASS token=secret123',stderr:''};},now:()=>{ticks+=2_000_000n;return ticks;}});
  assert.deepEqual(received.actual,args);assert.equal(received.exe,'powershell.exe');assert.equal(result.exitCode,0);assert.equal(result.durationMs,2);assert.match(result.stdout,/token=\[REDACTED\]/);
  let timeoutTicks=0n;const timeout=runVerifierSubprocess('powershell.exe',args,{spawn:()=>({status:null,signal:'SIGTERM',error:Object.assign(new Error('timed out'),{code:'ETIMEDOUT'}),stdout:'PASS',stderr:'Bearer abc'}),now:()=>{timeoutTicks+=1_000_000n;return timeoutTicks;}});
  assert.equal(timeout.timedOut,true);assert.equal(timeout.signal,'SIGTERM');assert.match(verifierFailureDetail(timeout,'initial acceptance','new.json'),/exitCode=null.*timedOut=true.*Bearer \[REDACTED\]/);
});
test('acceptance verifier rejects nonzero PASS, timeout, missing/malformed and failing evidence with stage diagnostics',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'pcm-verifier-evidence-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,'fresh.json');
  await writeJson(path,evidence());
  await assert.rejects(acceptanceVerifierEvidence({exitCode:5,stdout:'PASS'},path,expected,settings,'initial acceptance'),/failed at initial acceptance; exitCode=5/);
  await assert.rejects(acceptanceVerifierEvidence({exitCode:null,timedOut:true,errorCode:'ETIMEDOUT'},path,expected,settings,'pre-selection'),/failed at pre-selection; exitCode=null.*timedOut=true/);
  await rm(path);await assert.rejects(acceptanceVerifierEvidence({exitCode:0},path,expected,settings,'post-selection'),/did not write readable sanitized evidence/);
  await writeFile(path,'{bad json');await assert.rejects(acceptanceVerifierEvidence({exitCode:0},path,expected,settings,'post-selection'),/did not write readable sanitized evidence/);
  const failed=evidence({result:'FAIL'});await writeJson(path,failed);
  await assert.rejects(acceptanceVerifierEvidence({exitCode:0},path,expected,settings,'post-selection'),/missing, stale, or identifies a different Worker version/);
});
test('limited recovery consumes hash-bound accepted predecessor verification and authentic Wrangler release records',()=>{
  const predecessorVersion=rollback,predecessorDeployment='77777777-7777-4777-8777-777777777777',manifestSha='a'.repeat(64);
  const predecessorEvidence=evidence();predecessorEvidence.expected_version_id=predecessorVersion;predecessorEvidence.observed_version_id=predecessorVersion;
  predecessorEvidence.observed_production_allocations[0].version_id.value=predecessorVersion;
  const deploymentRow=predecessorEvidence.api_evidence.find(row=>row.endpoint.endsWith('/deployments'));
  deploymentRow.result.deployments.value=[{id:{value:predecessorDeployment},versions:{value:[{version_id:{value:predecessorVersion},percentage:{value:100}}]}}];
  const versionRow=predecessorEvidence.api_evidence.find(row=>row.endpoint.endsWith(`/versions/${version}`));
  versionRow.endpoint=versionRow.endpoint.replace(version,predecessorVersion);versionRow.result.id.value=predecessorVersion;
  const predecessor={manifestHash:manifestSha,files:[{path:'site-copy/index.html'},{path:'wrangler.toml'}]};
  const baseline={worker:{name:'newpurely',active_version:predecessorVersion,active_traffic_percent:100,production_deployment_id:predecessorDeployment},
    production_evidence:{retained_release:{manifest:{sha256:manifestSha}}},file_hashes:predecessor.files};
  const expectedLink={predecessorVersion,predecessorDeploymentId:predecessorDeployment};
  assert.deepEqual(verifyLimitedPredecessorLinkage(predecessorEvidence,baseline,predecessor,expectedLink),
    {versionId:predecessorVersion,deploymentId:predecessorDeployment,manifestSha256:manifestSha,fileCount:2});
  const wrongDeployment=structuredClone(predecessorEvidence);wrongDeployment.api_evidence[0].result.deployments.value[0].id.value=version;
  assert.throws(()=>verifyLimitedPredecessorLinkage(wrongDeployment,baseline,predecessor,expectedLink),/accepted predecessor verifier/);
  const upload={exitCode:0,stdout:`⛅ wrangler 4.148.0\nUploaded newpurely (1 sec)\nWorker Version ID: ${version}\n`};
  const assetVerification={status:'PASS',candidateManifestSha256:manifestSha,requestedPaths:[],manifestPaths:361};
  assert.deepEqual(verifyLimitedUploadLinkage(upload,assetVerification,{versionId:version,manifestSha256:manifestSha,manifestFileCount:364}),
    {versionId:version,manifestSha256:manifestSha,manifestFileCount:364,source:'wrangler'});
  assert.throws(()=>verifyLimitedUploadLinkage(upload,{...assetVerification,candidateManifestSha256:'b'.repeat(64)},
    {versionId:version,manifestSha256:manifestSha,manifestFileCount:364}),/retained Wrangler upload/);
});
test('limited recovery preserves distinct immediate rollback and plan-bound historical fallback',()=>{
  const acceptedBaseline={worker:{previous_rollback_version:rollback,historical_fallback_version:'99999999-9999-4999-8999-999999999998'}};
  const selection={baselineSha256:'a'.repeat(64)};
  const expectedPlan={schema:'pcm-guarded-release-plan/v1',worker:'newpurely',productionVersion:version,
    candidateManifestSha256:'b'.repeat(64),baselineSha256:selection.baselineSha256,rollbackVersion:rollback};
  expectedPlan.releasePlanSha256=sha(Buffer.from(JSON.stringify(expectedPlan,null,2)+'\n'));
  const expected={predecessorVersion:version,manifestSha256:expectedPlan.candidateManifestSha256,rollbackVersion:'88888888-8888-4888-8888-888888888888'};
  assert.equal(validateLimitedReleasePlan(expectedPlan,expected,selection,acceptedBaseline),true);
  const wrongImmediate=structuredClone(expectedPlan);wrongImmediate.rollbackVersion=expected.rollbackVersion;
  const {releasePlanSha256,...unsignedWrong}=wrongImmediate;wrongImmediate.releasePlanSha256=sha(Buffer.from(JSON.stringify(unsignedWrong,null,2)+'\n'));
  assert.throws(()=>validateLimitedReleasePlan(wrongImmediate,expected,selection,acceptedBaseline),/historical fallback does not match/);
});
test('limited acceptance validates the release plan against its accepted predecessor baseline, with specific linkage errors',()=>{
  const predecessor={worker:{previous_rollback_version:'eb64d86c-3bc5-41f9-9d44-899884b9c63e'}};
  const baseline={worker:{previous_rollback_version:rollback},recovery:{predecessorSelection:{workerVersion:version,baselineSha256:'d'.repeat(64)}}};
  const plan={schema:'pcm-guarded-release-plan/v1',worker:'newpurely',productionVersion:version,baselineSha256:'d'.repeat(64),
    rollbackVersion:predecessor.worker.previous_rollback_version,candidateManifestSha256:'c'.repeat(64)};
  plan.releasePlanSha256=sha(Buffer.from(JSON.stringify(plan,null,2)+'\n'));
  const index={releasePlanSha256:plan.releasePlanSha256,manifestSha256:'c'.repeat(64)};
  const alter=changes=>{const value={...plan,...changes};delete value.releasePlanSha256;value.releasePlanSha256=sha(Buffer.from(JSON.stringify(value,null,2)+'\n'));return value;};
  const expectLinkageError=(changes,pattern)=>{const value=alter(changes);assert.throws(()=>validateLimitedOriginalReleasePlan(value,{...index,releasePlanSha256:value.releasePlanSha256},baseline,predecessor),pattern);};
  assert.equal(validateLimitedOriginalReleasePlan(plan,index,baseline,predecessor),true);
  expectLinkageError({candidateManifestSha256:'x'},/candidate manifest does not match/);
  expectLinkageError({productionVersion:rollback},/production version does not match/);
  expectLinkageError({baselineSha256:'x'},/baseline digest does not match/);
  expectLinkageError({rollbackVersion:rollback},/historical fallback does not match/);
  assert.throws(()=>validateLimitedOriginalReleasePlan(plan,{...index,releasePlanSha256:'f'.repeat(64)},baseline,predecessor),/declared digest differs from its evidence index/);
});
test('stale production evidence is rejected',()=>{const old=evidence();old.verified_at_utc=new Date(Date.now()-6*60_000).toISOString();assert.throws(()=>validateRecoveryProductionEvidence(old,expected,settings),/stale/);});
test('production evidence for a different version, deployment, or traffic is rejected',()=>{
  const wrong=evidence();wrong.observed_version_id=rollback;assert.throws(()=>validateRecoveryProductionEvidence(wrong,expected,settings),/different/);
  const wrongDeployment=evidence();wrongDeployment.api_evidence[0].result.deployments.value[0].id.value=rollback;assert.throws(()=>validateRecoveryProductionEvidence(wrongDeployment,expected,settings),/deployment identity/);
  const wrongTraffic=evidence();wrongTraffic.observed_production_allocations[0].percentage.value=50;assert.throws(()=>validateRecoveryProductionEvidence(wrongTraffic,expected,settings),/traffic allocation/);
});
test('configuration, bindings, and rollback mismatch are rejected',()=>{
  const wrong=evidence();wrong.api_evidence[1].result.asset_settings.html_handling.value='auto-trailing-slash';assert.throws(()=>validateRecoveryProductionEvidence(wrong,expected,settings),/configuration/);
  const noRollback=evidence();noRollback.api_evidence.pop();assert.throws(()=>validateRecoveryProductionEvidence(noRollback,expected,settings),/rollback/);
});
test('recovery approval challenge binds the production and predecessor identities and unavailable records',()=>{
  const a=recoveryApprovalPhrase({versionId:version,deploymentId:deployment,manifestSha256:'c'.repeat(64),baselineSha256:'d'.repeat(64),priorSelectionSha256:'e'.repeat(64),missingRecords:['release plan']});
  assert.match(a,/RECOVER NO-DEPLOY BASELINE/);assert.match(a,new RegExp(deployment));assert.match(a,/release plan/);
});
test('recovery CLI exposes no upload, promotion, or deployment authorization action',async()=>{
  await assert.rejects(runRecoveryCli(['upload']),/must be prepare, accept, prepare-limited, accept-limited, or recover-interrupted/);
  await assert.rejects(runRecoveryCli(['prepare','--yes']),/invalid, duplicate, or missing/);
  await assert.rejects(runRecoveryCli(['accept','--draft-dir','x','--selection','x','--output-dir','x','--approver','Owner','--approved-at','2026-11-26','--review-by','2027-11-26','--approval-phrase','APPROVE']),/incomplete or unsupported/);
});
test('actual recovery CLI entry point executes from this spaced Windows worktree path',()=>{
  const script=fileURLToPath(new URL('./production-baseline-recovery.mjs',import.meta.url));
  const result=spawnSync(process.execPath,[script,'prepare-limited','--unsupported','value'],{encoding:'utf8',windowsHide:true});
  assert.notEqual(result.status,0);assert.match(result.stderr,/BLOCKED: limited recovery prepare arguments are incomplete or unsupported/);
});
async function makeReconciledSourceFixture(t, html = '<!doctype html><html><head><title>Source test</title></head><body><h1>Source test</h1></body></html>') {
  const parent=await mkdtemp(join(tmpdir(),'pcm git source with spaces-'));t.after(()=>rm(parent,{recursive:true,force:true}));
  const candidateRoot=join(parent,'candidate package'),sourceRoot=join(parent,'GCVL Source Copy');await mkdir(sourceRoot);
  const pkg=await makePackage(candidateRoot,html);
  for(const entry of pkg.entries){const source=join(candidateRoot,...entry.path.split('/')),target=join(sourceRoot,...entry.path.split('/'));await mkdir(dirname(target),{recursive:true});await writeFile(target,await readFile(source));}
  const git=(args)=>{const result=spawnSync('git',['-C',sourceRoot,...args],{encoding:'utf8',windowsHide:true});assert.equal(result.status,0,result.stderr);return String(result.stdout??'').trim();};
  git(['init','--quiet']);git(['add','--all']);
  const commitResult=spawnSync('git',['-C',sourceRoot,'-c','user.name=Recovery Test','-c','user.email=recovery-test@example.invalid','commit','--quiet','-m','source fixture'],{encoding:'utf8',windowsHide:true});
  assert.equal(commitResult.status,0,commitResult.stderr);
  const commit=git(['rev-parse','HEAD']);
  const packageInfo=await verifyManifestPackage(pkg.root,pkg.manifestPath,pkg.manifestHash,pkg.entries.length);
  return {parent,sourceRoot,commit,packageInfo};
}
test('reconciled source identity normalizes equivalent Windows separators, drive case, trailing separators, and spaces',async t=>{
  if(process.platform!=='win32')return t.skip('Windows canonical path variants require Windows');
  const source=await makeReconciledSourceFixture(t);
  const forward=source.sourceRoot.replaceAll('\\','/');
  const lowerDrive=source.sourceRoot.replace(/^([A-Z]):/,(_,drive)=>`${drive.toLowerCase()}:`);
  const variants=[forward,`${source.sourceRoot}\\`,lowerDrive,`${forward}/`];
  for(const root of variants){
    const result=await verifyReconciledGitPayload(root,source.commit,source.packageInfo);
    assert.equal(result.status,'PASS');assert.equal(result.commit,source.commit);
  }
});
test('reconciled source identity rejects a nested directory, invalid path, and a different repository root',async t=>{
  const source=await makeReconciledSourceFixture(t);
  await assert.rejects(verifyReconciledGitPayload(join(source.sourceRoot,'worker'),source.commit,source.packageInfo),/not the exact Git worktree root/);
  await assert.rejects(verifyReconciledGitPayload(join(source.parent,'missing repository'),source.commit,source.packageInfo));
  const other=await makeReconciledSourceFixture(t,'<!doctype html><html><head><title>Other source</title></head><body><h1>Other source</h1></body></html>');
  await assert.rejects(verifyReconciledGitPayload(other.sourceRoot,source.commit,source.packageInfo),/HEAD does not match/);
});
test('reconciled source integrity still requires the exact commit, a clean tree, and candidate payload hashes',async t=>{
  const source=await makeReconciledSourceFixture(t);
  await assert.rejects(verifyReconciledGitPayload(source.sourceRoot,'0'.repeat(40),source.packageInfo),/HEAD does not match/);
  const modified=join(source.sourceRoot,'site-copy','index.html');await writeFile(modified,'uncommitted payload');
  await assert.rejects(verifyReconciledGitPayload(source.sourceRoot,source.commit,source.packageInfo),/worktree is not clean/);
});
test('reconciled source payload hash comparison rejects a manifest mismatch after root, commit, and cleanliness pass',async t=>{
  const source=await makeReconciledSourceFixture(t);
  const files=source.packageInfo.files.map((entry,index)=>index===0?{...entry,sha256:'f'.repeat(64)}:entry);
  await assert.rejects(verifyReconciledGitPayload(source.sourceRoot,source.commit,{...source.packageInfo,files}),/differs from the candidate manifest/);
});
test('acceptance rejects changed production selection before approval or verifier access',async t=>{
  const root=await mkdtemp(join(tmpdir(),'pcm-recovery-stale-'));t.after(async()=>{await import('node:fs/promises').then(m=>m.rm(root,{recursive:true,force:true}));});
  const draft=join(root,'draft');await mkdir(join(draft,'recovery-evidence'),{recursive:true});
  const selectionPath=join(root,'current-selection.json'),original=Buffer.from('previous selection'),changed=Buffer.from('concurrent owner selection');await writeFile(selectionPath,changed);
  const baseline=Buffer.from(JSON.stringify({schema:'pcm-controlled-production-recovery-baseline/v1',recovery:{operation:'NO_DEPLOY_PRODUCTION_BASELINE_RECOVERY',deploymentAuthorization:'NOT GRANTED'}}));
  await writeFile(join(draft,'baseline.DRAFT.json'),baseline);const index=Buffer.from(JSON.stringify({schema:'pcm-production-baseline-recovery-evidence-index/v1',evidenceClass:'NEW_RECOVERY_EVIDENCE',versionId:version,deploymentId:deployment,manifestSha256:'c'.repeat(64),evidence:{}}));await writeFile(join(draft,'evidence-index.json'),index);
  const state={schema:'pcm-production-baseline-recovery-state/v1',status:'READY_FOR_OWNER_REVIEW',deploymentAuthorization:'NOT GRANTED',uploaded:false,promoted:false,baselineDraftSha256:sha(baseline),evidenceIndexSha256:sha(index),selectionPath,predecessorSelectionSha256:sha(original),predecessorVersion:rollback,versionId:version,deploymentId:deployment,manifestSha256:'c'.repeat(64)};
  await writeFile(join(draft,'recovery-state.json'),JSON.stringify(state));let verificationCalls=0;
  await assert.rejects(acceptRecoveredProductionBaseline({draftDir:draft,selectionPath,outputDir:join(root,'accepted')},{verifyProduction:async()=>{verificationCalls++;return {exitCode:0};}}),/selection changed/);
  assert.equal(verificationCalls,0);
});
test('acceptance rejects any draft that claims upload or promotion',async t=>{
  const root=await mkdtemp(join(tmpdir(),'pcm-recovery-mutated-'));t.after(async()=>{await import('node:fs/promises').then(m=>m.rm(root,{recursive:true,force:true}));});
  const draft=join(root,'draft');await mkdir(draft);const baseline=Buffer.from(JSON.stringify({})),index=Buffer.from(JSON.stringify({}));await writeFile(join(draft,'baseline.DRAFT.json'),baseline);await writeFile(join(draft,'evidence-index.json'),index);
  await writeFile(join(draft,'recovery-state.json'),JSON.stringify({schema:'pcm-production-baseline-recovery-state/v1',status:'READY_FOR_OWNER_REVIEW',deploymentAuthorization:'NOT GRANTED',uploaded:true,promoted:false,baselineDraftSha256:sha(baseline),evidenceIndexSha256:sha(index)}));
  await assert.rejects(acceptRecoveredProductionBaseline({draftDir:draft,selectionPath:join(root,'none'),outputDir:join(root,'accepted')}),/not an explicitly prepared no-deploy recovery/);
});
test('new smoke and tracking evidence must be current, exact-version, indexable, and hash-referenced',()=>{
  const base={evidenceClass:'NEW_RECOVERY_EVIDENCE',status:'PASS',versionId:version,deploymentId:deployment,manifestSha256:'c'.repeat(64),manifestFileCount:364,collectedAtUtc:new Date().toISOString(),evidenceFiles:[{path:'C:/evidence.png',sha256:'f'.repeat(64)}]};
  const smoke={...base,schema:'pcm-production-recovery-smoke/v1',checks:['http','canonical-robots','sitemap','browser-console','functional-smoke'].map(name=>({name,status:'PASS'})),routes:[{url:'https://purelycanadianmovers.com/toronto-long-distance-movers/',canonical:'https://purelycanadianmovers.com/toronto-long-distance-movers/',robots:'index,follow',httpStatus:200,status:'PASS'}],browserEnvironment:{browser:'Edge',version:'1',platform:'Windows'},productionMutationAttempted:false,submissionAttempted:false,trackingRequests:0,trackingStorageWrites:0};
  assert.equal(validateRecoverySmoke(smoke,{versionId:version,deploymentId:deployment,manifestSha256:base.manifestSha256,manifestFileCount:364}).length,1);
  assert.throws(()=>validateRecoverySmoke({...smoke,routes:[{...smoke.routes[0],robots:'noindex,follow'}]},{versionId:version,deploymentId:deployment,manifestSha256:base.manifestSha256,manifestFileCount:364}),/indexable/);
  const tracking={...base,schema:'pcm-tracking-exclusion-recovery/v1',collectionMethod:'CLOUDFLARE_API',configurationChanged:false,rule:{id:'1b65efc58e19483288c285a13851a027',status:'ACTIVE',disableRum:true,disableZaraz:true,hostname:'purelycanadianmovers.com'}};
  assert.equal(validateTrackingEvidence(tracking,{versionId:version,deploymentId:deployment,manifestSha256:base.manifestSha256,manifestFileCount:364}).length,1);
  assert.throws(()=>validateTrackingEvidence({...tracking,rule:{...tracking.rule,status:'DISABLED'}},{versionId:version,deploymentId:deployment,manifestSha256:base.manifestSha256,manifestFileCount:364}),/tracking exclusion/);
});
test('accepted package manifest integrity rejects changed payload and unexpected files and excludes Wrangler cache',async t=>{
  const root=await mkdtemp(join(tmpdir(),'pcm-package-'));t.after(async()=>{await import('node:fs/promises').then(m=>m.rm(root,{recursive:true,force:true}));});
  const pkg=join(root,'package');await mkdir(join(pkg,'worker'),{recursive:true});await mkdir(join(pkg,'site-copy'),{recursive:true});
  const files=[['worker/index.mjs','export default {}'],['site-copy/_redirects','/x /y 301\n'],['wrangler.toml','name = "newpurely"\ncompatibility_date = "2026-06-01"\ncompatibility_flags = []\n\n[assets]\nbinding = "ASSETS"\nhtml_handling = "none"\nnot_found_handling = "none"\nbase_path = "/"\nrun_worker_first = false\n\n[[secrets_store_secrets]]\nbinding = "KEY"\n']];
  const entries=[];for(const [path,content] of files){const full=join(pkg,...path.split('/'));await mkdir(dirname(full),{recursive:true});const data=Buffer.from(content);await writeFile(full,data);entries.push({path,bytes:data.length,sha256:sha(data)});}
  const manifest=Buffer.from(JSON.stringify({schema:'pcm-release-candidate-manifest/v1',files:entries}));const manifestPath=join(root,'manifest.json');await writeFile(manifestPath,manifest);
  await mkdir(join(pkg,'.wrangler','cache'),{recursive:true});await writeFile(join(pkg,'.wrangler','cache','wrangler-account.json'),'{}');
  const result=await verifyManifestPackage(pkg,manifestPath,sha(manifest),3);assert.equal(result.cacheExcluded,true);
  await writeFile(join(pkg,'unapproved.txt'),'unexpected');await assert.rejects(verifyManifestPackage(pkg,manifestPath,sha(manifest),3),/unexpected unmanifested/);
});

test('accepted recovery baseline validates and enters normal guarded candidate preparation without granting deployment authorization',async t=>{
  const f=await fixture(t),root=join(f.root,'recovery-lifecycle');await mkdir(root);
  const previous=await makePackage(join(root,'predecessor-package'),'<!doctype html><html><head><title>Toronto movers</title></head><body><h1>Toronto long distance moving</h1><p>Previous verified copy.</p></body></html>');
  const candidate=await makePackage(join(root,'candidate-package'),'<!doctype html><html><head><title>Toronto movers</title></head><body><h1>Toronto long distance moving</h1><p>Recovered deployed copy.</p></body></html>');
  const predId='77777777-7777-4777-8777-777777777777',predDeployment='88888888-8888-4888-8888-888888888888';
  const predecessorCheck=await writeJson(join(root,'predecessor-production-link.json'),{worker:'newpurely',latestDeployment:{id:predDeployment,versions:[{version_id:rollback,percentage:100}]},baselineManifestSha256:previous.manifestHash,baselineFileCount:previous.entries.length,packageMismatches:[],fileMismatches:[]});
  const upload=await writeJson(join(root,'upload-record.json'),{uploadedCandidate:{id:version,metadata:{source:'wrangler'}}});
  const prepromotion=await writeJson(join(root,'prepromotion-link.json'),{candidateVersion:{id:version},candidateManifestSha256:candidate.manifestHash,candidateFileCount:candidate.entries.length,actualPackageFileCount:candidate.entries.length,packageMismatches:[],fileMismatches:[]});
  const production=await writeJson(join(root,'production-pass.json'),recoveryEvidenceFiles());
  const proofFile=join(root,'browser-proof.png');await writeFile(proofFile,'synthetic browser proof');const proofHash=sha(await readFile(proofFile));
  const smoke=await writeJson(join(root,'smoke.json'),{schema:'pcm-production-recovery-smoke/v1',evidenceClass:'NEW_RECOVERY_EVIDENCE',status:'PASS',versionId:version,deploymentId:deployment,manifestSha256:candidate.manifestHash,manifestFileCount:candidate.entries.length,collectedAtUtc:new Date().toISOString(),checks:['http','canonical-robots','sitemap','browser-console','functional-smoke'].map(name=>({name,status:'PASS'})),routes:[{url:'https://purelycanadianmovers.com/toronto-long-distance-movers/',canonical:'https://purelycanadianmovers.com/toronto-long-distance-movers/',robots:'index,follow',httpStatus:200,status:'PASS'}],browserEnvironment:{browser:'Edge',version:'synthetic',platform:'Windows'},productionMutationAttempted:false,submissionAttempted:false,trackingRequests:0,trackingStorageWrites:0,evidenceFiles:[{path:proofFile,sha256:proofHash}]});
  const tracking=await writeJson(join(root,'tracking.json'),{schema:'pcm-tracking-exclusion-recovery/v1',evidenceClass:'NEW_RECOVERY_EVIDENCE',status:'PASS',versionId:version,deploymentId:deployment,manifestSha256:candidate.manifestHash,manifestFileCount:candidate.entries.length,collectedAtUtc:new Date().toISOString(),collectionMethod:'CLOUDFLARE_API',configurationChanged:false,rule:{id:'1b65efc58e19483288c285a13851a027',status:'ACTIVE',disableRum:true,disableZaraz:true,hostname:'purelycanadianmovers.com'},evidenceFiles:[{path:proofFile,sha256:proofHash}]});
  const draft=join(root,'recovery-draft');
  const prepared=await prepareProductionBaselineRecovery({packagePath:candidate.root,manifestPath:candidate.manifestPath,manifestSha256:candidate.manifestHash,manifestFileCount:candidate.entries.length,
    predecessorPackagePath:previous.root,predecessorManifestPath:previous.manifestPath,predecessorManifestSha256:previous.manifestHash,predecessorManifestFileCount:previous.entries.length,
    predecessorVersion:rollback,predecessorDeploymentId:predDeployment,predecessorVerificationPath:predecessorCheck.path,uploadEvidencePath:upload.path,prepromotionEvidencePath:prepromotion.path,
    productionVerificationPath:production.path,smokeEvidencePath:smoke.path,trackingEvidencePath:tracking.path,selectionPath:f.selectionRef.path,outputDir:draft,
    versionId:version,deploymentId:deployment,rollbackVersion:rollback},{fetch:async()=>new Response(await readFile(join(candidate.root,'site-copy/index.html')),{status:200})});
  assert.equal(prepared.status,'READY_FOR_OWNER_REVIEW');assert.equal(prepared.deploymentAuthorization,'NOT GRANTED');
  const acceptedDir=join(root,'accepted');let verifies=0;
  const verifyProduction=async({evidencePath})=>{verifies++;await writeFile(evidencePath,JSON.stringify(recoveryEvidenceFiles()));return {exitCode:0};};
  const accepted=await acceptRecoveredProductionBaseline({draftDir:draft,selectionPath:f.selectionRef.path,outputDir:acceptedDir,approver:'Synthetic Business Owner',approverRole:'business-owner',approvedAt:new Date().toISOString().slice(0,10),reviewBy:'2027-11-26'},
    {verifyProduction,promptPhrase:async phrase=>phrase});
  assert.equal(accepted.status,'RECOVERED_AND_SELECTED');assert.equal(accepted.deploymentAuthorization,'NOT GRANTED');assert.equal(verifies,3);
  const selection=await readAcceptedSelection(f.selectionRef.path);assert.equal(selection.workerVersion,version);assert.equal(selection.recovered,true);
  const inspected=await inspectOwnerBaseline({baselinePath:selection.baselinePath,workerVersion:version});assert.equal(inspected.classification,'RECOVERED-PRODUCTION');assert.equal(inspected.retained,true);
  const baseline=JSON.parse(await readFile(selection.baselinePath,'utf8'));assert.equal(baseline.schema,'pcm-controlled-production-recovery-baseline/v1');assert.equal(baseline.deployment_authorization,'NOT GRANTED');

  const replacementPath=join(root,'replacement.html'),replacement='<!doctype html><html><head><title>Toronto movers</title></head><body><h1>Toronto long distance moving</h1><p>Next owner-reviewed candidate.</p></body></html>';await writeFile(replacementPath,replacement);
  const baselineHtml=await readFile(join(baseline.package.root,'site-copy/index.html'));const changeFile=join(root,'change-request.json');
  await writeJson(changeFile,{schema:'pcm-website-change-request/v1',changes:[{path:'site-copy/index.html',replacement:replacementPath,before:`${baselineHtml.length}:${sha(baselineHtml)}`,after:`${Buffer.byteLength(replacement)}:${sha(replacement)}`,reason:'Synthetic end-to-end preparation only'}],features:[],routes:['/'],localTests:[]});
  const runDir=join(root,'normal-candidate-run');let uploadCalls=0,promotionCalls=0;
  const preflightDependencies={print:false,runVerifier:async paths=>{await writeFile(paths.workerEvidencePath,JSON.stringify(recoveryEvidenceFiles()));return {exitCode:0};}};
  const runPreflight=async input=>{const report=await runUnifiedPreflight({baselineMode:'owner-attested',selectionPath:f.selectionRef.path,packagePath:input.packagePath,workerName:'newpurely',allowlistPath:input.allowlistPath,reportPath:input.reportPath+'.simulated.json'},preflightDependencies);if(report.fileComparisonResult!=='PASS')throw new Error(`synthetic recovered preflight comparison: ${JSON.stringify({comparisonResult:report.comparisonResult,comparisonDetail:report.comparisonDetail,cloudflareVerification:report.cloudflareVerification,compatibilityFlags:report.compatibilityFlags,fileComparisonResult:report.fileComparisonResult,missingEvidence:report.missingEvidence,acceptanceRecord:report.acceptanceRecord,unexpectedDifferences:report.unexpectedDifferences})}`);return report;};
  const deps={identifyOwner:path=>({path,route:'/',owner:'synthetic registered source',sourcePath:'tools/deployment-preflight/website-candidate.test.mjs',kind:'checked-in-static-source'}),
    wranglerIntegrity:{dist:'synthetic',sha256:'a'.repeat(64),wrapper:'synthetic',wrapperSha256:'b'.repeat(64)},runPreflight,preflightDependencies,
    runLocalTests:async()=>({status:0,stdout:'synthetic local candidate tests passed'}),
    verifyProduction:async({evidencePath})=>{await writeFile(evidencePath,JSON.stringify(recoveryEvidenceFiles()));return {exitCode:0};},
    uploadVersion:async()=>{uploadCalls++;return {exitCode:0};},deployVersion:async()=>{promotionCalls++;return {exitCode:0};}};
  const plan=await prepareWorkflow({selectionPath:f.selectionRef.path,changesPath:changeFile,runDir},deps);
  assert.equal(plan.status,'AWAITING_UPLOAD_APPROVAL');assert.equal(plan.verification,'PASS_WITH_ACCEPTED_LIMITATIONS');assert.equal(uploadCalls,0);assert.equal(promotionCalls,0);
  const releasePlan=JSON.parse(await readFile(join(runDir,'release','release-plan.json'),'utf8'));
  const preflight=JSON.parse(await readFile(releasePlan.initialPreflightReportPath,'utf8'));
  assert.equal(releasePlan.baselineClassification,'RECOVERED-PRODUCTION');assert.equal(preflight.baselineClassification,'RECOVERED-PRODUCTION');
  assert.deepEqual(releasePlan.acceptedLimitations,['historical-asset-inventory-owner-attested']);assert.equal(preflight.compatibilityFlags.status,'PASS');
  await assert.rejects(uploadWorkflow({runDir,authorizationPath:join(root,'missing-upload-approval.json')},deps));
  await assert.rejects(promoteWorkflow({runDir,authorizationPath:join(root,'missing-promotion-approval.json')},deps));
  assert.equal(uploadCalls,0);assert.equal(promotionCalls,0);

  const releaseDir=join(runDir,'release'),approvedAt=new Date(Date.now()-1000).toISOString(),expiresAt=new Date(Date.now()+3600000).toISOString();
  const planBytes=await readFile(join(releaseDir,'release-plan.json')),planDoc=JSON.parse(planBytes);
  const approvalFile=async phase=>{
    const statePath=phase==='PROMOTE'?join(releaseDir,'release-state-preview.json'):null;
    const currentState=statePath?JSON.parse(await readFile(statePath,'utf8')):null;
    const promotionLimitations=[...new Set([...(planDoc.acceptedLimitations??[]),...(currentState?.compatibilityFlagsStatus==='INCOMPLETE'?['uploaded-version-compatibility-flags-unavailable']:[])])];
    const record={schema:'pcm-worker-deployment-authorization/v2',cloudflare_account_id:planDoc.account.id,phase,status:'APPROVED',worker:'newpurely',candidate_package:planDoc.candidatePackage,candidate_manifest_sha256:planDoc.candidateManifestSha256,release_plan_sha256:planDoc.releasePlanSha256,baseline_sha256:planDoc.baselineSha256,allowlist_sha256:planDoc.allowlistSha256,production_version:version,rollback_version:phase==='UPLOAD'?planDoc.rollbackVersion:version,expected_active_version:phase==='UPLOAD'?null:version,target_version:phase==='UPLOAD'?null:candidateVersion,traffic_percentage:phase==='UPLOAD'?null:100,release_state_sha256:statePath?sha(await readFile(statePath)):null,accepted_limitations:phase==='UPLOAD'?planDoc.acceptedLimitations:promotionLimitations,compatibility_flags_acknowledged_for_version:null,approver:'Synthetic Owner',approver_role:'business-owner',approved_at:approvedAt,expires_at:expiresAt,approved_at_precision:'EXACT_TIMESTAMP',expires_at_precision:'EXACT_TIMESTAMP'};
    const path=join(root,`${phase.toLowerCase()}-approval.json`);await writeJson(path,record);return path;
  };
  const uploadedVersionView=async({versionId})=>({exitCode:0,version:{id:versionId,compatibilityDate:'2026-06-01',compatibilityFlagsPresent:true,compatibilityFlags:[],scriptEtag:candidateEtag,bindings:[{name:'ASSETS',type:'assets'},...settings.secret_binding_names_types.map(item=>{const [name,type]=item.split(':');return {name,type};})],resources:{script_runtime:{assets:{html_handling:'none',not_found_handling:'none',raw_run_worker_first:false,base_path:'/',raw_redirects:'/old /new 301\n'}}}}});
  const uploadAuth=await approvalFile('UPLOAD');
  await uploadWorkflow({runDir,authorizationPath:uploadAuth},{...deps,viewVersion:uploadedVersionView,uploadVersion:async({plan:uploadPlan})=>{uploadCalls++;return {exitCode:0,stdout:`✨ Success! Uploaded 1 files\n+ /index.html\nUploaded newpurely (1 sec)\nWorker Version ID: ${candidateVersion}\nVersion Preview URL: https://${candidateVersion.slice(0,8)}-newpurely.synthetic.workers.dev\n`,assetGuard:{status:'PASS',requestedPaths:['/index.html'],candidateManifestSha256:uploadPlan.candidateManifestSha256}};}});
  const previewEvidence=await writeMockSmoke(releaseDir,'preview');await previewWorkflow({runDir,evidencePath:previewEvidence});
  const promotionAuth=await approvalFile('PROMOTE');
  await promoteWorkflow({runDir,authorizationPath:promotionAuth},{...deps,viewVersion:uploadedVersionView,deployVersion:async()=>{promotionCalls++;return {exitCode:0,stdout:`Deployed newpurely version ${candidateVersion} at 100%`};},verifyProduction:async()=>({exitCode:0,evidence:nextProductionEvidence()})});
  const productionSmoke=await writeMockSmoke(releaseDir,'production');
  const publicBytes=async url=>{const pathname=new URL(url).pathname;const file=pathname==='/'?'index.html':pathname.endsWith('/')?`${pathname.slice(1)}index.html`:pathname.slice(1);return new Response(await readFile(join(runDir,'package','site-copy',file),{encoding:'utf8'}),{status:200});};
  const confirmed=await confirmWorkflow({runDir,evidencePath:productionSmoke},{verifyProduction:async()=>({exitCode:0,evidence:nextProductionEvidence()}),fetchProduction:publicBytes});
  assert.equal(confirmed.status,'PRODUCTION_CONFIRMED_BASELINE_PENDING');
  const oldSelectionBytes=await readFile(f.selectionRef.path);
  const pending=await closeoutWorkflow({runDir},{verifyCloseout:async({evidencePath})=>{const ev=nextProductionEvidence();await writeFile(evidencePath,JSON.stringify(ev));return {exitCode:0,evidence:ev};}});
  assert.equal(pending.status,'BASELINE_RECONCILIATION_PENDING');assert.deepEqual(await readFile(f.selectionRef.path),oldSelectionBytes);
  const draftResult=confirmed.baselineDraft,draftBaseline=JSON.parse(await readFile(draftResult.baseline.path,'utf8')),draftAcceptance=JSON.parse(await readFile(draftResult.acceptance.path,'utf8'));
  const acceptOptions={draftDir:dirname(draftResult.baseline.path),selectionPath:f.selectionRef.path,expectedCurrentVersion:version,outputDir:join(root,'accepted-normal-release-baseline'),baselineSha256:draftResult.baseline.sha256,manifestSha256:planDoc.candidateManifestSha256,releasePlanPath:join(releaseDir,'release-plan.json'),releasePlanSha256:planDoc.releasePlanSha256,releaseStatePath:join(releaseDir,'release-state-post-promotion.json'),confirmationEvidencePath:productionSmoke,confirmationSha256:sha(await readFile(productionSmoke)),verificationEvidenceSha256:draftBaseline.production_evidence.verification.sha256,approver:'Edward Kita',approverRole:'business-owner',approvedAt:new Date().toISOString().slice(0,10),reviewBy:new Date(Date.now()+30*86400000).toISOString().slice(0,10)};
  acceptOptions.approvalPhrase=baselineApprovalPhrase({version:candidateVersion,baselineSha256:acceptOptions.baselineSha256,limitations:draftAcceptance.accepted_limitations});
  const selected=await acceptProductionBaseline(acceptOptions,{verifyProduction:async({evidencePath})=>{const ev=nextProductionEvidence();await writeFile(evidencePath,JSON.stringify(ev));return {exitCode:0,evidence:ev};}});
  assert.equal(selected.status,'ACCEPTED_AND_SELECTED');assert.equal(selected.deploymentAuthorization,'NOT GRANTED');
  const closed=await closeoutWorkflow({runDir},{verifyCloseout:async({evidencePath})=>{const ev=nextProductionEvidence();await writeFile(evidencePath,JSON.stringify(ev));return {exitCode:0,evidence:ev};}});
  assert.equal(closed.status,'FULLY_VERIFIED_AND_CLOSED');assert.equal(closed.fullyVerifiedAndClosed,true);assert.equal(uploadCalls,1);assert.equal(promotionCalls,1);
});

async function selectionFixture(t) {
  const root=await mkdtemp(join(tmpdir(),'pcm-baseline-'));t.after(async()=>{await import('node:fs/promises').then(m=>m.rm(root,{recursive:true,force:true}));});
  const path=join(root,'current-selection.json'), old=Buffer.from(JSON.stringify({workerVersion:'old',baselinePath:join(root,'old-baseline'),acceptancePath:join(root,'old-acceptance')})), next=Buffer.from(JSON.stringify({workerVersion:'new',baselinePath:join(root,'baseline.json'),acceptancePath:join(root,'acceptance.json')}));
  await writeFile(path,old);
  const readSelection=async p=>JSON.parse(await readFile(p,'utf8'));
  return {root,path,old,next,readSelection};
}
test('selection replacement is atomic, hash-bound, read-back verified, and preserves predecessor bytes',async t=>{
  const f=await selectionFixture(t), recoveryDir=join(f.root,'acceptance');await mkdir(recoveryDir);
  const result=await replaceAcceptedSelection({selectionPath:f.path,previousSelectionBytes:f.old,nextSelectionBytes:f.next,expectedPreviousSelectionSha256:sha(f.old),expectedPreviousVersion:'old',nextVersion:'new',nextBaselinePath:join(f.root,'baseline.json'),nextAcceptancePath:join(f.root,'acceptance.json'),recoveryDir},{readSelection:f.readSelection});
  assert.equal(result.status,'SELECTED_AND_READ_BACK');assert.deepEqual(await readFile(f.path),f.next);assert.deepEqual(await readFile(join(recoveryDir,'previous-selection.json')),f.old);
});
test('selection failure after replacement restores the exact predecessor',async t=>{
  const f=await selectionFixture(t),recoveryDir=join(f.root,'acceptance');await mkdir(recoveryDir);
  await assert.rejects(replaceAcceptedSelection({selectionPath:f.path,previousSelectionBytes:f.old,nextSelectionBytes:f.next,expectedPreviousSelectionSha256:sha(f.old),expectedPreviousVersion:'old',nextVersion:'new',nextBaselinePath:join(f.root,'baseline.json'),nextAcceptancePath:join(f.root,'acceptance.json'),recoveryDir,afterReplace:async()=>{throw new Error('simulated interruption');}},{readSelection:f.readSelection}),/simulated interruption/);
  assert.deepEqual(await readFile(f.path),f.old);
});
test('concurrent selection lock and stale predecessor hashes reject replacement',async t=>{
  const f=await selectionFixture(t),lock=`${f.path}.pcm-baseline.lock`;await mkdir(lock);
  const options={selectionPath:f.path,previousSelectionBytes:f.old,nextSelectionBytes:f.next,expectedPreviousSelectionSha256:sha(f.old),expectedPreviousVersion:'old',nextVersion:'new'};
  await assert.rejects(replaceAcceptedSelection(options,{readSelection:f.readSelection}),/locked/);
  await import('node:fs/promises').then(m=>m.rm(lock,{recursive:true,force:true}));
  await writeFile(f.path,Buffer.from('{"workerVersion":"other"}\n'));
  await assert.rejects(replaceAcceptedSelection(options,{readSelection:f.readSelection}),/changed concurrently/);
});
test('interrupted accepted selection can be reconciled from its hash-bound journal',async t=>{
  const f=await selectionFixture(t),recoveryDir=join(f.root,'acceptance');await mkdir(recoveryDir);await writeFile(join(recoveryDir,'previous-selection.json'),f.old);
  await writeFile(f.path,f.next);await writeFile(join(recoveryDir,'selection-operation.json'),JSON.stringify({schema:'pcm-baseline-selection-operation/v1',status:'PREPARED',operation:'NO_DEPLOY_PRODUCTION_RECOVERY',recoveryId:'r1',selectionPath:f.path,previousSelection:{path:join(recoveryDir,'previous-selection.json'),sha256:sha(f.old)},nextSelection:{sha256:sha(f.next)},previousVersion:'old',nextVersion:'new',nextBaselinePath:join(f.root,'baseline.json'),nextAcceptancePath:join(f.root,'acceptance.json')}));
  const result=await recoverInterruptedSelection({selectionPath:f.path,recoveryDir},{readSelection:f.readSelection});assert.equal(result.status,'ROLLED_BACK_AFTER_RESTART');assert.deepEqual(await readFile(f.path),f.old);assert.equal(JSON.parse(await readFile(join(recoveryDir,'selection-operation.json'))).status,'ROLLED_BACK_AFTER_RESTART');
});
test('interrupted selection is completed only after the journal records successful post-selection verification',async t=>{
  const f=await selectionFixture(t),recoveryDir=join(f.root,'acceptance');await mkdir(recoveryDir);await writeFile(join(recoveryDir,'previous-selection.json'),f.old);await writeFile(f.path,f.next);
  const proofPath=join(recoveryDir,'post-verification.json'),proof=Buffer.from('{"result":"PASS"}\n');await writeFile(proofPath,proof);
  await writeFile(join(recoveryDir,'selection-operation.json'),JSON.stringify({schema:'pcm-baseline-selection-operation/v1',status:'POST_SELECTION_VERIFIED',operation:'NO_DEPLOY_PRODUCTION_RECOVERY',recoveryId:'r2',selectionPath:f.path,previousSelection:{path:join(recoveryDir,'previous-selection.json'),sha256:sha(f.old)},nextSelection:{sha256:sha(f.next)},previousVersion:'old',nextVersion:'new',nextBaselinePath:join(f.root,'baseline.json'),nextAcceptancePath:join(f.root,'acceptance.json'),postSelectionVerification:{path:proofPath,sha256:sha(proof)}}));
  const result=await recoverInterruptedSelection({selectionPath:f.path,recoveryDir},{readSelection:f.readSelection});assert.equal(result.status,'COMPLETED_AFTER_RESTART');assert.deepEqual(await readFile(f.path),f.next);
});
test('interrupted selection restores predecessor if bound post-selection verification evidence is missing or changed',async t=>{
  const f=await selectionFixture(t),recoveryDir=join(f.root,'acceptance');await mkdir(recoveryDir);await writeFile(join(recoveryDir,'previous-selection.json'),f.old);await writeFile(f.path,f.next);
  const proofPath=join(recoveryDir,'post-verification.json');await writeFile(proofPath,'changed');
  await writeFile(join(recoveryDir,'selection-operation.json'),JSON.stringify({schema:'pcm-baseline-selection-operation/v1',status:'POST_SELECTION_VERIFIED',operation:'NO_DEPLOY_PRODUCTION_RECOVERY',recoveryId:'r3',selectionPath:f.path,previousSelection:{path:join(recoveryDir,'previous-selection.json'),sha256:sha(f.old)},nextSelection:{sha256:sha(f.next)},previousVersion:'old',nextVersion:'new',nextBaselinePath:join(f.root,'baseline.json'),nextAcceptancePath:join(f.root,'acceptance.json'),postSelectionVerification:{path:proofPath,sha256:sha(Buffer.from('original'))}}));
  const result=await recoverInterruptedSelection({selectionPath:f.path,recoveryDir},{readSelection:f.readSelection});assert.equal(result.status,'ROLLED_BACK_AFTER_RESTART');assert.deepEqual(await readFile(f.path),f.old);
});
