import { protectOperation, markOperationEffect } from './operation-coordinator.mjs';
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath, writeFile, readdir, mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';

export const SOURCE_ROOT_BINDING_SCHEMA = 'pcm-independent-source-root-binding/v1';
export const TOOLING_SUCCESSOR_SCHEMA = 'pcm-tooling-root-successor/v1';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = message => { throw new Error(message); };
const samePath = (a, b) => process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);

function cleanRelativeSourcePath(path) {
  if (typeof path !== 'string' || path.includes('\\') || path.startsWith('/') || /^[a-z]:/i.test(path)) fail('Independent source path must be normalized and repository-relative');
  const parts = path.split('/');
  if (parts[0] !== 'tools' || parts.some(part => !part || part === '.' || part === '..' || part.includes('\0'))) fail('Independent source path contains an unsafe segment');
  return parts;
}

function git(root, args) {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 });
  if (result.error || result.status !== 0) fail('Could not verify the Git identity of an independent source or tooling root');
  return result.stdout.trim();
}

function gitBytes(root, args) {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'buffer', windowsHide: true, timeout: 10000, maxBuffer: 8 * 1024 * 1024 });
  if (result.error || result.status !== 0) fail('Could not verify the Git history of a tooling-root successor');
  return result.stdout;
}

function gitCommonDir(root) {
  const value = git(root, ['rev-parse', '--git-common-dir']);
  return resolve(root, value);
}

function successorDiff(root, previousCommit, nextCommit) {
  if (previousCommit !== nextCommit) {
    const ancestor = spawnSync('git', ['-C', root, 'merge-base', '--is-ancestor', previousCommit, nextCommit], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
    if (ancestor.error || ancestor.status !== 0) fail('Successor tooling commit is not a descendant of the previously bound commit');
  }
  const patch = gitBytes(root, ['diff', '--binary', '--full-index', '--no-ext-diff', previousCommit, nextCommit, '--']);
  if (previousCommit === nextCommit) return { sha256: sha(patch), files: [] };
  const names = gitBytes(root, ['diff', '--name-status', '-z', previousCommit, nextCommit, '--']).toString('utf8').split('\0').filter(Boolean);
  if (!names.length) fail('Tooling successor diff inventory is invalid');
  const files = [];
  const safePath = path => typeof path === 'string' && !!path && !path.startsWith('/') && !path.includes('\\') && !path.split('/').some(part => !part || part === '.' || part === '..' || part.includes('\0'));
  let i = 0;
  while (i < names.length) {
    const status = names[i++];
    if (/^[RC]\d{1,3}$/.test(status)) {
      const from = names[i++], to = names[i++];
      if (!safePath(from) || !safePath(to)) fail('Tooling successor diff contains an unsafe path');
      files.push({ status, from, to });
    } else {
      const path = names[i++];
      if (!/^(?:A|D|M|T)$/.test(status) || !safePath(path)) fail('Tooling successor diff contains an unsafe path or status');
      files.push({ status, path });
    }
  }
  if (i !== names.length) fail('Tooling successor diff inventory is incomplete');
  return { sha256: sha(patch), files };
}

async function inspectRoot(root, expectedCommit, expectedBranch) {
  if (!isAbsolute(root) || !/^[a-f0-9]{40}$/i.test(expectedCommit ?? '')) fail('Independent source root or commit binding is invalid');
  if (typeof expectedBranch !== 'string' || !expectedBranch || expectedBranch === 'HEAD') fail('Independent source root branch binding is invalid');
  const stat = await lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.isReparsePoint?.()) fail('Independent source root must be a real directory');
  const canonical = await realpath(root);
  if (!samePath(root, canonical)) fail('Independent source root is not canonical');
  const gitRoot = git(root, ['rev-parse', '--show-toplevel']);
  if (!samePath(gitRoot, canonical)) fail('Independent source root does not match its Git repository root');
  const commit = git(root, ['rev-parse', 'HEAD']);
  if (commit !== expectedCommit.toLowerCase()) fail('Independent source root Git commit differs from its approved binding');
  const branch = git(root, ['branch', '--show-current']);
  if (branch !== expectedBranch) fail('Independent source root branch differs from its approved binding');
  if (git(root, ['status', '--porcelain'])) fail('Independent source or tooling root has uncommitted changes');
  return { path: canonical, commit, branch };
}

