import { protectOperation, markOperationEffect } from './operation-coordinator.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { link, lstat, mkdir, open, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readAcceptedSelection } from './owner-attested-baseline.mjs';

const HERE=dirname(fileURLToPath(import.meta.url));
export const APPROVED_REDIRECT_TEST_RECONCILIATION=Object.freeze({
  schema:'pcm-approved-workflow-evidence-reconciliation/v1',
  path:resolve(HERE,'worker-redirect.test.mjs'),
  originalSha256:'735a753dc7afc565a3bbcd019aa238e49e5f0fc75b96840be4a2cea79c575692',
  updatedSha256:'b16356e82b924986bb43eef6f76ece78f879243c6ba7d75133c206868e276c07',
  approvedCommit:'4e92ccb5e192ff51cc4de105d120e5b0b42e15fc',
});
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
const fail=message=>{throw new Error(message);};
const within=(path,root)=>{const rel=relative(resolve(root),resolve(path));return rel===''||(!rel.startsWith('..'+sep)&&rel!=='..'&&!isAbsolute(rel));};
const samePath=(a,b)=>process.platform==='win32'?resolve(a).toLowerCase()===resolve(b).toLowerCase():resolve(a)===resolve(b);
async function readJson(path,label){return JSON.parse((await readFile(path)).toString('utf8'),(key,value)=>value);}
function boundWorkflow(workflow){return {selection:workflow.selection,verificationFiles:workflow.verificationFiles,owners:workflow.owners,...(workflow.redirectChecks?.length?{redirectChecks:workflow.redirectChecks}:{}),...(workflow.limitedBaselineImpact?{limitedBaselineImpact:workflow.limitedBaselineImpact}:{}),...(workflow.manusRetirement?{releaseType:'manus-analytics-retirement',manusRetirement:workflow.manusRetirement}:{}),...(workflow.releaseType==='approved-hero-image-reference-repair'?{releaseType:workflow.releaseType,heroImageReferenceRepair:workflow.heroImageReferenceRepair}:{}),...(workflow.candidateLifecycle?{candidateLifecycle:workflow.candidateLifecycle}:{})};}
async function scanPackage(root){
  const files=[],folded=new Set();
  async function walk(dir,prefix=''){
    for(const entry of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name,'en'))){
      const path=prefix?`${prefix}/${entry.name}`:entry.name,full=join(dir,entry.name),stat=await lstat(full);
      if(stat.isSymbolicLink()||stat.isReparsePoint?.())fail(`candidate contains a link/reparse point: ${path}`);
      if(stat.isDirectory())await walk(full,path);
      else if(stat.isFile()){const lower=path.toLocaleLowerCase('en-US');if(folded.has(lower))fail(`case-ambiguous candidate path: ${path}`);folded.add(lower);const bytes=await readFile(full);files.push({path,bytes:bytes.length,sha256:hash(bytes)});}
      else fail(`candidate contains a special file: ${path}`);
    }
  }
  await walk(root);return files;
}
async function expectedRunEvidence(runDir,workflow,plan,{allowSelectedVersion=null}={}){
  if(workflow.schema!=='pcm-guarded-workflow/v1'||!Array.isArray(workflow.verificationFiles)||!Array.isArray(plan.workflow?.verificationFiles))fail('prepared workflow evidence is malformed');
  if(JSON.stringify(plan.workflow)!==JSON.stringify(boundWorkflow(workflow)))fail('workflow metadata does not match the hash-bound release plan');
  const planBytes=await readFile(join(runDir,'release','release-plan.json')),{releasePlanSha256,...unsigned}=plan;
  if(plan.schema!=='pcm-guarded-release-plan/v1'||hash(json(unsigned))!==releasePlanSha256)fail('release plan integrity validation failed');
  const workflowBytes=await readFile(join(runDir,'workflow.json')),selectionBytes=await readFile(workflow.selection?.path??'');
  if(hash(selectionBytes)!==workflow.selection.sha256){
    if(!allowSelectedVersion)fail('accepted baseline selection fingerprint changed');
    const selected=await readAcceptedSelection(workflow.selection.path);
    if(selected.workerVersion!==allowSelectedVersion)fail('accepted baseline selection fingerprint changed');
  }
  const manifestBytes=await readFile(plan.candidateManifestPath),manifest=JSON.parse(manifestBytes.toString('utf8'));
  const packageFiles=await scanPackage(plan.candidatePackage);
  const canonicalManifest=json({schema:'pcm-release-candidate-manifest/v1',files:packageFiles});
  if(hash(canonicalManifest)!==plan.candidateManifestSha256||hash(manifestBytes)!==plan.candidateManifestSha256||JSON.stringify(manifest.files)!==JSON.stringify(packageFiles))fail('candidate manifest or complete package inventory changed');
  const releaseDir=join(runDir,'release'),state=await readJson(join(releaseDir,'release-state.json'),'uploaded release state');
  if(state.schema!=='pcm-guarded-release-state/v1'||!['UPLOADED_INCOMPLETE_NOT_PROMOTED','UPLOADED_VERIFIED_NOT_PROMOTED'].includes(state.stage)||!state.versionId||state.candidateManifestSha256!==plan.candidateManifestSha256||state.releasePlanSha256!==releasePlanSha256||state.productionVersionBeforeUpload!==plan.productionVersion)fail('approved test reconciliation requires the exact inactive uploaded candidate');
  if(!state.uploadAuthorizationSha256||!state.uploadOutputSha256||!state.uploadedVersionVerificationPath)fail('original upload authorization, output, or verification is not retained and hash-bound');
  const original=workflow.verificationFiles.find(ref=>samePath(ref.path,APPROVED_REDIRECT_TEST_RECONCILIATION.path));
  if(!original||original.sha256!==APPROVED_REDIRECT_TEST_RECONCILIATION.originalSha256)fail('prepared workflow does not contain the approved original redirect-test fingerprint');
  const expectedRedirects=[{sourcePath:'/long-distance-movers-toronto',destinationPath:'/toronto-long-distance-movers/'},{sourcePath:'/long-distance-movers-toronto/',destinationPath:'/toronto-long-distance-movers/'}];
  if(JSON.stringify(workflow.redirectChecks)!==JSON.stringify(expectedRedirects))fail('prepared redirect checks do not match the approved Toronto routes');
  const requiredChanges=['site-copy/sitemap.xml','site-copy/vancouver-to-edmonton-movers/index.html','worker/index.mjs'];
  if(JSON.stringify([...plan.approvedChanges].map(c=>c.path).sort())!==JSON.stringify(requiredChanges))fail('prepared changes do not match the approved Toronto release scope');
  const releaseStateBytes=await readFile(join(runDir,'release','release-state.json')),uploadAuthorizationBytes=await readFile(join(runDir,'release','upload-authorization.json')),uploadOutputBytes=await readFile(join(runDir,'release','wrangler-upload-output.json')),historicalVerificationBytes=await readFile(state.uploadedVersionVerificationPath);
  if(hash(uploadAuthorizationBytes)!==state.uploadAuthorizationSha256||hash(uploadOutputBytes)!==state.uploadOutputSha256)fail('original upload authorization or upload output hash does not match retained release state');
  return {planBytes,workflowBytes,selectionBytes,manifestBytes,manifest,packageFiles,state,releasePlanSha256,original,releaseStateBytes,uploadAuthorizationBytes,uploadOutputBytes,historicalVerificationBytes};
}

