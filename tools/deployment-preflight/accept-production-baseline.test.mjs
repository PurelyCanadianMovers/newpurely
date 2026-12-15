import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { acceptProductionBaseline, baselineApprovalPhrase, baselineApprovalPhraseForDraft } from './accept-production-baseline.mjs';
import { HISTORICAL_ASSET_INVENTORY_LIMITATION } from './owner-attested-baseline.mjs';
import { parseCli } from './guarded-deployment-runner.mjs';
import { readAccountBinding } from './account-binding.mjs';

const version = '2632c10f-f800-4449-91ba-e5122f988757';
const predecessor = '86d23937-87d7-4035-b70d-d61dd894a91f';
const baselineRollback = '50d38556-3200-4e61-a886-9929920a62dc';
const historicalFallback = '7a0a7a0a-3200-4200-8200-000000000001';
const deploymentId = '33333333-3333-4333-8333-333333333333';
const sha = (b) => createHash('sha256').update(b).digest('hex');
const jsonBytes = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const highRiskBrowserChecks = ['page-title','page-h1','navigation','estimate-form','estimate-cta-navigation','chatbot-input','desktop-layout','mobile-layout','console-errors'];

test('baseline approval phrase uses only limitations supported by verified draft evidence',()=>{
  const baseline={evidence_classifications:{independently_verified:{compatibility_flags:{status:'PASS'}}}};
  assert.equal(baselineApprovalPhraseForDraft({version,baselineSha256:'a'.repeat(64),baseline}),
    `ACCEPT PRODUCTION BASELINE newpurely ${version} ${'a'.repeat(64)} ACKNOWLEDGE ALL DOCUMENTED LIMITATIONS historical-asset-inventory-owner-attested`);
  const incompleteFlags={evidence_classifications:{independently_verified:{compatibility_flags:{status:'INCOMPLETE'}}}};
  assert.equal(baselineApprovalPhraseForDraft({version,baselineSha256:'b'.repeat(64),baseline:incompleteFlags}),
    `ACCEPT PRODUCTION BASELINE newpurely ${version} ${'b'.repeat(64)} ACKNOWLEDGE ALL DOCUMENTED LIMITATIONS compatibility-flags-unavailable,historical-asset-inventory-owner-attested`);
});
function verifierEvidence({ observed = version, traffic = 100, flags = { path:'resources.script_runtime.compatibility_flags', presence:'missing', type:'missing', value:[], omitted_interpreted_as_empty:true }, deployment = deploymentId } = {}) {
  const base='https://api.cloudflare.com/client/v4/accounts/test/workers/scripts/newpurely';
  const checks=['active version and traffic','version identity','compatibility date','compatibility flags','binding names and types','version source fingerprint','versioned configuration scope','rollback version identity'].map(name=>({name,status:'PASS'}));
  return {schema:'pcm-cloudflare-production-verification/v1',worker:'newpurely',expected_version_id:version,expected_traffic_percentage:100,observed_version_id:observed,
    observed_production_allocations:[{version_id:{value:observed},percentage:{value:traffic}}],verified_at_utc:new Date().toISOString(),result:'PASS',provenance:'Cloudflare v4 API GET responses',checks,
    api_evidence:[
      {endpoint:base+'/deployments',http_status:200,success:true,result:{deployments:{presence:'present',type:'array',value:[{id:{presence:'present',type:'string',value:deployment},versions:{presence:'present',type:'array',value:[{version_id:{value:observed},percentage:{value:traffic}}]}}]}}},
      {endpoint:base+'/versions/'+version,http_status:200,success:true,result:{id:{value:version},compatibility_flags:flags,compatibility_date:{value:'2026-06-01'},script_etag:{value:'a'.repeat(64)},bindings:[{name:{value:'ASSETS'},type:{value:'assets'}}],asset_settings:{},redirects_sha256:{value:'b'.repeat(64)}}},
      {endpoint:base+'/versions/'+predecessor,http_status:200,success:true,result:{id:{value:predecessor}}},
    ]};
}

