import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, rename } from 'node:fs/promises';
import { tmpdir, hostname } from 'node:os';
import {createHash} from 'node:crypto';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {fixture as baselineFixture} from './test-fixture.mjs';
import {readAccountBinding} from './account-binding.mjs';
import {baselineApprovalPhraseForDraft} from './accept-production-baseline.mjs';
import { createOperationCoordinator } from './operation-coordinator.mjs';

const fixture=fileURLToPath(new URL('./operation-coordinator.fixture.mjs',import.meta.url));
const account='11111111111111111111111111111111';
async function setup(t) {
  const root=await mkdtemp(join(tmpdir(),'pcm-operation-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await writeFile(join(root,'current-selection.json'),'{"fixture":true}\n');
  const dirs=[];
  for(let i=0;i<2;i++) {
    const d=join(root,'runs','candidate-'+i,'release');await mkdir(d,{recursive:true});
    await writeFile(join(d,'release-plan.json'),JSON.stringify({worker:'newpurely',account:{id:account},
      candidateManifestSha256:String(i+1).repeat(64),releasePlanSha256:String(i+3).repeat(64)}));
    dirs.push(d);
  }
  return {root,dirs,c:createOperationCoordinator({root,getAccount:async()=>({id:account})})};
}
function worker(root,dir,mode) {
  const child=spawn(process.execPath,[fixture,'--worker',root,dir,mode],{windowsHide:true});
  let out='',err='';child.stdout.on('data',b=>out+=b);child.stderr.on('data',b=>err+=b);
  const acquired=new Promise((ok,no)=>{
    child.stdout.on('data',()=>{if(out.includes('ACQUIRED'))ok();});
    child.on('exit',code=>{if(!out.includes('ACQUIRED'))no(Error('worker exited '+code+': '+err));});
  });
  const done=new Promise((ok,no)=>{child.on('error',no);child.on('exit',code=>ok({code,out,err}));});
  return {acquired,done};
}
test('independent candidates and entrypoints contend on one account and Worker',async t=>{
  const f=await setup(t),w=worker(f.root,f.dirs[0],'2500');await w.acquired;
  await assert.rejects(f.c.run({kind:'CONFIRM',releaseDir:f.dirs[1]},async()=>assert.fail('entered')),/locked/);
  assert.equal((await w.done).code,0);
  const result=await f.c.run({kind:'CONFIRM',releaseDir:f.dirs[1]},async()=>{await f.c.mark();return 'ok';});
  assert.equal(result,'ok');assert.equal((await f.c.inspect()).unresolved.length,0);
});
test('interruption and missing lock retain the independent unresolved journal',async t=>{
  const f=await setup(t),w=worker(f.root,f.dirs[0],'crash');await w.acquired;
  assert.equal((await w.done).code,42);
  const s=await f.c.inspect();assert.equal(s.unresolved.length,1);assert.ok(s.lock.nonce);
  // Simulate external lock loss only inside this disposable fixture.
  await rm(join(s.scope,'active.lock'),{recursive:true});
  await assert.rejects(f.c.run({kind:'CONFIRM',releaseDir:f.dirs[1]},async()=>assert.fail('entered')),/unresolved/);
});
test('no-effect outcomes release without claiming a mutation',async t=>{
  const f=await setup(t);
  const result=await f.c.run({kind:'CONFIRM',releaseDir:f.dirs[0]},async()=>({status:'ALREADY_CONFIRMED'}));
  assert.equal(result.status,'ALREADY_CONFIRMED');
  assert.equal((await f.c.inspect()).unresolved.length,0);
});

test('unmarked validation rejection releases, marked failure remains blocked',async t=>{
  const f=await setup(t);
  await assert.rejects(f.c.run({kind:'CONFIRM',releaseDir:f.dirs[0]},async()=>{throw Error('invalid');}),/invalid/);
  assert.equal((await f.c.inspect()).unresolved.length,0);
  await assert.rejects(f.c.run({kind:'CONFIRM',releaseDir:f.dirs[0]},async()=>{await f.c.mark();throw Error('lost response');}),/lost response/);
  assert.equal((await f.c.inspect()).unresolved.length,1);
});
test('alternate roots, direct selection writes and forged nesting fail closed',async t=>{
  const f=await setup(t);
  await assert.rejects(f.c.run({kind:'CONFIRM',releaseDir:resolve(f.root,'..')},async()=>{}),/inside/);
  await assert.rejects(f.c.run({kind:'SELECTION_REPLACE',selectionPath:join(f.root,'current-selection.json')},async()=>{}),/parent/);
  await assert.rejects(f.c.run({kind:'CONFIRM',releaseDir:f.dirs[0]},async()=>{
    return f.c.run({kind:'SELECTION_REPLACE',selectionPath:join(f.root,'current-selection.json'),owner:{nonce:'forged'}},async()=>{});
  }),/nested/);
  assert.equal((await f.c.inspect()).unresolved.length,0);
});
test('lost upload response retains the consumed approval and blocks competing candidates',async t=>{
  const f=await setup(t),auth=join(f.root,'upload-approval.json');await writeFile(auth,'exact approval bytes');
  let remoteCalls=0;
  await assert.rejects(f.c.run({kind:'UPLOAD',releaseDir:f.dirs[0],authorizationPath:auth},async()=>{
    await f.c.mark();remoteCalls++;throw Error('response lost after simulated remote success');
  }),/response lost/);
  const state=await f.c.inspect();assert.equal(state.unresolved.length,1);assert.ok(state.lock);
  await assert.rejects(f.c.run({kind:'UPLOAD',releaseDir:f.dirs[1],authorizationPath:auth},async()=>{remoteCalls++;}),/locked/);
  assert.equal(remoteCalls,1);
  const ledger=await readdir(join(state.scope,'authorizations'));assert.equal(ledger.length,1);
});

test('interrupted outcome publication preserves the lock and blocks later work',async t=>{
  const f=await setup(t);
  await assert.rejects(f.c.run({kind:'CONFIRM',releaseDir:f.dirs[0]},async()=>{
    await f.c.mark();const state=await f.c.inspect();
    await writeFile(join(state.scope,'operations',state.lock.operationId,'event-0001.json'),'interrupted publication fixture',{flag:'wx'});
    return {status:'CONFIRMED'};
  }),/EEXIST|exist/i);
  const state=await f.c.inspect();assert.equal(state.unresolved.length,1);assert.ok(state.lock);
  await assert.rejects(f.c.run({kind:'CONFIRM',releaseDir:f.dirs[1]},async()=>assert.fail('entered')),/locked/);
});

test('authorization is consumed once and cannot be replayed',async t=>{
  const f=await setup(t),auth=join(f.root,'upload-approval.json');await writeFile(auth,'exact approval bytes');
  const run=()=>f.c.run({kind:'UPLOAD',releaseDir:f.dirs[0],authorizationPath:auth},async()=>{await f.c.mark();return {stage:'UPLOADED_VERIFIED_NOT_PROMOTED'};});
  await run();await assert.rejects(run(),/EEXIST|exist/i);
  assert.equal((await f.c.inspect()).unresolved.length,0);
});
test('lock replacement is never silently released',async t=>{
  const f=await setup(t);
  await assert.rejects(f.c.run({kind:'CONFIRM',releaseDir:f.dirs[0]},async()=>{
    await f.c.mark();const s=await f.c.inspect();
    await writeFile(join(s.scope,'active.lock','owner.json'),JSON.stringify({...s.lock,nonce:'replaced'}));
    return {status:'CONFIRMED'};
  }),/ownership changed/);
  const s=await f.c.inspect();assert.equal(s.lock.nonce,'replaced');
});

test('explicit pre-intent recovery preserves evidence and permits a later operation',async t=>{
  const f=await setup(t),w=worker(f.root,f.dirs[0],'preintent');await w.acquired;
  assert.equal((await w.done).code,43);
  const state=await f.c.inspect(),info=await f.c.recoveryInfo(state.lock.operationId);
  assert.equal(info.intentSha256,null);
  const result=await f.c.recover({operationId:state.lock.operationId,expectedCheckpointSha256:info.checkpointSha256,approver:'Fixture owner'});
  assert.equal(result.status,'RECONCILED_WITHOUT_REMOTE_MUTATION');
  assert.ok(await readFile(result.recordPath));
  assert.equal((await f.c.inspect()).lock,null);
  await f.c.run({kind:'CONFIRM',releaseDir:f.dirs[1]},async()=>{await f.c.mark();return {status:'CONFIRMED'};});
});
test('recovery gate retirement preserves the original lock and rejects live owners',async t=>{
  const f=await setup(t),w=worker(f.root,f.dirs[0],'preintent');await w.acquired;await w.done;
  const state=await f.c.inspect(),gate=join(state.scope,'recovery.lock');
  await mkdir(gate);
  const owner={operationId:state.lock.operationId,nonce:'a'.repeat(64),process:state.lock.process};
  const data=Buffer.from(JSON.stringify(owner));await writeFile(join(gate,'owner.json'),data);
  await assert.rejects(f.c.run({kind:'CONFIRM',releaseDir:f.dirs[1]},async()=>assert.fail('entered')),/recovery is active|locked/);
  const hash=(await import('node:crypto')).createHash('sha256').update(data).digest('hex');
  await assert.rejects(f.c.retireRecoveryGate('b'.repeat(64),'Fixture owner'),/identity changed/);
  assert.equal((await f.c.retireRecoveryGate(hash,'Fixture owner')).status,'RECOVERY_GATE_RETIRED');
  assert.equal((await f.c.inspect()).lock.operationId,state.lock.operationId);
  const live={host:hostname(),pid:process.pid,startedAt:process.platform==='win32'?
    (await import('node:child_process')).spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      '[Console]::Write((Get-Process -Id '+process.pid+').StartTime.ToUniversalTime().Ticks)'],{encoding:'utf8'}).stdout.trim():'unknown'};
  if(process.platform==='win32')assert.throws(()=>f.c.requireDead(live),/still running/);
  assert.throws(()=>f.c.requireDead({...live,host:'different-host'}),/cannot be established/);
});
test('full candidate identity must match the retained release',async t=>{
  const f=await setup(t);
  await writeFile(join(f.root,'runs','candidate-0','candidate-identity.json'),JSON.stringify({candidateId:'cand-'+'a'.repeat(64)}));
  await assert.rejects(f.c.run({kind:'CONFIRM',releaseDir:f.dirs[0],expectedCandidateId:'cand-'+'b'.repeat(64)},async()=>assert.fail('entered')),/candidate identity differs/);
  assert.equal((await f.c.inspect()).lock,null);
});
test('candidate adapters reject prefixes and missing evidence before execution',async()=>{
  const {runCandidateLifecycleCli}=await import('./deployment-workflow.mjs');
  await assert.rejects(runCandidateLifecycleCli(['upload-approved','--candidate-id','cand-abcd']),/full candidate/);
  await assert.rejects(runCandidateLifecycleCli(['preview-candidate','--candidate-id','cand-'+'a'.repeat(64)]),/evidence/);
  await assert.rejects(runCandidateLifecycleCli(['accept-candidate-baseline','--candidate-id','cand-'+'a'.repeat(64)]),/review-by/);
});

