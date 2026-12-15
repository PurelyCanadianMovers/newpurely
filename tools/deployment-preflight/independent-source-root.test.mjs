import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { readAccountBinding } from './account-binding.mjs';
import { createIndependentSourceRootBinding, validateIndependentSourceRootBinding, prepareToolingRootSuccessor, validateToolingRootSuccessorChain, toolingSuccessorChallenge, createToolingRootSuccessor } from './independent-source-root.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
function git(root, ...args) {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(result.stderr || 'git fixture command failed');
  return result.stdout.trim();
}
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'pcm-independent-source-root-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sourceRoot = join(root, 'authoritative-source'), toolingRoot = join(root, 'deployment-tooling'), runDir = join(root, 'release-run');
  const releaseDir = join(runDir, 'release');
  for (const path of [join(sourceRoot, 'tools'), join(toolingRoot, 'tools'), releaseDir]) await mkdir(path, { recursive: true });
  await writeFile(join(releaseDir,'release-plan.json'),JSON.stringify({worker:'newpurely',account:{id:(await readAccountBinding()).id},candidateManifestSha256:'c'.repeat(64),releasePlanSha256:'a'.repeat(64)}));
  const sourceFile = join(sourceRoot, 'tools', 'route-builder.mjs'), testFile = join(sourceRoot, 'tools', 'route-builder.test.mjs');
  await writeFile(sourceFile, 'export const route = "approved";\n');
  await writeFile(testFile, 'import "./route-builder.mjs";\n');
  for (const path of [sourceRoot, toolingRoot]) {
    git(path, 'init', '-b', 'codex/source-root-test');
    git(path, 'config', 'user.email', 'test@example.invalid');
    git(path, 'config', 'user.name', 'Test Fixture');
    await writeFile(join(path, 'tools', path === sourceRoot ? 'source.mjs' : 'runner.mjs'), 'export {};\n');
    git(path, 'add', '.'); git(path, 'commit', '-m', 'fixture root');
  }
  const sourceCommit = git(sourceRoot, 'rev-parse', 'HEAD'), toolingCommit = git(toolingRoot, 'rev-parse', 'HEAD');
  const sourceHash = sha(await readFile(sourceFile)), testHash = sha(await readFile(testFile));
  const workflow = {
    owners: [{ path: 'site-copy/route/index.html', independentStaticEvidence: { sourcePaths: ['tools/route-builder.mjs'], reproducibilityTests: ['tools/route-builder.test.mjs'] } }],
    verificationFiles: [
      { path: sourceFile, sha256: sourceHash }, { path: sourceFile, sha256: sourceHash }, { path: testFile, sha256: testHash },
    ],
  };
  await writeFile(join(runDir, 'local-verification.json'), JSON.stringify({ status: 'PASS', tests: [{ path: testFile, sha256: testHash }] }));
  const input = { workflow, planSha256: 'a'.repeat(64), workflowSha256: 'b'.repeat(64), runDir, sourceRoot, sourceCommit, sourceBranch: 'codex/source-root-test', toolingRoot, toolingCommit, toolingBranch: 'codex/source-root-test' };
  return { ...input, sourceFile, testFile, sourceHash, testHash };
}

test('separate source and tooling roots validate exact paths, hashes, branches, and commits', async t => {
  const f = await fixture(t);
  const record = await createIndependentSourceRootBinding(f);
  const checked = await validateIndependentSourceRootBinding({ record, workflow: f.workflow, planSha256: f.planSha256, workflowSha256: f.workflowSha256, runDir: f.runDir, toolingRoot: f.toolingRoot });
  assert.match(checked.recordSha256, /^[a-f0-9]{64}$/);
  assert.equal(record.sourceFiles.length, 2);
  assert.equal(record.sourceRoot.commit, f.sourceCommit);
  assert.equal(record.toolingRoot.commit, f.toolingCommit);
});