async function fixture(t, { requiredChecks=['http','browser'], evidenceChecks=['http','browser'] }={}) {
  const root = await mkdtemp(join(tmpdir(), 'pcm-accept-baseline-')); t.after(() => rm(root, { recursive: true, force: true }));
  const draft = join(root, 'draft'), output = join(root, 'accepted-v958');
  const selection = join(root, 'current-selection.json');
  const oldBaselinePath=join(root,'accepted-baseline.json');
  const manifestBytes=Buffer.from(JSON.stringify({schema:'pcm-release-candidate-manifest/v1',files:[]}));
  const confirmation = { schema:'pcm-release-smoke/v1', phase:'production', worker:'newpurely', versionId:version,
    candidateManifestSha256:sha(manifestBytes), verifiedAtUtc:'2026-10-20T15:14:03.685Z', checks:evidenceChecks.map(name=>({name,status:'PASS'})) };
  const baseline = { schema:'pcm-controlled-deployment-baseline/v2', record_status:'INCOMPLETE: owner-attested inventory', lifecycle:'PROPOSED_REQUIRES_EXPLICIT_OWNER_ACCEPTANCE',
    worker:{name:'newpurely',active_version:version,active_traffic_percent:100,previous_rollback_version:predecessor},
    package:{root:draft+'/package'}, file_hashes:[], expected_settings:{compatibility_date:'2026-06-01',compatibility_flags:[],asset_binding:'ASSETS:assets',secret_binding_names_types:[],script_etag:'a'.repeat(64),redirects_sha256:'b'.repeat(64),assets_config:{}},
    evidence_classifications:{unverified:{status:'INCOMPLETE'},independently_verified:{compatibility_flags:{status:'PASS'}}},
    production_evidence:{verification:{path:join(draft,'verification.json'),sha256:''},retained_release:{manifest:{path:join(draft,'candidate-manifest.json'),sha256:''}}} };
  await import('node:fs/promises').then(({mkdir})=>mkdir(draft));
  const oldBaselineBytes=Buffer.from(JSON.stringify({schema:'accepted/v1',worker:{active_version:predecessor,previous_rollback_version:baselineRollback,historical_fallback_version:historicalFallback}}));
  const verificationBytes=jsonBytes(verifierEvidence()); const confirmationBytes=jsonBytes(confirmation);
  baseline.production_evidence.verification.sha256=sha(verificationBytes); baseline.production_evidence.retained_release.manifest.sha256=sha(manifestBytes);
  const baselineBytes = Buffer.from(JSON.stringify(baseline));
  const planUnsigned={schema:'pcm-guarded-release-plan/v1',status:'READY_FOR_OWNER_REVIEW',worker:'newpurely',account:{id:(await readAccountBinding()).id},
    productionVersion:predecessor,rollbackVersion:baselineRollback,historicalFallbackVersion:historicalFallback,baselinePath:oldBaselinePath,baselineSha256:sha(oldBaselineBytes),candidateManifestSha256:sha(manifestBytes),
    approvedChanges:[{path:'site-copy/assets/example.css',category:'asset'}],
    smokeRequirements:{classification:'HIGH-RISK FUNCTIONAL',checks:requiredChecks,browserChecks:highRiskBrowserChecks}};
  const releasePlanSha256=sha(jsonBytes(planUnsigned));
  const plan={...planUnsigned,releasePlanSha256};
  const planPath=join(root,'release-plan.json'),statePath=join(root,'release-state-post-promotion.json');
  const state={schema:'pcm-guarded-release-state/v1',stage:'PROMOTED_VERIFIED',worker:'newpurely',versionId:version,
    productionVersionBeforeUpload:predecessor,productionVersionAfterPromotion:version,postPromotionTrafficVerified:true,
    rollbackVersion:predecessor,historicalFallbackVersion:historicalFallback,productionDeploymentIdAfterPromotion:deploymentId,candidateManifestSha256:sha(manifestBytes),releasePlanSha256};
  const today=new Date().toISOString().slice(0,10),reviewBy=new Date(Date.now()+30*86400000).toISOString().slice(0,10);
  const options={draftDir:draft,selectionPath:selection,expectedCurrentVersion:predecessor,outputDir:output,
    baselineSha256:sha(baselineBytes),manifestSha256:sha(manifestBytes),releasePlanPath:planPath,releasePlanSha256,releaseStatePath:statePath,
    confirmationEvidencePath:join(root,'confirmation.json'),confirmationSha256:sha(confirmationBytes),
    verificationEvidenceSha256:sha(verificationBytes),approver:'Edward Kita',approverRole:'business-owner',approvedAt:today,reviewBy};
  await writeFile(join(draft,'baseline.DRAFT.json'),baselineBytes); await writeFile(join(draft,'candidate-manifest.json'),manifestBytes);
  await writeFile(join(draft,'verification.json'),verificationBytes); await writeFile(options.confirmationEvidencePath,confirmationBytes);
  await writeFile(oldBaselinePath,oldBaselineBytes); await writeFile(options.selectionPath,JSON.stringify({version:predecessor}));
  await writeFile(planPath,jsonBytes(plan)); await writeFile(statePath,jsonBytes(state));
  let freshVersion=version, traffic=100, changeSelection=false;
  const dependencies={inspectBaseline:async()=>{},readSelection:async()=>{const s=JSON.parse(await readFile(selection,'utf8'));return s.schema==='pcm-baseline-selection/v1'?{workerVersion:version,baselinePath:s.baseline.path,acceptancePath:s.acceptance.path}:{workerVersion:s.version,baselinePath:oldBaselinePath,acceptancePath:'old-acceptance'};},
    verifyProduction:async({evidencePath})=>{if(changeSelection)await writeFile(selection,JSON.stringify({version:'99999999-9999-4999-8999-999999999999'}));await writeFile(evidencePath,jsonBytes(verifierEvidence({observed:freshVersion,traffic})));return {exitCode:0};}};
  options.approvalPhrase=baselineApprovalPhrase({version,baselineSha256:options.baselineSha256,limitations:[HISTORICAL_ASSET_INVENTORY_LIMITATION]});
  return {options,dependencies,selection,output,planPath,statePath,confirmation,confirmationBytes,manifestBytes,oldBaselinePath,
    setFresh:(v,t)=>{freshVersion=v;traffic=t;},setRace:()=>{changeSelection=true;},
    writePolicy:async mutate=>{const p=JSON.parse(await readFile(planPath,'utf8'));mutate(p);const {releasePlanSha256:old,...unsigned}=p;const nextHash=sha(jsonBytes(unsigned));const next={...unsigned,releasePlanSha256:nextHash};await writeFile(planPath,jsonBytes(next));const s=JSON.parse(await readFile(statePath,'utf8'));s.releasePlanSha256=nextHash;await writeFile(statePath,jsonBytes(s));options.releasePlanSha256=nextHash;}};
}

