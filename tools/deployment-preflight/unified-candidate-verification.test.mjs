import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STAGE_CHECKS, EXIT_CODES, selectStage, aggregate, makeCheck, buildReport, renderVerificationReport,
  evaluateChecks, EvidenceSession, digest, errorOutcome } from './unified-candidate-verification.mjs';

const checks=(stage,outcome='PASS')=>STAGE_CHECKS[stage].map(id=>makeCheck(id,outcome));
test('stage selection is explicit and rejects uncertain transitions',()=>{
  assert.equal(selectStage('PREPARED_FOR_REVIEW','BEFORE_UPLOAD'),'BEFORE_UPLOAD');
  assert.equal(selectStage('PREVIEW_VERIFIED_NOT_PROMOTED','BEFORE_PROMOTION'),'BEFORE_PROMOTION');
  for(const state of ['UPLOAD_STARTED','PROMOTION_STARTED','unknown','BLOCKED_OPERATION_INCOMPLETE'])
    assert.throws(()=>selectStage(state));
  assert.throws(()=>selectStage('PREPARED_FOR_REVIEW','BEFORE_PROMOTION'));
  for(const [stage,ids] of Object.entries(STAGE_CHECKS)){
    assert.equal(new Set(ids).size,ids.length,stage);
    for(const id of ['candidate-identity','package-integrity','baseline-integrity','ownership-authority','tooling-integrity','source-integrity','local-tests'])
      assert.ok(ids.includes(id),stage+' '+id);
  }
});
test('result precedence and exit codes fail closed',()=>{
  const c=(outcome,mandatory=true,justification=null)=>makeCheck('x',outcome,{mandatory,justification});
  assert.equal(aggregate([c('FAIL'),c('STALE')],{limitations:['accepted']}),'FAIL');
  assert.equal(aggregate([c('STALE'),c('UNAVAILABLE')]),'STALE');
  assert.equal(aggregate([c('UNAVAILABLE')],{limitations:['accepted']}),'INCOMPLETE');
  assert.equal(aggregate([c('INAPPLICABLE',true,'stage policy')]),'BLOCKED');
  assert.equal(aggregate([c('INAPPLICABLE')]),'BLOCKED');
  const limitation='historical-asset-inventory-owner-attested';
  const policy=makeCheck('historical-asset-inventory','INAPPLICABLE',{mandatory:false,justification:limitation});
  assert.equal(aggregate([policy],{stage:'CLOSED',limitations:[limitation]}),'PASS_WITH_ACCEPTED_LIMITATIONS');
  assert.equal(aggregate([policy],{stage:'UNSUPPORTED',limitations:[limitation]}),'BLOCKED');
  assert.equal(aggregate([{...policy,id:'rollback-availability'}],{stage:'CLOSED',limitations:[limitation]}),'BLOCKED');
  assert.equal(aggregate([{...policy,justification:'arbitrary'}],{stage:'CLOSED',limitations:[limitation]}),'BLOCKED');
  assert.equal(aggregate([policy,c('FAIL')],{stage:'CLOSED',limitations:[limitation]}),'FAIL');
  assert.equal(aggregate([c('FAIL')],{blocked:true}),'BLOCKED');
  assert.equal(aggregate([c('PASS')],{limitations:['accepted']}),'PASS_WITH_ACCEPTED_LIMITATIONS');
  assert.deepEqual(EXIT_CODES,{PASS:0,PASS_WITH_ACCEPTED_LIMITATIONS:0,FAIL:1,BLOCKED:2,INCOMPLETE:3,STALE:4});
  assert.equal(errorOutcome(Error('Evidence is stale')),'STALE');
  assert.equal(errorOutcome(Object.assign(Error(),{code:'ENOENT'})),'UNAVAILABLE');
});
test('reports require complete unique mandatory checks and never authorize',()=>{
  const good=checks('BEFORE_PROMOTION');
  const r=buildReport({candidateId:'candidate',preparationId:'preparation',stage:'BEFORE_PROMOTION',checks:good});
  assert.equal(r.result,'PASS');assert.equal(r.authorization,'NOT_EVALUATED');
  assert.equal(r.technicalEligibility,'READY_FOR_SEPARATE_PROMOTION_REVIEW');
  assert.match(renderVerificationReport(r),/Result: PASS/);
  assert.match(renderVerificationReport(r),/Authorization: NOT_EVALUATED/);
  assert.match(renderVerificationReport(r),/Verification does not grant authorization/);
  assert.match(r.authorizationNotice,/does not grant authorization/);
  assert.equal(buildReport({stage:'BEFORE_PROMOTION',checks:good,currentEligibilityAllowed:false,historicalValidity:'VALID'}).technicalEligibility,'NOT_ELIGIBLE');
  assert.equal(JSON.parse(JSON.stringify(r)).exitCode,0);
  for(const bad of [good.slice(1),[...good,good[0]], [...good,makeCheck('unexpected','PASS')]])
    assert.equal(buildReport({stage:'BEFORE_PROMOTION',checks:bad}).result,'BLOCKED');
  assert.equal(buildReport({stage:'BEFORE_PROMOTION',checks:good.map(c=>c.id==='live-uploaded-version'?{...c,outcome:'UNAVAILABLE'}:c)}).technicalEligibility,'NOT_ELIGIBLE');
});
test('validators run only for the selected stage and exceptions remain failures',async()=>{
  let calls=0;
  const v=Object.fromEntries(STAGE_CHECKS.BEFORE_PROMOTION.map(id=>[id,async()=>{calls++;return {outcome:'PASS'};}]));
  v['package-integrity']=async()=>{throw Error('Evidence is stale');};
  const result=await evaluateChecks('PREPARED',v);
  assert.equal(calls,STAGE_CHECKS.PREPARED.length-1);
  assert.equal(result.find(c=>c.id==='package-integrity').outcome,'STALE');
  assert.equal((await evaluateChecks('PREPARED',{}))[0].outcome,'UNAVAILABLE');
});
test('evidence is reused only within one invocation and changes invalidate it',async t=>{
  const root=await mkdtemp(join(tmpdir(),'pcm-check-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'tree');await mkdir(dir);const path=join(dir,'a');await writeFile(path,'original');
  const session=new EvidenceSession([root]);await session.tree(dir);
  const first=await session.read(path,'example',new Date().toISOString());
  await writeFile(path,'changed');
  assert.equal((await session.read(path)).toString(),'original');
  assert.equal(session.references()[0].sha256,digest(first));
  await assert.rejects(session.stable(),/changed/);
  const next=new EvidenceSession([root]);assert.equal((await next.read(path)).toString(),'changed');
  await assert.rejects(next.read(join(root,'..','outside')),/outside approved roots/);
  await next.tree(dir);await writeFile(join(dir,'b'),'new');
  await assert.rejects(next.stable(),/changed/);
});