test('external source records reject a changed hash, path, plan, or root commit', async t => {
  const f = await fixture(t), record = await createIndependentSourceRootBinding(f);
  await assert.rejects(validateIndependentSourceRootBinding({ record: { ...record, releasePlanSha256: 'c'.repeat(64) }, workflow: f.workflow, planSha256: f.planSha256, workflowSha256: f.workflowSha256, runDir: f.runDir, toolingRoot: f.toolingRoot }), /immutable release plan/);
  await assert.rejects(validateIndependentSourceRootBinding({ record: { ...record, sourceRoot: { ...record.sourceRoot, commit: 'c'.repeat(40) } }, workflow: f.workflow, planSha256: f.planSha256, workflowSha256: f.workflowSha256, runDir: f.runDir, toolingRoot: f.toolingRoot }), /Git commit/);
  const changedWorkflow = structuredClone(f.workflow); changedWorkflow.verificationFiles[0].sha256 = 'c'.repeat(64);
  await assert.rejects(validateIndependentSourceRootBinding({ record, workflow: changedWorkflow, planSha256: f.planSha256, workflowSha256: f.workflowSha256, runDir: f.runDir, toolingRoot: f.toolingRoot }), /immutable release evidence/);
  const substituted = { ...record, sourceFiles: record.sourceFiles.map(file => ({ ...file, path: join(f.sourceRoot, 'tools', '..', 'unbound.mjs') })) };
  await assert.rejects(validateIndependentSourceRootBinding({ record: substituted, workflow: f.workflow, planSha256: f.planSha256, workflowSha256: f.workflowSha256, runDir: f.runDir, toolingRoot: f.toolingRoot }), /inventory differs/);
});

test('external source paths reject traversal, dirty checkout, and tooling-root substitution', async t => {
  const f = await fixture(t);
  const traversal = structuredClone(f.workflow); traversal.owners[0].independentStaticEvidence.sourcePaths = ['tools/../secret.mjs'];
  await assert.rejects(createIndependentSourceRootBinding({ ...f, workflow: traversal }), /unsafe segment/);
  const record = await createIndependentSourceRootBinding(f);
  await writeFile(f.sourceFile, 'export const route = "changed";\n');
  await assert.rejects(validateIndependentSourceRootBinding({ record, workflow: f.workflow, planSha256: f.planSha256, workflowSha256: f.workflowSha256, runDir: f.runDir, toolingRoot: f.toolingRoot }), /uncommitted changes/);
  const clean = await fixture(t); const cleanRecord = await createIndependentSourceRootBinding(clean);
  await assert.rejects(validateIndependentSourceRootBinding({ record: cleanRecord, workflow: clean.workflow, planSha256: clean.planSha256, workflowSha256: clean.workflowSha256, runDir: clean.runDir, toolingRoot: clean.sourceRoot }), /supported separate-root arrangement/);
});

async function successorFixture(t) {
  const f = await fixture(t);
  const original = await createIndependentSourceRootBinding(f);
  const successorRoot = join(tmpdir(), `pcm-tooling-successor-${process.pid}-${Math.random().toString(16).slice(2)}`);
  git(f.toolingRoot, 'worktree', 'add', '-b', 'codex/tooling-successor', successorRoot);
  t.after(() => { spawnSync('git', ['-C', f.toolingRoot, 'worktree', 'remove', '--force', successorRoot], { encoding:'utf8', windowsHide:true }); });
  await writeFile(join(successorRoot, 'tools', 'runner.mjs'), 'export const runner = "authorized successor";\n');
  git(successorRoot, 'add', '.'); git(successorRoot, 'commit', '-m', 'approved tooling successor fixture');
  const releaseDir = join(f.runDir, 'release');
  const originalBytes = Buffer.from(JSON.stringify(original, null, 2) + '\n');
  await writeFile(join(releaseDir, 'independent-source-root-binding.json'), originalBytes);
  return { ...f, original, successorRoot, releaseDir, planSha256:f.planSha256, workflowSha256:f.workflowSha256 };
}