test('integrity-verified high-risk policy may omit separate submission evidence when it does not require it',async t=>{
  const f=await fixture(t); const r=await acceptProductionBaseline(f.options,f.dependencies);
  assert.equal(r.status,'ACCEPTED_AND_SELECTED'); assert.equal(r.cloudflareVerifierResult,'PASS'); assert.equal(r.deploymentAuthorization,'NOT GRANTED');
  assert.equal(sha(await readFile(join(f.output,'baseline.json'))),f.options.baselineSha256);
  assert.equal(JSON.parse(await readFile(join(f.output,'acceptance.json'))).approver,'Edward Kita');
  assert.equal((await f.dependencies.readSelection(f.selection)).workerVersion,version);
});

test('rejects an approval phrase that adds compatibility-flags-unavailable when flags passed',async t=>{
  const f=await fixture(t);
  f.options.approvalPhrase=baselineApprovalPhrase({version,baselineSha256:f.options.baselineSha256,
    limitations:['historical-asset-inventory-owner-attested','compatibility-flags-unavailable']});
  await assert.rejects(acceptProductionBaseline(f.options,f.dependencies),/exact owner approval phrase is required/);
  assert.equal(JSON.parse(await readFile(f.selection,'utf8')).version,predecessor);
});

test('requires submission PASS when integrity-verified release policy requires it',async t=>{
  const f=await fixture(t,{requiredChecks:['http','browser','submission'],evidenceChecks:['http','browser','submission']});
  const r=await acceptProductionBaseline(f.options,f.dependencies); assert.equal(r.status,'ACCEPTED_AND_SELECTED');
});