function expectedSourceFiles(workflow, sourceRoot) {
  const files = new Map();
  for (const owner of workflow.owners ?? []) {
    const evidence = owner.independentStaticEvidence;
    if (!evidence) continue;
    for (const [role, paths] of [['source', evidence.sourcePaths], ['reproducibility-test', evidence.reproducibilityTests]]) {
      if (!Array.isArray(paths) || !paths.length) fail(`Independent route ${role} list is missing`);
      for (const relativePath of paths) {
        const parts = cleanRelativeSourcePath(relativePath);
        const absolute = resolve(sourceRoot, ...parts);
        const rel = relative(resolve(sourceRoot), absolute);
        if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) fail('Independent source path escapes its approved root');
        const key = process.platform === 'win32' ? absolute.toLowerCase() : absolute;
        files.set(key, { path: absolute, repositoryPath: relativePath, roles: [...(files.get(key)?.roles ?? []), role] });
      }
    }
  }
  return [...files.values()].sort((a, b) => a.repositoryPath.localeCompare(b.repositoryPath));
}

async function validateSourceFiles(workflow, sourceRoot) {
  const expected = expectedSourceFiles(workflow, sourceRoot);
  if (!expected.length) fail('No independently owned source files require root binding');
  const refs = workflow.verificationFiles ?? [];
  const result = [];
  for (const item of expected) {
    const matches = refs.filter(ref => typeof ref.path === 'string' && samePath(ref.path, item.path));
    const contracts = new Set(matches.map(ref => `${resolve(ref.path)}:${ref.sha256}`));
    if (!matches.length || contracts.size !== 1 || !/^[a-f0-9]{64}$/i.test(matches[0].sha256 ?? '')) fail(`Independent source path is missing or conflicting in immutable release evidence: ${item.repositoryPath}`);
    let cursor = sourceRoot;
    for (const part of item.repositoryPath.split('/')) {
      cursor = join(cursor, part);
      const stat = await lstat(cursor);
      if (stat.isSymbolicLink() || stat.isReparsePoint?.()) fail(`Independent source path contains a link: ${item.repositoryPath}`);
    }
    const bytes = await readFile(item.path);
    if (sha(bytes) !== matches[0].sha256) fail(`Independent source hash differs from immutable release evidence: ${item.repositoryPath}`);
    result.push({ path: item.path, repositoryPath: item.repositoryPath, roles: item.roles, sha256: matches[0].sha256 });
  }
  const testPaths = new Set((workflow.owners ?? []).flatMap(owner => owner.independentStaticEvidence?.reproducibilityTests ?? []).map(path => resolve(sourceRoot, ...cleanRelativeSourcePath(path))));
  const local = JSON.parse(await readFile(join(workflow.runDir, 'local-verification.json'), 'utf8').catch(() => fail('Independent source root binding requires retained local verification')));
  if (!Array.isArray(local.tests) || local.status !== 'PASS') fail('Independent source root binding requires passing retained local verification');
  for (const path of testPaths) {
    const matching = local.tests.filter(test => samePath(test.path, path));
    if (matching.length !== 1 || matching[0].sha256 !== result.find(item => samePath(item.path, path))?.sha256) fail('Independent route reproducibility test was not executed with the bound source bytes');
  }
  return result;
}

export async function createIndependentSourceRootBinding({ workflow, planSha256, workflowSha256, runDir, sourceRoot, sourceCommit, sourceBranch, toolingRoot, toolingCommit, toolingBranch }) {
  if (!/^[a-f0-9]{64}$/i.test(planSha256 ?? '') || !/^[a-f0-9]{64}$/i.test(workflowSha256 ?? '')) fail('Source-root binding requires exact release-plan and workflow hashes');
  const source = await inspectRoot(sourceRoot, sourceCommit, sourceBranch);
  const tooling = await inspectRoot(toolingRoot, toolingCommit, toolingBranch);
  if (samePath(source.path, tooling.path)) fail('Separate source-root binding is only for physically distinct repositories');
  const sourceFiles = await validateSourceFiles({ ...workflow, runDir }, source.path);
  return {
    schema: SOURCE_ROOT_BINDING_SCHEMA, releasePlanSha256: planSha256, workflowSha256,
    sourceRoot: source, toolingRoot: tooling, sourceFiles,
  };
}

