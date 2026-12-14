import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync, spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, lstat, symlink, rm, readdir, cp } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fixture } from './test-fixture.mjs';
import { scanCandidate } from './guarded-deployment-runner.mjs';
import {
  atomicWriteNew, canonicalBytes, identityHash, createPreparationIdentity, createCandidateIdentity,
  validatePreparationIdentity, validateCandidateIdentity, validatePreparationInputs, validateLifecycleArtifacts,
  createManagedSourceWorktree, validateManagedSourceWorktree, deriveLifecycleState, resolveUniqueIdentity, listPreparationRoots,
} from './candidate-lifecycle.mjs';
import { listManagedCandidates, reportManagedCandidate, runCandidateLifecycleCli } from './deployment-workflow.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pretty = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const save = async (path, value) => writeFile(path, pretty(value));
function git(root, ...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', env, windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
async function setup(t) {
  const f = await fixture(t);
  const repo = join(f.root, 'repo'), deployment = join(f.root, 'deployment');
  await mkdir(join(repo, 'tools', 'deployment-preflight'), { recursive: true });
  await mkdir(join(deployment, 'runs'), { recursive: true });
  await writeFile(join(repo, 'tools', 'deployment-preflight', 'tool.mjs'), 'export const version = 1;\n');
  await mkdir(join(repo,'tools','deployment-verifier'),{recursive:true});
  await writeFile(join(repo,'tools','deployment-verifier','Verify.ps1'),'Write-Output original');
  git(repo, 'init', '-b', 'main');
  git(repo, 'add', '.');
  git(repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixture');
  const commit = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'branch', 'review');
  const replacement = join(f.root, 'replacement.html');
  const content = '<html><head><title>Updated</title></head><body>Updated</body></html>';
  await writeFile(replacement, content);
  const old = f.files.find(file => file.path === 'site-copy/index.html');
  const request = { schema: 'pcm-website-change-request/v1', changes: [{
    path: old.path, before: old.bytes + ':' + old.sha256, after: Buffer.byteLength(content) + ':' + sha(content),
    replacement, reason: 'Synthetic copy update',
  }] };
  const changesPath = join(f.root, 'request.json');
  await save(changesPath, request);
  const options = { selectionPath: f.selectionRef.path, changesPath, repoRoot: repo };
  return { ...f, repo, deployment, commit, request, changesPath, replacement, options };
}
async function artifact(t) {
  const f = await setup(t), identity = await createPreparationIdentity(f.options);
  const root = join(f.deployment, 'runs', 'phase6', identity.preparationId), run = join(root, 'run');
  await mkdir(join(run, 'package'), { recursive: true });
  await cp(f.packageRoot, join(run, 'package'), { recursive: true });
  await writeFile(join(run, 'package', 'site-copy', 'index.html'), await readFile(f.replacement));
  identity.provenance.paths.preparationRoot = root;
  await save(join(root, 'preparation-identity.json'), identity);
  const changes = f.request.changes.map(({path,before,after,reason}) => ({path,before,after,reason}));
  const allow = pretty({ schema: 'pcm-approved-changes/v1', changes });
  const manifest = pretty({ schema: 'pcm-release-candidate-manifest/v1', files: (await scanCandidate(join(run, 'package'))).files });
  await writeFile(join(run, 'approved-changes.json'), allow);
  await writeFile(join(run, 'candidate-manifest.json'), manifest);
  const candidate = createCandidateIdentity({ preparationId: identity.preparationId, preparationIdentitySha256: identity.preparationId.slice(5),
    approvedChangesBytes: allow, candidateManifestBytes: manifest, operationalPaths: { preparationRoot: root, runDir: run } });
  await save(join(run, 'candidate-identity.json'), candidate);
  await save(join(run, 'workflow.json'), { packagePath: join(run, 'package'), candidateManifestSha256: sha(manifest), changes, noChanges: false,
    candidateLifecycle: { schema: 'pcm-candidate-lifecycle-binding/v1', preparationId: identity.preparationId, candidateId: candidate.candidateId, preparationIdentitySha256: identity.preparationId.slice(5),
      preparationIdentityRecordSha256: sha(await readFile(join(root, 'preparation-identity.json'))),
      candidateIdentityRecordSha256: sha(await readFile(join(run, 'candidate-identity.json'))),
      preparationIdentityPath: join(root, 'preparation-identity.json') } });
  await save(join(run, 'summary.json'), { status: 'AWAITING_UPLOAD_APPROVAL', preparationId: identity.preparationId, candidateId: candidate.candidateId });
  return { ...f, identity, root, run, candidate };
}

test('canonical serialization is ordered, portable and rejects unsupported values', () => {
  assert.equal(identityHash({ b: 2, a: { z: 1, y: 0 } }), identityHash({ a: { y: 0, z: 1 }, b: 2 }));
  assert.equal(canonicalBytes({ b: 2, a: 1 }).toString(), '{"a":1,"b":2}\n');
  assert.throws(() => canonicalBytes({ x: undefined }), /undefined/);
  assert.throws(() => canonicalBytes({ x: Infinity }), /non-finite/);
});
test('equivalent requests at different paths resolve to the same preparation and candidate', async t => {
  const f = await setup(t), a = await createPreparationIdentity(f.options);
  const replacement = join(f.root, 'other.html'), changesPath = join(f.root, 'other.json');
  await writeFile(replacement, await readFile(f.replacement));
  await save(changesPath, { ...f.request, changes: [{ ...f.request.changes[0], replacement }] });
  const b = await createPreparationIdentity({ ...f.options, changesPath });
  assert.equal(a.preparationId, b.preparationId);
  assert.notEqual(a.provenance.paths.request, b.provenance.paths.request);
  assert.equal(validatePreparationIdentity(a), true);
  const input = { preparationId: a.preparationId, preparationIdentitySha256: a.preparationId.slice(5), approvedChangesBytes: Buffer.from('allow'), candidateManifestBytes: Buffer.from('manifest') };
  const c = createCandidateIdentity({ ...input, operationalPaths: { runDir: 'one' } });
  const d = createCandidateIdentity({ ...input, operationalPaths: { runDir: 'two' } });
  assert.equal(c.candidateId, d.candidateId);
  assert.equal(validateCandidateIdentity(c), true);
  assert.notEqual(c.candidateId, createCandidateIdentity({ ...input, candidateManifestBytes: Buffer.from('other') }).candidateId);
  assert.notEqual(c.candidateId, createCandidateIdentity({ ...input, approvedChangesBytes: Buffer.from('other') }).candidateId);
  assert.throws(() => validateCandidateIdentity({ ...c, inputs: { ...c.inputs, candidateManifestSha256: '0'.repeat(64) } }), /invalid/);
});
test('request, replacement, tooling, baseline and selection mutations fail closed', async t => {
  const f = await setup(t), a = await createPreparationIdentity(f.options);
  await validatePreparationInputs(a, f.repo);
  await writeFile(f.replacement, 'changed');
  await assert.rejects(validatePreparationInputs(a, f.repo), /fingerprint|changed/);
  await writeFile(f.replacement, '<html><head><title>Updated</title></head><body>Updated</body></html>');
  const requestBytes = await readFile(f.changesPath);
  await save(f.changesPath, { ...f.request, changes: [{ ...f.request.changes[0], reason: 'Different' }] });
  await assert.rejects(validatePreparationInputs(a, f.repo), /request changed/);
  assert.notEqual((await createPreparationIdentity(f.options)).preparationId, a.preparationId);
  await writeFile(f.changesPath, requestBytes);
  const tool = join(f.repo, 'tools', 'deployment-preflight', 'tool.mjs');
  await writeFile(tool, 'export const version = 2;\n');
  await assert.rejects(validatePreparationInputs(a, f.repo), /clean|tooling|working bytes|checkout line endings/);
  await writeFile(tool, 'export const version = 1;\n');
  const baselineBytes = await readFile(f.baselineRef.path);
  await writeFile(f.baselineRef.path, Buffer.concat([baselineBytes, Buffer.from(' ')]));
  await assert.rejects(validatePreparationInputs(a, f.repo), /baseline changed/);
  await writeFile(f.baselineRef.path, baselineBytes);
  await writeFile(f.selectionRef.path, Buffer.concat([await readFile(f.selectionRef.path), Buffer.from(' ')]));
  await assert.rejects(validatePreparationInputs(a, f.repo), /selection changed/);
});
test('source revision, explicit replacement key and request fields affect preparation identity', async t => {
  const f = await setup(t);
  const a = await createPreparationIdentity({ ...f.options, sourceRevision: { commit: f.commit, ref: 'review' } });
  const b = await createPreparationIdentity({ ...f.options, sourceRevision: { commit: f.commit, ref: 'main' } });
  assert.notEqual(a.preparationId, b.preparationId);
  await save(f.changesPath, { ...f.request, preparationKey: 'replacement-1' });
  assert.notEqual((await createPreparationIdentity({ ...f.options, sourceRevision: { commit: f.commit, ref: 'review' } })).preparationId, a.preparationId);
  await save(f.changesPath, { ...f.request, unexpected: true });
  await assert.rejects(createPreparationIdentity(f.options), /unsupported/);
});
test('immutable publication has one winner under simultaneous writers and never replaces a record', async t => {
  const f = await setup(t), path = join(f.root, 'identity.json');
  const results = await Promise.allSettled(Array.from({ length: 12 }, (_, n) => atomicWriteNew(path, Buffer.from(String(n)))));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const original = await readFile(path);
  await assert.rejects(atomicWriteNew(path, Buffer.from('replacement')));
  assert.deepEqual(await readFile(path), original);
  assert.equal((await readdir(f.root)).some(name => name.endsWith('.tmp')), false);
});
test('managed worktree shares Git metadata and rejects dirty, wrong and external-alternate state', async t => {
  const f = await setup(t), preparationId = 'prep-' + 'a'.repeat(64);
  const opts = { repoRoot: f.repo, deploymentRoot: f.deployment, preparationId, sourceCommit: f.commit, sourceRef: 'review' };
  const tree = await createManagedSourceWorktree(opts);
  assert.equal((await validateManagedSourceWorktree(opts)).commit, f.commit);
  await writeFile(join(tree.path, 'untracked.txt'), 'dirty');
  await assert.rejects(validateManagedSourceWorktree(opts), /dirty|clean/);
  await rm(join(tree.path, 'untracked.txt'));
  const sourceFile=join(tree.path,'tools','deployment-preflight','tool.mjs'),sourceBytes=await readFile(sourceFile);
  git(tree.path,'update-index','--assume-unchanged','tools/deployment-preflight/tool.mjs');
  await writeFile(sourceFile,'export const changed=true;');
  assert.equal(git(tree.path,'status','--porcelain'),'');
  await assert.rejects(validateManagedSourceWorktree(opts),/unsafe flags/);
  await writeFile(sourceFile,sourceBytes);git(tree.path,'update-index','--no-assume-unchanged','tools/deployment-preflight/tool.mjs');
  await assert.rejects(validateManagedSourceWorktree({ ...opts, sourceCommit: 'b'.repeat(40) }), /branch/);
  const common = git(f.repo, 'rev-parse', '--git-common-dir');
  const alternate = join(f.repo, common, 'objects', 'info', 'alternates');
  await writeFile(alternate, f.root + '\n');
  await assert.rejects(validateManagedSourceWorktree(opts), /alternates/);
  await rm(alternate);
  await assert.rejects(createManagedSourceWorktree(opts), /already exists/);
});
test('linked worktree parent and pre-existing branch are refused', async t => {
  const f = await setup(t), preparationId = 'prep-' + 'b'.repeat(64);
  const opts = { repoRoot: f.repo, deploymentRoot: f.deployment, preparationId, sourceCommit: f.commit, sourceRef: 'review' };
  const parent = join(f.deployment, 'source-worktrees'), other = join(f.root, 'other');
  await mkdir(other);
  await symlink(other, parent, 'junction');
  await assert.rejects(createManagedSourceWorktree(opts), /unsafe/);
  await rm(parent);
  git(f.repo, 'branch', 'codex/pcm-source-' + preparationId.slice(-16));
  await assert.rejects(createManagedSourceWorktree(opts), /already exists/);
});
for (const target of ['approved-changes.json', 'candidate-manifest.json', 'package/site-copy/index.html', 'candidate-identity.json']) {
  test('rejects mutated ' + target, async t => {
    const f = await artifact(t);
    await validateLifecycleArtifacts(f.root);
    await writeFile(join(f.run, ...target.split('/')), 'tampered');
    await assert.rejects(validateLifecycleArtifacts(f.root));
  });
}
test('interrupted preparations are visible and cannot be selected ambiguously', async t => {
  const f = await setup(t), root = join(f.deployment, 'runs', 'phase6', 'prep-' + 'c'.repeat(64));
  await mkdir(root, { recursive: true });
  await save(join(root, 'preparation.lock.json'), { schema: 'pcm-preparation-lock/v1' });
  const rows = await listPreparationRoots(dirname(root));
  assert.equal(rows[0].status, 'PREPARING');
  assert.equal(rows[0].candidateId, null);
  const list = await listManagedCandidates({ deploymentRoot: f.deployment });
  assert.equal(list[0].status, 'PREPARATION_INCOMPLETE');
  const report = await reportManagedCandidate({ deploymentRoot: f.deployment, candidateId: 'prep-' + 'c'.repeat(12) });
  assert.equal(report.status, 'PREPARATION_INCOMPLETE');
  await assert.rejects(reportManagedCandidate({ deploymentRoot: f.deployment, candidateId: 'prep-' + 'c'.repeat(12), refreshVerification: true }), /Incomplete/);
  assert.ok((await lstat(join(root, 'preparation.lock.json'))).isFile());
  assert.throws(() => resolveUniqueIdentity('cand-1234567', [{ candidateId: 'cand-12345678a' }, { candidateId: 'cand-12345678b' }]), /ambiguous/);
  assert.throws(() => resolveUniqueIdentity('short', rows), /at least/);
});
test('state derivation rejects inconsistent or unknown downstream evidence', () => {
  const summary = { status: 'AWAITING_UPLOAD_APPROVAL' };
  const releaseState = { schema: 'pcm-guarded-release-state/v1', stage: 'UPLOADED_VERIFIED_NOT_PROMOTED', versionId: 'v' };
  assert.equal(deriveLifecycleState({ summary }), 'PREPARED_FOR_REVIEW');
  assert.equal(deriveLifecycleState({ summary, releaseState }), releaseState.stage);
  assert.equal(deriveLifecycleState({ summary, releaseState, previewState: { versionId: 'v', previewSmokeSha256: 'hash' } }), 'PREVIEW_VERIFIED_NOT_PROMOTED');
  assert.equal(deriveLifecycleState({ summary, releaseState: { ...releaseState, stage: 'UNKNOWN' } }), 'BLOCKED_INVALID_STATE');
  assert.equal(deriveLifecycleState({ summary, productionConfirmed: { status: 'PRODUCTION_CONFIRMED_BASELINE_PENDING' } }), 'BLOCKED_INVALID_STATE');
  assert.equal(deriveLifecycleState({ summary, releaseState, promotedState: { stage: 'PROMOTED_VERIFIED', versionId: 'other' } }), 'BLOCKED_INVALID_STATE');
  assert.equal(deriveLifecycleState({ summary, releaseState, closeout: { status: 'FULLY_VERIFIED_AND_CLOSED' } }), 'BLOCKED_INVALID_STATE');
  assert.equal(deriveLifecycleState({ summary, operationMarkers: { upload: true } }), 'BLOCKED_OPERATION_INCOMPLETE');
  assert.equal(deriveLifecycleState({ summary, releaseState, operationMarkers: { promotion: true } }), 'BLOCKED_OPERATION_INCOMPLETE');
  assert.equal(deriveLifecycleState({ summary, releaseState, operationMarkers: { rollback: true } }), 'BLOCKED_OPERATION_INCOMPLETE');
  const original = { ...releaseState, productionVersionBeforeUpload: 'old' };
  assert.equal(deriveLifecycleState({ summary, releaseState: original, rollbackState: { stage: 'ROLLED_BACK_VERIFIED', versionId: 'v', rollbackVersion: 'old' } }), 'ROLLED_BACK_VERIFIED');
  assert.equal(deriveLifecycleState({ summary, releaseState: original, rollbackState: { stage: 'ROLLED_BACK_VERIFIED', versionId: 'wrong', rollbackVersion: 'old' } }), 'BLOCKED_INVALID_STATE');
});
test('CLI rejects missing selectors, ambiguous options and consequential aliases', async () => {
  for (const argv of [['report'], ['resume', '--candidate-id', 'x', '--refresh-verification', 'yes'], ['upload', '--candidate-id', 'x'], ['list', '--unexpected', 'x']])
    await assert.rejects(runCandidateLifecycleCli(argv));
});

test('external verifier and concealed tracked changes fail closed',async t=>{
  const f=await setup(t), identity=await createPreparationIdentity(f.options);
  const verifier=join(f.repo,'tools','deployment-verifier','Verify.ps1');
  await writeFile(verifier,'Write-Output changed');
  await assert.rejects(validatePreparationInputs(identity,f.repo),/clean|working bytes/);
  await writeFile(verifier,'Write-Output original');
  for(const flag of ['assume-unchanged','skip-worktree']){
    const tool=join(f.repo,'tools','deployment-preflight','tool.mjs');
    git(f.repo,'update-index','--'+flag,'tools/deployment-preflight/tool.mjs');
    await writeFile(tool,'export const version = 2;\n');
    assert.equal(git(f.repo,'status','--porcelain'),'');
    await assert.rejects(validatePreparationInputs(identity,f.repo),/unsafe flags/);
    await writeFile(tool,'export const version = 1;\n');
    git(f.repo,'update-index','--no-'+flag,'tools/deployment-preflight/tool.mjs');
  }
  await validatePreparationInputs(identity,f.repo);
});
test('baseline payload mutations, missing and unexpected paths, and inconsistent manifests fail closed',async t=>{
  const f=await setup(t), identity=await createPreparationIdentity(f.options);
  const target=join(f.packageRoot,'site-copy','index.html'), original=await readFile(target);
  await writeFile(target,'altered');
  await assert.rejects(validatePreparationInputs(identity,f.repo));
  await rm(target);
  await assert.rejects(validatePreparationInputs(identity,f.repo));
  await writeFile(target,original);
  const extra=join(f.packageRoot,'site-copy','unexpected.txt');await writeFile(extra,'extra');
  await assert.rejects(validatePreparationInputs(identity,f.repo));await rm(extra);
  const bytes=await readFile(f.baselineRef.path),bad=JSON.parse(bytes);
  bad.file_hashes.find(x=>x.path==='site-copy/index.html').sha256='0'.repeat(64);
  await save(f.baselineRef.path,bad);
  identity.provenance.observedHashes.baseline=sha(await readFile(f.baselineRef.path));
  await assert.rejects(validatePreparationInputs(identity,f.repo));
  await writeFile(f.baselineRef.path,bytes);
});
function runFixtureProcess(code,args){
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['--input-type=module','-e',code,...args],{windowsHide:true,stdio:'ignore'});
    child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));
  });
}
test('independent processes publish one immutable record without replacement',async t=>{
  const f=await setup(t),path=join(f.root,'published.json');
  const moduleUrl=new URL('./candidate-lifecycle.mjs',import.meta.url).href;
  const code='import {atomicWriteNew} from '+JSON.stringify(moduleUrl)+'; try { await atomicWriteNew(process.argv[1],Buffer.from(process.argv[2])); } catch { process.exitCode=1; }';
  const results=await Promise.all(Array.from({length:5},(_,i)=>runFixtureProcess(code,[path,String(i)])));
  assert.equal(results.filter(r=>r.code===0).length,1);
  const winner=await readFile(path,'utf8');assert.match(winner,/^[0-4]$/);
  assert.equal((await runFixtureProcess(code,[path,'replacement'])).code,1);
  assert.equal(await readFile(path,'utf8'),winner);
});
test('separate process interruption preserves reservations and partial artifacts',async t=>{
  const f=await artifact(t),moduleUrl=new URL('./candidate-lifecycle.mjs',import.meta.url).href;
  const code='import {mkdir,copyFile,writeFile} from "node:fs/promises"; import {join} from "node:path"; import {atomicWriteNew} from '+JSON.stringify(moduleUrl)+';'+
    'const [root,origin,stage]=process.argv.slice(1); await mkdir(root); await atomicWriteNew(join(root,"preparation.lock.json"),Buffer.from("{}"));'+
    'if(stage==="reserved")process.exit(77); await copyFile(join(origin,"preparation-identity.json"),join(root,"preparation-identity.json"));'+
    'await mkdir(join(root,"run")); await writeFile(join(root,"run","partial.txt"),"partial"); if(stage==="preparing")process.exit(77);'+
    'await copyFile(join(origin,"run","candidate-manifest.json"),join(root,"run","candidate-manifest.json")); if(stage==="manifest")process.exit(77);'+
    'await copyFile(join(origin,"run","candidate-identity.json"),join(root,"run","candidate-identity.json")); process.exit(77);';
  for(const stage of ['reserved','preparing','manifest','identity']){
    const parent=join(f.root,'interrupt-'+stage,'runs','phase6');await mkdir(parent,{recursive:true});
    const root=join(parent,f.identity.preparationId);
    assert.equal((await runFixtureProcess(code,[root,join(f.deployment,'runs','phase6',f.identity.preparationId),stage])).code,77);
    const rows=await listPreparationRoots(parent);assert.equal(rows.length,1);assert.equal(rows[0].status,'PREPARING');
    await assert.rejects(mkdir(root),{code:'EEXIST'});
    assert.ok((await lstat(join(root,'preparation.lock.json'))).isFile());
  }
});

test('managed checkout refuses executable Git attribute transformations before creating a worktree',async t=>{
  const f=await setup(t);
  await writeFile(join(f.repo,'.gitattributes'),'tools/deployment-preflight/tool.mjs filter=unsafe\n');
  git(f.repo,'add','.gitattributes');
  git(f.repo,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','fixture attributes');
  git(f.repo,'config','filter.unsafe.smudge','echo unsafe');
  const commit=git(f.repo,'rev-parse','HEAD');
  const opts={repoRoot:f.repo,deploymentRoot:f.deployment,preparationId:'prep-'+'d'.repeat(64),sourceCommit:commit,sourceRef:'main'};
  await assert.rejects(createManagedSourceWorktree(opts),/Unsupported source checkout transformation/);
});