async function verifyReconciliationRecord(runDir,workflow,plan,loaded=null,options={}){
  const evidence=loaded??await expectedRunEvidence(runDir,workflow,plan,options),refs=workflow.verificationFiles;
  let mismatchCount=0;
  for(const ref of refs){
    const current=hash(await readFile(ref.path));
    if(samePath(ref.path,APPROVED_REDIRECT_TEST_RECONCILIATION.path)){
      if(ref.sha256!==APPROVED_REDIRECT_TEST_RECONCILIATION.originalSha256||current!==APPROVED_REDIRECT_TEST_RECONCILIATION.updatedSha256)fail('redirect-test fingerprint differs from the exact approved reconciliation');
      mismatchCount++;continue;
    }
    if(current!==ref.sha256)fail(`Prepared workflow evidence changed: ${ref.path}`);
  }
  if(mismatchCount!==1)fail('prepared workflow must contain exactly one approved redirect-test fingerprint exception');
  const recordPath=join(runDir,'workflow-evidence-reconciliation.json'),recordBytes=await readFile(recordPath),record=JSON.parse(recordBytes.toString('utf8'));
  const expectedRecord={schema:APPROVED_REDIRECT_TEST_RECONCILIATION.schema,status:'PASS',approvedCommit:APPROVED_REDIRECT_TEST_RECONCILIATION.approvedCommit,
    testPath:APPROVED_REDIRECT_TEST_RECONCILIATION.path,originalTestSha256:APPROVED_REDIRECT_TEST_RECONCILIATION.originalSha256,updatedTestSha256:APPROVED_REDIRECT_TEST_RECONCILIATION.updatedSha256,
    candidateManifestSha256:plan.candidateManifestSha256,candidateFileCount:evidence.packageFiles.length,releasePlanSha256:evidence.releasePlanSha256,
    releasePlanFileSha256:hash(evidence.planBytes),workflowFileSha256:hash(evidence.workflowBytes),workflowFingerprintsSha256:hash(json(workflow.verificationFiles)),
    selectionSha256:workflow.selection.sha256,uploadedVersionId:evidence.state.versionId,releaseStateSha256:hash(evidence.releaseStateBytes),
    uploadAuthorizationSha256:evidence.state.uploadAuthorizationSha256,uploadOutputSha256:evidence.state.uploadOutputSha256,historicalVerificationSha256:hash(evidence.historicalVerificationBytes)};
  for(const [key,value] of Object.entries(expectedRecord))if(record[key]!==value)fail(`approved workflow evidence reconciliation is missing or mismatched: ${key}`);
  if(typeof record.verifiedAtUtc!=='string'||!Number.isFinite(Date.parse(record.verifiedAtUtc))||!isAbsolute(record.testResultPath??'')||!within(record.testResultPath,runDir)||!record.testResultSha256)fail('reconciliation test evidence reference is invalid');
  const testBytes=await readFile(record.testResultPath);
  if(hash(testBytes)!==record.testResultSha256)fail('reconciliation test result evidence hash changed');
  const test=JSON.parse(testBytes.toString('utf8'));
  if(test.schema!=='pcm-approved-redirect-test-run/v1'||test.status!=='PASS'||test.exitCode!==0||test.testPath!==APPROVED_REDIRECT_TEST_RECONCILIATION.path||test.testSha256!==APPROVED_REDIRECT_TEST_RECONCILIATION.updatedSha256||test.candidateManifestSha256!==plan.candidateManifestSha256||test.versionId!==evidence.state.versionId||test.testResultSummary?.fail!==0)fail('approved redirect-test result is incomplete or mismatched');
  return {path:recordPath,sha256:hash(recordBytes),record,testResultPath:record.testResultPath,testResultSha256:record.testResultSha256};
}