test('a detached nested operation keeps the parent boundary until it finishes',async t=>{
  const f=await setup(t);let enter,finish;
  const entered=new Promise(r=>enter=r),gate=new Promise(r=>finish=r);let child;
  const parent=f.c.run({kind:'BASELINE_ACCEPT',releaseDir:f.dirs[0]},async()=>{
    await f.c.mark();
    child=f.c.run({kind:'SELECTION_REPLACE',selectionPath:join(f.root,'current-selection.json')},async()=>{
      enter();await gate;await f.c.mark();return 'child-finished';
    });
    await entered;return {status:'ACCEPTED'};
  });
  await entered;
  await assert.rejects(f.c.run({kind:'CONFIRM',releaseDir:f.dirs[1]},async()=>{}),/locked/);
  finish();await parent;assert.equal(await child,'child-finished');
  assert.equal((await f.c.inspect()).unresolved.length,0);
});
test('nested failure keeps a marked parent blocked even when its promise is ignored',async t=>{
  const f=await setup(t);
  await assert.rejects(f.c.run({kind:'BASELINE_ACCEPT',releaseDir:f.dirs[0]},async()=>{
    await f.c.mark();
    void f.c.run({kind:'SELECTION_REPLACE',selectionPath:join(f.root,'current-selection.json')},async()=>{throw Error('child interrupted');});
    return {status:'ACCEPTED'};
  }),/child interrupted/);
  assert.equal((await f.c.inspect()).unresolved.length,1);
});
test('repeated effect marking rechecks replaced lock ownership',async t=>{
  const f=await setup(t);
  await assert.rejects(f.c.run({kind:'CONFIRM',releaseDir:f.dirs[0]},async()=>{
    await f.c.mark();const state=await f.c.inspect();
    await writeFile(join(state.scope,'active.lock','owner.json'),JSON.stringify({...state.lock,nonce:'changed'}));
    await f.c.mark();assert.fail('effect after ownership loss');
  }),/ownership changed/);
  assert.equal((await f.c.inspect()).unresolved.length,1);
});
test('a no-effect result cannot override a recorded effect',async t=>{
  const f=await setup(t);
  await assert.rejects(f.c.run({kind:'CONFIRM',releaseDir:f.dirs[0]},async()=>{await f.c.mark();throw Error('lost');}),/lost/);
  const state=await f.c.inspect(),dir=join(state.scope,'operations',state.lock.operationId);
  const hash=createHash('sha256').update(await readFile(join(dir,'intent.json'))).digest('hex');
  await writeFile(join(dir,'result.json'),JSON.stringify({schema:'pcm-operation-result/v1',operationId:state.lock.operationId,intentSha256:hash,status:'NO_EFFECT'}));
  await rename(join(state.scope,'active.lock'),join(state.scope,'preserved-test-lock'));
  await assert.rejects(f.c.run({kind:'CONFIRM',releaseDir:f.dirs[1]},async()=>assert.fail('entered')),/inconsistent/);
});