export async function validateIndependentSourceRootBinding({ record, workflow, planSha256, workflowSha256, runDir, toolingRoot }) {
  if (!record || record.schema !== SOURCE_ROOT_BINDING_SCHEMA || record.releasePlanSha256 !== planSha256 || record.workflowSha256 !== workflowSha256) fail('Separate source-root binding does not match the immutable release plan and workflow');
  const source = await inspectRoot(record.sourceRoot?.path, record.sourceRoot?.commit, record.sourceRoot?.branch);
  const tooling = await inspectRoot(record.toolingRoot?.path, record.toolingRoot?.commit, record.toolingRoot?.branch);
  if (!samePath(tooling.path, toolingRoot) || samePath(source.path, tooling.path)) fail('Source and tooling roots do not match the supported separate-root arrangement');
  const files = await validateSourceFiles({ ...workflow, runDir }, source.path);
  if (JSON.stringify(files) !== JSON.stringify(record.sourceFiles)) fail('Separate source-root file inventory differs from the immutable release evidence');
  return { recordSha256: sha(Buffer.from(JSON.stringify(record, null, 2) + '\n')), sourceRoot: source, toolingRoot: tooling };
}

export const sourceRootBindingPath = releaseDir => join(resolve(releaseDir), 'independent-source-root-binding.json');
export const toolingSuccessorDirectory = releaseDir => join(resolve(releaseDir), 'tooling-root-successors');

export function toolingSuccessorChallenge({ planSha256, workflowSha256, previousBindingSha256, sequence, sourceRoot, previousCommit, successor, diff }) {
  const proposal = { schema: TOOLING_SUCCESSOR_SCHEMA, sequence, releasePlanSha256: planSha256, workflowSha256, previousBindingSha256, sourceRoot, previousCommit, successor, diff };
  const proposalSha256 = sha(Buffer.from(JSON.stringify(proposal, null, 2) + '\n'));
  return { proposal, proposalSha256, challenge: `APPROVE TOOLING ROOT SUCCESSOR ${planSha256} ${previousCommit} ${successor.commit} ${diff.sha256} ${proposalSha256}` };
}

