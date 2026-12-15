import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, writeFile, readdir, unlink, rmdir } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { fixture, sha, version } from './test-fixture.mjs';
import { runUnifiedPreflight } from './unified-preflight.mjs';
import { writeMockSmoke } from './smoke-fixture.mjs';

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const save = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n');
function git(root, ...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', env, windowsHide: true, timeout: 60000 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

for (const mode of ['static', 'route', 'no-change', 'lifecycle', 'rollback']) test(
  mode === 'route' ? 'managed route binds a clean shared Git worktree' : 'managed ' + mode + ' preparation, reuse and read-only resume',
  async t => {
  const independentRoute = mode === 'route';
  const f = await fixture(t, true, { independentRoute }), repo = join(f.root, 'repo'), deploymentRoot = join(f.root, 'deployment');
  await mkdir(repo);
  await cp(join(sourceRoot, 'tools'), join(repo, 'tools'), {
    recursive: true, filter: path => !/[\\/]node_modules(?:[\\/]|$)/i.test(path),
  });
  const deps = join(repo, 'tools', 'deployment-preflight', 'node_modules');
  await mkdir(deps, { recursive: true });
  for (const name of ['parse5', 'entities'])
    await cp(join(sourceRoot, 'tools', 'deployment-preflight', 'node_modules', name), join(deps, name), { recursive: true });
  git(repo, 'init', '-b', 'main');
  git(repo, 'add', '.');
  git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixture');
  await mkdir(join(deploymentRoot, 'runs'), { recursive: true });
  await mkdir(join(deploymentRoot, 'requests'));
  // Resolve historical fallback in the synthetic baseline, as in workflow fixtures.
  const baseline = JSON.parse(await readFile(f.baselineRef.path, 'utf8'));
  baseline.worker.historical_fallback_version = '77777777-7777-4777-8777-777777777777';
  const baselineBytes = Buffer.from(JSON.stringify(baseline));
  const control = join(f.root, 'control'); await mkdir(control);
  const baselinePath = join(control, 'baseline.json'), acceptancePath = join(control, 'acceptance.json');
  await writeFile(baselinePath, baselineBytes);
  const acceptance = JSON.parse(await readFile(f.acceptanceRef.path, 'utf8'));
  acceptance.baseline_sha256 = sha(baselineBytes);
  const acceptanceBytes = Buffer.from(JSON.stringify(acceptance));
  await writeFile(acceptancePath, acceptanceBytes);
  await save(join(deploymentRoot, 'current-selection.json'), {
    schema: 'pcm-baseline-selection/v1',
    baseline: { path: baselinePath, sha256: sha(baselineBytes) },
    acceptance: { path: acceptancePath, sha256: sha(acceptanceBytes) },
  });
  const replacement = join(f.root, 'replacement.txt'), bytes = Buffer.from(mode === 'no-change' ? 'export default {};' : independentRoute ? f.independentRouteAfter : 'synthetic asset');
  await writeFile(replacement, bytes);
  const changesPath = join(deploymentRoot, 'requests', 'request.json');
  const path = mode === 'no-change' ? 'worker/index.mjs' : independentRoute ? 'site-copy/edmonton-to-montreal-movers/index.html' : 'site-copy/assets/phase6-fixture.txt';
  const old = f.files.find(file => file.path === path);
  const testPath = join(repo, 'tools', 'edmonton-to-montreal-route.test.mjs');
  const testBlob = spawnSync('git', ['-C', repo, 'show', 'HEAD:tools/edmonton-to-montreal-route.test.mjs'], { windowsHide: true });
  assert.equal(testBlob.status, 0);
  await save(changesPath, { schema: 'pcm-website-change-request/v1', changes: [{
    path, before: old ? old.bytes + ':' + old.sha256 : null, after: bytes.length + ':' + sha(bytes),
    replacement, reason: 'Synthetic isolated asset',
  }], ...(independentRoute ? { localTests: [{ path: testPath, sha256: sha(testBlob.stdout), covers: ['estimate','chatbot','submission','callback','email'] }] } : {}) });
  const workflow = await import(pathToFileURL(join(repo, 'tools', 'deployment-preflight', 'deployment-workflow.mjs')).href);
  const dependencies = {
    deploymentRoot, preflightDependencies: f.dependencies,
    wranglerIntegrity: { dist: 'synthetic', sha256: 'a'.repeat(64), wrapper: 'synthetic', wrapperSha256: 'b'.repeat(64) },
    runLocalTests: () => ({ status: 0, stdout: 'Synthetic PASS', stderr: '' }),
    runPreflight: async input => ({ report: await runUnifiedPreflight({
      baselineMode: 'owner-attested', baselinePath: input.baselinePath, acceptancePath: input.acceptancePath,
      packagePath: input.packagePath, workerName: 'newpurely', allowlistPath: input.allowlistPath,
      reportPath: input.reportPath + '.synthetic.json',
    }, f.dependencies) }),
  };
  const results = await Promise.allSettled([
    workflow.prepareManagedCandidate({ changesPath }, dependencies),
    workflow.prepareManagedCandidate({ changesPath }, dependencies),
  ]);
  const prepared = results.filter(r => r.status === 'fulfilled' && r.value.status === 'PREPARED');
  assert.equal(prepared.length, 1, JSON.stringify(results.map(r => r.status === 'rejected' ? r.reason.message : r.value.status)));
  const first = prepared[0].value;
  const reused = await workflow.prepareManagedCandidate({ changesPath }, dependencies);
  assert.equal(reused.status, 'EXISTING_CANDIDATE');
  assert.equal(reused.candidateId, first.candidateId);
  const before = await readdir(first.runDir);
  if(mode==='static'||mode==='no-change'){
    let liveCalls=0;
    const check=options=>workflow.runUnifiedCandidateCheck(['--candidate-id',first.candidateId,'--format','json',...options],
      {deploymentRoot,inspectOperationControl:async()=>({lockPresent:false,lock:null,unresolved:[],recoveryLocked:false}),fixtureRoots:[f.root],collectLive:async()=>{liveCalls++;return null;}});
    for(const state of [
      {lockPresent:true,unresolved:[],recoveryLocked:false},
      {lockPresent:false,unresolved:['other-candidate-operation'],recoveryLocked:false},
      {lockPresent:false,unresolved:[],recoveryLocked:true},
    ]) {
      let liveCalls=0;
      const blocked=await workflow.runUnifiedCandidateCheck(['--candidate-id',first.candidateId,'--live','true'],{
        deploymentRoot,fixtureRoots:[f.root],inspectOperationControl:async()=>state,
        collectLive:async()=>{liveCalls++;throw Error('must remain offline while blocked');}
      });
      assert.equal(blocked.report.result,'BLOCKED');
      assert.equal(blocked.report.technicalEligibility,'NOT_ELIGIBLE');
      assert.equal(blocked.report.contextualChecks[0].id,'environment-operation-control');
      assert.equal(liveCalls,0);
    }
    const inconsistent=await workflow.runUnifiedCandidateCheck(['--candidate-id',first.candidateId],{
      deploymentRoot,fixtureRoots:[f.root],inspectOperationControl:async()=>{throw Error('inconsistent journal');}
    });
    assert.equal(inconsistent.report.result,'BLOCKED');
    const offline=await check([]);
    assert.equal(offline.report.result,'PASS_WITH_ACCEPTED_LIMITATIONS',JSON.stringify(offline.report));
    assert.equal(offline.report.authorization,'NOT_EVALUATED');
    assert.equal(liveCalls,0);
    assert.deepEqual(await readdir(first.runDir),before);
    const invalid=await check(['--action','promote']);
    assert.equal(invalid.report.result,'BLOCKED');
    if(mode==='static'){
      const live=await check(['--live','true']);
      assert.equal(liveCalls,1);
      assert.equal(live.report.stage,'BEFORE_UPLOAD');
      assert.equal(live.report.result,'INCOMPLETE',JSON.stringify(live.report));
      assert.equal(live.report.technicalEligibility,'NOT_ELIGIBLE');
      await mkdir(join(deploymentRoot,'evidence'));
      f.evidence.checks=f.evidence.checks.map(c=>({...c,status:'PASS'}));
      f.evidence.checks.push({name:'rollback version identity',status:'PASS'});
      f.evidence.api_evidence[1].result.compatibility_flags={presence:'present',type:'array',value:[]};
      let getCalls=0;
      const liveVerified=await workflow.runUnifiedCandidateCheck(['--candidate-id',first.candidateId,'--live','true','--format','json'],{
        deploymentRoot,inspectOperationControl:async()=>({lockPresent:false,lock:null,unresolved:[],recoveryLocked:false}),fixtureRoots:[f.root],
        runUnifiedPreflight:async options=>{getCalls++;return runUnifiedPreflight(options,f.dependencies);}
      });
      assert.equal(getCalls,1);
      assert.equal(liveVerified.report.result,'PASS_WITH_ACCEPTED_LIMITATIONS',JSON.stringify(liveVerified.report));
      assert.equal(liveVerified.report.technicalEligibility,'READY_FOR_SEPARATE_UPLOAD_REVIEW');
      assert.equal(liveVerified.report.authorization,'NOT_EVALUATED');
      const {createOperationCoordinator}=await import('./operation-coordinator.mjs');
      const plan=JSON.parse(await readFile(join(first.runDir,'release','release-plan.json'),'utf8'));
      const controlRoot=join(f.root,'pcm-operation-test-control'),other=join(controlRoot,'runs','a','release');
      await mkdir(other,{recursive:true});
      await writeFile(join(controlRoot,'current-selection.json'),'{}');
      await writeFile(join(other,'release-plan.json'),JSON.stringify(plan));
      const auth=join(controlRoot,'approval.json');await writeFile(auth,'synthetic');
      const control=createOperationCoordinator({root:controlRoot,getAccount:async()=>({id:plan.account.id})});
      await assert.rejects(control.run({kind:'UPLOAD',releaseDir:other,authorizationPath:auth},async()=>{
        await control.mark();throw Error('synthetic lost upload response');
      }),/lost upload/);
      for(const live of ['false','true']) {
        const blocked=await workflow.runUnifiedCandidateCheck(['--candidate-id',first.candidateId,'--live',live],{
          deploymentRoot,fixtureRoots:[f.root],inspectOperationControl:()=>control.inspect(),
          collectLive:async()=>{throw Error('blocked check must not collect live evidence');}
        });
        assert.equal(blocked.report.result,'BLOCKED');
        assert.equal(blocked.report.technicalEligibility,'NOT_ELIGIBLE');
      }
      await assert.rejects(control.run({kind:'CONFIRM',releaseDir:other},async()=>assert.fail('entered')),/locked/);
    }
  }
  const list = await workflow.listManagedCandidates(dependencies);
  assert.equal(list.length, 1);
  assert.equal(list[0].status, mode === 'no-change' ? 'NO_CHANGES' : 'PREPARED_FOR_REVIEW');
  const report = await workflow.reportManagedCandidate({ deploymentRoot, candidateId: first.candidateId }, dependencies);
  assert.equal(report.authorization, 'NOT GRANTED');
  assert.equal(Boolean(report.sourceWorktree), independentRoute);
  if (independentRoute) assert.equal(git(report.sourceWorktree.path, 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'HEAD'));
  assert.deepEqual(report.changes.map(c => c.path), [path]);
  await workflow.reportManagedCandidate({ deploymentRoot, candidateId: first.candidateId }, dependencies);
  assert.deepEqual(await readdir(first.runDir), before);
  if (mode === 'no-change') {
    await assert.rejects(workflow.reportManagedCandidate({ deploymentRoot, candidateId: first.candidateId, refreshVerification: true }, dependencies), /unavailable/);
  } else {
    const refreshed = await workflow.reportManagedCandidate({ deploymentRoot, candidateId: first.candidateId, refreshVerification: true }, dependencies);
    assert.equal(refreshed.authorization, 'NOT GRANTED');
    assert.ok((await readdir(first.runDir)).some(name => name.startsWith('verify-')));
  }
  const manifestPath = join(first.runDir, 'candidate-manifest.json'), manifest = await readFile(manifestPath);
  await writeFile(manifestPath, 'tampered');
  await assert.rejects(workflow.reportManagedCandidate({ deploymentRoot, candidateId: first.candidateId }, dependencies), /manifest/);
  await writeFile(manifestPath, manifest);
  const workflowPath = join(first.runDir, 'workflow.json'), originalWorkflow = await readFile(workflowPath);
  const alteredWorkflow = JSON.parse(originalWorkflow);
  alteredWorkflow.changes[0].reason = 'Unapproved scope';
  await save(workflowPath, alteredWorkflow);
  await assert.rejects(workflow.reportManagedCandidate({ deploymentRoot, candidateId: first.candidateId }, dependencies), /scope/);
  await writeFile(workflowPath, originalWorkflow);
  if (mode !== 'no-change') {
    const marker = join(first.runDir, 'release', 'upload-authorization.json');
    await writeFile(marker, '{}');
    assert.equal((await workflow.listManagedCandidates(dependencies))[0].status, 'BLOCKED_OPERATION_INCOMPLETE');
    await assert.rejects(workflow.prepareManagedCandidate({ changesPath }, dependencies), /incomplete|inconsistent/);
    await assert.rejects(workflow.reportManagedCandidate({ deploymentRoot, candidateId: first.candidateId, refreshVerification: true }, dependencies), /incomplete|inconsistent/);
    await unlink(marker);
  }

  if(mode==='static'){
    const summaryPath=join(first.runDir,'summary.json'),original=await readFile(summaryPath),summary=JSON.parse(original);
    for(const changed of [
      {...summary,verification:'PASS'},
      {...summary,knownLimitations:[]},
      {...summary,releasePlanSha256:'0'.repeat(64)}
    ]){
      await save(summaryPath,changed);
      assert.equal((await workflow.listManagedCandidates(dependencies))[0].status,'BLOCKED_INVALID_OR_STALE');
      await assert.rejects(workflow.reportManagedCandidate({deploymentRoot,candidateId:first.candidateId},dependencies));
      await assert.rejects(workflow.reportManagedCandidate({deploymentRoot,candidateId:first.candidateId,refreshVerification:true},dependencies));
    }
    await writeFile(summaryPath,original);
    const releaseDir=join(first.runDir,'release'),plan=JSON.parse(await readFile(join(releaseDir,'release-plan.json'),'utf8'));
    const state={schema:'pcm-guarded-release-state/v1',stage:'UPLOADED_VERIFIED_NOT_PROMOTED',
      versionId:'33333333-3333-4333-8333-333333333333',previewUrl:'https://33333333-newpurely.synthetic.workers.dev',
      candidateManifestSha256:plan.candidateManifestSha256,releasePlanSha256:plan.releasePlanSha256,compatibilityFlagsStatus:'PASS'};
    const basePath=join(releaseDir,'release-state.json');await save(basePath,state);
    const smokePath=await writeMockSmoke(releaseDir),smokeBytes=await readFile(smokePath);
    const baseHash=sha(await readFile(basePath));
    const preview={...state,previewBaseReleaseStateSha256:baseHash,previewSmokeEvidencePath:smokePath,previewSmokeSha256:sha(smokeBytes)};
    await save(join(releaseDir,'release-state-preview.json'),preview);
    const {readGuardedUploadedState}=await import('./guarded-deployment-runner.mjs');
    const check=async()=>workflow.validateManagedPreviewEvidence({releaseDir,plan,workflow:JSON.parse(await readFile(join(first.runDir,'workflow.json'),'utf8')),uploaded:await readGuardedUploadedState(releaseDir)});
    assert.equal((await check()).status,'PASS');
    assert.equal((await workflow.listManagedCandidates(dependencies))[0].status,'PREVIEW_VERIFIED_NOT_PROMOTED');
    for(const doc of [
      {...JSON.parse(smokeBytes),schema:'invalid'},
      {...JSON.parse(smokeBytes),versionId:'44444444-4444-4444-8444-444444444444'},
      {...JSON.parse(smokeBytes),verifiedAtUtc:'2000-01-01T00:00:00.000Z'},
      {...JSON.parse(smokeBytes),checks:[{name:'browser',status:'FAIL'}]}
    ]){
      await save(smokePath,doc);await save(join(releaseDir,'release-state-preview.json'),{...preview,previewSmokeSha256:sha(await readFile(smokePath))});
      await assert.rejects(check());
      assert.equal((await workflow.listManagedCandidates(dependencies))[0].status,'BLOCKED_INVALID_OR_STALE');
    }
    await writeFile(smokePath,smokeBytes);
    await save(join(releaseDir,'release-state-preview.json'),{...preview,previewSmokeSha256:'0'.repeat(64)});await assert.rejects(check());
    await save(join(releaseDir,'release-state-preview.json'),{...preview,previewSmokeEvidencePath:join(releaseDir,'missing.json')});await assert.rejects(check());
    await save(join(releaseDir,'release-state-preview.json'),{...preview,previewBaseReleaseStateSha256:'0'.repeat(64)});await assert.rejects(check());
    // Remove only the synthetic state created above before the independent
    // interruption and historical-selection checks below.
    await unlink(join(releaseDir,'release-state-preview.json'));await unlink(basePath);
  }
  assert.equal(git(repo, 'status', '--porcelain'), '');
  if(mode==='lifecycle'||mode==='rollback'||mode==='route'){
    // All external operations are replaced with synthetic evidence and mocks.
    const {verifyUploadedVersion,validateRetainedProductionForCheck,inspectRetainedUploadedForCheck}=await import('./guarded-deployment-runner.mjs');
    const {acceptProductionBaseline,baselineApprovalPhrase}=await import('./accept-production-baseline.mjs');
    const releaseDir=join(first.runDir,'release'),plan=JSON.parse(await readFile(join(releaseDir,'release-plan.json'),'utf8'));
    const candidateVersion='44444444-4444-4444-8444-444444444444';
    const approval=async phase=>{
      const statePath=join(releaseDir,'release-state-preview.json');
      const stateBytes=phase==='UPLOAD'?null:await readFile(statePath);
      const record={schema:'pcm-worker-deployment-authorization/v2',cloudflare_account_id:plan.account.id,phase,status:'APPROVED',worker:'newpurely',
        candidate_package:plan.candidatePackage,candidate_manifest_sha256:plan.candidateManifestSha256,release_plan_sha256:plan.releasePlanSha256,
        baseline_sha256:plan.baselineSha256,allowlist_sha256:plan.allowlistSha256,production_version:plan.productionVersion,
        rollback_version:phase==='UPLOAD'?plan.rollbackVersion:plan.productionVersion,expected_active_version:phase==='UPLOAD'?null:phase==='ROLLBACK'?candidateVersion:plan.productionVersion,
        target_version:phase==='UPLOAD'?null:phase==='ROLLBACK'?plan.productionVersion:candidateVersion,traffic_percentage:phase==='UPLOAD'?null:100,
        release_state_sha256:stateBytes?sha(stateBytes):null,accepted_limitations:phase==='ROLLBACK'?[]:plan.acceptedLimitations,
        compatibility_flags_acknowledged_for_version:null,approver:'Synthetic Owner',approver_role:'business-owner',
        approved_at:new Date(Date.now()-1000).toISOString(),expires_at:new Date(Date.now()+3600000).toISOString(),
        approved_at_precision:'EXACT_TIMESTAMP',expires_at_precision:'EXACT_TIMESTAMP'};
      const path=join(f.root,phase+'-approval.json');await save(path,record);return path;
    };
    const view=()=>({exitCode:0,version:{resources:{script_runtime:{assets:{html_handling:'none',not_found_handling:'none',raw_run_worker_first:true,base_path:'/',raw_redirects:'/old /new 301\n'}}},
      id:candidateVersion,compatibilityDate:'2026-06-01',scriptEtag:'b'.repeat(64),
      bindings:['ASSETS:assets','ESTIMATE_NOTIFY_FROM:secrets_store_secret','ESTIMATE_NOTIFY_TO:secrets_store_secret','RESEND_API_KEY:secrets_store_secret'].map(s=>({name:s.split(':')[0],type:s.split(':')[1]}))}});
    f.evidence.checks=f.evidence.checks.map(c=>({...c,status:'PASS'}));
    f.evidence.checks.push({name:'rollback version identity',status:'PASS'});
    f.evidence.result='PASS';f.evidence.api_evidence[1].result.compatibility_flags={presence:'present',type:'array',value:[]};
    await mkdir(join(deploymentRoot,'evidence'),{recursive:true});
    const production=()=>{
      const e=structuredClone(f.evidence);e.expected_version_id=candidateVersion;e.observed_version_id=candidateVersion;
      e.observed_production_allocations[0].version_id.value=candidateVersion;e.verified_at_utc=new Date().toISOString();
      e.provenance='Cloudflare v4 API GET responses synthetic fixture';
      e.api_evidence[0].result.deployments.value[0].id.value='33333333-3333-4333-8333-333333333333';
      e.api_evidence[0].result.deployments.value[0].versions.value[0].version_id.value=candidateVersion;
      const v=e.api_evidence[1];v.endpoint=v.endpoint.replace(version,candidateVersion);v.result.id.value=candidateVersion;
      v.result.script_etag.value='b'.repeat(64);e.api_evidence[2].endpoint=e.api_evidence[2].endpoint.replace(/[^/]+$/,plan.productionVersion);
      e.api_evidence[2].result.id.value=plan.productionVersion;return e;
    };
    const verifyProduction=async({evidencePath})=>{const evidence=production();await save(evidencePath,evidence);return {exitCode:0};};
    if(mode==='route')assert.match(plan.smokeRequirements.classification,/HIGH.RISK/);
    const mockDeps={...dependencies,viewVersion:view,verifyProduction,
      uploadVersion:async()=>({exitCode:0,stdout:`✨ Success! Uploaded 1 files\n+ /${path.slice(10)}\nUploaded newpurely (1 sec)\nWorker Version ID: ${candidateVersion}\nVersion Preview URL: https://44444444-newpurely.synthetic.workers.dev\n`,
        assetGuard:{status:'PASS',requestedPaths:['/'+path.slice(10)],candidateManifestSha256:plan.candidateManifestSha256}}),
      deployVersion:async()=>({exitCode:0,stdout:`Deployed newpurely version ${candidateVersion} at 100%`})};
    const adapterDeps={...mockDeps,promptOwner:async({confirmation})=>({confirmation,approver:'Edward Kita'})};
    const adapter=(action,extra=[])=>workflow.runCandidateLifecycleCli([action,'--candidate-id',first.candidateId,...extra],adapterDeps);
    if(mode==='lifecycle')await adapter('upload-approved');
    else await workflow.uploadWorkflow({runDir:first.runDir,authorizationPath:await approval('UPLOAD')},mockDeps);
    const smokePath=await writeMockSmoke(releaseDir);
    if(mode==='lifecycle')await adapter('preview-candidate',['--evidence',smokePath]);
    else await workflow.previewWorkflow({runDir:first.runDir,evidencePath:smokePath});
    const live=await workflow.runUnifiedCandidateCheck(['--candidate-id',first.candidateId,'--live','true'],{
      deploymentRoot,inspectOperationControl:async()=>({lockPresent:false,lock:null,unresolved:[],recoveryLocked:false}),fixtureRoots:[f.root],
      runUnifiedPreflight:async options=>runUnifiedPreflight(options,f.dependencies),
      inspectUploadedVersion:async()=>verifyUploadedVersion(view().version,candidateVersion,await readFile(join(releaseDir,'upload-source','wrangler.toml'),'utf8'),JSON.parse(await readFile(plan.baselinePath)).expected_settings)
    });
    assert.equal(live.report.stage,'BEFORE_PROMOTION');
    assert.equal(live.report.technicalEligibility,'READY_FOR_SEPARATE_PROMOTION_REVIEW',JSON.stringify(live.report));
    if(mode==='lifecycle')await adapter('promote-approved');
    else await workflow.promoteWorkflow({runDir:first.runDir,authorizationPath:await approval('PROMOTE')},mockDeps);
    if(mode==='rollback'){
      const {rollbackRelease}=await import('./guarded-deployment-runner.mjs');
      const rollbackVerify=async({versionId,evidencePath})=>{
        const evidence=versionId===candidateVersion?production():structuredClone(f.evidence);
        evidence.checks=evidence.checks.filter(c=>c.name!=='rollback version identity');
        evidence.result='PASS';evidence.verified_at_utc=new Date().toISOString();
        await save(evidencePath,evidence);return {exitCode:0,evidence};
      };
      const result=await rollbackRelease({releaseDir,authorizationPath:await approval('ROLLBACK')},{...mockDeps,verifyProduction:rollbackVerify,
        deployVersion:async()=>({exitCode:0,stdout:`Deployed newpurely version ${plan.productionVersion} at 100%`})});
      assert.equal(result.stage,'ROLLED_BACK_VERIFIED');
      const inspected=await workflow.runUnifiedCandidateCheck(['--candidate-id',first.candidateId],{deploymentRoot,inspectOperationControl:async()=>({lockPresent:false,lock:null,unresolved:[],recoveryLocked:false}),fixtureRoots:[f.root],
        collectLive:()=>{throw Error('Historical inspection must stay offline');}});
      assert.equal(inspected.report.historicalValidity,'VALID',JSON.stringify(inspected.report.mandatoryChecks.filter(c=>c.outcome!=='PASS')));
      assert.equal(inspected.report.technicalEligibility,'NOT_ELIGIBLE');
      return;
    }
    const productionSmoke=await writeMockSmoke(releaseDir,'production');
    adapterDeps.fetchProduction=async url=>{const path=new URL(url).pathname,relative=path==='/'?'index.html':path.endsWith('/')?path.slice(1)+'index.html':path.slice(1);
        const bytes=await readFile(join(first.runDir,'package','site-copy',relative)).catch(error=>{
          if(error.code==='ENOENT')return Buffer.from('Synthetic route without a package record');
          throw error;
        });
        return new Response(bytes,{status:200});};
    const confirmed=mode==='lifecycle'?await adapter('confirm-candidate',['--evidence',productionSmoke]):
      await workflow.confirmWorkflow({runDir:first.runDir,evidencePath:productionSmoke},adapterDeps);
    const draft=confirmed.baselineDraft,draftAcceptance=JSON.parse(await readFile(draft.acceptance.path));
    const accept={draftDir:join(first.runDir,'new-baseline-draft'),selectionPath:join(deploymentRoot,'current-selection.json'),
      expectedCurrentVersion:plan.productionVersion,outputDir:join(deploymentRoot,'accepted','fixture-release'),
      baselineSha256:draft.baseline.sha256,manifestSha256:plan.candidateManifestSha256,releasePlanPath:join(releaseDir,'release-plan.json'),
      releasePlanSha256:plan.releasePlanSha256,releaseStatePath:join(releaseDir,'release-state-post-promotion.json'),
      confirmationEvidencePath:productionSmoke,confirmationSha256:sha(await readFile(productionSmoke)),
      verificationEvidenceSha256:JSON.parse(await readFile(draft.baseline.path)).production_evidence.verification.sha256,
      approver:'Edward Kita',approverRole:'business-owner',approvedAt:new Date().toISOString().slice(0,10),
      reviewBy:new Date(Date.now()+30*86400000).toISOString().slice(0,10)};
    accept.approvalPhrase=baselineApprovalPhrase({version:candidateVersion,baselineSha256:accept.baselineSha256,limitations:draftAcceptance.accepted_limitations});
    await mkdir(join(deploymentRoot,'accepted'),{recursive:true});
    await acceptProductionBaseline(accept,{verifyProduction});
    const closed=await workflow.closeoutWorkflow({runDir:first.runDir},{verifyCloseout:verifyProduction});
    assert.equal(closed.status,'FULLY_VERIFIED_AND_CLOSED');
    const post=JSON.parse(await readFile(join(releaseDir,'release-state-post-promotion.json')));
    const original=JSON.parse(await readFile(join(releaseDir,'release-state.json')));
    assert.equal((await inspectRetainedUploadedForCheck({plan,baseState:original,releaseDir,historical:true}))?.scriptEtag,'b'.repeat(64));
    validateRetainedProductionForCheck({evidence:JSON.parse(await readFile(join(releaseDir,'post-promotion-verification.json'))),
      plan,versionId:candidateVersion,rollbackVersion:plan.productionVersion,settings:JSON.parse(await readFile(plan.baselinePath)).expected_settings,
      scriptEtag:'b'.repeat(64),deploymentId:post.productionDeploymentIdAfterPromotion});
    const check=()=>workflow.runUnifiedCandidateCheck(['--candidate-id',first.candidateId],{deploymentRoot,inspectOperationControl:async()=>({lockPresent:false,lock:null,unresolved:[],recoveryLocked:false}),fixtureRoots:[f.root],
      collectLive:()=>{throw Error('Historical inspection must stay offline');}});
    let historical=await check();
    assert.equal(historical.report.historicalValidity,'VALID',JSON.stringify(historical.report.mandatoryChecks.filter(c=>c.outcome!=='PASS')));
    assert.equal(historical.report.technicalEligibility,'NOT_ELIGIBLE');
    const selection=join(deploymentRoot,'current-selection.json'),selected=JSON.parse(await readFile(selection));
    const nextB=JSON.parse(await readFile(selected.baseline.path)),nextA=JSON.parse(await readFile(selected.acceptance.path));
    nextB.worker.active_version='88888888-8888-4888-8888-888888888888';nextA.production_version=nextB.worker.active_version;
    const bp=join(control,'later-baseline.json'),ap=join(control,'later-acceptance.json');
    await save(bp,nextB);nextA.baseline_sha256=sha(await readFile(bp));await save(ap,nextA);
    await save(selection,{schema:'pcm-baseline-selection/v1',baseline:{path:bp,sha256:sha(await readFile(bp))},acceptance:{path:ap,sha256:sha(await readFile(ap))}});
    const tool=join(repo,'tools','deployment-preflight','unified-candidate-verification.mjs');
    await writeFile(tool,Buffer.concat([await readFile(tool),Buffer.from('\n// synthetic successor\n')]));
    git(repo,'add','tools/deployment-preflight/unified-candidate-verification.mjs');
    git(repo,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','synthetic successor');
    historical=await check();
    assert.equal(historical.report.historicalValidity,'VALID',JSON.stringify(historical.report.mandatoryChecks.filter(c=>c.outcome!=='PASS')));
    assert.equal(historical.report.identityContext.currentToolingMatches,false);
    assert.equal(historical.report.technicalEligibility,'NOT_ELIGIBLE');
  }
  if(mode==='static'){
    const releaseDir=join(first.runDir,'release');
    for(const name of ['wrangler-upload-output.json','wrangler-promotion-output.json','wrangler-rollback-output.json',
      'asset-upload-verification.json','asset-upload-guard.json','asset-request-verification.json',
      'owner-authorization-upload-fixture.json','owner-authorization-promote-fixture.json','promotion-receipt.json']){
      const path=join(releaseDir,name);await writeFile(path,'{}');
      try{
        assert.equal((await workflow.listManagedCandidates(dependencies))[0].status,'BLOCKED_OPERATION_INCOMPLETE',name);
        for(const options of [[],['--live','true']]){
          let calls=0;
          const r=await workflow.runUnifiedCandidateCheck(['--candidate-id',first.candidateId,...options],{
            deploymentRoot,inspectOperationControl:async()=>({lockPresent:false,lock:null,unresolved:[],recoveryLocked:false}),fixtureRoots:[f.root],collectLive:async()=>{calls++;throw Error('unexpected live');}});
          assert.equal(r.report.result,'BLOCKED',name);assert.equal(calls,0);
        }
      }finally{await unlink(path);}
    }
    const draft=join(first.runDir,'new-baseline-draft');await mkdir(draft);
    try{
      assert.equal((await workflow.listManagedCandidates(dependencies))[0].status,'BLOCKED_OPERATION_INCOMPLETE');
      assert.equal((await workflow.runUnifiedCandidateCheck(['--candidate-id',first.candidateId],{deploymentRoot,inspectOperationControl:async()=>({lockPresent:false,lock:null,unresolved:[],recoveryLocked:false}),fixtureRoots:[f.root]})).report.result,'BLOCKED');
    }finally{await rmdir(draft);}
    const orphan=join(releaseDir,'wrangler-upload-output.json');
    try{
      const r=await workflow.runUnifiedCandidateCheck(['--candidate-id',first.candidateId],{
        deploymentRoot,inspectOperationControl:async()=>({lockPresent:false,lock:null,unresolved:[],recoveryLocked:false}),fixtureRoots:[f.root],afterSnapshot:async()=>writeFile(orphan,'{}')});
      assert.equal(r.report.result,'BLOCKED');
    }finally{await unlink(orphan).catch(()=>{});}
    for(const path of [join(repo,'tools','deployment-preflight','unified-candidate-verification.mjs'),
      join(deps,'parse5','package.json')]){
      const bytes=await readFile(path);
      try{
        const r=await workflow.runUnifiedCandidateCheck(['--candidate-id',first.candidateId],{
          deploymentRoot,inspectOperationControl:async()=>({lockPresent:false,lock:null,unresolved:[],recoveryLocked:false}),fixtureRoots:[f.root],beforeFinalValidation:async()=>writeFile(path,Buffer.concat([bytes,Buffer.from(' ')]))});
        assert.equal(r.report.result,'BLOCKED');
      }finally{await writeFile(path,bytes);}
    }
    const selectionPath=join(deploymentRoot,'current-selection.json'),originalSelection=await readFile(selectionPath);
    try{
      const old=JSON.parse(originalSelection),nextBaseline=JSON.parse(await readFile(old.baseline.path)),nextAcceptance=JSON.parse(await readFile(old.acceptance.path));
      nextBaseline.worker.active_version='88888888-8888-4888-8888-888888888888';
      nextAcceptance.production_version=nextBaseline.worker.active_version;
      const b=join(control,'next-baseline.json'),a=join(control,'next-acceptance.json');
      await save(b,nextBaseline);nextAcceptance.baseline_sha256=sha(await readFile(b));await save(a,nextAcceptance);
      await save(selectionPath,{schema:'pcm-baseline-selection/v1',baseline:{path:b,sha256:sha(await readFile(b))},acceptance:{path:a,sha256:sha(await readFile(a))}});
      const historical=await workflow.runUnifiedCandidateCheck(['--candidate-id',first.candidateId],{deploymentRoot,inspectOperationControl:async()=>{throw Error('historical inspection must remain available');},fixtureRoots:[f.root]});
      assert.equal(historical.report.historicalValidity,'VALID',JSON.stringify(historical.report));
      assert.equal(historical.report.technicalEligibility,'NOT_ELIGIBLE');
    }finally{await writeFile(selectionPath,originalSelection);}
    // This commit exists only in the disposable synthetic fixture.
    const tool=join(repo,'tools','deployment-preflight','unified-candidate-verification.mjs');
    await writeFile(tool,Buffer.concat([await readFile(tool),Buffer.from('\n// fixture tooling successor\n')]));
    git(repo,'add','tools/deployment-preflight/unified-candidate-verification.mjs');
    git(repo,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','fixture successor');
    const stale=await workflow.runUnifiedCandidateCheck(['--candidate-id',first.candidateId],{deploymentRoot,inspectOperationControl:async()=>({lockPresent:false,lock:null,unresolved:[],recoveryLocked:false}),fixtureRoots:[f.root]});
    assert.equal(stale.report.result,'STALE',JSON.stringify(stale.report));
    assert.equal(stale.report.technicalEligibility,'NOT_ELIGIBLE');
  }
});
