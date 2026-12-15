import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir,readFile,writeFile,stat,cp,readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { fixture,version,rollback,sha } from './test-fixture.mjs';
import { prepareWorkflow,importCandidateWorkflow,uploadWorkflow,revalidateWorkflow,previewWorkflow,promoteWorkflow,recoverPostPromotionWorkflow,archiveExpiredPromotionAuthorization,confirmWorkflow,closeoutWorkflow,identifyOwner,uploadWithOwnerConfirmation,promoteWithOwnerConfirmation,assessLimitedBaselineChangeImpact,localChecks,runWorkflowCli } from './deployment-workflow.mjs';
import { scanCandidate,readGuardedUploadedState,createInteractiveApprovalRecord } from './guarded-deployment-runner.mjs';
import { runUnifiedPreflight } from './unified-preflight.mjs';
import { validateSmoke, recordPreviewSmoke, smokePolicy, browserCheckAssignments, classifyChangeRisk, deriveSmokePolicy, LOW_RISK_BROWSER_CHECKS, BROWSER_CHECKS, evidenceAssertionPolicySha256, expectedPreviewCheckpointIds } from './smoke-evidence.mjs';
import { writeMockSmoke } from './smoke-fixture.mjs';
import { acceptProductionBaseline, baselineApprovalPhrase } from './accept-production-baseline.mjs';
import guard from './guarded-wrangler-assets.cjs';
import { readVerifiedPostPromotionState } from './post-promotion-recovery.mjs';
import { EVIDENCE_FRESHNESS_POLICY } from './evidence-freshness-policy.mjs';
const uploaded='44444444-4444-4444-8444-444444444444';
const historicalFallback='77777777-7777-4777-8777-777777777777';
const REPO_ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
test('Manus repository tests execute from source root while payload checks remain bound to candidate and predecessor manifests',async t=>{
  const f=await fixture(t),candidate=await scanCandidate(f.candidate),predecessor=await scanCandidate(f.packageRoot);
  const manifestHash=files=>sha(Buffer.from(JSON.stringify({schema:'pcm-release-candidate-manifest/v1',files},null,2)+'\n'));
  let execution;
  const result=await localChecks(f.candidate,[{path:'site-copy/index.html'}],[
    {path:join(REPO_ROOT,'tools/deployment-preflight/manus-retirement-workflow.test.mjs'),sha256:sha(await readFile(join(REPO_ROOT,'tools/deployment-preflight/manus-retirement-workflow.test.mjs')))},
  ],[],{}, {repositorySourceRoot:REPO_ROOT,candidateBinding:{candidatePackageRoot:f.candidate,baselinePackageRoot:f.packageRoot,candidateManifestSha256:manifestHash(candidate.files),baselineManifestSha256:manifestHash(predecessor.files),sourceEvidencePaths:[join(REPO_ROOT,'tools/deployment-preflight/manus-retirement-source-ownership.json'),join(REPO_ROOT,'tools/deployment-preflight/manus-retirement-stage2-source-evidence.json')]}});
  assert.equal(result.status,'PASS');assert.equal(result.verificationContext.kind,'manus-repository-source-and-bound-candidate-payload');
  assert.equal(result.verificationContext.sourceRepositoryRoot,REPO_ROOT);assert.equal(result.verificationContext.candidatePackageRoot,f.candidate);assert.equal(result.verificationContext.baselinePackageRoot,f.packageRoot);
  assert.equal(result.verificationContext.candidateManifestSha256,manifestHash(candidate.files));assert.equal(result.verificationContext.baselineManifestSha256,manifestHash(predecessor.files));
  // Re-run with an observed launcher context to prove repository tests receive the explicit package roots.
  execution=undefined;
  const observed=await localChecks(f.candidate,[{path:'site-copy/index.html'}],[{path:join(REPO_ROOT,'tools/deployment-preflight/manus-retirement-workflow.test.mjs'),sha256:sha(await readFile(join(REPO_ROOT,'tools/deployment-preflight/manus-retirement-workflow.test.mjs')))}],[],{runLocalTests:async(_args,env,context)=>{execution={env,context};return {status:0,stdout:'fixture PASS',stderr:''};}}, {repositorySourceRoot:REPO_ROOT,candidateBinding:{candidatePackageRoot:f.candidate,baselinePackageRoot:f.packageRoot,candidateManifestSha256:manifestHash(candidate.files),baselineManifestSha256:manifestHash(predecessor.files),sourceEvidencePaths:[]}});
  assert.equal(observed.status,'PASS');assert.equal(execution.context.cwd,REPO_ROOT);assert.equal(execution.env.PCM_QA_SITE_ROOT,join(f.candidate,'site-copy'));assert.equal(execution.env.PCM_QA_CANDIDATE_PACKAGE_ROOT,f.candidate);assert.equal(execution.env.PCM_QA_ACCEPTED_PREDECESSOR_PACKAGE_ROOT,f.packageRoot);
});
test('Manus test bindings fail closed for wrong candidate path or manifest and failed required tests',async t=>{
  const f=await fixture(t),candidate=await scanCandidate(f.candidate),predecessor=await scanCandidate(f.packageRoot),manifestHash=files=>sha(Buffer.from(JSON.stringify({schema:'pcm-release-candidate-manifest/v1',files},null,2)+'\n'));
  const base={candidatePackageRoot:f.candidate,baselinePackageRoot:f.packageRoot,candidateManifestSha256:manifestHash(candidate.files),baselineManifestSha256:manifestHash(predecessor.files),sourceEvidencePaths:[]};
  const testFile=join(REPO_ROOT,'tools/deployment-preflight/manus-retirement-workflow.test.mjs'),tests=[{path:testFile,sha256:sha(await readFile(testFile))}];
  await assert.rejects(localChecks(f.candidate,[],tests,[],{}, {repositorySourceRoot:REPO_ROOT,candidateBinding:{...base,candidatePackageRoot:f.packageRoot}}),/explicit candidate and predecessor package bindings/);
  await assert.rejects(localChecks(f.candidate,[],tests,[],{}, {repositorySourceRoot:REPO_ROOT,candidateBinding:{...base,candidateManifestSha256:'0'.repeat(64)}}),/candidate manifest changed before required tests/);
  await assert.rejects(localChecks(f.candidate,[],tests,[],{}, {repositorySourceRoot:REPO_ROOT,candidateBinding:{...base,sourceEvidencePaths:[join(REPO_ROOT,'tools/deployment-preflight/missing-manus-evidence.json')]}}),/ENOENT/);
  await assert.rejects(localChecks(f.candidate,[],tests,[],{runLocalTests:async()=>({status:1,stdout:'required test failed',stderr:''})}, {repositorySourceRoot:REPO_ROOT,candidateBinding:base}),/Required local website tests failed/);
});
test('ordinary release tests retain candidate-package working directory',async t=>{
  const f=await fixture(t);let cwd;
  await localChecks(f.candidate,[],[],[],{runLocalTests:async(_args,_env,context)=>{cwd=context.cwd;return {status:0,stdout:'PASS',stderr:''};}});
  assert.equal(cwd,f.candidate);
});
test('limited baseline impact permits only registered unrelated static text changes and blocks direct or uncertain effects',()=>{
  const baseline={behavioralLimitations:[{id:'gcvl-agent-estimate-cta-production-verification-incomplete',status:'INCOMPLETE'}]};
  const old=Buffer.from('<html><head><title>Local</title></head><body><h1>Local movers</h1><p>Old text</p></body></html>');
  const next=Buffer.from('<html><head><title>Local</title></head><body><h1>Local movers</h1><p>New text</p></body></html>');
  const path='site-copy/local/index.html',owner={path,route:'/local/',kind:'checked-in-static-source'};
  const unrelated=assessLimitedBaselineChangeImpact(baseline,[{path,before:'1:'+sha(old),after:'2:'+sha(next),beforeBytes:old,afterBytes:next}],[owner]);
  assert.equal(unrelated.status,'PASS');assert.equal(unrelated.changes[0].classification,'UNRELATED_STATIC_TEXT_ONLY');
  const gcvlPath='site-copy/great-canadian-vanlines-agent/index.html';
  const direct=assessLimitedBaselineChangeImpact(baseline,[{path:gcvlPath,before:'1:'+sha(old),after:'2:'+sha(next),beforeBytes:old,afterBytes:next}],[{path:gcvlPath,route:'/great-canadian-vanlines-agent/',kind:'checked-in-static-source'}]);
  assert.equal(direct.status,'BLOCKED');assert.equal(direct.changes[0].classification,'BLOCKED');
  const shared='site-copy/assets/conversion-boost.js';
  const uncertain=assessLimitedBaselineChangeImpact(baseline,[{path:shared,before:'1:'+sha(old),after:'2:'+sha(next),beforeBytes:old,afterBytes:next}],[{path:shared,kind:'asset'}]);
  assert.equal(uncertain.status,'BLOCKED');
  const structural=Buffer.from('<html><head><title>Local</title><script src="/new.js"></script></head><body><h1>Local movers</h1><p>New text</p></body></html>');
  const unknown=assessLimitedBaselineChangeImpact(baseline,[{path,before:'1:'+sha(old),after:'2:'+sha(structural),beforeBytes:old,afterBytes:structural}],[owner]);
  assert.equal(unknown.status,'BLOCKED');assert.equal(unknown.changes[0].classification,'UNKNOWN');
  const imageBefore=Buffer.from('<html><body><img src="https://example.invalid/old.jpg"></body></html>');
  const imageAfter=Buffer.from('<html><body><img src="/assets/approved.webp"></body></html>');
  const imageChange={path,before:`${imageBefore.length}:${sha(imageBefore)}`,after:`${imageAfter.length}:${sha(imageAfter)}`,beforeBytes:imageBefore,afterBytes:imageAfter};
  assert.equal(assessLimitedBaselineChangeImpact(baseline,[imageChange],[owner]).status,'BLOCKED','ordinary limited-baseline classifier still blocks image-source markup changes');
});
test('limited baseline accepts independently generated static route HTML only with complete bound impact evidence',()=>{
  const baseline={behavioralLimitations:[{id:'gcvl-agent-estimate-cta-production-verification-incomplete',status:'INCOMPLETE'}]};
  const old=Buffer.from('<html><head><link rel="stylesheet" href="/assets/route.css"><script src="/assets/runtime.js"></script></head><body><header><nav><a href="/">Home</a></nav></header><h1>Old heading</h1><form action="/contact/" method="get"><input name="from" type="text"><button type="submit">Estimate</button></form><script id="route-local-runtime">old runtime</script></body></html>');
  const next=Buffer.from('<html><head><link rel="stylesheet" href="/assets/route.css"><script src="/assets/runtime.js"></script></head><body><header><nav><a href="/">Home</a></nav></header><h1>New heading</h1><section>Static generated content</section><form action="/contact/" method="get"><input name="from" type="text"><button type="submit">Estimate</button></form></body></html>');
  const path='site-copy/sample-route/index.html',route='/sample-route/',sourcePath='tools/build-sample-route.mjs',transition={id:'route-local-runtime',beforeSha256:sha(Buffer.from('old runtime')),afterSha256:null};
  const owner={path,route,owner:sourcePath.split('/').at(-1),sourcePath,kind:'full-page-generator',independentStaticEvidence:{
    rendering:'static',sourcePaths:[sourcePath,'tools/sample-route-data.mjs','tools/templates/sample-route.html'],
    reproducibilityTests:['tools/sample-route.test.mjs'],reviewedRuntimeDependencies:['/assets/route.css','/assets/runtime.js'],
    reviewedFormContract:{action:'/contact/',method:'get',controls:['from:text',':submit']},
    reviewedInlineScriptTransitions:[transition],
  }};
  const changed={path,before:String(old.length)+':'+sha(old),after:String(next.length)+':'+sha(next),beforeBytes:old,afterBytes:next};
  const result=assessLimitedBaselineChangeImpact(baseline,[changed],[owner]);
  assert.equal(result.status,'PASS');assert.equal(result.changes[0].classification,'UNRELATED_STATIC_ROUTE_WITH_BOUND_EVIDENCE');
  const withoutEvidence=assessLimitedBaselineChangeImpact(baseline,[changed],[{path,route,sourcePath,kind:'full-page-generator'}]);
  assert.equal(withoutEvidence.status,'BLOCKED');assert.equal(withoutEvidence.changes[0].classification,'UNKNOWN');
  const runtimeChanged={...changed,afterBytes:Buffer.from(next.toString().replace('/assets/runtime.js','/assets/unreviewed.js'))};
  runtimeChanged.after=String(runtimeChanged.afterBytes.length)+':'+sha(runtimeChanged.afterBytes);
  assert.equal(assessLimitedBaselineChangeImpact(baseline,[runtimeChanged],[owner]).status,'BLOCKED');
  const headerChanged={...changed,afterBytes:Buffer.from(next.toString().replace('href="/"','href="/contact/"'))};
  headerChanged.after=String(headerChanged.afterBytes.length)+':'+sha(headerChanged.afterBytes);
  assert.equal(assessLimitedBaselineChangeImpact(baseline,[headerChanged],[owner]).status,'BLOCKED');
  const formChanged={...changed,afterBytes:Buffer.from(next.toString().replace('action="/contact/"','action="/estimate/"'))};
  formChanged.after=String(formChanged.afterBytes.length)+':'+sha(formChanged.afterBytes);
  assert.equal(assessLimitedBaselineChangeImpact(baseline,[formChanged],[owner]).status,'BLOCKED');
  const defaultFormTypes={...changed,afterBytes:Buffer.from(next.toString().replace(' type="text"','').replace(' type="submit"',''))};
  defaultFormTypes.after=String(defaultFormTypes.afterBytes.length)+':'+sha(defaultFormTypes.afterBytes);
  assert.equal(assessLimitedBaselineChangeImpact(baseline,[defaultFormTypes],[owner]).status,'PASS','HTML default input and button types match their explicit equivalents');
  const shared='site-copy/assets/runtime.js';
  assert.equal(assessLimitedBaselineChangeImpact(baseline,[changed,{path:shared,before:'1:a',after:'1:b',beforeBytes:Buffer.from('a'),afterBytes:Buffer.from('b')}],[owner,{path:shared,kind:'asset'}]).status,'BLOCKED');
});
const load=async p=>JSON.parse(await readFile(p,'utf8'));
const save=async(p,v)=>writeFile(p,JSON.stringify(v,null,2)+'\n');
async function workflowFixture(t,{noChange=false,workerSource,limitedImpact=false,independentRoute=false}={}){
  const f=await fixture(t,true,{...(workerSource?{workerSource}:{}),...(independentRoute?{independentRoute:true}:{})});const control=join(f.root,'control');await mkdir(control);
  const baselinePath=join(control,'baseline.json'),acceptancePath=join(control,'acceptance.json');
  let baseline=JSON.parse(await readFile(f.baselineRef.path,'utf8')),acceptance=JSON.parse(await readFile(f.acceptanceRef.path,'utf8'));
  baseline.worker.historical_fallback_version=historicalFallback;
  if(limitedImpact){baseline.behavioralLimitations=[{id:'gcvl-agent-estimate-cta-production-verification-incomplete',status:'INCOMPLETE'}];acceptance.accepted_limitations=[...acceptance.accepted_limitations,'gcvl-agent-estimate-cta-production-verification-incomplete'];}
  await save(baselinePath,baseline);
  const selectionPath=join(f.root,'selected.json'),baselineSha=sha(await readFile(baselinePath));acceptance.baseline_sha256=baselineSha;
  await save(acceptancePath,acceptance);
  const acceptanceSha=sha(await readFile(acceptancePath));await save(selectionPath,{schema:'pcm-baseline-selection/v1',baseline:{path:baselinePath,sha256:baselineSha},acceptance:{path:acceptancePath,sha256:acceptanceSha}});
  const replacement=join(f.root,'replacement.html'),routeMode=Boolean(f.independentRouteAfter),content=routeMode?f.independentRouteAfter:noChange?'<!doctype html><html><head><title>Fixture</title></head><body><h1>Fixture</h1></body></html>':'<!doctype html><html><head><title>Approved fixture</title></head><body><h1>Approved fixture</h1></body></html>';
  await writeFile(replacement,content);const changesPath=join(f.root,'changes.json'),routePath='site-copy/edmonton-to-montreal-movers/index.html',target=routeMode?f.files.find(file=>file.path===routePath):f.files[0],testPath=join(REPO_ROOT,'tools/edmonton-to-montreal-route.test.mjs');
  const localTests=routeMode?[{path:testPath,sha256:sha(await readFile(testPath)),covers:['estimate','chatbot','submission','callback','email']}]:[];
  await save(changesPath,{schema:'pcm-website-change-request/v1',changes:[{path:routeMode?routePath:'site-copy/index.html',replacement,before:`${target.bytes}:${target.sha256}`,after:`${Buffer.byteLength(content)}:${sha(content)}`,reason:routeMode?'Replace the reviewed route-local runtime with the independent static route output':'Exact synthetic copy change'}],localTests});
  const options={selectionPath,changesPath,runDir:join(f.root,'workflow')};
  const deps={identifyOwner:routeMode?identifyOwner:path=>({path,route:'/',owner:'synthetic registered source',sourcePath:'tools/deployment-preflight/website-candidate.test.mjs',kind:'checked-in-static-source'}),wranglerIntegrity:{dist:'synthetic',sha256:'a'.repeat(64),wrapper:'synthetic',wrapperSha256:'b'.repeat(64)},preflightDependencies:f.dependencies,runPreflight:async input=>({report:await runUnifiedPreflight({baselineMode:'owner-attested',baselinePath:input.baselinePath,acceptancePath:input.acceptancePath,packagePath:input.packagePath,workerName:'newpurely',allowlistPath:input.allowlistPath,reportPath:input.reportPath+'.synthetic.json'},f.dependencies)})};
  return {...f,options,deps,releaseDir:join(options.runDir,'release')};
}
async function approval(f,phase,patch={}){
  const plan=await load(join(f.releaseDir,'release-plan.json'));
  const statePath=await stat(join(f.releaseDir,'release-state-preview.json')).then(()=>join(f.releaseDir,'release-state-preview.json'),()=>join(f.releaseDir,'release-state.json'));
  const state=phase==='UPLOAD'?null:await load(statePath);
  const promotionLimitations=[...new Set([...(plan.acceptedLimitations??[]),...(state?.compatibilityFlagsStatus==='INCOMPLETE'?['uploaded-version-compatibility-flags-unavailable']:[])])];
  const record={schema:'pcm-worker-deployment-authorization/v2',cloudflare_account_id:plan.account.id,phase,status:'APPROVED',worker:'newpurely',candidate_package:plan.candidatePackage,candidate_manifest_sha256:plan.candidateManifestSha256,release_plan_sha256:plan.releasePlanSha256,baseline_sha256:plan.baselineSha256,allowlist_sha256:plan.allowlistSha256,production_version:version,rollback_version:phase==='UPLOAD'?rollback:version,expected_active_version:phase==='UPLOAD'?null:version,target_version:phase==='UPLOAD'?null:uploaded,traffic_percentage:phase==='UPLOAD'?null:100,release_state_sha256:state?sha(await readFile(statePath)):null,accepted_limitations:phase==='UPLOAD'?plan.acceptedLimitations:promotionLimitations,compatibility_flags_acknowledged_for_version:null,approver:'Synthetic Owner',approver_role:'business-owner',approved_at:new Date(Date.now()-1000).toISOString(),expires_at:new Date(Date.now()+3600000).toISOString(),approved_at_precision:'EXACT_TIMESTAMP',expires_at_precision:'EXACT_TIMESTAMP',...patch};
  const path=join(f.root,phase+'-'+Math.random()+'.json');await save(path,record);return path;
}
const view=()=>({exitCode:0,version:{resources:{script_runtime:{assets:{html_handling:'none',not_found_handling:'none',raw_run_worker_first:true,base_path:'/',raw_redirects:'/old /new 301\n'}}},id:uploaded,compatibilityDate:'2026-06-01',scriptEtag:'b'.repeat(64),bindings:['ASSETS:assets','ESTIMATE_NOTIFY_FROM:secrets_store_secret','ESTIMATE_NOTIFY_TO:secrets_store_secret','RESEND_API_KEY:secrets_store_secret'].map(s=>({name:s.split(':')[0],type:s.split(':')[1]}))}});
const cli=args=>spawnSync(process.execPath,[resolve('tools/deployment-preflight/guarded-deployment-runner.mjs'),...args],{encoding:'utf8',windowsHide:true,timeout:30000});
test('actual CLI subprocess evaluates workflow and reports invalid prepare arguments',()=>{
  const r=cli(['workflow','prepare']);assert.equal(r.status,1);assert.match(r.stderr,/BLOCKED: Workflow action\/arguments are incomplete/);assert.doesNotMatch(r.stderr,/unsettled top-level await/);
});
test('separate source-root binding CLI requires explicit path, approved Git commit, and branch',async()=>{
  await assert.rejects(runWorkflowCli(['bind-source-root','--run-dir','C:/release']),/arguments are incomplete or unsupported/);
});
test('tooling successor challenge and binding CLI require complete explicit owner-bound arguments',async()=>{
  await assert.rejects(runWorkflowCli(['tooling-successor-challenge','--run-dir','relative']),/absolute run directory/);
  await assert.rejects(runWorkflowCli(['bind-tooling-successor','--run-dir','C:/release','--approver','Edward Kita']),/arguments are incomplete or unsupported/);
  await assert.rejects(runWorkflowCli(['tooling-successor-challenge','--run-dir','C:/release','--approval-text','x']),/arguments are incomplete or unsupported/);
});
test('actual CLI subprocess prepares a retained run and reports without an import deadlock',async t=>{
  const f=await workflowFixture(t),request=await load(f.options.changesPath);
  request.changes[0].path='site-copy/assets/conversion-boost.css';request.changes[0].before=null;
  await save(f.options.changesPath,request);f.deps.identifyOwner=identifyOwner;
  const prepared=await prepareWorkflow(f.options,f.deps);
  // Only initial mock preparation uses synthetic Cloudflare evidence. These
  // child processes execute the real documented entry point without preload.
  const r=cli(['workflow','prepare','--selection',f.options.selectionPath,'--changes',f.options.changesPath,'--run-dir',f.options.runDir]);
  assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/Reused prior preparation/);
  const report=cli(['workflow','report','--run-dir',f.options.runDir]);assert.equal(report.status,0,report.stderr);assert.match(report.stdout,new RegExp(prepared.candidateManifestSha256));
  const help=cli(['--help']);assert.equal(help.status,0);assert.match(help.stdout,/Workflow:/);
});
test('actual CLI subprocess keeps missing acceptance blocked before network',async t=>{
  const f=await workflowFixture(t),s=await load(f.options.selectionPath);s.acceptance.path=join(f.root,'missing-acceptance.json');await save(f.options.selectionPath,s);
  const r=cli(['workflow','prepare','--selection',f.options.selectionPath,'--changes',f.options.changesPath,'--run-dir',f.options.runDir]);
  assert.equal(r.status,1);assert.match(r.stderr,/BLOCKED:/);assert.doesNotMatch(r.stderr,/unsettled top-level await/);await assert.rejects(stat(f.options.runDir));
});
test('workflow actually executes local candidate tests and rejects an invalid title',async t=>{
  const f=await workflowFixture(t),request=await load(f.options.changesPath),html='<html><head><title> </title></head><body>Page</body></html>';
  await writeFile(request.changes[0].replacement,html);request.changes[0].after=`${Buffer.byteLength(html)}:${sha(html)}`;await save(f.options.changesPath,request);
  await assert.rejects(prepareWorkflow(f.options,f.deps),/Required local website tests failed/);
  await assert.rejects(stat(join(f.options.runDir,'workflow.json')));
});
test('successful preparation resumes without rerunning tests or changing retained files',async t=>{
  const f=await workflowFixture(t);await prepareWorkflow(f.options,f.deps);
  const workflowPath=join(f.options.runDir,'workflow.json'),before=await readFile(workflowPath);
  const result=await prepareWorkflow(f.options,{...f.deps,runLocalTests:()=>assert.fail('must reuse successful local work')});
  assert.equal(result.resumedWithoutPreparation,true);assert.equal(result.historicalVerification,true);assert.deepEqual(await readFile(workflowPath),before);
  const request=await load(f.options.changesPath);request.changes[0].reason='different authorization';await save(f.options.changesPath,request);
  await assert.rejects(prepareWorkflow(f.options,f.deps),/evidence changed|different inputs/);
});
async function uploadedFixture(t,{cachedAsset=false,...workflowOptions}={}){const f=await workflowFixture(t,workflowOptions);await prepareWorkflow(f.options,f.deps);const auth=await approval(f,'UPLOAD');let uploads=0;
  f.uploadDeps={...f.deps,uploadVersion:async args=>{uploads++;const cache=join(args.releaseDir,'wrangler-state');await mkdir(cache);await writeFile(join(cache,'cache.json'),'{}');const requestedPaths=args.plan.approvedChanges.filter(change=>change.path.startsWith('site-copy/')).map(change=>'/'+change.path.slice(10));return {exitCode:0,stdout:`✨ Success! Uploaded ${requestedPaths.length} files\n${requestedPaths.map(path=>'+ '+path).join('\n')}\nUploaded newpurely (1 sec)\nWorker Version ID: ${uploaded}\nVersion Preview URL: https://${uploaded.slice(0,8)}-newpurely.synthetic.workers.dev\n`,assetGuard:{status:'PASS',requestedPaths,candidateManifestSha256:args.plan.candidateManifestSha256}};},viewVersion:view};
  if(cachedAsset){const original=f.uploadDeps.uploadVersion;f.uploadDeps.uploadVersion=async args=>{const result=await original(args);return {...result,stdout:result.stdout.replace('✨ Success! Uploaded 1 files\n+ /index.html\n','No updated asset files to upload. Proceeding with deployment...\n'),assetGuard:{...result.assetGuard,requestedPaths:[]}};};}
  await uploadWorkflow({runDir:f.options.runDir,authorizationPath:auth},f.uploadDeps);f.uploadCount=()=>uploads;return f;}