test('rejects missing required submission evidence',async t=>{
  const f=await fixture(t,{requiredChecks:['http','browser','submission']});
  await assert.rejects(acceptProductionBaseline(f.options,f.dependencies),/missing passing submission evidence/);
  assert.equal(JSON.parse(await readFile(f.selection)).version,predecessor);
});

test('rejects failed submission evidence even when policy requires it',async t=>{
  const f=await fixture(t,{requiredChecks:['http','browser','submission'],evidenceChecks:['http','browser']});
  const evidence={...f.confirmation,checks:[...f.confirmation.checks,{name:'submission',status:'FAIL'}]};
  const bytes=jsonBytes(evidence);await writeFile(f.options.confirmationEvidencePath,bytes);f.options.confirmationSha256=sha(bytes);
  await assert.rejects(acceptProductionBaseline(f.options,f.dependencies),/non-passing submission check/);
});

test('fails closed for missing or malformed release-policy metadata',async t=>{
  const missing=await fixture(t);await rm(missing.options.releasePlanPath);
  await assert.rejects(acceptProductionBaseline(missing.options,missing.dependencies));
  const malformed=await fixture(t);await malformed.writePolicy(p=>{p.smokeRequirements.checks='http,browser';});
  await assert.rejects(acceptProductionBaseline(malformed.options,malformed.dependencies),/smoke requirements are missing, malformed/);
  const noPolicy=await fixture(t);delete noPolicy.options.releasePlanPath;
  await assert.rejects(acceptProductionBaseline(noPolicy.options,noPolicy.dependencies),/release-policy inputs are required/);
});

test('rejects conflicting policy and evidence requirements',async t=>{
  const conflict=await fixture(t);await conflict.writePolicy(p=>{p.smokeRequirements.checks=['http','browser','callback'];});
  await assert.rejects(acceptProductionBaseline(conflict.options,conflict.dependencies),/internally conflicting/);
  const failedOptional=await fixture(t,{evidenceChecks:['http','browser','submission']});
  const evidence={...failedOptional.confirmation,checks:[...failedOptional.confirmation.checks.filter(c=>c.name!=='submission'),{name:'submission',status:'FAIL'}]};
  const bytes=jsonBytes(evidence);await writeFile(failedOptional.options.confirmationEvidencePath,bytes);failedOptional.options.confirmationSha256=sha(bytes);
  await assert.rejects(acceptProductionBaseline(failedOptional.options,failedOptional.dependencies),/non-passing submission check/);
  const stateMismatch=await fixture(t);const s=JSON.parse(await readFile(stateMismatch.statePath,'utf8'));s.releasePlanSha256='0'.repeat(64);await writeFile(stateMismatch.statePath,jsonBytes(s));
  await assert.rejects(acceptProductionBaseline(stateMismatch.options,stateMismatch.dependencies),/promoted release state is missing, malformed, or conflicts/);
});

test('preserves baseline, manifest, confirmation and candidate identity integrity checks',async t=>{
  for(const key of ['baselineSha256','manifestSha256','confirmationSha256']){const f=await fixture(t);f.options[key]='0'.repeat(64);await assert.rejects(acceptProductionBaseline(f.options,f.dependencies),/SHA-256 mismatch/);assert.equal(JSON.parse(await readFile(f.selection)).version,predecessor);}
  const wrongVersion=await fixture(t);const e={...wrongVersion.confirmation,versionId:predecessor};const bytes=jsonBytes(e);await writeFile(wrongVersion.options.confirmationEvidencePath,bytes);wrongVersion.options.confirmationSha256=sha(bytes);
  await assert.rejects(acceptProductionBaseline(wrongVersion.options,wrongVersion.dependencies),/version or manifest does not match/);
});