export async function prepareToolingRootSuccessor({ original, releaseDir, toolingRoot }) {
  const originalBytes = await readFile(sourceRootBindingPath(releaseDir));
  if (sha(originalBytes) !== sha(Buffer.from(JSON.stringify(original, null, 2) + '\n'))) fail('Original source-root binding bytes differ from the retained record');
  const successorsDir = toolingSuccessorDirectory(releaseDir);
  const directoryStat = await lstat(successorsDir).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (directoryStat && (!directoryStat.isDirectory() || directoryStat.isSymbolicLink() || directoryStat.isReparsePoint?.() || !samePath(await realpath(successorsDir), successorsDir))) fail('Tooling successor directory must be a canonical ordinary directory');
  const names = directoryStat ? await readdir(successorsDir) : [];
  const files = names.filter(name => /^tooling-root-successor-\d{4}-[a-f0-9]{12}\.json$/.test(name)).sort();
  if (files.length !== names.length) fail('Tooling successor directory contains an unrecognized file');
  let previous = original, previousBytes = originalBytes;
  for (let index = 0; index < files.length; index++) {
    const expectedName = files[index];
    if (expectedName.match(/^tooling-root-successor-(\d{4})-/)?.[1] !== String(index + 1).padStart(4, '0')) fail('Tooling successor sequence is not contiguous');
    const recordPath = join(successorsDir, expectedName), recordStat = await lstat(recordPath);
    if (!recordStat.isFile() || recordStat.isSymbolicLink() || recordStat.isReparsePoint?.() || !samePath(await realpath(recordPath), recordPath)) fail('Tooling successor record must be a canonical ordinary file');
    const bytes = await readFile(recordPath);
    const row = JSON.parse(bytes.toString('utf8'));
    if (row.sequence !== index + 1 || row.previousBindingSha256 !== sha(previousBytes) || row.releasePlanSha256 !== original.releasePlanSha256 || row.workflowSha256 !== original.workflowSha256 || JSON.stringify(row.sourceRoot) !== JSON.stringify(original.sourceRoot) || JSON.stringify(row.sourceFiles) !== JSON.stringify(original.sourceFiles)) fail('Historical tooling successor chain binding is invalid');
    if (expectedName !== `tooling-root-successor-${String(index + 1).padStart(4, '0')}-${sha(bytes).slice(0, 12)}.json`) fail('Tooling successor filename does not match its immutable record hash');
    const authPath = resolve(row.ownerAuthorization?.path ?? '');
    const expectedAuthName = `owner-authorization-tooling-successor-${String(index + 1).padStart(4, '0')}-${row.ownerAuthorization?.sha256?.slice(0, 12)}.json`;
    if (!insidePath(authPath, releaseDir) || authPath !== join(resolve(releaseDir), expectedAuthName)) fail('Tooling successor authorization path is outside its guarded release directory');
    const authStat = await lstat(authPath);
    if (!authStat.isFile() || authStat.isSymbolicLink() || authStat.isReparsePoint?.() || !samePath(await realpath(authPath), authPath)) fail('Tooling successor authorization must be a canonical ordinary file');
    const authBytes = await readFile(authPath);
    const auth = JSON.parse(authBytes.toString('utf8'));
    if (sha(authBytes) !== row.ownerAuthorization.sha256 || auth.schema !== 'pcm-tooling-root-successor-authorization/v1' || auth.proposalSha256 !== row.proposalSha256 || auth.challenge !== row.challenge || typeof auth.approver !== 'string' || !auth.approver.trim() || auth.approver !== auth.approver.trim() || !Number.isFinite(Date.parse(auth.approvedAtUtc))) fail('Tooling successor owner authorization is missing or mismatched');
    const prior = previous.toolingRoot ?? previous.successorToolingRoot;
    if (JSON.stringify(row.previousToolingRoot) !== JSON.stringify(prior)) fail('Tooling successor does not continue the exact previously bound root');
    if (!samePath(gitCommonDir(row.successorToolingRoot.path), gitCommonDir(prior.path))) fail('Successive tooling roots do not share the approved Git object history');
    const diff = successorDiff(row.successorToolingRoot.path, prior.commit, row.successorToolingRoot.commit);
    if (JSON.stringify(diff) !== JSON.stringify(row.diff)) fail('Authorized tooling changes differ from the committed Git diff');
    const challenge = toolingSuccessorChallenge({ planSha256: row.releasePlanSha256, workflowSha256: row.workflowSha256, previousBindingSha256: row.previousBindingSha256, sequence: row.sequence, sourceRoot: row.sourceRoot, previousCommit: prior.commit, successor: row.successorToolingRoot, diff });
    if (challenge.proposalSha256 !== row.proposalSha256 || challenge.challenge !== row.challenge) fail('Tooling successor approval does not bind its complete path, branch, commit, and diff');
    const inspected = await inspectRoot(row.successorToolingRoot.path, row.successorToolingRoot.commit, row.successorToolingRoot.branch);
    if (JSON.stringify(inspected) !== JSON.stringify(row.successorToolingRoot)) fail('Tooling successor Git identity changed');
    previous = row; previousBytes = bytes;
  }
  const prior = previous.toolingRoot ?? previous.successorToolingRoot;
  const current = await inspectRoot(toolingRoot, git(toolingRoot, ['rev-parse', 'HEAD']), git(toolingRoot, ['branch', '--show-current']));
  if (samePath(current.path, original.sourceRoot.path)) fail('Tooling successor cannot replace or alias the authoritative source root');
  if (samePath(current.path, prior.path) && current.commit === prior.commit && current.branch === prior.branch) {
    return { original, originalSha256: sha(originalBytes), successor: previous === original ? null : previous, current, files };
  }
  const diff = successorDiff(current.path, prior.commit, current.commit);
  return { original, originalSha256: sha(originalBytes), successor: previous === original ? null : previous, current, diff, sequence: files.length + 1, previousBindingSha256: sha(previousBytes), files };
}

export async function validateToolingRootSuccessorChain({ original, releaseDir, toolingRoot }) {
  const prepared = await prepareToolingRootSuccessor({ original, releaseDir, toolingRoot });
  if (prepared.diff) fail('Current tooling root has no owner-authorized successor binding');
  return prepared;
}

function insidePath(path, root) {
  const rel = relative(resolve(root), resolve(path));
  return rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel));
}