async function makeHistoricalVerificationIncomplete(f){
  const statePath=join(f.releaseDir,'release-state.json'),state=await load(statePath);state.stage='UPLOADED_INCOMPLETE_NOT_PROMOTED';state.compatibilityFlagsStatus='INCOMPLETE';await save(statePath,state);
  const verificationPath=join(f.releaseDir,'uploaded-version-verification.json'),verification=await load(verificationPath);verification.status='INCOMPLETE';await save(verificationPath,verification);
  await save(join(f.releaseDir,'asset-request-verification.json'),{status:'PASS',candidateManifestSha256:state.candidateManifestSha256,requestedPaths:['/index.html']});
}
async function previewedFixture(t,options){const f=await uploadedFixture(t,options);f.previewEvidence=await writeMockSmoke(f.releaseDir);await previewWorkflow({runDir:f.options.runDir,evidencePath:f.previewEvidence});return f;}
function productionEvidence(f){const e=structuredClone(f.evidence);e.provenance='Cloudflare v4 API GET responses; synthetic fixture';e.expected_version_id=uploaded;e.observed_version_id=uploaded;e.observed_production_allocations[0].version_id.value=uploaded;e.verified_at_utc=new Date().toISOString();const d=e.api_evidence.find(x=>x.endpoint.endsWith('/deployments'));d.result={deployments:{value:[{id:{value:'33333333-3333-4333-8333-333333333333'},versions:{value:[{version_id:{value:uploaded},percentage:{value:100}}]}}]}};const v=e.api_evidence.find(x=>x.endpoint.endsWith('/versions/'+version));v.endpoint=v.endpoint.replace(version,uploaded);v.result.id.value=uploaded;v.result.number={value:999};v.result.script_etag.value='b'.repeat(64);v.result.compatibility_flags={path:'resources.script_runtime.compatibility_flags',presence:'missing',type:'missing',value:[],omitted_interpreted_as_empty:true};const r=e.api_evidence.at(-1);r.endpoint=r.endpoint.replace(rollback,version);r.result.id.value=version;e.checks=e.checks.map(c=>c.name==='compatibility flags'?{...c,status:'PASS'}:c);e.checks.push({name:'rollback version identity',status:'PASS'});e.result='PASS';return e;}
function markBaselineVerificationPass(f){f.evidence.checks=f.evidence.checks.map(c=>c.name==='compatibility flags'?{...c,status:'PASS'}:c);if(!f.evidence.checks.some(c=>c.name==='rollback version identity'))f.evidence.checks.push({name:'rollback version identity',status:'PASS'});const versionRow=f.evidence.api_evidence.find(x=>x.endpoint.endsWith('/versions/'+version));versionRow.result.compatibility_flags={path:'resources.script_runtime.compatibility_flags',presence:'missing',type:'missing',value:[],omitted_interpreted_as_empty:true};f.evidence.result='PASS';}
async function archivePreflight(f){const evidencePath=join(f.root,'archive-worker-evidence.json');await save(evidencePath,f.evidence);return {production:{result:'PASS',observedVersion:version,allocations:[{versionId:version,percentage:100}],checks:f.evidence.checks},workerVerificationEvidencePath:evidencePath};}
async function promotedFixture(t,options){const f=await previewedFixture(t,options);const auth=await approval(f,'PROMOTE');f.production=productionEvidence(f);await promoteWorkflow({runDir:f.options.runDir,authorizationPath:auth},{...f.deps,viewVersion:view,deployVersion:async()=>({exitCode:0,stdout:`Deployed newpurely version ${uploaded} at 100%`}),verifyProduction:async()=>({exitCode:0,evidence:f.production})});return f;}

