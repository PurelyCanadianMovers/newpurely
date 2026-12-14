import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, writeFile, readdir, unlink } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { fixture, sha } from './test-fixture.mjs';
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

for (const mode of ['static', 'route', 'no-change']) test(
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
  }
  assert.equal(git(repo, 'status', '--porcelain'), '');
});