test('preserves promotion identity, rollback and current-selection safeguards',async t=>{
  const wrongVersion=await fixture(t);const s=JSON.parse(await readFile(wrongVersion.statePath,'utf8'));s.versionId=predecessor;await writeFile(wrongVersion.statePath,jsonBytes(s));
  await assert.rejects(acceptProductionBaseline(wrongVersion.options,wrongVersion.dependencies),/promoted release state is missing, malformed, or conflicts/);
  const changedProduction=await fixture(t);const state=JSON.parse(await readFile(changedProduction.statePath,'utf8'));state.productionVersionBeforeUpload='99999999-9999-4999-8999-999999999999';await writeFile(changedProduction.statePath,jsonBytes(state));
  await assert.rejects(acceptProductionBaseline(changedProduction.options,changedProduction.dependencies),/promoted release state is missing, malformed, or conflicts/);
  const wrongRollback=await fixture(t);const rollbackState=JSON.parse(await readFile(wrongRollback.statePath,'utf8'));rollbackState.rollbackVersion=version;await writeFile(wrongRollback.statePath,jsonBytes(rollbackState));
  await assert.rejects(acceptProductionBaseline(wrongRollback.options,wrongRollback.dependencies),/promoted release state is missing, malformed, or conflicts/);
  const wrongHistoricalFallback=await fixture(t);const historicalState=JSON.parse(await readFile(wrongHistoricalFallback.statePath,'utf8'));historicalState.historicalFallbackVersion=predecessor;await writeFile(wrongHistoricalFallback.statePath,jsonBytes(historicalState));
  await assert.rejects(acceptProductionBaseline(wrongHistoricalFallback.options,wrongHistoricalFallback.dependencies),/promoted release state is missing, malformed, or conflicts/);
  const wrongPlanRollback=await fixture(t);await wrongPlanRollback.writePolicy(p=>{p.rollbackVersion=historicalFallback;});
  await assert.rejects(acceptProductionBaseline(wrongPlanRollback.options,wrongPlanRollback.dependencies),/rollback identities do not match the hash-bound predecessor baseline/);
  const f=await fixture(t);f.setFresh('99999999-9999-4999-8999-999999999999',100);await assert.rejects(acceptProductionBaseline(f.options,f.dependencies),/100% traffic/);
  const g=await fixture(t);g.setRace();await assert.rejects(acceptProductionBaseline(g.options,g.dependencies),/current selection changed concurrently/);
});

test('rejects missing or incorrect exact owner approval',async t=>{const f=await fixture(t);f.options.approvalPhrase='';await assert.rejects(acceptProductionBaseline(f.options,f.dependencies),/exact owner approval phrase/);});
test('rejects expired review-by date',async t=>{const f=await fixture(t);f.options.approvedAt='2026-10-01';f.options.reviewBy='2026-10-19';await assert.rejects(acceptProductionBaseline(f.options,{...f.dependencies,now:new Date('2026-10-20T00:00:00Z')}),/passed its review-by date/);});
test('record write failure leaves selection unchanged',async t=>{const f=await fixture(t);await assert.rejects(acceptProductionBaseline(f.options,{...f.dependencies,fs:{writeFile:async(path,...args)=>{if(String(path).endsWith('acceptance.json'))throw Error('injected write failure');return writeFile(path,...args);}}}),/injected write failure/);assert.equal(JSON.parse(await readFile(f.selection)).version,predecessor);});

test('accept-baseline CLI requires explicit release policy and promoted state bindings',()=>{
  const args=['accept-baseline','--draft-dir','d','--selection','s','--expected-current-version','v0','--output-dir','o','--baseline-sha256','b','--manifest-sha256','m','--release-plan','p','--release-plan-sha256','ph','--release-state','rs','--confirmation-evidence','c','--confirmation-sha256','ch','--verification-sha256','vh','--approver','Edward Kita','--approved-at','2026-10-22','--review-by','2026-11-21'];
  assert.equal(parseCli(args).options.releasePlanPath,'p');
  assert.throws(()=>parseCli(args.filter((_,i)=>args[i]!=='--release-state'&&args[i]!=='rs')),/release policy\/state/);
});