test('interactive promotion stops for plan and authorization-slot blockers before asking the owner',async t=>{
  const occupied=await previewedFixture(t),occupiedPath=join(occupied.releaseDir,'promotion-authorization.json');
  await writeFile(occupiedPath,JSON.stringify({schema:'pcm-worker-deployment-authorization/v2',phase:'PROMOTE',expires_at:'2000-01-01T00:00:00.000Z'})+'\n',{flag:'wx'});
  const occupiedAuthorizationBytes=await readFile(occupiedPath);
  let occupiedPrompts=0;
  await assert.rejects(promoteWithOwnerConfirmation({runDir:occupied.options.runDir},{...occupied.deps,promptOwner:async()=>{occupiedPrompts++;return {confirmation:'x',approver:'Synthetic Owner'};}}),/expired promotion authorization occupies the immutable slot/);
  assert.equal(occupiedPrompts,0);
  assert.deepEqual(await readFile(occupiedPath),occupiedAuthorizationBytes);
  assert.equal((await readdir(occupied.releaseDir)).some(name=>name.startsWith('owner-authorization-promote-')),false);

  const changed=await previewedFixture(t),plan=await load(join(changed.releaseDir,'release-plan.json'));
  await writeFile(join(plan.candidatePackage,'site-copy','index.html'),'tampered candidate bytes');
  let changedPrompts=0;
  await assert.rejects(promoteWithOwnerConfirmation({runDir:changed.options.runDir},{...changed.deps,promptOwner:async()=>{changedPrompts++;return {confirmation:'x',approver:'Synthetic Owner'};}}),/candidate package changed after approval/);
  assert.equal(changedPrompts,0);
  assert.equal((await readdir(changed.releaseDir)).some(name=>name.startsWith('owner-authorization-promote-')),false);
});