test('abandoned selection recovery is serialized and does not repeat selection', {skip:!process.env.PCM_PHASE8_FIXTURE_ROOT},async t=>{
  const f=await baselineFixture(t,true),selectionPath=join(f.root,'current-selection.json'),recoveryDir=join(f.root,'selection-recovery');
  const selection=Buffer.from(JSON.stringify({schema:'pcm-baseline-selection/v1',
    baseline:f.baselineRef,acceptance:f.acceptanceRef}));
  await writeFile(selectionPath,selection);await mkdir(recoveryDir);
  const hash=b=>createHash('sha256').update(b).digest('hex');
  const journal={schema:'pcm-baseline-selection-operation/v1',status:'PREPARED',operation:'NO_DEPLOY_PRODUCTION_RECOVERY',
    recoveryId:'fixture-selection-recovery',selectionPath,previousSelection:{path:join(recoveryDir,'previous-selection.json'),sha256:hash(selection)},
    nextSelection:{sha256:'0'.repeat(64)},previousVersion:f.version};
  const journalPath=join(recoveryDir,'selection-operation.json');
  await writeFile(join(recoveryDir,'previous-selection.json'),selection);
  await writeFile(journalPath,JSON.stringify(journal));
  const moduleUrl=new URL('./operation-coordinator.mjs',import.meta.url).href;
  const code='import {protectOperation,markOperationEffect} from '+JSON.stringify(moduleUrl)+';'+
    'await protectOperation('+JSON.stringify({kind:'BASELINE_RECOVER',selectionPath,identityEvidencePath:journalPath,identity:{recoveryDir}})+
    ',async()=>{await markOperationEffect();process.exit(42);});';
  const child=spawn(process.execPath,['--import',pathToFileURL(fixture).href,'--input-type=module','-e',code],{windowsHide:true,env:process.env});
  let error='';child.stderr.on('data',b=>error+=b);
  const exit=await new Promise((ok,no)=>{child.on('error',no);child.on('exit',ok);});
  assert.equal(exit,42,error);
  const {withFixtureCoordinatorForTest:invoke}=await import('./operation-coordinator.mjs');
  const state=await invoke(selectionPath,'inspect'),operationId=state.lock.operationId;
  const info=await invoke(selectionPath,'recoveryInfo',[operationId]);
  const request={operationId,expectedCheckpointSha256:info.checkpointSha256,approver:'Synthetic owner'};
  const results=await Promise.allSettled([invoke(selectionPath,'recover',[request]),invoke(selectionPath,'recover',[request])]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(JSON.parse(await readFile(journalPath)).status,'ABORTED_BEFORE_SELECTION');
  assert.deepEqual(await readFile(selectionPath),selection);
  assert.equal((await invoke(selectionPath,'inspect')).unresolved.length,0);
});

for(const alreadyClosed of [false,true]) test('interrupted baseline finalization '+(alreadyClosed?'after closeout':'after selection')+' resumes without adopting twice',
  {skip:!process.env.PCM_PHASE8_FIXTURE_ROOT},async t=>{
  const root=await mkdtemp(join(tmpdir(),'pcm-operation-test-finalize-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const releaseDir=join(root,'runs','candidate','release'),runDir=join(root,'runs','candidate'),outputDir=join(root,'accepted','candidate');
  await mkdir(releaseDir,{recursive:true});await mkdir(outputDir,{recursive:true});
  const hash=b=>createHash('sha256').update(b).digest('hex'), account=await readAccountBinding();
  const version='44444444-4444-4444-8444-444444444444',previous='11111111-1111-4111-8111-111111111111',deployment='55555555-5555-4555-8555-555555555555';
  const manifest='a'.repeat(64),baseline={worker:{active_version:version},production_evidence:{retained_release:{manifest:{sha256:manifest}}}};
  const baselineBytes=Buffer.from(JSON.stringify(baseline)),baselineHash=hash(baselineBytes),baselinePath=join(outputDir,'baseline.json'),acceptancePath=join(outputDir,'acceptance.json');
  const selectionPath=join(root,'current-selection.json'),prior=Buffer.from(JSON.stringify({workerVersion:previous})),
    selected=Buffer.from(JSON.stringify({workerVersion:version,baselinePath,acceptancePath}));
  const priorBaseline=join(root,'prior-baseline.json');await writeFile(priorBaseline,JSON.stringify({expected_settings:{}}));
  await writeFile(baselinePath,baselineBytes);await writeFile(acceptancePath,'synthetic acceptance');
  await writeFile(selectionPath,prior);
  await writeFile(join(releaseDir,'release-plan.json'),JSON.stringify({worker:'newpurely',account:{id:account.id},candidateManifestSha256:manifest,
    releasePlanSha256:'b'.repeat(64),baselinePath:priorBaseline}));
  const identity={baselineSha256:baselineHash,outputDir,manifestSha256:manifest,approver:'Edward Kita',
    approvalSha256:hash(Buffer.from(baselineApprovalPhraseForDraft({version,baselineSha256:baselineHash,baseline})))};
  const journal={schema:'pcm-baseline-selection-operation/v1',status:'PREPARED',operation:'NO_DEPLOY_PRODUCTION_RECOVERY',recoveryId:'fixture-finalize',
    selectionPath,previousSelection:{path:join(outputDir,'previous-selection.json'),sha256:hash(prior)},nextSelection:{sha256:hash(selected)},
    previousVersion:previous,nextVersion:version,nextBaselinePath:baselinePath,nextAcceptancePath:acceptancePath};
  await writeFile(join(outputDir,'previous-selection.json'),prior);
  const close={status:'FULLY_VERIFIED_AND_CLOSED',versionId:version,baselineSha256:baselineHash,candidateManifestSha256:manifest,deploymentId:deployment};
  const moduleUrl=new URL('./operation-coordinator.mjs',import.meta.url).href;
  const code='import {protectOperation,markOperationEffect} from '+JSON.stringify(moduleUrl)+';import {writeFile} from "node:fs/promises";'+
    'await protectOperation('+JSON.stringify({kind:'BASELINE_FINALIZE',releaseDir,selectionPath,identity})+',async()=>{await markOperationEffect();'+
    'await writeFile('+JSON.stringify(join(outputDir,'selection-operation.json'))+','+JSON.stringify(JSON.stringify(journal))+');'+
    'await writeFile('+JSON.stringify(selectionPath)+','+JSON.stringify(selected.toString())+');'+
    (alreadyClosed?'await writeFile('+JSON.stringify(join(runDir,'release-closeout.json'))+','+JSON.stringify(JSON.stringify(close))+');':'')+'process.exit(42);});';
  const child=spawn(process.execPath,['--import',pathToFileURL(fixture).href,'--input-type=module','-e',code],{windowsHide:true,env:process.env});
  let error='';child.stderr.on('data',b=>error+=b);assert.equal(await new Promise((ok,no)=>{child.on('error',no);child.on('exit',ok);}),42,error);
  const verifier=fileURLToPath(new URL('../deployment-verifier/Verify-Cloudflare-Production.ps1',import.meta.url));
  const modulePath=fileURLToPath(new URL('../deployment-verifier/CloudflareProductionVerifier.psm1',import.meta.url));
  const files=await Promise.all([verifier,modulePath].map(async p=>({path:'tools/deployment-verifier/'+p.split(/[\\/]/).at(-1),sha256:hash(await readFile(p))})));
  let verifications=0,closes=0;
  const deps={verifyTrackedCheckout:async()=>({files}),
    readAcceptedSelection:async()=>JSON.parse(await readFile(selectionPath)),
    readPostPromotionState:async()=>({state:{versionId:version,productionVersionBeforeUpload:previous,productionDeploymentIdAfterPromotion:deployment}}),
    runner:{PRODUCTION_VERIFIER:verifier,productionVerifyForCheck:async({evidencePath})=>{
      verifications++;const prefix='https://api.cloudflare.com/client/v4/accounts/'+account.id+'/workers/scripts/newpurely/';
      const evidence={worker:'newpurely',result:'PASS',observed_version_id:version,verified_at_utc:new Date().toISOString(),
        observed_production_allocations:[{version_id:{value:version},percentage:{value:100}}],
        api_evidence:[{endpoint:prefix+'versions/'+version,http_status:200,success:true,result:{id:{value:version}}},
          {endpoint:prefix+'deployments',http_status:200,success:true,result:{deployments:{value:[{id:{value:deployment}}]}}}]};
      await writeFile(evidencePath,JSON.stringify(evidence));return {exitCode:0,evidence};
    }},
    workflow:{closeoutWorkflow:async()=>{closes++;await writeFile(join(runDir,'release-closeout.json'),JSON.stringify(close));return close;}}
  };
  const {withFixtureCoordinatorForTest:invoke}=await import('./operation-coordinator.mjs');
  const state=await invoke(releaseDir,'inspect',[],deps),operationId=state.lock.operationId;
  const info=await invoke(releaseDir,'recoveryInfo',[operationId]);
  const result=await invoke(releaseDir,'recover',[{operationId,expectedCheckpointSha256:info.checkpointSha256,approver:'Synthetic owner'}]);
  assert.equal(result.remoteMutationPerformed,false);assert.equal(verifications,1);assert.equal(closes,alreadyClosed?0:1);
  assert.deepEqual(await readFile(selectionPath),selected);
  assert.equal(JSON.parse(await readFile(join(outputDir,'selection-operation.json'))).status,'COMPLETED_AFTER_RESTART');
  assert.equal((await invoke(releaseDir,'inspect')).unresolved.length,0);
});