export async function validatePreparedWorkflowEvidence({runDir,workflow,plan,allowSelectedVersion=null}){
  const root=resolve(runDir),{releasePlanSha256,...unsigned}=plan,planBytes=await readFile(join(root,'release','release-plan.json'));
  if(hash(json(unsigned))!==releasePlanSha256||hash(planBytes)!==hash(json(plan)))fail('release plan integrity validation failed during workflow evidence validation');
  if(workflow.schema!=='pcm-guarded-workflow/v1'||JSON.stringify(plan.workflow)!==JSON.stringify(boundWorkflow(workflow)))fail('workflow metadata does not match the hash-bound release plan');
  const testMatches=workflow.verificationFiles?.filter(ref=>samePath(ref.path,APPROVED_REDIRECT_TEST_RECONCILIATION.path))??[];
  if(testMatches.length===0){for(const ref of workflow.verificationFiles??[])if(hash(await readFile(ref.path))!==ref.sha256)fail(`Prepared workflow evidence changed: ${ref.path}`);return {reconciled:false};}
  if(testMatches.length!==1)fail('prepared workflow must contain at most one worker redirect test fingerprint');
  const testRef=testMatches[0],currentHash=hash(await readFile(testRef.path));
  if(testRef.sha256===APPROVED_REDIRECT_TEST_RECONCILIATION.updatedSha256&&currentHash===testRef.sha256){
    for(const ref of workflow.verificationFiles)if(hash(await readFile(ref.path))!==ref.sha256)fail(`Prepared workflow evidence changed: ${ref.path}`);
    return {reconciled:false};
  }
  if(!samePath(testRef.path,APPROVED_REDIRECT_TEST_RECONCILIATION.path)||testRef.sha256!==APPROVED_REDIRECT_TEST_RECONCILIATION.originalSha256||currentHash!==APPROVED_REDIRECT_TEST_RECONCILIATION.updatedSha256)fail(`Prepared workflow evidence changed: ${testRef.path}`);
  const loaded=await expectedRunEvidence(root,workflow,plan,{allowSelectedVersion});
  return {...await verifyReconciliationRecord(root,workflow,plan,loaded,{allowSelectedVersion}),reconciled:true};
}