test('normal one-file workflow prepares from accepted baseline and stops before upload',async t=>{const f=await workflowFixture(t);let uploads=0;const r=await prepareWorkflow(f.options,{...f.deps,uploadVersion:()=>{uploads++;}});assert.equal(r.status,'AWAITING_UPLOAD_APPROVAL');assert.deepEqual(r.actual,['site-copy/index.html']);assert.deepEqual(r.unexpected,[]);assert.equal(uploads,0);assert.equal(r.owners[0].owner,'synthetic registered source');assert.equal(await readFile(join(f.packageRoot,'site-copy/index.html'),'utf8'),'<!doctype html><html><head><title>Fixture</title></head><body><h1>Fixture</h1></body></html>');});
test('unknown release types cannot select an exception workflow',async t=>{const f=await workflowFixture(t),request=await load(f.options.changesPath);request.releaseType='general-runtime-dependency-removal';await save(f.options.changesPath,request);await assert.rejects(prepareWorkflow(f.options,f.deps),/unapproved release type/i);});
test('dedicated hero image repair release type cannot be imported from an existing candidate',async t=>{
  const f=await workflowFixture(t),request=await load(f.options.changesPath);request.releaseType='approved-hero-image-reference-repair';await save(f.options.changesPath,request);
  await assert.rejects(importCandidateWorkflow({selectionPath:f.options.selectionPath,changesPath:f.options.changesPath,approvedChangesPath:join(f.root,'unused-approved.json'),candidatePackagePath:f.candidate,candidateManifestSha256:'a'.repeat(64),runDir:join(f.root,'hero-import')},f.deps),/Special release types cannot be imported/);
});
test('hero repair verification scope retains the unresolved GCVL estimate CTA check',()=>{
  const gcvl='/great-canadian-vanlines-agent/';
  const plan={approvedChanges:[],baselineLimitations:{items:[{id:'gcvl-agent-estimate-cta-production-verification-incomplete',status:'INCOMPLETE'}]},workflow:{owners:[]},smokeRequirements:smokePolicy([],[],['/calgary-to-halifax-movers/',gcvl])};
  const assignment=browserCheckAssignments(plan);
  assert.ok(assignment.routes.includes(gcvl));
  assert.ok(assignment.byRoute[gcvl].includes('estimate-cta-navigation'));
  assert.ok(!assignment.byRoute[gcvl].includes('estimate-form'));
});
test('named Manus release type uses the specialized evidence gate and refuses an unrelated predecessor',async t=>{const f=await workflowFixture(t,{limitedImpact:true}),request=await load(f.options.changesPath);request.releaseType='manus-analytics-retirement';await save(f.options.changesPath,request);await assert.rejects(prepareWorkflow(f.options,{...f.deps,runLocalTests:()=>({status:0,stdout:'synthetic gate fixture',stderr:''})}),/ownership inventory is bound to a different accepted predecessor/);});
test('existing Worker candidate imports through the guarded workflow and rejects unapproved payload changes',async t=>{
  const originalWorker='var REDIRECTS = new Map([\n  ["/existing", "/existing-primary/"],\n]);\nexport default { fetch(request) { const u=new URL(request.url),target=REDIRECTS.get(u.pathname); if(!target)return new Response("ok"); const dest=new URL(target,u); dest.search=u.search; return Response.redirect(dest,301); } };';
  const f=await workflowFixture(t,{workerSource:originalWorker});
  const candidateRoot=f.candidate,workerPath=join(candidateRoot,'worker','index.mjs'),workerAfter=Buffer.from(originalWorker.replace('var REDIRECTS = new Map([\n','var REDIRECTS = new Map([\n  ["/long-distance-movers-toronto", "/toronto-long-distance-movers/"],\n  ["/long-distance-movers-toronto/", "/toronto-long-distance-movers/"],\n'));
  await writeFile(workerPath,workerAfter);
  const sitemap=Buffer.from('<?xml version="1.0"?><urlset><url><loc>https://purelycanadianmovers.com/toronto-long-distance-movers/</loc></url></urlset>\n');
  await mkdir(join(candidateRoot,'site-copy'),{recursive:true});await writeFile(join(candidateRoot,'site-copy','sitemap.xml'),sitemap);
  const manifest=await scanCandidate(candidateRoot),manifestSha=sha(Buffer.from(JSON.stringify({schema:'pcm-release-candidate-manifest/v1',files:manifest.files},null,2)+'\n'));
  const workerRecord=f.baseline.file_hashes.find(x=>x.path==='worker/index.mjs');
  const changes=[
    {path:'worker/index.mjs',before:`${workerRecord.bytes}:${workerRecord.sha256}`,after:`${workerAfter.length}:${sha(workerAfter)}`,reason:'Add Toronto alternate-path redirects'},
    {path:'site-copy/sitemap.xml',before:null,after:`${sitemap.length}:${sha(sitemap)}`,reason:'Retain primary Toronto URL and remove alternate URL'},
  ];
  const testPath=resolve('tools/deployment-preflight/worker-redirect.test.mjs'),testHash=sha(await readFile(testPath));
  const changesPath=join(f.root,'import-changes.json'),allowPath=join(f.root,'import-approved.json');
  await save(changesPath,{schema:'pcm-website-change-request/v1',changes,features:['redirect'],routes:['/toronto-long-distance-movers/'],localTests:[{path:testPath,sha256:testHash,covers:['redirect']}]});
  await save(allowPath,{schema:'pcm-approved-changes/v1',changes});
  const runDir=join(f.root,'imported-workflow');
  const imported=await importCandidateWorkflow({selectionPath:f.options.selectionPath,changesPath,approvedChangesPath:allowPath,candidatePackagePath:candidateRoot,candidateManifestSha256:manifestSha,runDir},f.deps);
  assert.equal(imported.status,'AWAITING_UPLOAD_APPROVAL');assert.deepEqual(imported.actual,['site-copy/sitemap.xml','worker/index.mjs']);
  assert.equal(imported.candidateManifestSha256,manifestSha);
  assert.deepEqual(await readFile(workerPath),workerAfter);
  const plan=await load(join(runDir,'release','release-plan.json')),{releasePlanSha256,...unsigned}=plan;
  assert.equal(sha(Buffer.from(JSON.stringify(unsigned,null,2)+'\n')),releasePlanSha256);
  const workflow=await load(join(runDir,'workflow.json'));assert.equal(workflow.redirectChecks.length,2);
  assert.equal(plan.deploymentAuthorization,'NOT GRANTED');
  const badPlan={...plan,releasePlanSha256:'0'.repeat(64)};await save(join(runDir,'release','release-plan.json'),badPlan);
  await assert.rejects(uploadWorkflow({runDir,authorizationPath:'unused'},f.deps),/Release plan integrity validation failed/);
  await save(join(runDir,'release','release-plan.json'),plan);
  const tampered=Buffer.from(await readFile(workerPath));await writeFile(workerPath,Buffer.concat([tampered,Buffer.from('\n// unauthorized') ]));
  await assert.rejects(importCandidateWorkflow({selectionPath:f.options.selectionPath,changesPath,approvedChangesPath:allowPath,candidatePackagePath:candidateRoot,candidateManifestSha256:manifestSha,runDir:join(f.root,'tampered-import')},f.deps),/manifest does not match/);
  await writeFile(workerPath,workerAfter);
  const extraPath=join(candidateRoot,'worker','unapproved.mjs');await writeFile(extraPath,'export default {};');
  const expanded=await scanCandidate(candidateRoot),expandedSha=sha(Buffer.from(JSON.stringify({schema:'pcm-release-candidate-manifest/v1',files:expanded.files},null,2)+'\n'));
  await assert.rejects(importCandidateWorkflow({selectionPath:f.options.selectionPath,changesPath,approvedChangesPath:allowPath,candidatePackagePath:candidateRoot,candidateManifestSha256:expandedSha,runDir:join(f.root,'unapproved-import')},f.deps),/outside its exact allowlist/);
});
test('Worker-inclusive candidate completes simulated guarded upload, preview, separate promotion, confirmation, baseline reconciliation, and closeout',async t=>{
  const original='var REDIRECTS = new Map([\n  ["/existing", "/existing-primary/"],\n]);\nexport default { fetch(request) { const u=new URL(request.url),target=REDIRECTS.get(u.pathname); if(!target)return new Response("ok"); const dest=new URL(target,u); dest.search=u.search; return Response.redirect(dest,301); } };';
  const f=await workflowFixture(t,{workerSource:original}),candidateRoot=f.candidate,workerPath=join(candidateRoot,'worker','index.mjs');
  const oldWorker=f.baseline.file_hashes.find(x=>x.path==='worker/index.mjs'),workerBytes=Buffer.from(original.replace('var REDIRECTS = new Map([\n','var REDIRECTS = new Map([\n  ["/long-distance-movers-toronto", "/toronto-long-distance-movers/"],\n  ["/long-distance-movers-toronto/", "/toronto-long-distance-movers/"],\n'));
  await writeFile(workerPath,workerBytes);const sitemap=Buffer.from('<?xml version="1.0"?><urlset><url><loc>https://purelycanadianmovers.com/toronto-long-distance-movers/</loc></url></urlset>\n');await writeFile(join(candidateRoot,'site-copy','sitemap.xml'),sitemap);
  const candidate=await scanCandidate(candidateRoot),manifestSha=sha(Buffer.from(JSON.stringify({schema:'pcm-release-candidate-manifest/v1',files:candidate.files},null,2)+'\n'));
  const changes=[{path:'worker/index.mjs',before:`${oldWorker.bytes}:${oldWorker.sha256}`,after:`${workerBytes.length}:${sha(workerBytes)}`,reason:'Add approved Toronto redirect table entries'},{path:'site-copy/sitemap.xml',before:null,after:`${sitemap.length}:${sha(sitemap)}`,reason:'Keep the primary Toronto URL and omit its alternate'}];
  const testPath=resolve('tools/deployment-preflight/worker-redirect.test.mjs'),changesPath=join(f.root,'worker-run-changes.json'),allowPath=join(f.root,'worker-run-approved.json');
  await save(changesPath,{schema:'pcm-website-change-request/v1',changes,routes:['/toronto-long-distance-movers/'],localTests:[{path:testPath,sha256:sha(await readFile(testPath)),covers:['redirect']}]});await save(allowPath,{schema:'pcm-approved-changes/v1',changes});
  const runDir=join(f.root,'worker-run');
  const prepared=await importCandidateWorkflow({selectionPath:f.options.selectionPath,changesPath,approvedChangesPath:allowPath,candidatePackagePath:candidateRoot,candidateManifestSha256:manifestSha,runDir},f.deps);
  assert.equal(prepared.status,'AWAITING_UPLOAD_APPROVAL');
  let uploadCalls=0;await assert.rejects(uploadWithOwnerConfirmation({runDir},{...f.deps,promptOwner:async()=>({confirmation:'WRONG',approver:'Synthetic Owner'}),uploadVersion:async()=>{uploadCalls++;}}),/exact scope-bound authorization phrase/);assert.equal(uploadCalls,0);
  const upload=await uploadWithOwnerConfirmation({runDir},{...f.deps,promptOwner:async({confirmation})=>({confirmation,approver:'Synthetic Owner'}),uploadVersion:async({plan})=>{uploadCalls++;return {exitCode:0,stdout:`✨ Success! Uploaded 1 file\n+ /sitemap.xml\nUploaded newpurely (1 sec)\nWorker Version ID: ${uploaded}\nVersion Preview URL: https://${uploaded.slice(0,8)}-newpurely.synthetic.workers.dev\n`,assetGuard:{status:'PASS',requestedPaths:['/sitemap.xml'],candidateManifestSha256:plan.candidateManifestSha256}};},viewVersion:view});
  assert.equal(uploadCalls,1);assert.equal(upload.ownerAuthorization.phase,'UPLOAD');assert.equal(upload.deploymentAuthorization,'NOT GRANTED');
  await save(join(runDir,'release','asset-request-verification.json'),{status:'PASS',candidateManifestSha256:(await load(join(runDir,'release','release-plan.json'))).candidateManifestSha256,requestedPaths:['/sitemap.xml']});
  const historicalStatePath=join(runDir,'release','release-state.json'),historicalStateBytes=await readFile(historicalStatePath),historicalState=JSON.parse(historicalStateBytes);
  historicalState.stage='UPLOADED_INCOMPLETE_NOT_PROMOTED';historicalState.compatibilityFlagsStatus='INCOMPLETE';await save(historicalStatePath,historicalState);const historicalStateEvidence=await readFile(historicalStatePath);
  const historicalVerificationPath=join(runDir,'release','uploaded-version-verification.json'),historicalVerificationBytes=await readFile(historicalVerificationPath),historicalVerification=JSON.parse(historicalVerificationBytes);historicalVerification.status='INCOMPLETE';await save(historicalVerificationPath,historicalVerification);
  const originalUploadAuthorization=await readFile(join(runDir,'release','upload-authorization.json'));
  const oldPreviewPath=await writeMockSmoke(join(runDir,'release'));await previewWorkflow({runDir,evidencePath:oldPreviewPath});
  const stalePromotionRecord=await createInteractiveApprovalRecord({releaseDir:join(runDir,'release'),phase:'PROMOTE',approver:'Synthetic Owner'}),stalePromotionPath=join(runDir,'release','owner-authorization-promote-stale.json');await save(stalePromotionPath,stalePromotionRecord);
  const staleApprovalBytes=await readFile(stalePromotionPath);
  const revalidated=await revalidateWorkflow({runDir,expectedVersionId:uploaded},{...f.deps,viewVersion:view});
  assert.equal(revalidated.stage,'UPLOADED_VERIFIED_NOT_PROMOTED');assert.equal(revalidated.compatibilityFlagsStatus,'PASS');assert.equal(revalidated.deploymentAuthorization,'NOT GRANTED');
  assert.deepEqual(await readFile(historicalStatePath),historicalStateEvidence);
  assert.equal((await load(historicalVerificationPath)).status,'INCOMPLETE');assert.deepEqual(await readFile(join(runDir,'release','upload-authorization.json')),originalUploadAuthorization);
  assert.equal((await readGuardedUploadedState(join(runDir,'release'))).state.compatibilityFlagsStatus,'PASS');
  const resumed=await revalidateWorkflow({runDir,expectedVersionId:uploaded},{viewVersion:()=>assert.fail('resume must not repeat live version reads'),runPreflight:()=>assert.fail('resume must not repeat live production verification')});assert.equal(resumed.resumedWithoutRevalidation,true);assert.equal(resumed.stateSha256,revalidated.stateSha256);
  const revalidationRecord=await load(revalidated.revalidationRecordPath);assert.ok(revalidationRecord.invalidatedDownstreamArtifacts.some(x=>x.path.toLowerCase()===stalePromotionPath.toLowerCase()&&x.sha256===sha(staleApprovalBytes)));
  let staleDeploys=0;await assert.rejects(promoteWorkflow({runDir,authorizationPath:stalePromotionPath},{...f.deps,deployVersion:async()=>{staleDeploys++;}}),/authorization does not match/);assert.equal(staleDeploys,0);
  const previewPath=await writeMockSmoke(join(runDir,'release'));await previewWorkflow({runDir,evidencePath:previewPath});
  let deployCalls=0;await assert.rejects(promoteWithOwnerConfirmation({runDir},{...f.deps,viewVersion:view,promptOwner:async()=>({confirmation:'WRONG',approver:'Synthetic Owner'}),deployVersion:async()=>{deployCalls++;}}),/exact scope-bound authorization phrase/);assert.equal(deployCalls,0);
  const wrongRollbackAuthorization=await approval({...f,releaseDir:join(runDir,'release'),options:{...f.options,runDir}},'PROMOTE',{rollback_version:rollback});
  await assert.rejects(promoteWorkflow({runDir,authorizationPath:wrongRollbackAuthorization},{...f.deps,deployVersion:async()=>{deployCalls++;}}),/does not match|rollback/i);assert.equal(deployCalls,0);
  const promotion=await promoteWithOwnerConfirmation({runDir},{...f.deps,promptOwner:async({confirmation})=>({confirmation,approver:'Synthetic Owner'}),deployVersion:async()=>{deployCalls++;return {exitCode:0,stdout:`Deployed newpurely version ${uploaded} at 100%`};},viewVersion:view,verifyProduction:async()=>({exitCode:0,evidence:productionEvidence(f)})});assert.equal(deployCalls,1);
  assert.equal(promotion.ownerAuthorization.phase,'PROMOTE');assert.equal((await load(join(runDir,'release','release-state-post-promotion.json'))).productionVersionBeforeUpload,version);
  const productionSmoke=await writeMockSmoke(join(runDir,'release'),'production');
  const confirmed=await confirmWorkflow({runDir,evidencePath:productionSmoke},{verifyProduction:async()=>({exitCode:0,evidence:productionEvidence(f)}),fetchProduction:async url=>{const path=new URL(url).pathname;if(path==='/toronto-long-distance-movers/')return new Response('<!doctype html><html><head><title>Synthetic Toronto</title></head><body><h1>Synthetic Toronto</h1></body></html>',{status:200});const rel=path==='/'?'index.html':path.slice(1);return new Response(await readFile(join(candidateRoot,'site-copy',rel)),{status:200});}});
  assert.equal(confirmed.status,'PRODUCTION_CONFIRMED_BASELINE_PENDING');
  const baseline=await load(confirmed.baselineDraft.baseline.path),plan=await load(join(runDir,'release','release-plan.json')),acceptDraft=await load(confirmed.baselineDraft.acceptance.path);
  const options={draftDir:join(runDir,'new-baseline-draft'),selectionPath:f.options.selectionPath,expectedCurrentVersion:version,outputDir:join(f.root,'accepted-worker-baseline'),baselineSha256:confirmed.baselineDraft.baseline.sha256,manifestSha256:plan.candidateManifestSha256,releasePlanPath:join(runDir,'release','release-plan.json'),releasePlanSha256:plan.releasePlanSha256,releaseStatePath:join(runDir,'release','release-state-post-promotion.json'),confirmationEvidencePath:productionSmoke,confirmationSha256:sha(await readFile(productionSmoke)),verificationEvidenceSha256:baseline.production_evidence.verification.sha256,approver:'Edward Kita',approverRole:'business-owner',approvedAt:new Date().toISOString().slice(0,10),reviewBy:new Date(Date.now()+30*86400000).toISOString().slice(0,10)};
  options.approvalPhrase=baselineApprovalPhrase({version:uploaded,baselineSha256:options.baselineSha256,limitations:acceptDraft.accepted_limitations});
  assert.equal((await acceptProductionBaseline(options,{verifyProduction:async({evidencePath})=>{const e=productionEvidence(f);await save(evidencePath,e);return {exitCode:0,evidence:e};}})).status,'ACCEPTED_AND_SELECTED');
  const closeout=await closeoutWorkflow({runDir},{verifyCloseout:async({evidencePath})=>{const e=productionEvidence(f);await save(evidencePath,e);return {exitCode:0,evidence:e};}});
  assert.equal(closeout.status,'FULLY_VERIFIED_AND_CLOSED');assert.equal(closeout.deploymentAuthorization,'NOT GRANTED');
});
test('uploaded-version revalidation rejects changed identity and tampered retained evidence without selecting a new state',async t=>{
  for(const scenario of ['wrong version id','Cloudflare version mismatch','configuration mismatch','changed production identity','stale baseline selection','tampered upload authorization','tampered candidate manifest'])await t.test(scenario,async t=>{
    const f=await uploadedFixture(t);await makeHistoricalVerificationIncomplete(f);let deps={...f.deps,viewVersion:view},expectedVersionId=uploaded;
    if(scenario==='wrong version id')expectedVersionId='55555555-5555-4555-8555-555555555555';
    if(scenario==='Cloudflare version mismatch')deps.viewVersion=async()=>({exitCode:0,version:{...view().version,id:'55555555-5555-4555-8555-555555555555'}});
    if(scenario==='configuration mismatch')deps.viewVersion=async()=>({exitCode:0,version:{...view().version,bindings:[]}});
    if(scenario==='changed production identity'){const original=deps.runPreflight;deps.runPreflight=async input=>{const result=await original(input);const report=structuredClone(result.report);report.production.observedVersion=rollback;return {report};};}
    if(scenario==='stale baseline selection'){const original=deps.runPreflight;deps.runPreflight=async input=>{const result=await original(input),selection=await load(f.options.selectionPath);selection.baseline.sha256='f'.repeat(64);await save(f.options.selectionPath,selection);return result;};}
    if(scenario==='tampered upload authorization')await writeFile(join(f.releaseDir,'upload-authorization.json'),'tampered');
    if(scenario==='tampered candidate manifest')await writeFile(join(f.releaseDir,'candidate-manifest.json'),'tampered');
    await assert.rejects(revalidateWorkflow({runDir:f.options.runDir,expectedVersionId},deps));
    await assert.rejects(stat(join(f.releaseDir,'release-state-revalidated.json')));
  });
});
test('interactive upload authorization binds the one checked-in route and rejects a wrong confirmation before any mutation',async t=>{
  const f=await workflowFixture(t),request=await load(f.options.changesPath);request.changes[0].path='site-copy/calgary-to-edmonton-movers/index.html';request.changes[0].before=null;request.routes=['/calgary-to-edmonton-movers/'];await save(f.options.changesPath,request);
  f.deps.identifyOwner=path=>({path,route:'/calgary-to-edmonton-movers/',owner:'registered checked-in static page',sourcePath:'tools/deployment-preflight/route-ownership.test.mjs',kind:'checked-in-static-source'});
  const prepared=await prepareWorkflow(f.options,f.deps);assert.deepEqual(prepared.actual,['site-copy/calgary-to-edmonton-movers/index.html']);
  let uploads=0,seen;
  await assert.rejects(uploadWithOwnerConfirmation({runDir:f.options.runDir},{...f.deps,uploadVersion:()=>{uploads++;},promptOwner:async input=>{seen=input;return {confirmation:'APPROVE SOMETHING ELSE',approver:'Owner Name'};}}),/exact scope-bound authorization phrase/);
  assert.deepEqual(seen.scope.assets,['site-copy/calgary-to-edmonton-movers/index.html']);
  assert.equal(seen.scope.baselineRollbackVersion,rollback);assert.equal(seen.scope.rollbackVersion,version);assert.equal(seen.scope.historicalFallbackVersion,historicalFallback);
  assert.match(seen.confirmation,/APPROVE UPLOAD [a-f0-9]{64} ACK LIMITATIONS/);
  assert.equal(uploads,0);
  assert.equal((await readdir(f.releaseDir)).filter(n=>n.startsWith('owner-authorization-')).length,0);
});
test('interactive upload creates retained hash-bound owner evidence and reaches only the guarded mock uploader',async t=>{
  const f=await workflowFixture(t),request=await load(f.options.changesPath);request.changes[0].path='site-copy/calgary-to-edmonton-movers/index.html';request.changes[0].before=null;request.routes=['/calgary-to-edmonton-movers/'];await save(f.options.changesPath,request);
  f.deps.identifyOwner=path=>({path,route:'/calgary-to-edmonton-movers/',owner:'registered checked-in static page',sourcePath:'tools/deployment-preflight/route-ownership.test.mjs',kind:'checked-in-static-source'});
  await prepareWorkflow(f.options,f.deps);let uploadCalls=0,authorizationPrompt;
  const r=await uploadWithOwnerConfirmation({runDir:f.options.runDir},{...f.deps,promptOwner:async input=>{authorizationPrompt=input;return {confirmation:input.confirmation,approver:'Synthetic Owner'};},uploadVersion:async args=>{uploadCalls++;return {exitCode:0,stdout:`✨ Success! Uploaded 1 files\n+ /calgary-to-edmonton-movers/index.html\nUploaded newpurely (1 sec)\nWorker Version ID: ${uploaded}\nVersion Preview URL: https://${uploaded.slice(0,8)}-newpurely.synthetic.workers.dev\n`,assetGuard:{status:'PASS',requestedPaths:['/calgary-to-edmonton-movers/index.html'],candidateManifestSha256:args.plan.candidateManifestSha256}};},viewVersion:view});
  assert.equal(uploadCalls,1);assert.deepEqual(authorizationPrompt.scope.assets,['site-copy/calgary-to-edmonton-movers/index.html']);assert.equal(authorizationPrompt.scope.baselineRollbackVersion,rollback);assert.equal(authorizationPrompt.scope.rollbackVersion,version);assert.equal(authorizationPrompt.scope.historicalFallbackVersion,historicalFallback);assert.equal(r.ownerAuthorization.phase,'UPLOAD');assert.match(r.ownerAuthorization.approvedAt,/T.*Z$/);
  const records=(await readdir(f.releaseDir)).filter(n=>n.startsWith('owner-authorization-upload-'));assert.equal(records.length,1);
  const auth=await load(join(f.releaseDir,records[0]));assert.equal(auth.candidate_manifest_sha256,r.candidateManifestSha256);assert.equal(auth.rollback_version,rollback,'upload authorization remains bound to the selected baseline rollback');assert.deepEqual(auth.accepted_limitations,['historical-asset-inventory-owner-attested','compatibility-flags-unavailable']);
});
test('interactive promotion requires the exact candidate-bound 100 percent phrase after preview',async t=>{
  const f=await previewedFixture(t);let deployCalls=0,seen;
  await assert.rejects(promoteWithOwnerConfirmation({runDir:f.options.runDir},{...f.deps,viewVersion:view,promptOwner:async input=>{seen=input;return {confirmation:'APPROVE PROMOTE SOME OTHER VERSION',approver:'Synthetic Owner'};},deployVersion:()=>{deployCalls++;}}),/exact scope-bound authorization phrase/);
  assert.match(seen.confirmation,new RegExp(`^APPROVE PROMOTE ${uploaded} 100% [a-f0-9]{64}`));
  assert.deepEqual(seen.scope.assets,['site-copy/index.html']);assert.equal(deployCalls,0);
  assert.equal((await readdir(f.releaseDir)).filter(n=>n.startsWith('owner-authorization-promote-')).length,0);
});
test('expired unused promotion authorization is preserved before a fresh interactive authorization can occupy its canonical slot',async t=>{
  const f=await previewedFixture(t),authPath=join(f.releaseDir,'promotion-authorization.json');markBaselineVerificationPass(f);
  const fresh=await archivePreflight(f),archiveDeps={...f.deps,verifyArchivePreflight:async()=>fresh};
  const expired=await createInteractiveApprovalRecord({releaseDir:f.releaseDir,phase:'PROMOTE',approver:'Synthetic Owner',now:Date.now()-40*60*1000});
  await save(authPath,expired);const original=await readFile(authPath),originalHash=sha(original);
  await assert.rejects(archiveExpiredPromotionAuthorization({runDir:f.options.runDir,expectedSha256:'0'.repeat(64)},archiveDeps),/hash differs/);assert.deepEqual(await readFile(authPath),original);
  const archived=await archiveExpiredPromotionAuthorization({runDir:f.options.runDir,expectedSha256:originalHash},archiveDeps);
  assert.equal(archived.status,'EXPIRED_AUTHORIZATION_ARCHIVED');assert.equal(archived.authorizationSha256,originalHash);assert.equal(archived.originalPath,authPath);
  assert.deepEqual(await readFile(archived.historicalPath),original);assert.equal((await load(archived.archiveRecordPath)).originalSha256,originalHash);await assert.rejects(stat(authPath));
  let deployed=0,seen;
  await assert.rejects(promoteWithOwnerConfirmation({runDir:f.options.runDir},{...f.deps,promptOwner:async input=>{seen=input;return {confirmation:input.confirmation,approver:'Synthetic Owner'};},deployVersion:async()=>{deployed++;throw Error('simulated stop before production mutation');},viewVersion:view}),/simulated stop before production mutation/);
  assert.equal(deployed,1);assert.match(seen.confirmation,new RegExp(`^APPROVE PROMOTE ${uploaded} 100% [a-f0-9]{64}`));
  assert.deepEqual(await readFile(archived.historicalPath),original);const freshOwnerFile=(await readdir(f.releaseDir)).find(name=>name.startsWith('owner-authorization-promote-')&&!name.includes('stale'));assert.ok(freshOwnerFile);assert.deepEqual(await readFile(authPath),await readFile(join(f.releaseDir,freshOwnerFile)));
});
test('expired authorization archive refuses unexpired approval and releases with promotion evidence',async t=>{
  const f=await previewedFixture(t),authPath=join(f.releaseDir,'promotion-authorization.json');markBaselineVerificationPass(f);
  const archiveDeps={...f.deps,verifyArchivePreflight:async()=>archivePreflight(f)};
  await save(authPath,await createInteractiveApprovalRecord({releaseDir:f.releaseDir,phase:'PROMOTE',approver:'Synthetic Owner'}));
  const unexpiredBytes=await readFile(authPath);await assert.rejects(archiveExpiredPromotionAuthorization({runDir:f.options.runDir,expectedSha256:sha(unexpiredBytes)},archiveDeps),/not expired/);assert.ok(await stat(authPath));
  const auth=await createInteractiveApprovalRecord({releaseDir:f.releaseDir,phase:'PROMOTE',approver:'Synthetic Owner',now:Date.now()-40*60*1000});await save(authPath,auth);
  await writeFile(join(f.releaseDir,'wrangler-promotion-output.json'),'synthetic successful promotion record');
  const expiredBytes=await readFile(authPath);await assert.rejects(archiveExpiredPromotionAuthorization({runDir:f.options.runDir,expectedSha256:sha(expiredBytes)},archiveDeps),/promotion.*artifact exists/);assert.ok(await stat(authPath));
});
test('Facebook footer-only delta is classified from registered ownership and parsed HTML',()=>{
  const path='site-copy/calgary-to-toronto-movers/index.html',owner=identifyOwner(path);
  const before=Buffer.from('<!doctype html><html><head><title>Route</title></head><body><main><h1>Route</h1><form><input name="x"></form></main><footer><p><a href="/reviews/">Reviews</a></p></footer></body></html>');
  const after=Buffer.from('<!doctype html><html><head><title>Route</title></head><body><main><h1>Route</h1><form><input name="x"></form></main><footer><p><a href="/reviews/">Reviews</a><a href="https://www.facebook.com/PurelyCanadianMovers" target="_blank" rel="noopener noreferrer">Facebook</a></p></footer></body></html>');
  const risk=classifyChangeRisk({changes:[{path,beforeBytes:before,afterBytes:after}],owners:[owner]});
  assert.equal(risk.classification,'LOW-RISK CONTENT');assert.equal(risk.content.href,'https://www.facebook.com/PurelyCanadianMovers');
  const policy=smokePolicy([{path}],[],[owner.route],risk);assert.deepEqual(policy.browserChecks,LOW_RISK_BROWSER_CHECKS);assert.equal(policy.classification,'LOW-RISK CONTENT');
});
test('misstated risk, unregistered ownership, and interactive deltas remain high risk',()=>{
  const path='site-copy/calgary-to-toronto-movers/index.html',owner=identifyOwner(path),before=Buffer.from('<html><body><footer><p>Reviews</p></footer></body></html>');
  const after=Buffer.from('<html><body><footer><p>Reviews <a href="https://example.com" target="_blank" rel="noopener noreferrer">Link</a></p></footer></body></html>');
  const forged=smokePolicy([{path}],[],[],{classification:'LOW-RISK CONTENT',verified:true,content:{kind:'footer-link-added'}});
  assert.equal(forged.classification,'HIGH-RISK FUNCTIONAL');
  const wrongOwner=classifyChangeRisk({changes:[{path,beforeBytes:before,afterBytes:after}],owners:[{...owner,owner:'unregistered'}]});assert.equal(wrongOwner.classification,'HIGH-RISK FUNCTIONAL');
  const functional=classifyChangeRisk({changes:[{path,beforeBytes:before,afterBytes:Buffer.from('<html><body><form><button>Estimate</button></form><footer><p>Reviews</p></footer></body></html>')}],owners:[owner]});assert.equal(functional.classification,'HIGH-RISK FUNCTIONAL');
  const nonFooter=classifyChangeRisk({changes:[{path,beforeBytes:Buffer.from('<html><body><main><p>Reviews</p></main></body></html>'),afterBytes:Buffer.from('<html><body><main><p>Reviews <a href="https://example.com" target="_blank" rel="noopener noreferrer">Link</a></p></main></body></html>')}],owners:[owner]});assert.equal(nonFooter.classification,'HIGH-RISK FUNCTIONAL');
  const badLink=classifyChangeRisk({changes:[{path,beforeBytes:before,afterBytes:Buffer.from('<html><body><footer><p>Reviews <a href="https://example.com" target="_blank">Link</a></p></footer></body></html>')}],owners:[owner]});assert.equal(badLink.classification,'HIGH-RISK FUNCTIONAL');
  const multiple=classifyChangeRisk({changes:[{path,beforeBytes:before,afterBytes:after},{path:'site-copy/other/index.html',beforeBytes:before,afterBytes:after}],owners:[owner,owner]});assert.equal(multiple.classification,'HIGH-RISK FUNCTIONAL');
  assert.deepEqual(smokePolicy([{path}],[],[],{classification:'LOW-RISK CONTENT'}).browserChecks,BROWSER_CHECKS);
});
test('low-risk preview accepts the exact reduced evidence set and rejects a missing content check',async t=>{
  const f=await fixture(t),path='site-copy/calgary-to-toronto-movers/index.html',owner=identifyOwner(path),route='/calgary-to-toronto-movers/';
  const before=Buffer.from('<!doctype html><html><head><title>Route</title></head><body><h1>Route</h1><main><p>Static text.</p></main><footer><p>Reviews</p></footer></body></html>');
  const after=Buffer.from('<!doctype html><html><head><title>Route</title></head><body><h1>Route</h1><main><p>Static text.</p></main><footer><p>Reviews <a href="https://www.facebook.com/PurelyCanadianMovers" target="_blank" rel="noopener noreferrer">Facebook</a></p></footer></body></html>');
  await mkdir(join(f.packageRoot,'site-copy/calgary-to-toronto-movers'),{recursive:true});await writeFile(join(f.packageRoot,path),before);
  f.baseline.file_hashes.push({path,bytes:before.length,sha256:sha(before)});await save(f.baselineRef.path,f.baseline);
  const candidate=join(f.root,'low-candidate');await cp(f.packageRoot,candidate,{recursive:true});await writeFile(join(candidate,path),after);
  const manifestFiles=f.baseline.file_hashes.filter(file=>file.path!==path).map(file=>({...file}));manifestFiles.push({path,bytes:after.length,sha256:sha(after)});
  const manifest={schema:'pcm-release-candidate-manifest/v1',files:manifestFiles},manifestPath=join(f.root,'low-manifest.json');await save(manifestPath,manifest);
  const risk=classifyChangeRisk({changes:[{path,beforeBytes:before,afterBytes:after}],owners:[owner]});
  const policy=smokePolicy([{path}],[],[route],risk);
  const change={path,before:`${before.length}:${sha(before)}`,after:`${after.length}:${sha(after)}`};
  const planFor=(packagePath,recorded)=>({baselinePath:f.baselineRef.path,candidatePackage:packagePath,candidateManifestPath:manifestPath,approvedChanges:[change],smokeRequirements:recorded});
  const derivedLow=await deriveSmokePolicy(planFor(candidate,{checks:['browser','http'],browserChecks:BROWSER_CHECKS,routes:[route]}),[owner]);
  for(const key of Object.keys(policy))assert.deepEqual(derivedLow[key],policy[key],`derived low-risk field ${key}`);
  assert.equal((await deriveSmokePolicy(planFor(candidate,{classification:'HIGH-RISK FUNCTIONAL',checks:['browser','http'],browserChecks:BROWSER_CHECKS,routes:[route]}),[owner])).classification,'HIGH-RISK FUNCTIONAL');
  const functionalCandidate=join(f.root,'functional-candidate');await cp(f.packageRoot,functionalCandidate,{recursive:true});await writeFile(join(functionalCandidate,path),'<html><body><form><button>Continue Estimate</button></form><footer><p>Reviews</p></footer></body></html>');
  const functionalBytes=await readFile(join(functionalCandidate,path)),functionalManifest={schema:'pcm-release-candidate-manifest/v1',files:manifestFiles.map(file=>file.path===path?{path,bytes:functionalBytes.length,sha256:sha(functionalBytes)}:file)},functionalManifestPath=join(f.root,'functional-manifest.json');await save(functionalManifestPath,functionalManifest);
  const functionalChange={...change,after:`${functionalBytes.length}:${sha(functionalBytes)}`};
  await assert.rejects(deriveSmokePolicy({...planFor(functionalCandidate,{classification:'LOW-RISK CONTENT',checks:['browser','http'],browserChecks:LOW_RISK_BROWSER_CHECKS,routes:[route]}),candidateManifestPath:functionalManifestPath,approvedChanges:[functionalChange]},[owner]),/conflicts with verified changes/);
  // Match the production canonical JSON encoding used by the release manifest.
  const manifestBytes=Buffer.from(JSON.stringify(manifest,null,2)+'\n');await writeFile(manifestPath,manifestBytes);const actualManifestSha256=sha(manifestBytes);
  const plan={candidatePackage:candidate,candidateManifestPath:manifestPath,candidateManifestSha256:actualManifestSha256,baselinePath:f.baselineRef.path,approvedChanges:[change],workflow:{owners:[owner]},smokeRequirements:policy};
  const versionId='33333333-3333-4333-8333-333333333333',origin=`https://${versionId.slice(0,8)}-newpurely.synthetic.workers.dev`,state={versionId,previewUrl:origin};
  const evidenceRoot=join(f.root,'low-evidence');await mkdir(evidenceRoot);const proof=join(evidenceRoot,'browser-proof.txt');await writeFile(proof,'Synthetic evidence fixture for validator tests only.');const refs=[{path:proof,sha256:sha(await readFile(proof))}],now=new Date().toISOString(),env={browser:'Synthetic fixture',version:'test',platform:'test'};
  const expected={title:'Route',h1:'Route'},browserArtifact={kind:'browser',versionId,candidateManifestSha256:actualManifestSha256,origin,status:'PASS',tests:[],routes:[route],browserInteractionPerformed:true,verifiedAtUtc:now,browserEnvironment:env,evidenceFiles:refs};
  browserArtifact.tests=policy.browserChecks.map(name=>({name,route,url:origin+route,status:'PASS',versionId,candidateManifestSha256:actualManifestSha256,verifiedAtUtc:now,browserEnvironment:env,evidenceFiles:refs,actual:name==='page-title'?expected.title:name==='page-h1'?expected.h1:undefined,changedContentObserved:true,observedHref:risk.content.href,observedLabel:risk.content.label,navigationSucceeded:true,destinationUrl:origin+'/',viewport:{width:name==='mobile-layout'?390:1280,height:844},blockingDefects:[],materialErrors:[]}));
  const artifactPath=join(evidenceRoot,'browser.json'),artifactBytes=Buffer.from(JSON.stringify(browserArtifact));await writeFile(artifactPath,artifactBytes);
  const bodyBase64=after.toString('base64'),probes=[{path:route,url:origin+route,status:200,redirected:false,cloudflareAccessLogin:false,bodyBase64},{path:'/calgary-to-toronto-movers/index.html',url:origin+'/calgary-to-toronto-movers/index.html',status:200,redirected:false,cloudflareAccessLogin:false,bodyBase64}];
  plan.releasePlanSha256='d'.repeat(64);
  const statePath=join(dirname(manifestPath),'release-state.json'),stateBytes=Buffer.from(JSON.stringify({versionId,previewUrl:origin}));await writeFile(statePath,stateBytes);
  const routePolicy={enabled:false,redirects:[]},assignments=browserCheckAssignments(plan,policy,[owner]);
  const expectedHttpPaths=[...new Set([...assignments.routes,...plan.approvedChanges.filter(c=>c.path.startsWith('site-copy/')&&c.path!=='site-copy/_redirects').map(c=>'/'+c.path.slice(10))])];
  const checkpointContext={phase:'preview',worker:'newpurely',versionId,candidateManifestSha256:actualManifestSha256,releaseStatePath:statePath,releaseStateSha256:sha(stateBytes),releasePlanSha256:plan.releasePlanSha256,origin};
  const checkpointRecords={};
  for(const id of expectedPreviewCheckpointIds({expectedHttpPaths,assignments,plan})){
    const http=id.startsWith('http:'),redirect=id.startsWith('worker-redirect:'),lastColon=id.lastIndexOf(':'),checkpointRoute=http?id.slice(5):redirect?id.slice('worker-redirect:'.length):id.slice('browser:'.length,lastColon),suffix=http||redirect?'network':id.slice(lastColon+1);
    const record={schema:'pcm-guarded-preview-checkpoints/v1',id,scope:{route:checkpointRoute,viewport:suffix==='network'?'network':suffix==='mobile-layout'?'390x844':'1440x900'},status:'PASS',completedAtUtc:now,result:{fixture:true},evidenceFiles:[]};record.recordSha256=sha(Buffer.from(JSON.stringify(record,null,2)+'\n'));checkpointRecords[id]=record;
  }
  const checkpointBytes=Buffer.from(JSON.stringify({schema:'pcm-guarded-preview-checkpoints/v1',context:checkpointContext,records:checkpointRecords},null,2)+'\n');await writeFile(join(evidenceRoot,'preview-checkpoints.json'),checkpointBytes);
  const freshnessPolicy={id:EVIDENCE_FRESHNESS_POLICY.id,checkpointStoreSha256:sha(checkpointBytes),collectionStartedAtUtc:now,collectionCompletedAtUtc:now,assertionPolicySha256:evidenceAssertionPolicySha256({policy,assignments,expectedHttpPaths,routePolicy,plan})};
  const doc={schema:'pcm-release-smoke/v1',phase:'preview',worker:'newpurely',versionId,candidateManifestSha256:actualManifestSha256,riskClassification:policy.classification,origin,verifiedAtUtc:now,probes,checks:[{name:'http',status:'PASS'},{name:'browser',status:'PASS',artifact:{path:artifactPath,sha256:sha(artifactBytes)}}],freshnessPolicy};
  const evidencePath=join(evidenceRoot,'evidence.json');await save(evidencePath,doc);assert.equal((await validateSmoke({evidencePath,plan,state,phase:'preview'})).status,'PASS');
  doc.riskClassification='HIGH-RISK FUNCTIONAL';await save(evidencePath,doc);await assert.rejects(validateSmoke({evidencePath,plan,state,phase:'preview'}),/risk classification does not match/);doc.riskClassification=policy.classification;
  browserArtifact.tests=browserArtifact.tests.filter(x=>x.name!=='changed-content');const missingBytes=Buffer.from(JSON.stringify(browserArtifact));await writeFile(artifactPath,missingBytes);doc.checks[1].artifact.sha256=sha(missingBytes);await save(evidencePath,doc);
  await assert.rejects(validateSmoke({evidencePath,plan,state,phase:'preview'}),/Required browser check missing or duplicated/);
});
test('no-change candidate creates no release and cannot upload',async t=>{const f=await workflowFixture(t,{noChange:true});const r=await prepareWorkflow(f.options,f.deps);assert.equal(r.status,'NO_CHANGES');assert.equal(r.releaseCreated,false);await assert.rejects(uploadWorkflow({runDir:f.options.runDir,authorizationPath:'unused'},f.deps),/No-change/);});
test('unexpected second file blocks before any upload',async t=>{const f=await workflowFixture(t);await prepareWorkflow(f.options,f.deps);await writeFile(join(f.options.runDir,'package/site-copy/extra.html'),'drift');let called=0;await assert.rejects(uploadWorkflow({runDir:f.options.runDir,authorizationPath:await approval(f,'UPLOAD')},{...f.deps,uploadVersion:()=>called++}),/Candidate package changed/);assert.equal(called,0);});
for(const [name,patch] of [['expired',{approved_at:'2020-01-01T00:00:00Z',expires_at:'2020-01-02T00:00:00Z'}],['incorrect',{candidate_manifest_sha256:'f'.repeat(64)}]])test(name+' upload approval blocks',async t=>{const f=await workflowFixture(t);await prepareWorkflow(f.options,f.deps);let calls=0;await assert.rejects(uploadWorkflow({runDir:f.options.runDir,authorizationPath:await approval(f,'UPLOAD',patch)},{...f.deps,uploadVersion:()=>calls++}),/expired|does not match/);assert.equal(calls,0);});
test('production version changed after preparation blocks upload',async t=>{const f=await workflowFixture(t);await prepareWorkflow(f.options,f.deps);f.evidence.observed_production_allocations[0].version_id.value=rollback;let calls=0;await assert.rejects(uploadWorkflow({runDir:f.options.runDir,authorizationPath:await approval(f,'UPLOAD')},{...f.deps,uploadVersion:()=>calls++}),/verification did not PASS|file comparison did not PASS/);assert.equal(calls,0);});
test('unexpected Worker configuration mismatch blocks upload',async t=>{const f=await workflowFixture(t);await prepareWorkflow(f.options,f.deps);await writeFile(join(f.options.runDir,'package/wrangler.toml'),'altered');await assert.rejects(uploadWorkflow({runDir:f.options.runDir,authorizationPath:await approval(f,'UPLOAD')},f.deps),/Candidate package changed/);});
test('unexpected server-requested asset stops before transfer in pinned Wrangler checkpoint',async t=>{const f=await fixture(t);const root=join(f.root,'guard-assets');await mkdir(root);await writeFile(join(root,'a.txt'),'approved');await writeFile(join(root,'b.txt'),'unexpected');const inventory={'/a.txt':{bytes:8,sha256:sha('approved')},'/b.txt':{bytes:10,sha256:sha('unexpected')}};let transfers=0;const code=guard.instrument(`const manifest={'/a.txt':{hash:'a'},'/b.txt':{hash:'b'}};const initializeAssetsResponse={buckets:[['b']]};${guard.MARKER} transfer();`);assert.throws(()=>vm.runInNewContext(code,{globalThis:{__pcmGuardAssets:(manifest,hashes)=>guard.validateAssetRequests(manifest,hashes,{assetRoot:root,inventory,allowedPaths:['/a.txt']})},transfer:()=>transfers++}),/Unexpected asset/);assert.equal(transfers,0);assert.throws(()=>guard.instrument('changed Wrangler internals'),/checkpoint changed/);});
test('Cloudflare Access login is not a successful preview',async t=>{const f=await uploadedFixture(t),path=await writeMockSmoke(f.releaseDir);const doc=await load(path);doc.probes[0].status=302;doc.probes[0].cloudflareAccessLogin=true;await save(path,doc);await assert.rejects(previewWorkflow({runDir:f.options.runDir,evidencePath:path}),/Cloudflare Access/);});
test('failed browser checks block preview and prevent promotion',async t=>{const f=await uploadedFixture(t),path=await writeMockSmoke(f.releaseDir);const doc=await load(path);doc.checks.find(c=>c.name==='browser').status='FAIL';await save(path,doc);await assert.rejects(previewWorkflow({runDir:f.options.runDir,evidencePath:path}),/missing or failed|contradictory/);let deployments=0;await assert.rejects(promoteWorkflow({runDir:f.options.runDir,authorizationPath:await approval(f,'PROMOTE')},{...f.deps,deployVersion:()=>{deployments++;}}),/preview|PROMOTION|approval/i);assert.equal(deployments,0);});
for(const mode of ['missing','failed'])test(mode+' required browser smoke test blocks preview',async t=>{const f=await uploadedFixture(t),path=await writeMockSmoke(f.releaseDir);const doc=await load(path);if(mode==='missing')doc.checks=doc.checks.filter(c=>c.name!=='browser');else doc.checks.find(c=>c.name==='browser').status='FAIL';await save(path,doc);await assert.rejects(previewWorkflow({runDir:f.options.runDir,evidencePath:path}),/missing or failed|contradictory/);});
test('valid preview binds an explicit homepage title expectation into promotion state',async t=>{const f=await uploadedFixture(t),path=await writeMockSmoke(f.releaseDir),expectedHomepageTitle='Approved fixture';const r=await previewWorkflow({runDir:f.options.runDir,evidencePath:path,expectedHomepageTitle});assert.equal(r.status,'PASS');assert.equal(r.promotionApprovalRequired,true);const state=await load(join(f.releaseDir,'release-state-preview.json'));assert.equal(state.previewSmokeExpectedHomepageTitle,expectedHomepageTitle);assert.equal((await previewWorkflow({runDir:f.options.runDir,evidencePath:path,expectedHomepageTitle})).reused,true);await uploadWorkflow({runDir:f.options.runDir,authorizationPath:'unused'},f.uploadDeps);assert.equal(f.uploadCount(),1);});
test('legacy preview evidence is policy-bound in a separate file without changing original evidence timestamps',async t=>{
  const f=await uploadedFixture(t),path=await writeMockSmoke(f.releaseDir),original=await load(path);
  const plan=await load(join(f.releaseDir,'release-plan.json'));plan.smokeRequirements.maxAgeMinutes=120;const {releasePlanSha256:_,...unsignedPlan}=plan;plan.releasePlanSha256=sha(Buffer.from(JSON.stringify(unsignedPlan,null,2)+'\n'));await save(join(f.releaseDir,'release-plan.json'),plan);
  const checkpointsPath=join(dirname(path),'preview-checkpoints.json'),checkpoints=await load(checkpointsPath);checkpoints.context.releasePlanSha256=plan.releasePlanSha256;await save(checkpointsPath,checkpoints);
  delete original.freshnessPolicy;await save(path,original);const originalBytes=await readFile(path);
  const statePath=join(f.releaseDir,'release-state.json'),stateBytes=await readFile(statePath);
  const result=await recordPreviewSmoke({releaseDir:f.releaseDir,evidencePath:path,baseStatePath:statePath,baseStateSha256:sha(stateBytes)});
  assert.equal(result.status,'PASS');assert.notEqual(result.evidencePath,path);
  assert.equal(result.freshnessPolicy.legacyCompatibility,false);
  assert.deepEqual(await readFile(path),originalBytes);
  const bound=await load(result.evidencePath);
  assert.equal(bound.verifiedAtUtc,original.verifiedAtUtc);
  assert.deepEqual(bound.checks,original.checks);
  assert.equal(bound.freshnessPolicy.id,'pcm-bounded-evidence-bundle-freshness/v1');
  assert.equal(bound.freshnessPolicy.expiresAtUtc,result.freshnessPolicy.expiresAtUtc);
  const state=await load(join(f.releaseDir,'release-state-preview.json'));
  assert.equal(state.previewSmokeEvidencePath,result.evidencePath);
  assert.equal(state.previewSmokeSha256,result.sha256);
});
test('promotion without approval never deploys',async t=>{const f=await previewedFixture(t);let calls=0;await assert.rejects(promoteWorkflow({runDir:f.options.runDir,authorizationPath:join(f.root,'missing.json')},{...f.deps,deployVersion:()=>calls++}));assert.equal(calls,0);});
test('production verification failure is preserved and creates no baseline or rollback',async t=>{const f=await promotedFixture(t),evidencePath=await writeMockSmoke(f.releaseDir,'production');let drafts=0;const wrong=productionEvidence(f);wrong.observed_version_id=rollback;await assert.rejects(confirmWorkflow({runDir:f.options.runDir,evidencePath},{verifyProduction:async()=>({evidence:wrong}),recordBaseline:()=>drafts++}),/production version/);assert.equal(drafts,0);});
test('post-promotion recovery preserves failed history and completes confirmation, baseline acceptance, and closeout',async t=>{
  const f=await promotedFixture(t),releaseDir=f.releaseDir,runDir=f.options.runDir;
  const failedStatePath=join(releaseDir,'release-state-post-promotion.json'),failedStateBytes=await readFile(failedStatePath),failedState=JSON.parse(failedStateBytes);
  failedState.stage='PROMOTED_VERIFICATION_INCOMPLETE';failedState.postPromotionTrafficVerified=false;await save(failedStatePath,failedState);
  const historicalPath=join(releaseDir,'post-promotion-verification.json'),historical=productionEvidence(f);historical.checks=historical.checks.filter(check=>check.name!=='rollback version identity');await save(historicalPath,historical);
  const preservedState=await readFile(failedStatePath),preservedHistory=await readFile(historicalPath),fresh=productionEvidence(f),uploadedId=failedState.versionId;
  const uploaded=await load(failedState.uploadedVersionVerificationPath);fresh.api_evidence.find(row=>row.endpoint.endsWith('/versions/'+uploadedId)).result.script_etag.value=uploaded.evidence.scriptEtag;
  let deployments=0;const recovered=await recoverPostPromotionWorkflow({runDir},{verifyProduction:async args=>{deployments++;assert.equal(args.versionId,uploadedId);assert.equal(args.rollbackVersion,version);return {exitCode:0,evidence:fresh};}});
  assert.equal(recovered.status,'POST_PROMOTION_VERIFIED');assert.equal(deployments,1);assert.equal(recovered.uploadPerformed,false);assert.equal(recovered.promotionPerformed,false);
  assert.equal((await readVerifiedPostPromotionState(releaseDir)).versionId,uploadedId);
  assert.deepEqual(await readFile(failedStatePath),preservedState);assert.deepEqual(await readFile(historicalPath),preservedHistory);
  const idempotent=await recoverPostPromotionWorkflow({runDir},{verifyProduction:()=>assert.fail('valid recovery is read back without another Cloudflare request')});assert.equal(idempotent.recoveredWithoutCloudflareRead,true);
  const productionSmoke=await writeMockSmoke(releaseDir,'production');
  const confirmed=await confirmWorkflow({runDir,evidencePath:productionSmoke},{verifyProduction:async()=>({exitCode:0,evidence:fresh}),fetchProduction:async url=>{const path=new URL(url).pathname;if(path==='/toronto-long-distance-movers/')return new Response('<!doctype html><html><head><title>Synthetic Toronto</title></head><body><h1>Synthetic Toronto</h1></body></html>',{status:200});const rel=path==='/'?'index.html':path.slice(1);return new Response(await readFile(join(runDir,'package/site-copy',rel)),{status:200});}});
  assert.equal(confirmed.status,'PRODUCTION_CONFIRMED_BASELINE_PENDING');
  const draftBaseline=await load(confirmed.baselineDraft.baseline.path),draftAcceptance=await load(confirmed.baselineDraft.acceptance.path),plan=await load(join(releaseDir,'release-plan.json'));
  const acceptOptions={draftDir:join(runDir,'new-baseline-draft'),selectionPath:f.options.selectionPath,expectedCurrentVersion:version,outputDir:join(f.root,'accepted-recovered-baseline'),baselineSha256:confirmed.baselineDraft.baseline.sha256,manifestSha256:plan.candidateManifestSha256,releasePlanPath:join(releaseDir,'release-plan.json'),releasePlanSha256:plan.releasePlanSha256,releaseStatePath:recovered.statePath,confirmationEvidencePath:productionSmoke,confirmationSha256:sha(await readFile(productionSmoke)),verificationEvidenceSha256:draftBaseline.production_evidence.verification.sha256,approver:'Edward Kita',approverRole:'business-owner',approvedAt:new Date().toISOString().slice(0,10),reviewBy:new Date(Date.now()+30*86400000).toISOString().slice(0,10)};
  acceptOptions.approvalPhrase=baselineApprovalPhrase({version:uploadedId,baselineSha256:acceptOptions.baselineSha256,limitations:draftAcceptance.accepted_limitations});
  assert.equal((await acceptProductionBaseline(acceptOptions,{verifyProduction:async({evidencePath})=>{await save(evidencePath,fresh);return {exitCode:0,evidence:fresh};}})).status,'ACCEPTED_AND_SELECTED');
  const closeout=await closeoutWorkflow({runDir},{verifyCloseout:async({evidencePath})=>{await save(evidencePath,fresh);return {exitCode:0,evidence:fresh};}});
  assert.equal(closeout.status,'FULLY_VERIFIED_AND_CLOSED');assert.equal(closeout.deploymentAuthorization,'NOT GRANTED');assert.equal(deployments,1);
});
for(const mismatch of ['deployment identity','traffic allocation','stale verifier evidence','missing rollback check'])test(`post-promotion recovery rejects ${mismatch} without changing historical state`,async t=>{
  const f=await promotedFixture(t),releaseDir=f.releaseDir,runDir=f.options.runDir;
  const failedStatePath=join(releaseDir,'release-state-post-promotion.json'),failedState=await load(failedStatePath);failedState.stage='PROMOTED_VERIFICATION_INCOMPLETE';failedState.postPromotionTrafficVerified=false;await save(failedStatePath,failedState);
  await assert.rejects(readVerifiedPostPromotionState(releaseDir),/metadata recovery is required/);
  const historicalPath=join(releaseDir,'post-promotion-verification.json'),historical=productionEvidence(f);historical.checks=historical.checks.filter(check=>check.name!=='rollback version identity');await save(historicalPath,historical);
  const originalState=await readFile(failedStatePath),evidence=productionEvidence(f);
  if(mismatch==='deployment identity')evidence.api_evidence[0].result.deployments.value[0].id.value='99999999-9999-4999-8999-999999999999';
  if(mismatch==='traffic allocation')evidence.observed_production_allocations[0].percentage.value=99;
  if(mismatch==='stale verifier evidence')evidence.verified_at_utc=new Date(Date.now()-10*60_000).toISOString();
  if(mismatch==='missing rollback check')evidence.checks=evidence.checks.filter(check=>check.name!=='rollback version identity');
  await assert.rejects(recoverPostPromotionWorkflow({runDir},{verifyProduction:async()=>({exitCode:0,evidence})}));
  assert.deepEqual(await readFile(failedStatePath),originalState);
  await assert.rejects(stat(join(releaseDir,'release-state-post-promotion-recovered.json')));
});
test('confirmed production creates only a new draft and leaves release closeout pending',async t=>{const f=await promotedFixture(t),evidencePath=await writeMockSmoke(f.releaseDir,'production'),selectionBefore=await readFile(f.options.selectionPath);const r=await confirmWorkflow({runDir:f.options.runDir,evidencePath},{verifyProduction:async()=>({exitCode:0,evidence:productionEvidence(f)}),fetchProduction:async url=>new Response(await readFile(join(f.options.runDir,'package/site-copy',new URL(url).pathname==='/'?'index.html':new URL(url).pathname.slice(1))),{status:200})});assert.equal(r.status,'PRODUCTION_CONFIRMED_BASELINE_PENDING');assert.equal(r.fullyVerifiedAndClosed,false);assert.equal(r.closeoutRequired,true);assert.equal(r.baselineAdopted,false);assert.equal((await load(r.baselineDraft.acceptance.path)).status,'DRAFT');assert.equal(r.baselineDraft.selectionCreated,false);assert.deepEqual(await readFile(f.options.selectionPath),selectionBefore);});
test('production confirmation cannot close until the accepted baseline matches current production',async t=>{const f=await promotedFixture(t),evidencePath=await writeMockSmoke(f.releaseDir,'production');await confirmWorkflow({runDir:f.options.runDir,evidencePath},{verifyProduction:async()=>({exitCode:0,evidence:productionEvidence(f)}),fetchProduction:async url=>new Response(await readFile(join(f.options.runDir,'package/site-copy',new URL(url).pathname==='/'?'index.html':new URL(url).pathname.slice(1))),{status:200})});const selectedBefore=await readFile(f.options.selectionPath);const closeout=await closeoutWorkflow({runDir:f.options.runDir},{verifyCloseout:async({evidencePath})=>{const e=productionEvidence(f);await save(evidencePath,e);return {exitCode:0,evidence:e};}});assert.equal(closeout.status,'BASELINE_RECONCILIATION_PENDING');assert.equal(closeout.fullyVerifiedAndClosed,false);assert.deepEqual(await readFile(f.options.selectionPath),selectedBefore);await assert.rejects(stat(join(f.options.runDir,'release-closeout.json')));});
test('limited-impact assessment stays bound to its predecessor through baseline selection advancement and guarded closeout',async t=>{
  const f=await promotedFixture(t,{limitedImpact:true,independentRoute:true}),evidencePath=await writeMockSmoke(f.releaseDir,'production');
  const confirmed=await confirmWorkflow({runDir:f.options.runDir,evidencePath},{verifyProduction:async()=>({exitCode:0,evidence:productionEvidence(f)}),fetchProduction:async url=>{const path=new URL(url).pathname,relative=path==='/'?'index.html':path.endsWith('/')?path.slice(1)+'index.html':path.slice(1);return new Response(await readFile(join(f.options.runDir,'package/site-copy',relative)),{status:200});}});
  assert.equal(confirmed.status,'PRODUCTION_CONFIRMED_BASELINE_PENDING');
  const draft=confirmed.baselineDraft,baseline=await load(draft.baseline.path),plan=await load(join(f.releaseDir,'release-plan.json'));
  const verificationSha=baseline.production_evidence.verification.sha256,manifestSha=plan.candidateManifestSha256;
  const draftDir=join(f.options.runDir,'new-baseline-draft');
  const acceptanceDraft=await load(draft.acceptance.path);
  const acceptanceOptions={draftDir,selectionPath:f.options.selectionPath,expectedCurrentVersion:version,outputDir:join(f.root,'accepted-release-baseline'),baselineSha256:draft.baseline.sha256,manifestSha256:manifestSha,
    releasePlanPath:join(f.releaseDir,'release-plan.json'),releasePlanSha256:plan.releasePlanSha256,releaseStatePath:join(f.releaseDir,'release-state-post-promotion.json'),confirmationEvidencePath:evidencePath,confirmationSha256:sha(await readFile(evidencePath)),verificationEvidenceSha256:verificationSha,
    approver:'Edward Kita',approverRole:'business-owner',approvedAt:new Date().toISOString().slice(0,10),reviewBy:new Date(Date.now()+30*86400000).toISOString().slice(0,10)};
  acceptanceOptions.approvalPhrase=baselineApprovalPhrase({version:uploaded,baselineSha256:acceptanceOptions.baselineSha256,limitations:acceptanceDraft.accepted_limitations});
  const accepted=await acceptProductionBaseline(acceptanceOptions,{verifyProduction:async({evidencePath:out})=>{const e=productionEvidence(f);await save(out,e);return {exitCode:0,evidence:e};}});
  assert.equal(accepted.status,'ACCEPTED_AND_SELECTED');
  const workflowPath=join(f.options.runDir,'workflow.json'),workflow=await load(workflowPath),impact=workflow.limitedBaselineImpact;
  assert.equal(impact.status,'PASS');assert.equal(impact.changes[0].classification,'UNRELATED_STATIC_ROUTE_WITH_BOUND_EVIDENCE');
  const altered={...workflow,limitedBaselineImpact:{...impact,status:'BLOCKED'}};await save(workflowPath,altered);
  await assert.rejects(closeoutWorkflow({runDir:f.options.runDir},{verifyCloseout:async()=>assert.fail('tampered impact must fail before production verification')}),/Workflow metadata does not match the hash-bound release plan/);
  await save(workflowPath,workflow);
  const closeout=await closeoutWorkflow({runDir:f.options.runDir},{verifyCloseout:async({evidencePath:out})=>{const e=productionEvidence(f);await save(out,e);return {exitCode:0,evidence:e};}});
  assert.equal(closeout.status,'FULLY_VERIFIED_AND_CLOSED');assert.equal(closeout.fullyVerifiedAndClosed,true);assert.equal(closeout.deploymentAuthorization,'NOT GRANTED');
});
test('administrative verification exception remains separate and grants no deployment authorization',async t=>{const f=await promotedFixture(t),evidencePath=await writeMockSmoke(f.releaseDir,'production');await confirmWorkflow({runDir:f.options.runDir,evidencePath},{verifyProduction:async()=>({exitCode:0,evidence:productionEvidence(f)}),fetchProduction:async url=>new Response(await readFile(join(f.options.runDir,'package/site-copy',new URL(url).pathname==='/'?'index.html':new URL(url).pathname.slice(1))),{status:200})});const state=await load(join(f.releaseDir,'release-state-post-promotion.json')),plan=await load(join(f.releaseDir,'release-plan.json')),exceptionPath=join(f.root,'exception.json');await save(exceptionPath,{schema:'pcm-release-closeout-exception/v1',worker:'newpurely',versionId:state.versionId,deploymentId:state.productionDeploymentIdAfterPromotion,manifestSha256:plan.candidateManifestSha256,unresolvedChecks:['central baseline reconciliation'],reason:'The approved historical release artifacts are unavailable.'});const selectionBefore=await readFile(f.options.selectionPath);const closeout=await closeoutWorkflow({runDir:f.options.runDir,exceptionEvidencePath:exceptionPath},{verifyCloseout:async({evidencePath})=>{const e=productionEvidence(f);await save(evidencePath,e);return {exitCode:0,evidence:e};},approveCloseoutException:async({challenge})=>({confirmation:challenge,approver:'Synthetic Business Owner'})});assert.equal(closeout.status,'ADMINISTRATIVELY_CLOSED_WITH_VERIFICATION_EXCEPTION');assert.equal(closeout.fullyVerifiedAndClosed,false);assert.equal(closeout.deploymentAuthorization,'NOT GRANTED');assert.deepEqual(await readFile(f.options.selectionPath),selectionBefore);});
test('Wrangler cache stays outside immutable candidate and staging packages',async t=>{const f=await uploadedFixture(t);assert((await stat(join(f.releaseDir,'wrangler-state/cache.json'))).isFile());await assert.rejects(stat(join(f.releaseDir,'upload-source/.wrangler')));await assert.rejects(stat(join(f.options.runDir,'package/.wrangler')));});
test('registered route owner is resolved and unknown page ownership stops safely',()=>{assert.equal(identifyOwner('site-copy/calgary-to-toronto-movers/index.html').owner,'rebuild-calgary-toronto-static-routes.mjs');assert.throws(()=>identifyOwner('site-copy/index.html'),/not registered/);assert.throws(()=>identifyOwner('site-copy/_redirects'),/separate reviewed change/);});
test('delivery-sensitive runtime changes require real delivery and submission evidence',()=>{const policy=smokePolicy([{path:'src/index.js'}],['callback','email']).checks;assert.deepEqual(policy,['browser','callback','email','http','submission']);});
test('delivery runtime preparation stops when callback/email integration tests are absent',async t=>{const f=await workflowFixture(t),r=await load(f.options.changesPath);const content='const callback = true; fetch("https://api.resend.com/emails");';await writeFile(r.changes[0].replacement,content);r.changes[0]={...r.changes[0],path:'site-copy/assets/new.js',before:null,after:`${Buffer.byteLength(content)}:${sha(content)}`};await save(f.options.changesPath,r);await assert.rejects(prepareWorkflow(f.options,f.deps),/Required local functionality test missing/);});
test('explicit promotion approval cannot bypass missing preview evidence',async t=>{const f=await uploadedFixture(t);let calls=0;await assert.rejects(promoteWorkflow({runDir:f.options.runDir,authorizationPath:await approval(f,'PROMOTE')},{...f.deps,deployVersion:()=>calls++}),/preview smoke evidence is missing/);assert.equal(calls,0);});
test('preview refresh invalidates an older promotion approval without uploading again',async t=>{const f=await previewedFixture(t),authorizationPath=await approval(f,'PROMOTE');const fresh=await writeMockSmoke(f.releaseDir);await previewWorkflow({runDir:f.options.runDir,evidencePath:fresh});let calls=0;await assert.rejects(promoteWorkflow({runDir:f.options.runDir,authorizationPath},{...f.deps,deployVersion:()=>calls++}),/does not match/);assert.equal(calls,0);assert.equal(f.uploadCount(),1);});
test('adding email verification invalidates a bundle that lacks its required submission check',async t=>{const f=await uploadedFixture(t),path=await writeMockSmoke(f.releaseDir),plan=await load(join(f.releaseDir,'release-plan.json')),state=await load(join(f.releaseDir,'release-state.json'));const required={...plan,workflow:undefined,smokeRequirements:{...plan.smokeRequirements,checks:[...plan.smokeRequirements.checks,'email']}};const doc=await load(path),artifactPath=join(f.root,'no-delivery.json'),a={kind:'email',versionId:uploaded,candidateManifestSha256:plan.candidateManifestSha256,origin:doc.origin,status:'PASS',tests:[{status:'PASS'}],endToEndDeliveryConfirmed:false};const template=await load(doc.checks.find(c=>c.name==='browser').artifact.path);Object.assign(a,{verifiedAtUtc:template.verifiedAtUtc,browserEnvironment:template.browserEnvironment,evidenceFiles:template.evidenceFiles});await save(artifactPath,a);doc.checks.push({name:'email',status:'PASS',artifact:{path:artifactPath,sha256:sha(await readFile(artifactPath))}});await save(path,doc);await assert.rejects(validateSmoke({evidencePath:path,plan:required,state,phase:'preview'}),/Required smoke test missing or failed: submission/);});
test('unexpected reported upload request blocks version use and promotion',async t=>{const f=await workflowFixture(t);await prepareWorkflow(f.options,f.deps);await assert.rejects(uploadWorkflow({runDir:f.options.runDir,authorizationPath:await approval(f,'UPLOAD')},{...f.deps,uploadVersion:async()=>({exitCode:0,stdout:'unused',assetGuard:{status:'PASS',requestedPaths:['/unapproved.html']}})}),/unexpected assets/);await assert.rejects(stat(join(f.releaseDir,'release-state.json')));});
test('Wrangler mutation inside staging is rejected instead of becoming a baseline',async t=>{const f=await workflowFixture(t);await prepareWorkflow(f.options,f.deps);await assert.rejects(uploadWorkflow({runDir:f.options.runDir,authorizationPath:await approval(f,'UPLOAD')},{...f.deps,uploadVersion:async args=>{await mkdir(join(args.stagingPath,'.wrangler'));await writeFile(join(args.stagingPath,'.wrangler','cache.json'),'{}');return {exitCode:0,stdout:'unused',assetGuard:{status:'PASS',requestedPaths:[]}};}}),/changed immutable package/);});
test('pinned Wrangler loader executes the checkpoint before transfer and isolates cache',async t=>{const f=await fixture(t),assetRoot=join(f.root,'assets');await mkdir(assetRoot);await writeFile(join(assetRoot,'a.txt'),'approved');const dist=join(f.root,'mock-wrangler.cjs'),counter=join(f.root,'transferred.txt'),cacheDir=join(f.root,'cache');const source=`const fs=require('node:fs');if(require.main===module){const manifest={'/a.txt':{hash:'a'}};const initializeAssetsResponse={buckets:[['a']]};${guard.MARKER}fs.mkdirSync(process.env.WRANGLER_CACHE_DIR);fs.writeFileSync(${JSON.stringify(counter)},'transferred');}`;await writeFile(dist,source);const guardPath=join(f.root,'guard.json'),reportPath=join(f.root,'guard-report.json');await save(guardPath,{wranglerDist:dist,wranglerSha256:sha(source),assetRoot,inventory:{'/a.txt':{bytes:8,sha256:sha('approved')}},allowedPaths:['/a.txt'],reportPath,cacheDir,logPath:join(cacheDir,'log')});const r=spawnSync(process.execPath,[resolve('tools/deployment-preflight/guarded-wrangler-assets.cjs'),guardPath,'versions','upload'],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.equal((await load(reportPath)).status,'PASS');assert.equal(await readFile(counter,'utf8'),'transferred');assert((await stat(cacheDir)).isDirectory());await assert.rejects(stat(join(assetRoot,'.wrangler')));});
test('public production bytes are independently checked before any new baseline draft',async t=>{const f=await promotedFixture(t),evidencePath=await writeMockSmoke(f.releaseDir,'production');let drafts=0;await assert.rejects(confirmWorkflow({runDir:f.options.runDir,evidencePath},{verifyProduction:async()=>({exitCode:0,evidence:productionEvidence(f)}),fetchProduction:async()=>new Response('different production bytes',{status:200}),recordBaseline:()=>drafts++}),/Production asset bytes differ/);assert.equal(drafts,0);});
test('deduplicated approved asset uses actual guarded requests instead of requiring a fake upload log',async t=>{
  const f=await promotedFixture(t,{cachedAsset:true}),evidencePath=await writeMockSmoke(f.releaseDir,'production');
  const result=await confirmWorkflow({runDir:f.options.runDir,evidencePath},{verifyProduction:async()=>({exitCode:0,evidence:productionEvidence(f)}),fetchProduction:async url=>new Response(await readFile(join(f.options.runDir,'package/site-copy',new URL(url).pathname==='/'?'index.html':new URL(url).pathname.slice(1))),{status:200})});
  assert.equal(result.baselineDraft.status,'DRAFT_NOT_ACCEPTED');
  const draft=await load(result.baselineDraft.baseline.path),linkage=await load(draft.production_evidence.retained_release.linkage.path);
  assert.deepEqual(linkage.uploaded_paths,[]);assert.match(linkage.source_asset_guard_sha256,/^[0-9a-f]{64}$/);
});
test('explicit preview browser evidence matrix uses synthetic artifacts only',async t=>{
  const f=await uploadedFixture(t),plan=await load(join(f.releaseDir,'release-plan.json')),state=await load(join(f.releaseDir,'release-state.json'));
  const cases=[
    ['missing version',doc=>{delete doc.versionId;}],
    ['Access login',doc=>{doc.probes[0].status=302;doc.probes[0].cloudflareAccessLogin=true;}],
    ['missing navigation',(_d,a)=>{a.tests=a.tests.filter(t=>t.name!=='navigation');}],
    ['failed navigation',(_d,a)=>{a.tests.find(t=>t.name==='navigation').navigationSucceeded=false;}],
    ['failed chatbot',(_d,a)=>{a.tests.find(t=>t.name==='chatbot-input').textInputAccepted=false;}],
    ['stale browser check',(_d,a)=>{a.tests[0].verifiedAtUtc='2000-01-01T00:00:00Z';}],
    ['mismatched version',(_d,a)=>{a.tests[0].versionId=version;}],
    ['mismatched URL',(_d,a)=>{a.tests[0].url='https://wrong.invalid/';}],
    ['missing environment',(_d,a)=>{delete a.tests[0].browserEnvironment;}],
    ['wrong title',(_d,a)=>{a.tests.find(t=>t.name==='page-title').actual='Wrong';}],
    ['wrong H1',(_d,a)=>{a.tests.find(t=>t.name==='page-h1').actual='Wrong';}],
    ['failed mobile layout',(_d,a)=>{a.tests.find(t=>t.name==='mobile-layout').blockingDefects=['covered submit control'];}],
    ['console errors',(_d,a)=>{a.tests.find(t=>t.name==='console-errors').materialErrors=['uncaught error'];}],
    ['missing evidence file',(_d,a)=>{a.tests[0].evidenceFiles=[];}],
  ];
  for(const [name,mutate] of cases)await t.test(name,async()=>{
    const path=await writeMockSmoke(f.releaseDir),doc=await load(path),ref=doc.checks.find(c=>c.name==='browser').artifact,a=await load(ref.path);
    mutate(doc,a);await save(ref.path,a);ref.sha256=sha(await readFile(ref.path));await save(path,doc);
    await assert.rejects(validateSmoke({evidencePath:path,plan,state,phase:'preview'}));
  });
  await t.test('complete named browser evidence is accepted',async()=>{
    const path=await writeMockSmoke(f.releaseDir);assert.equal((await validateSmoke({evidencePath:path,plan,state,phase:'preview'})).status,'PASS');
  });
  await t.test('submission changes require their own behavior test',async()=>{
    assert(smokePolicy([],['estimate']).checks.includes('submission'));
    const path=await writeMockSmoke(f.releaseDir),doc=await load(path);doc.checks=doc.checks.filter(check=>check.name!=='submission');await save(path,doc);
    const required={...plan,workflow:undefined,smokeRequirements:{...plan.smokeRequirements,checks:[...plan.smokeRequirements.checks,'submission']}};
    await assert.rejects(validateSmoke({evidencePath:path,plan:required,state,phase:'preview'}),/Required smoke test missing or failed: submission/);
  });
  await t.test('submission evidence rejects a mismatched route or GET payload',async()=>{
    const path=await writeMockSmoke(f.releaseDir),doc=await load(path),browser=await load(doc.checks.find(check=>check.name==='browser').artifact.path),required={...plan,workflow:undefined,smokeRequirements:{...plan.smokeRequirements,checks:[...plan.smokeRequirements.checks,'submission']}};
    const artifact={...browser,kind:'submission',requestSubmitted:true,expectedResponseObserved:true,tests:browser.tests.filter(test=>test.name==='estimate-form').map(test=>({...test,name:'estimate-get-handoff',method:'GET',expectedResponseObserved:true}))};
    const artifactPath=join(f.root,'candidate-get-submission.json');await save(artifactPath,artifact);doc.checks.push({name:'submission',status:'PASS',artifact:{path:artifactPath,sha256:sha(await readFile(artifactPath))}});
    const ref=doc.checks.find(check=>check.name==='submission');
    const submitted=new URL(artifact.tests[0].handoff.requestUrl);submitted.searchParams.set('from','Wrong origin');artifact.tests[0].handoff.requestUrl=submitted.href;artifact.tests[0].handoff.responseUrl=submitted.href;
    await save(ref.artifact.path,artifact);ref.artifact.sha256=sha(await readFile(ref.artifact.path));await save(path,doc);
    await assert.rejects(validateSmoke({evidencePath:path,plan:required,state,phase:'preview'}),/verification-policy binding changed/);
  });
  await t.test('delivery claim without a receipt file is rejected',async()=>{
    const path=await writeMockSmoke(f.releaseDir),doc=await load(path),browser=await load(doc.checks.find(c=>c.name==='browser').artifact.path);
    const a={...browser,kind:'email',endToEndDeliveryConfirmed:true,deliveryReference:'SYNTHETIC ONLY',deliveryConfirmedAtUtc:new Date().toISOString()};
    delete a.deliveryReceipts;const artifactPath=join(f.root,'synthetic-email-without-receipt.json');await save(artifactPath,a);doc.checks.push({name:'email',status:'PASS',artifact:{path:artifactPath,sha256:sha(await readFile(artifactPath))}});await save(path,doc);
    const required={...plan,workflow:undefined,smokeRequirements:{...plan.smokeRequirements,checks:[...plan.smokeRequirements.checks,'email']}};
    await assert.rejects(validateSmoke({evidencePath:path,plan:required,state,phase:'preview'}),/Required smoke test missing or failed: submission/);
  });
});

test('import rejects an explicitly declared redirect when the Worker diff also contains unapproved behavior',async t=>{
  const original='var REDIRECTS = new Map([\n  ["/old/", "/primary/"],\n]);\nexport default {};';
  const f=await workflowFixture(t,{workerSource:original}),candidateRoot=f.candidate,workerPath=join(candidateRoot,'worker','index.mjs');
  const workerAfter=Buffer.from('var REDIRECTS = new Map([\n  ["/new/", "/primary/"],\n  ["/old/", "/primary/"],\n]);\nfunction unrelated(){return true;}\nexport default {};');
  await writeFile(workerPath,workerAfter);
  const manifest=await scanCandidate(candidateRoot),manifestSha=sha(Buffer.from(JSON.stringify({schema:'pcm-release-candidate-manifest/v1',files:manifest.files},null,2)+'\n'));
  const old=f.baseline.file_hashes.find(x=>x.path==='worker/index.mjs');
  const changes=[{path:'worker/index.mjs',before:old.bytes+':'+old.sha256,after:workerAfter.length+':'+sha(workerAfter),reason:'Declared redirect test with unrelated Worker behavior'}];
  const changesPath=join(f.root,'unsafe-worker-changes.json'),allowPath=join(f.root,'unsafe-worker-approved.json'),runDir=join(f.root,'unsafe-worker-run');
  const testPath=resolve('tools/deployment-preflight/worker-redirect.test.mjs');
  await save(changesPath,{schema:'pcm-website-change-request/v1',changes,features:['redirect'],routes:['/primary/'],localTests:[{path:testPath,sha256:sha(await readFile(testPath)),covers:['redirect']}]});
  await save(allowPath,{schema:'pcm-approved-changes/v1',changes});
  await assert.rejects(importCandidateWorkflow({selectionPath:f.options.selectionPath,changesPath,approvedChangesPath:allowPath,candidatePackagePath:candidateRoot,candidateManifestSha256:manifestSha,runDir},f.deps),/declared Worker redirect must be bound to verified literal redirect entries and handler behavior/);
  await assert.rejects(stat(runDir),{code:'ENOENT'});
});

test('unified check validates retained upload provenance and rejects changed staging or receipts',async t=>{
  const f=await uploadedFixture(t);
  const {verifyUploadedProvenanceForCheck}=await import('./guarded-deployment-runner.mjs');
  const plan=await load(join(f.releaseDir,'release-plan.json')),baseState=await load(join(f.releaseDir,'release-state.json'));
  const verify=()=>verifyUploadedProvenanceForCheck({plan,baseState,releaseDir:f.releaseDir});
  assert.equal(await verify(),true);
  for(const path of [join(f.releaseDir,'wrangler-upload-output.json'),join(f.releaseDir,'asset-upload-verification.json'),
    join(f.releaseDir,'upload-authorization.json'),join(f.releaseDir,'upload-source','wrangler.toml')]){
    const bytes=await readFile(path);
    await writeFile(path,Buffer.concat([bytes,Buffer.from('\nchanged')]));
    await assert.rejects(verify());
    await writeFile(path,bytes);
  }
  const wrong={...baseState,productionVersionBeforeUpload:uploaded};
  await assert.rejects(()=>verifyUploadedProvenanceForCheck({plan,baseState:wrong,releaseDir:f.releaseDir}));
  assert.equal(f.uploadCount(),1);
});

test('unified check validates retained promotion provenance without consuming approval',async t=>{
  const f=await promotedFixture(t);
  const {verifyPromotionProvenanceForCheck,readGuardedUploadedState}=await import('./guarded-deployment-runner.mjs');
  const plan=await load(join(f.releaseDir,'release-plan.json')),postState=await load(join(f.releaseDir,'release-state-post-promotion.json'));
  const uploaded=await readGuardedUploadedState(f.releaseDir);
  const verify=()=>verifyPromotionProvenanceForCheck({plan,postState,uploaded,releaseDir:f.releaseDir});
  const authPath=join(f.releaseDir,'promotion-authorization.json'),auth=await readFile(authPath);
  assert.equal(await verify(),true);
  assert.deepEqual(await readFile(authPath),auth);
  for(const path of [authPath,join(f.releaseDir,'wrangler-promotion-output.json')]){
    const bytes=await readFile(path);await writeFile(path,'{}');
    await assert.rejects(verify());await writeFile(path,bytes);
  }
  await assert.rejects(()=>verifyPromotionProvenanceForCheck({plan,postState:{...postState,rollbackVersion:uploaded.baseState.versionId},uploaded,releaseDir:f.releaseDir}));
});

test('live check rejects altered executable dependencies before credential handoff',async t=>{
  const f=await fixture(t);
  const {validateCheckWrangler,validateCheckExecutableChain,PRODUCTION_VERIFIER,inspectUploadedVersionForCheck,runAuthenticatedWrangler}=await import('./guarded-deployment-runner.mjs');
  const verifierFiles=await Promise.all([PRODUCTION_VERIFIER,join(dirname(PRODUCTION_VERIFIER),'CloudflareProductionVerifier.psm1')].map(async path=>({path,sha256:sha(await readFile(path))})));
  const trust={verifierFiles},dist=join(f.root,'cli.js'),external=join(f.root,'unpinned.cjs'),sentinel=join(f.root,'executed');
  await writeFile(dist,'module.exports = 1;');
  const info={dist,sha256:sha(await readFile(dist))};
  assert.equal(await validateCheckWrangler(trust,info,{expectedDist:dist}),dist);
  await writeFile(dist,'module.exports = 2;');
  await assert.rejects(validateCheckWrangler(trust,info,{expectedDist:dist}),/fingerprint/);
  await assert.rejects(validateCheckExecutableChain({verifierFiles:verifierFiles.map(f=>({...f,sha256:'0'.repeat(64)}))}),/fingerprint/);
  let called=0;
  await assert.rejects(inspectUploadedVersionForCheck({plan:{productionVersion:version,wranglerIntegrity:info},versionId:uploaded,releaseDir:f.root},
    {executableTrust:trust,viewVersion:()=>{called++;}}));
  assert.equal(called,0);
  await writeFile(external,`require('node:fs').writeFileSync(${JSON.stringify(sentinel)},'bad');`);
  await writeFile(dist,`require(${JSON.stringify(external)});`);
  let payload;
  runAuthenticatedWrangler(dist,['versions','view',uploaded,'--name','newpurely','--json'],f.root,{
    accountId:'87d37152261b38bd2744258ef6120ec7',versionView:true,checkExecutableTrust:true,
    spawnWrapperSync:(_exe,_args,opts)=>{payload=JSON.parse(Buffer.from(opts.env.PCM_WRANGLER_PAYLOAD,'base64').toString());return {status:1};}
  });
  const result=spawnSync(process.execPath,['-e',payload.fixedViewGuard,'--',dist,'versions','view',uploaded,'--name','newpurely','--json'],{encoding:'utf8'});
  assert.notEqual(result.status,0);assert.match(result.stderr,/Unpinned module/);
  await assert.rejects(stat(sentinel),{code:'ENOENT'});
  await writeFile(dist,`const path=require('node:path'); if(require.main===module) console.log(path.basename(process.argv[1])+':'+process.argv[2]);`);
  const allowed=spawnSync(process.execPath,['-e',payload.fixedViewGuard,'--',dist,'versions','view',uploaded,'--name','newpurely','--json'],{encoding:'utf8'});
  assert.equal(allowed.status,0,allowed.stderr);assert.match(allowed.stdout,/cli\.js:versions/);
});

test('retained rollback verifies original approval, identity and full production evidence',async t=>{
  const f=await promotedFixture(t),{rollbackRelease,readVerifiedReleaseForCheck,verifyRollbackProvenanceForCheck,inspectRetainedUploadedForCheck}=await import('./guarded-deployment-runner.mjs');
  const auth=await approval(f,'ROLLBACK',{rollback_version:version,expected_active_version:uploaded,target_version:version,accepted_limitations:[]});
  markBaselineVerificationPass(f);
  const originalProduction=structuredClone(f.evidence),candidateProduction=productionEvidence(f);
  const withoutRollback=e=>({...structuredClone(e),verified_at_utc:new Date().toISOString(),result:'PASS',checks:e.checks.filter(c=>c.name!=='rollback version identity')});
  let calls=0;
  await rollbackRelease({releaseDir:f.releaseDir,authorizationPath:auth},{
    deployVersion:async()=>{calls++;return {exitCode:0,stdout:`Deployed newpurely version ${version} at 100%`};},
    verifyProduction:async({versionId,evidencePath})=>{
      const evidence=withoutRollback(versionId===uploaded?candidateProduction:originalProduction);
      await save(evidencePath,evidence);return {exitCode:0,evidence};
    }
  });
  assert.equal(calls,1);
  const {plan,selected:uploadedState}=await readVerifiedReleaseForCheck(f.releaseDir);
  const uploadedVersion=await inspectRetainedUploadedForCheck({plan,baseState:uploadedState.baseState,releaseDir:f.releaseDir,historical:true});
  const verify=()=>verifyRollbackProvenanceForCheck({plan,uploaded:uploadedState,releaseDir:f.releaseDir,settings:f.baseline.expected_settings,uploadedVersion});
  assert.equal(await verify(),true);
  for(const name of ['rollback-authorization.json','pre-rollback-verification.json','post-rollback-verification.json','wrangler-rollback-output.json']){
    const path=join(f.releaseDir,name),bytes=await readFile(path);
    try{await writeFile(path,'{}');await assert.rejects(verify(),undefined,name);}
    finally{await writeFile(path,bytes);}
  }
  const path=join(f.releaseDir,'rollback-authorization.json'),bytes=await readFile(path);
  const altered=JSON.parse(bytes);altered.release_plan_sha256='0'.repeat(64);
  await save(path,altered);
  const statePath=join(f.releaseDir,'release-state-post-rollback.json'),stateBytes=await readFile(statePath);
  try{
    const state=JSON.parse(stateBytes);state.rollbackAuthorizationSha256=sha(await readFile(path));await save(statePath,state);
    await assert.rejects(verify(),/authorization does not match/i);
  }finally{await writeFile(path,bytes);await writeFile(statePath,stateBytes);}
});