async function createToolingRootSuccessorUnprotected({ prepared, planSha256, workflowSha256, releaseDir, ownerAuthorizationPath }) {
  if (!prepared.diff || !prepared.sequence || !ownerAuthorizationPath) fail('Tooling successor proposal is incomplete');
  const { proposal, proposalSha256, challenge } = toolingSuccessorChallenge({ planSha256, workflowSha256, previousBindingSha256: prepared.previousBindingSha256, sequence: prepared.sequence, sourceRoot: prepared.original.sourceRoot, previousCommit: (prepared.successor?.successorToolingRoot ?? prepared.original.toolingRoot).commit, successor: prepared.current, diff: prepared.diff });
  if (!insidePath(ownerAuthorizationPath, releaseDir) || !new RegExp(`^owner-authorization-tooling-successor-${String(prepared.sequence).padStart(4,'0')}-[a-f0-9]{12}\\.json$`).test(resolve(ownerAuthorizationPath).split(/[\\/]/).at(-1))) fail('Tooling successor authorization path is outside its guarded release directory or not canonical');
  const authBytes = await readFile(ownerAuthorizationPath), auth = JSON.parse(authBytes.toString('utf8'));
  if (sha(authBytes).slice(0,12)!==resolve(ownerAuthorizationPath).split(/[\\/]/).at(-1).match(/-([a-f0-9]{12})\.json$/)?.[1] || auth.schema !== 'pcm-tooling-root-successor-authorization/v1' || auth.proposalSha256 !== proposalSha256 || auth.challenge !== challenge || typeof auth.approver !== 'string' || !auth.approver.trim() || auth.approver !== auth.approver.trim()) fail('Owner approval does not match the exact tooling successor proposal');
  if (!insidePath(ownerAuthorizationPath, releaseDir)) fail('Tooling successor authorization must be stored inside the guarded release directory');
  const prior = prepared.successor ?? prepared.original;
  const record = {
    schema: TOOLING_SUCCESSOR_SCHEMA, sequence: prepared.sequence, releasePlanSha256: planSha256, workflowSha256,
    previousBindingSha256: prepared.previousBindingSha256, previousToolingRoot: prior.successorToolingRoot ?? prior.toolingRoot,
    successorToolingRoot: prepared.current, sourceRoot: prepared.original.sourceRoot, sourceFiles: prepared.original.sourceFiles,
    diff: prepared.diff, proposalSha256, challenge,
    ownerAuthorization: { path: resolve(ownerAuthorizationPath), sha256: sha(authBytes) },
    createdAtUtc: auth.approvedAtUtc,
  };
  const directory = toolingSuccessorDirectory(releaseDir);
  await markOperationEffect();
  await mkdir(directory, { recursive: false }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  const bytes = Buffer.from(JSON.stringify(record, null, 2) + '\n');
  const name = `tooling-root-successor-${String(prepared.sequence).padStart(4, '0')}-${sha(bytes).slice(0, 12)}.json`;
  const path = join(directory, name);
  const authName = `owner-authorization-tooling-successor-${String(prepared.sequence).padStart(4, '0')}-${record.ownerAuthorization.sha256.slice(0, 12)}.json`;
  if (resolve(ownerAuthorizationPath) !== join(resolve(releaseDir), authName)) fail('Tooling successor authorization filename is not canonical');
  await writeFile(path, bytes, { flag: 'wx' });
  if (sha(await readFile(path)) !== sha(bytes)) fail('Tooling successor record read-back hash mismatch');
  return { path, sha256: sha(bytes), sequence: prepared.sequence, previousToolingRoot: record.previousToolingRoot, successorToolingRoot: record.successorToolingRoot, sourceFileCount: record.sourceFiles.length };
}

// Authoritative entry points share the environment-wide operation boundary.
export async function createToolingRootSuccessor(options, dependencies = {}) {
  const authPath=options.ownerAuthorizationPath, sequence=options.prepared?.sequence;
  if(!authPath||!sequence||!new RegExp('^owner-authorization-tooling-successor-'+String(sequence).padStart(4,'0')+'-[a-f0-9]{12}\\.json$').test(resolve(authPath).split(/[\\/]/).at(-1))||!samePath(dirname(resolve(authPath)),resolve(options.releaseDir)))
    fail('Tooling successor authorization filename is not canonical');
  return protectOperation({ kind: 'TOOLING_SUCCESSOR', releaseDir: options.releaseDir, identityEvidencePath:options.ownerAuthorizationPath, identity: {} }, () => createToolingRootSuccessorUnprotected(options, dependencies));
}
