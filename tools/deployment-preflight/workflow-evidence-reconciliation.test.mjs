import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { APPROVED_REDIRECT_TEST_RECONCILIATION, reconcileApprovedRedirectTest, validatePreparedWorkflowEvidence } from './workflow-evidence-reconciliation.mjs';
import { fixture } from './test-fixture.mjs';
import { readAccountBinding } from './account-binding.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const bytes=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
const save=async(path,value)=>writeFile(path,bytes(value));

async function retainedTorontoFixture(t){
  const root=await mkdtemp(join(tmpdir(),'pcm-fingerprint-reconcile-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const runDir=join(root,'run'),releaseDir=join(runDir,'release'),candidate=join(root,'candidate');
  await Promise.all([mkdir(releaseDir,{recursive:true}),mkdir(join(candidate,'worker'),{recursive:true}),mkdir(join(candidate,'site-copy','vancouver-to-edmonton-movers'),{recursive:true})]);
  const worker=`export default {fetch(request) { const u=new URL(request.url); if(u.pathname==='/long-distance-movers-toronto'||u.pathname==='/long-distance-movers-toronto/') { const target=new URL('https://purelycanadianmovers.com/toronto-long-distance-movers/'); target.search=u.search; return Response.redirect(target,301); } return new Response('ok'); }};\n`;
  await writeFile(join(candidate,'worker','index.mjs'),worker);
  await writeFile(join(candidate,'site-copy','sitemap.xml'),'<urlset><url><loc>https://purelycanadianmovers.com/toronto-long-distance-movers/</loc></url></urlset>\n');
  await writeFile(join(candidate,'site-copy','vancouver-to-edmonton-movers','index.html'),'<html><body><a href="/toronto-long-distance-movers/">Toronto</a></body></html>');
  const fileEntries=[];
  for(const path of ['worker/index.mjs','site-copy/sitemap.xml','site-copy/vancouver-to-edmonton-movers/index.html']){const content=await readFile(join(candidate,...path.split('/')));fileEntries.push({path,bytes:content.length,sha256:sha(content)});}
  fileEntries.sort((a,b)=>a.path.localeCompare(b.path,'en'));
  const manifest=bytes({schema:'pcm-release-candidate-manifest/v1',files:fileEntries}),manifestPath=join(releaseDir,'candidate-manifest.json');await writeFile(manifestPath,manifest);
  const manifestSha256=sha(manifest),selectionPath=join(root,'selection.json'),selectionBytes=bytes({schema:'pcm-baseline-selection/v1'});await writeFile(selectionPath,selectionBytes);
  const selection={path:selectionPath,sha256:sha(selectionBytes)},testRef={path:APPROVED_REDIRECT_TEST_RECONCILIATION.path,sha256:APPROVED_REDIRECT_TEST_RECONCILIATION.originalSha256};
  const limitedBaselineImpact={status:'PASS',classification:'LIMITED_BASELINE_STATIC_CONTENT_ONLY'};
  const workflow={schema:'pcm-guarded-workflow/v1',selection,verificationFiles:[testRef],owners:[],redirectChecks:[{sourcePath:'/long-distance-movers-toronto',destinationPath:'/toronto-long-distance-movers/'},{sourcePath:'/long-distance-movers-toronto/',destinationPath:'/toronto-long-distance-movers/'}],limitedBaselineImpact};
  const plan={schema:'pcm-guarded-release-plan/v1',worker:'newpurely',account:{id:(await readAccountBinding()).id},productionVersion:'11111111-1111-4111-8111-111111111111',rollbackVersion:'22222222-2222-4222-8222-222222222222',candidatePackage:candidate,candidateManifestPath:manifestPath,candidateManifestSha256:manifestSha256,approvedChanges:[{path:'site-copy/sitemap.xml'},{path:'site-copy/vancouver-to-edmonton-movers/index.html'},{path:'worker/index.mjs'}],workflow:{selection,verificationFiles:workflow.verificationFiles,owners:[],redirectChecks:workflow.redirectChecks,limitedBaselineImpact}};
  const unsigned=structuredClone(plan);plan.releasePlanSha256=sha(bytes(unsigned));await save(join(releaseDir,'release-plan.json'),plan);await save(join(runDir,'workflow.json'),workflow);
  const auth=bytes({schema:'pcm-worker-deployment-authorization/v2',phase:'UPLOAD'}),output=bytes({exitCode:0,stdout:`Worker Version ID: ${randomUUID()}`}),verification=bytes({schema:'pcm-uploaded-version-verification/v1',status:'INCOMPLETE'});
  await writeFile(join(releaseDir,'upload-authorization.json'),auth);await writeFile(join(releaseDir,'wrangler-upload-output.json'),output);const verificationPath=join(releaseDir,'uploaded-version-verification.json');await writeFile(verificationPath,verification);
  const state={schema:'pcm-guarded-release-state/v1',stage:'UPLOADED_INCOMPLETE_NOT_PROMOTED',versionId:'33333333-3333-4333-8333-333333333333',productionVersionBeforeUpload:plan.productionVersion,candidateManifestSha256:manifestSha256,releasePlanSha256:plan.releasePlanSha256,uploadAuthorizationSha256:sha(auth),uploadOutputSha256:sha(output),uploadedVersionVerificationPath:verificationPath};
  await save(join(releaseDir,'release-state.json'),state);
  return {root,runDir,releaseDir,workflow,plan,manifestSha256};
}

test('only the exact approved redirect-test fingerprint update can be reconciled and remains bound to the retained candidate',async t=>{
  const f=await retainedTorontoFixture(t);
  const reconciliation=await reconcileApprovedRedirectTest({runDir:f.runDir});
  assert.equal(reconciliation.record.originalTestSha256,APPROVED_REDIRECT_TEST_RECONCILIATION.originalSha256);
  assert.equal(reconciliation.record.updatedTestSha256,APPROVED_REDIRECT_TEST_RECONCILIATION.updatedSha256);
  assert.equal(reconciliation.record.candidateManifestSha256,f.manifestSha256);
  assert.equal(reconciliation.record.candidateFileCount,3);
  assert.equal(reconciliation.record.uploadedVersionId,'33333333-3333-4333-8333-333333333333');
  assert.equal(reconciliation.record.status,'PASS');
  const testResult=JSON.parse(await readFile(reconciliation.testResultPath,'utf8'));
  assert.equal(testResult.testResultSummary.fail,0);
  assert.equal(testResult.testResultSummary.skipped,0);
  assert.equal((await validatePreparedWorkflowEvidence({runDir:f.runDir,workflow:f.workflow,plan:f.plan})).reconciled,true);
  const selectionOriginalBytes=await readFile(f.workflow.selection.path),acceptedFixture=await fixture(t,true),selectedBaseline={...acceptedFixture.baseline,worker:{...acceptedFixture.baseline.worker,active_version:'33333333-3333-4333-8333-333333333333'}};
  const selectedBaselineBytes=bytes(selectedBaseline),selectedBaselinePath=join(acceptedFixture.root,'reconciled-selected-baseline.json');await writeFile(selectedBaselinePath,selectedBaselineBytes);
  const selectedAcceptance={...acceptedFixture.acceptance,production_version:selectedBaseline.worker.active_version,baseline_sha256:sha(selectedBaselineBytes)};
  const selectedAcceptanceBytes=bytes(selectedAcceptance),selectedAcceptancePath=join(acceptedFixture.root,'reconciled-selected-acceptance.json');await writeFile(selectedAcceptancePath,selectedAcceptanceBytes);
  await writeFile(f.workflow.selection.path,bytes({schema:'pcm-baseline-selection/v1',baseline:{path:selectedBaselinePath,sha256:sha(selectedBaselineBytes)},acceptance:{path:selectedAcceptancePath,sha256:sha(selectedAcceptanceBytes)}}));
  assert.equal((await validatePreparedWorkflowEvidence({runDir:f.runDir,workflow:f.workflow,plan:f.plan,allowSelectedVersion:'33333333-3333-4333-8333-333333333333'})).reconciled,true);
  const workflowBytes=await readFile(join(f.runDir,'workflow.json'));
  const badWorkflow={...f.workflow,verificationFiles:[{...f.workflow.verificationFiles[0],sha256:'0'.repeat(64)}]},badPlan=structuredClone(f.plan);badPlan.workflow.verificationFiles=badWorkflow.verificationFiles;
  const unsignedBad=structuredClone(badPlan);delete unsignedBad.releasePlanSha256;badPlan.releasePlanSha256=sha(bytes(unsignedBad));await save(join(f.releaseDir,'release-plan.json'),badPlan);
  await assert.rejects(validatePreparedWorkflowEvidence({runDir:f.runDir,workflow:badWorkflow,plan:badPlan}),/changed|exact approved/);
  await writeFile(join(f.runDir,'workflow.json'),workflowBytes);await save(join(f.releaseDir,'release-plan.json'),f.plan);await writeFile(f.workflow.selection.path,selectionOriginalBytes);
  await writeFile(reconciliation.testResultPath,bytes({...testResult,status:'BLOCKED'}));
  await assert.rejects(validatePreparedWorkflowEvidence({runDir:f.runDir,workflow:f.workflow,plan:f.plan}),/test result evidence hash changed/);
});

test('normal workflow fingerprints still require exact matches and do not receive a general bypass',async t=>{
  const f=await retainedTorontoFixture(t);f.workflow.verificationFiles[0].sha256='0'.repeat(64);
  const plan=structuredClone(f.plan);plan.workflow.verificationFiles=f.workflow.verificationFiles;
  const unsigned={...plan};delete unsigned.releasePlanSha256;plan.releasePlanSha256=sha(bytes(unsigned));await save(join(f.releaseDir,'release-plan.json'),plan);
  await assert.rejects(validatePreparedWorkflowEvidence({runDir:f.runDir,workflow:f.workflow,plan}),/Prepared workflow evidence changed/);
});

test('hero repair release metadata is included in evidence and plan binding without changing ordinary fingerprints',async t=>{
  const f=await retainedTorontoFixture(t);
  f.workflow.verificationFiles=[];
  f.workflow.releaseType='approved-hero-image-reference-repair';
  f.workflow.heroImageReferenceRepair={schema:'pcm-limited-baseline-image-reference-repair/v1',status:'PASS',policySha256:'a'.repeat(64)};
  const plan=structuredClone(f.plan);
  plan.workflow={selection:f.workflow.selection,verificationFiles:[],owners:[],redirectChecks:f.workflow.redirectChecks,limitedBaselineImpact:f.workflow.limitedBaselineImpact,releaseType:f.workflow.releaseType,heroImageReferenceRepair:f.workflow.heroImageReferenceRepair};
  const unsigned={...plan};delete unsigned.releasePlanSha256;plan.releasePlanSha256=sha(bytes(unsigned));
  await save(join(f.releaseDir,'release-plan.json'),plan);await save(join(f.runDir,'workflow.json'),f.workflow);
  assert.equal((await validatePreparedWorkflowEvidence({runDir:f.runDir,workflow:f.workflow,plan})).reconciled,false);
  const tampered={...f.workflow,heroImageReferenceRepair:{...f.workflow.heroImageReferenceRepair,status:'BLOCKED'}};
  await assert.rejects(validatePreparedWorkflowEvidence({runDir:f.runDir,workflow:tampered,plan}),/workflow metadata does not match/);
});