test('append-only tooling successor binds owner approval, source inventory, Git ancestry and complete diff across paths and branches', async t => {
  const f = await successorFixture(t);
  const prepared = await prepareToolingRootSuccessor({ original:f.original, releaseDir:f.releaseDir, toolingRoot:f.successorRoot });
  assert.equal(prepared.sequence, 1);
  assert.equal(prepared.diff.files.length, 1);
  assert.equal(prepared.current.branch, 'codex/tooling-successor');
  const { proposalSha256, challenge } = toolingSuccessorChallenge({ planSha256:f.planSha256, workflowSha256:f.workflowSha256,
    previousBindingSha256:prepared.previousBindingSha256, sequence:prepared.sequence, sourceRoot:f.original.sourceRoot,
    previousCommit:f.original.toolingRoot.commit, successor:prepared.current, diff:prepared.diff });
  const auth = { schema:'pcm-tooling-root-successor-authorization/v1', releasePlanSha256:f.planSha256,
    workflowSha256:f.workflowSha256, proposalSha256, challenge, approver:'Synthetic Owner', approvedAtUtc:new Date().toISOString() };
  const authBytes = Buffer.from(JSON.stringify(auth, null, 2) + '\n'), authSha=sha(authBytes);
  const authPath = join(f.releaseDir, `owner-authorization-tooling-successor-0001-${authSha.slice(0,12)}.json`);
  await writeFile(authPath, authBytes);
  const record = await createToolingRootSuccessor({ prepared, planSha256:f.planSha256, workflowSha256:f.workflowSha256, releaseDir:f.releaseDir, ownerAuthorizationPath:authPath });
  assert.match(record.sha256, /^[a-f0-9]{64}$/);
  assert.equal(record.successorToolingRoot.commit, git(f.successorRoot, 'rev-parse', 'HEAD'));
  assert.deepEqual(await readFile(join(f.releaseDir, 'independent-source-root-binding.json')), Buffer.from(JSON.stringify(f.original, null, 2) + '\n'));
  const chain = await prepareToolingRootSuccessor({ original:f.original, releaseDir:f.releaseDir, toolingRoot:f.successorRoot });
  assert.equal(chain.successor.sequence, 1);
  assert.equal(chain.successor.successorToolingRoot.commit, record.successorToolingRoot.commit);
  assert.equal(chain.diff, undefined);
  const secondRoot = join(tmpdir(), `pcm-tooling-successor-two-${process.pid}-${Math.random().toString(16).slice(2)}`);
  git(f.toolingRoot, 'worktree', 'add', '-b', 'codex/tooling-successor-two', secondRoot, record.successorToolingRoot.commit);
  t.after(() => { spawnSync('git', ['-C', f.toolingRoot, 'worktree', 'remove', '--force', secondRoot], { encoding:'utf8', windowsHide:true }); });
  await writeFile(join(secondRoot, 'tools', 'runner.mjs'), 'export const runner = "second authorized successor";\n');
  git(secondRoot, 'add', '.'); git(secondRoot, 'commit', '-m', 'second approved tooling successor fixture');
  const prepared2 = await prepareToolingRootSuccessor({ original:f.original, releaseDir:f.releaseDir, toolingRoot:secondRoot });
  assert.equal(prepared2.sequence, 2);
  const approval2 = toolingSuccessorChallenge({ planSha256:f.planSha256, workflowSha256:f.workflowSha256,
    previousBindingSha256:prepared2.previousBindingSha256, sequence:prepared2.sequence, sourceRoot:f.original.sourceRoot,
    previousCommit:record.successorToolingRoot.commit, successor:prepared2.current, diff:prepared2.diff });
  const auth2 = { schema:'pcm-tooling-root-successor-authorization/v1', releasePlanSha256:f.planSha256,
    workflowSha256:f.workflowSha256, proposalSha256:approval2.proposalSha256, challenge:approval2.challenge,
    approver:'Synthetic Owner', approvedAtUtc:new Date().toISOString() };
  const authBytes2 = Buffer.from(JSON.stringify(auth2, null, 2) + '\n'), authSha2=sha(authBytes2);
  const authPath2 = join(f.releaseDir, `owner-authorization-tooling-successor-0002-${authSha2.slice(0,12)}.json`);
  await writeFile(authPath2, authBytes2);
  const record2 = await createToolingRootSuccessor({ prepared:prepared2, planSha256:f.planSha256, workflowSha256:f.workflowSha256, releaseDir:f.releaseDir, ownerAuthorizationPath:authPath2 });
  const chain2 = await validateToolingRootSuccessorChain({ original:f.original, releaseDir:f.releaseDir, toolingRoot:secondRoot });
  assert.equal(chain2.successor.sequence, 2);
  assert.equal(chain2.successor.successorToolingRoot.commit, record2.successorToolingRoot.commit);
});