async function reconcileApprovedRedirectTestUnprotected({runDir,dependencies={}}){
  const root=resolve(runDir);if(!isAbsolute(runDir??''))fail('run directory must be an explicit absolute path');
  const lockPath=join(root,'workflow-evidence-reconciliation.lock');let locked=false;
  try{
    const lock=await open(lockPath,'wx');locked=true;await lock.writeFile(json({schema:'pcm-workflow-evidence-reconciliation-lock/v1',startedAtUtc:new Date().toISOString()}));await lock.sync();await lock.close();
    const workflow=await readJson(join(root,'workflow.json'),'prepared workflow'),plan=await readJson(join(root,'release','release-plan.json'),'release plan'),loaded=await expectedRunEvidence(root,workflow,plan);
    const testPath=loaded.original.path,currentTestBytes=await readFile(testPath),currentTestSha256=hash(currentTestBytes);
    if(loaded.original.sha256!==APPROVED_REDIRECT_TEST_RECONCILIATION.originalSha256||currentTestSha256!==APPROVED_REDIRECT_TEST_RECONCILIATION.updatedSha256)fail('only the approved original-to-updated worker redirect test fingerprint can be reconciled');
    const recordPath=join(root,'workflow-evidence-reconciliation.json');
    if(await lstat(recordPath).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;}))return await verifyReconciliationRecord(root,workflow,plan,loaded);
    for(const ref of workflow.verificationFiles){if(samePath(ref.path,testPath))continue;if(hash(await readFile(ref.path))!==ref.sha256)fail(`Prepared workflow evidence changed: ${ref.path}`);}
    const id=randomUUID(),testResultPath=join(root,`workflow-evidence-reconciliation-test-${id}.json`),testEnv={...process.env,NODE_TEST_CONTEXT:undefined,
      PCM_QA_SITE_ROOT:join(plan.candidatePackage,'site-copy'),PCM_QA_PACKAGE_ROOT:plan.candidatePackage,
      PCM_QA_CHANGED_PATHS:JSON.stringify(plan.approvedChanges.map(c=>c.path)),PCM_QA_REDIRECT_CHECKS:JSON.stringify(workflow.redirectChecks)};
    delete testEnv.NODE_TEST_CONTEXT;
    const run=dependencies.runTest??((args,env)=>spawnSync(process.execPath,args,{cwd:resolve(HERE,'../..'),encoding:'utf8',timeout:120000,windowsHide:true,maxBuffer:8*1024*1024,env}));
    const testRun=run(['--test',testPath],testEnv);
    const summary={tests:Number(/(?:#|ℹ)\s*tests\s+(\d+)/.exec(testRun.stdout??'')?.[1]??0),pass:Number(/(?:#|ℹ)\s*pass\s+(\d+)/.exec(testRun.stdout??'')?.[1]??0),fail:Number(/(?:#|ℹ)\s*fail\s+(\d+)/.exec(testRun.stdout??'')?.[1]??0),skipped:Number(/(?:#|ℹ)\s*skipped\s+(\d+)/.exec(testRun.stdout??'')?.[1]??0)};
    const testResult={schema:'pcm-approved-redirect-test-run/v1',status:testRun.status===0&&!testRun.error&&summary.tests>0&&summary.fail===0&&summary.skipped===0?'PASS':'BLOCKED',exitCode:testRun.status??null,error:testRun.error?.message??null,testPath,testSha256:currentTestSha256,candidatePackage:plan.candidatePackage,candidateManifestSha256:plan.candidateManifestSha256,versionId:loaded.state.versionId,redirectChecks:workflow.redirectChecks,testResultSummary:summary,stdout:testRun.stdout??'',stderr:testRun.stderr??'',completedAtUtc:new Date().toISOString()};
    if(testResult.status!=='PASS')fail(`Updated redirect test did not pass against the retained candidate: ${testRun.stderr||testRun.stdout||testRun.error?.message||'no test output'}`);
    const testBytes=json(testResult);await writeFile(testResultPath,testBytes,{flag:'wx'});
    if(hash(await readFile(testPath))!==currentTestSha256||hash(await readFile(join(root,'workflow.json')))!==hash(loaded.workflowBytes)||hash(await readFile(join(root,'release','release-plan.json')))!==hash(loaded.planBytes)||hash(await readFile(workflow.selection.path))!==hash(loaded.selectionBytes))fail('prepared evidence changed while the approved redirect test ran');
    const candidateNow=await scanPackage(plan.candidatePackage);if(hash(json({schema:'pcm-release-candidate-manifest/v1',files:candidateNow}))!==plan.candidateManifestSha256)fail('retained candidate changed while the approved redirect test ran');
    const result={schema:APPROVED_REDIRECT_TEST_RECONCILIATION.schema,status:'PASS',approvedCommit:APPROVED_REDIRECT_TEST_RECONCILIATION.approvedCommit,testPath,
      originalTestSha256:APPROVED_REDIRECT_TEST_RECONCILIATION.originalSha256,updatedTestSha256:APPROVED_REDIRECT_TEST_RECONCILIATION.updatedSha256,
      candidateManifestSha256:plan.candidateManifestSha256,candidateFileCount:candidateNow.length,releasePlanSha256:plan.releasePlanSha256,releasePlanFileSha256:hash(loaded.planBytes),workflowFileSha256:hash(loaded.workflowBytes),workflowFingerprintsSha256:hash(json(workflow.verificationFiles)),selectionSha256:hash(loaded.selectionBytes),uploadedVersionId:loaded.state.versionId,releaseStateSha256:hash(loaded.releaseStateBytes),uploadAuthorizationSha256:loaded.state.uploadAuthorizationSha256,uploadOutputSha256:loaded.state.uploadOutputSha256,historicalVerificationSha256:hash(loaded.historicalVerificationBytes),
      testResultPath,testResultSha256:hash(testBytes),verifiedAtUtc:new Date().toISOString()};
    const temp=`${recordPath}.${id}.tmp`,handle=await open(temp,'wx');try{await handle.writeFile(json(result));await handle.sync();}finally{await handle.close();}
    await markOperationEffect();
    try{await link(temp,recordPath);await unlink(temp);}catch(error){await unlink(temp).catch(()=>{});throw error;}
    return await verifyReconciliationRecord(root,workflow,plan,loaded);
  }finally{if(locked)await unlink(lockPath).catch(()=>{});}
}

// Authoritative entry points share the environment-wide operation boundary.
export async function reconcileApprovedRedirectTest(options, dependencies = {}) {
  return protectOperation({ kind: 'EVIDENCE_RECONCILE', releaseDir: join(options.runDir, 'release'), identity: {} }, () => reconcileApprovedRedirectTestUnprotected(options, dependencies));
}