test('successor binding rejects wrong owner challenge, altered diff, missing authorization, and source substitution', async t => {
  const f = await successorFixture(t);
  const prepared = await prepareToolingRootSuccessor({ original:f.original, releaseDir:f.releaseDir, toolingRoot:f.successorRoot });
  const { proposalSha256, challenge } = toolingSuccessorChallenge({ planSha256:f.planSha256, workflowSha256:f.workflowSha256,
    previousBindingSha256:prepared.previousBindingSha256, sequence:prepared.sequence, sourceRoot:f.original.sourceRoot,
    previousCommit:f.original.toolingRoot.commit, successor:prepared.current, diff:prepared.diff });
  const auth = { schema:'pcm-tooling-root-successor-authorization/v1', releasePlanSha256:f.planSha256,
    workflowSha256:f.workflowSha256, proposalSha256, challenge, approver:'Synthetic Owner', approvedAtUtc:new Date().toISOString() };
  const authBytes = Buffer.from(JSON.stringify(auth, null, 2) + '\n'), authSha=sha(authBytes);
  const authPath = join(f.releaseDir, `owner-authorization-tooling-successor-0001-${authSha.slice(0,12)}.json`);
  await writeFile(authPath, authBytes);
  await assert.rejects(createToolingRootSuccessor({ prepared, planSha256:f.planSha256, workflowSha256:f.workflowSha256, releaseDir:f.releaseDir, ownerAuthorizationPath:authPath.replace('0001-', '0002-') }), /not canonical/);
  await assert.rejects(createToolingRootSuccessor({ prepared:{ ...prepared, diff:{ ...prepared.diff, sha256:'f'.repeat(64) } }, planSha256:f.planSha256, workflowSha256:f.workflowSha256, releaseDir:f.releaseDir, ownerAuthorizationPath:authPath }), /exact tooling successor proposal/);
  await rm(authPath);
  await assert.rejects(createToolingRootSuccessor({ prepared, planSha256:f.planSha256, workflowSha256:f.workflowSha256, releaseDir:f.releaseDir, ownerAuthorizationPath:authPath }), /ENOENT/);
  f.original.sourceFiles[0].sha256 = 'f'.repeat(64);
  await assert.rejects(prepareToolingRootSuccessor({ original:f.original, releaseDir:f.releaseDir, toolingRoot:f.successorRoot }), /Original source-root binding bytes differ/);
  assert.deepEqual((await readdir(join(f.releaseDir, 'tooling-root-successors')).catch(() => [])), []);
});

test('successor chain rejects modified historical records and does not accept an unapproved later commit', async t => {
  const f = await successorFixture(t);
  const prepared = await prepareToolingRootSuccessor({ original:f.original, releaseDir:f.releaseDir, toolingRoot:f.successorRoot });
  const { proposalSha256, challenge } = toolingSuccessorChallenge({ planSha256:f.planSha256, workflowSha256:f.workflowSha256,
    previousBindingSha256:prepared.previousBindingSha256, sequence:prepared.sequence, sourceRoot:f.original.sourceRoot,
    previousCommit:f.original.toolingRoot.commit, successor:prepared.current, diff:prepared.diff });
  const auth = { schema:'pcm-tooling-root-successor-authorization/v1', releasePlanSha256:f.planSha256,
    workflowSha256:f.workflowSha256, proposalSha256, challenge, approver:'Synthetic Owner', approvedAtUtc:new Date().toISOString() };
  const authBytes = Buffer.from(JSON.stringify(auth, null, 2) + '\n'), authSha=sha(authBytes);
  const authPath = join(f.releaseDir, `owner-authorization-tooling-successor-0001-${authSha.slice(0,12)}.json`);
  await writeFile(authPath, authBytes);
  const made = await createToolingRootSuccessor({ prepared, planSha256:f.planSha256, workflowSha256:f.workflowSha256, releaseDir:f.releaseDir, ownerAuthorizationPath:authPath });
  const unapprovedRoot = join(tmpdir(), `pcm-tooling-unapproved-${process.pid}-${Math.random().toString(16).slice(2)}`);
  git(f.toolingRoot, 'worktree', 'add', '-b', 'codex/tooling-unapproved', unapprovedRoot, made.successorToolingRoot.commit);
  t.after(() => { spawnSync('git', ['-C', f.toolingRoot, 'worktree', 'remove', '--force', unapprovedRoot], { encoding:'utf8', windowsHide:true }); });
  await writeFile(join(unapprovedRoot, 'tools', 'runner.mjs'), 'export const runner = "unapproved later update";\n');
  git(unapprovedRoot, 'add', '.'); git(unapprovedRoot, 'commit', '-m', 'unapproved later tooling fixture');
  await assert.rejects(validateToolingRootSuccessorChain({ original:f.original, releaseDir:f.releaseDir, toolingRoot:unapprovedRoot }), /no owner-authorized successor binding/);
  const recordPath = join(f.releaseDir, 'tooling-root-successors', made.path.split(/[\\/]/).at(-1));
  const tampered = JSON.parse(await readFile(recordPath, 'utf8')); tampered.diff.sha256='0'.repeat(64);
  const badBytes = Buffer.from(JSON.stringify(tampered, null, 2) + '\n'); await writeFile(recordPath + '.bad', badBytes);
  await assert.rejects(prepareToolingRootSuccessor({ original:f.original, releaseDir:f.releaseDir, toolingRoot:f.successorRoot }), /unrecognized file/);
  await rm(recordPath + '.bad'); await writeFile(recordPath, badBytes);
  await assert.rejects(prepareToolingRootSuccessor({ original:f.original, releaseDir:f.releaseDir, toolingRoot:f.successorRoot }), /filename does not match/);
});
