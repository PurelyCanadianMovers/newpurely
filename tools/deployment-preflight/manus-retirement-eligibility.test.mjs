import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import {
  assessManusRetirementEligibility,
  MANUS_RETIREMENT_DEPENDENCY,
  MANUS_RETIREMENT_INVENTORY_SCHEMA,
} from './manus-retirement-eligibility.mjs';
import { baselineAcceptedLimitations } from './owner-attested-baseline.mjs';
import { canonicalManifest, scanCandidate } from './guarded-deployment-runner.mjs';

const sha = (value) => createHash('sha256').update(value).digest('hex');
const assertGit = (args, cwd) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr || `git ${args.join(' ')} failed`);
  return result.stdout.trim();
};
const candidateManifestHash = (files) => sha(canonicalManifest(files));

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'pcm-manus-retirement-'));
  const baselineRoot = join(root, 'baseline-package');
  const candidateRoot = join(root, 'candidate-package');
  const sourceRoot = join(root, 'source');
  await mkdir(baselineRoot, { recursive: true });
  await mkdir(candidateRoot, { recursive: true });
  await mkdir(join(sourceRoot, 'tools'), { recursive: true });
  const affectedPaths = Array.from({ length: 100 }, (_, i) => `site-copy/page-${String(i).padStart(3, '0')}/index.html`);
  const predecessorHtml = '<html><head><link rel="stylesheet" href="/assets/site.css"><script defer src="https://manus-analytics.com/umami"></script><script async src="https://www.googletagmanager.com/gtag/js?id=G-V391NLDX70"></script></head><body><form action="/contact/" method="get"><input name="from"><button>Estimate</button></form></body></html>';
  const expectedHtml = predecessorHtml.replace('<script defer src="https://manus-analytics.com/umami"></script>', '');
  const allPaths = [...affectedPaths, 'site-copy/contact/index.html'];
  for (let i = 0; i < 260; i++) allPaths.push(`assets/other-${String(i).padStart(3, '0')}.dat`);
  allPaths.push('site-copy/_redirects', 'worker/index.mjs', 'wrangler.toml');
  allPaths[101] = 'site-copy/coquitlam/index.html';
  allPaths[102] = 'site-copy/coquitlam-bc/index.html';
  assert.equal(allPaths.length, 364);
  const baselineFiles = [];
  const candidateFiles = [];
  for (const path of allPaths.sort((a, b) => a.localeCompare(b, 'en'))) {
    const before = affectedPaths.includes(path) ? predecessorHtml : path === 'site-copy/contact/index.html' ? '<html><body>Contact</body></html>' : `payload:${path}`;
    const after = affectedPaths.includes(path) ? expectedHtml : before;
    const beforeBuffer = Buffer.from(before), afterBuffer = Buffer.from(after);
    await mkdir(join(baselineRoot, path, '..'), { recursive: true });
    await mkdir(join(candidateRoot, path, '..'), { recursive: true });
    await writeFile(join(baselineRoot, path), beforeBuffer);
    await writeFile(join(candidateRoot, path), afterBuffer);
    baselineFiles.push({ path, bytes: beforeBuffer.length, sha256: sha(beforeBuffer) });
    candidateFiles.push({ path, bytes: afterBuffer.length, sha256: sha(afterBuffer) });
  }
  const templatePath = 'tools/template.html';
  const writerPath = 'tools/writer.mjs';
  const testPath = 'tools/retirement.test.mjs';
  await writeFile(join(sourceRoot, templatePath), '<html><script src="https://manus-analytics.com/umami"></script></html>');
  await writeFile(join(sourceRoot, writerPath), 'const anchor = "https://manus-analytics.com/umami";\n');
  await writeFile(join(sourceRoot, testPath), 'import test from "node:test"; test("retirement", () => {});\n');
  assertGit(['init', '-q'], sourceRoot);
  assertGit(['add', '.'], sourceRoot);
  assertGit(['-c', 'user.name=PCM Test', '-c', 'user.email=pcm-test@example.invalid', 'commit', '-qm', 'source predecessor'], sourceRoot);
  const sourceBaseCommit = assertGit(['rev-parse', 'HEAD'], sourceRoot);
  await writeFile(join(sourceRoot, templatePath), '<html></html>');
  await writeFile(join(sourceRoot, writerPath), 'const anchor = null;\n');
  const sourceFiles = [];
  for (const [path, role] of [[templatePath, 'template'], [writerPath, 'writer'], [testPath, 'test']]) {
    const before = assertGit(['show', `${sourceBaseCommit}:${path}`], sourceRoot);
    const after = await readFile(join(sourceRoot, path));
    sourceFiles.push({ path, role, beforeSha256: sha(Buffer.from(before + '\n')), afterSha256: sha(after) });
  }
  // `git show` returns the original bytes without changing them; compute hashes from those exact bytes.
  for (const source of sourceFiles) {
    const result = spawnSync('git', ['show', `${sourceBaseCommit}:${source.path}`], { cwd: sourceRoot, encoding: null, windowsHide: true });
    source.beforeSha256 = sha(result.stdout);
  }
  const pages = affectedPaths.map((path) => ({
    path,
    ownershipStatus: 'VERIFIED',
    architecture: 'shared_template',
    ownerId: 'shared-page-template',
    sourcePaths: [templatePath, writerPath],
    testPaths: [testPath],
  }));
  const baselineRecord = { schema: 'pcm-test-baseline', file_hashes: baselineFiles,
    evidence_classifications: { independently_verified: { compatibility_flags: { status: 'PASS' } } },
    behavioralLimitations: [
      { id: 'gcvl-agent-estimate-cta-production-verification-incomplete', status: 'INCOMPLETE' },
    ],
    resolvedBehavioralLimitations: [],
  };
  const baselineBytes = Buffer.from(JSON.stringify(baselineRecord));
  const baselineSha256 = sha(baselineBytes);
  const inventory = {
    schema: MANUS_RETIREMENT_INVENTORY_SCHEMA,
    dependency: MANUS_RETIREMENT_DEPENDENCY,
    predecessor: { baselineSha256, manifestSha256: candidateManifestHash(baselineFiles) },
    candidateManifestSha256: candidateManifestHash(candidateFiles),
    sourceBaseCommit,
    pages,
    sourceFiles,
  };
  baselineFiles.splice(0, baselineFiles.length, ...(await scanCandidate(baselineRoot)).files);
  candidateFiles.splice(0, candidateFiles.length, ...(await scanCandidate(candidateRoot)).files);
  inventory.predecessor.manifestSha256 = candidateManifestHash(baselineFiles);
  inventory.candidateManifestSha256 = candidateManifestHash(candidateFiles);
  return {
    root, baselineRoot, candidateRoot, sourceRoot, affectedPaths, baselineFiles, candidateFiles,
    baseline: baselineRecord, baselineBytes, baselineSha256, inventory,
    async assess(overrides = {}) {
      return assessManusRetirementEligibility({
        baseline: this.baseline,
        baselineBytes: this.baselineBytes,
        selectedBaselineSha256: this.baselineSha256,
        baselinePackageRoot: this.baselineRoot,
        candidatePackageRoot: this.candidateRoot,
        baselineManifestFiles: this.baselineFiles,
        candidateManifestFiles: this.candidateFiles,
        candidateManifestSha256: candidateManifestHash(this.candidateFiles),
        ownershipInventory: this.inventory,
        repositoryRoot: this.sourceRoot,
        localTestPaths: [join(this.sourceRoot, testPath)],
        ...overrides,
      });
    },
    async refreshCandidate() {
      this.candidateFiles = [];
      for (const path of [...allPaths].sort((a, b) => a.localeCompare(b, 'en'))) {
        const bytes = await readFile(join(this.candidateRoot, path));
        this.candidateFiles.push({ path, bytes: bytes.length, sha256: sha(bytes) });
      }
      this.inventory.candidateManifestSha256 = candidateManifestHash(this.candidateFiles);
    },
    async close() { await rm(root, { recursive: true, force: true }); },
  };
}

test('classifies the production-shaped baseline limitations without retirement authority', async (t) => {
  const f = await fixture(); t.after(() => f.close());
  assert.deepEqual(baselineAcceptedLimitations(f.baseline), [
    'historical-asset-inventory-owner-attested',
    'gcvl-agent-estimate-cta-production-verification-incomplete',
  ]);
  assert.equal(f.baseline.behavioralLimitations.some((item) => item.id === 'historical-asset-inventory-owner-attested'), false);
  const result = await f.assess();
  assert.equal(result.status, 'PASS');
  assert.equal(result.limitationRetirement, 'NOT_AUTHORIZED');
});

test('strictly qualifies exact removal across the complete 364-file package while retaining limitations', async (t) => {
  const f = await fixture(); t.after(() => f.close());
  const result = await f.assess();
  assert.equal(result.status, 'PASS');
  assert.equal(result.affectedPageCount, 100);
  assert.equal(result.changedPaths.length, 100);
  assert.equal(result.limitationRetirement, 'NOT_AUTHORIZED');
});

test('uses guarded manifest serialization and deterministic scan order', async (t) => {
  const f = await fixture(); t.after(() => f.close());
  const first = await scanCandidate(f.candidateRoot);
  const second = await scanCandidate(f.candidateRoot);
  assert.deepEqual(first.files, second.files);
  assert.equal(candidateManifestHash(first.files), f.inventory.candidateManifestSha256);
  const sorted = [...first.files].sort((a, b) => a.path.localeCompare(b.path, 'en'));
  assert.notDeepEqual(first.files, sorted);
  assert.notEqual(candidateManifestHash(first.files), candidateManifestHash(sorted));
  assert.deepEqual(canonicalManifest(first.files), Buffer.from(JSON.stringify({ schema: 'pcm-release-candidate-manifest/v1', files: first.files }, null, 2) + '\n'));
  assert.equal((await f.assess()).status, 'PASS');
});

test('rejects incorrect predecessor and candidate manifest bindings', async (t) => {
  const f = await fixture(); t.after(() => f.close());
  await assert.rejects(f.assess({ selectedBaselineSha256: '0'.repeat(64) }), /accepted predecessor baseline hash/);
  await assert.rejects(f.assess({ candidateManifestSha256: 'f'.repeat(64) }), /candidate manifest binding/);
});

test('rejects missing, added, renamed, duplicate, and unsafe manifest paths', async (t) => {
  const f = await fixture(); t.after(() => f.close());
  await assert.rejects(f.assess({ candidateManifestFiles: f.candidateFiles.slice(1) }), /exactly 364 manifest files/);
  await assert.rejects(f.assess({ candidateManifestFiles: [...f.candidateFiles, f.candidateFiles[0]] }), /exactly 364 manifest files/);
  const renamed = f.candidateFiles.map((entry) => ({ ...entry }));
  renamed[0].path = 'site-copy/renamed/index.html';
  const renamedHash = candidateManifestHash(renamed);
  const originalInventoryHash = f.inventory.candidateManifestSha256;
  f.inventory.candidateManifestSha256 = renamedHash;
  await assert.rejects(f.assess({ candidateManifestFiles: renamed, candidateManifestSha256: renamedHash }), /package path inventory differs/);
  f.inventory.candidateManifestSha256 = originalInventoryHash;
  const duplicate = f.candidateFiles.map((entry) => ({ ...entry }));
  duplicate[1].path = duplicate[0].path;
  await assert.rejects(f.assess({ candidateManifestFiles: duplicate, candidateManifestSha256: candidateManifestHash(duplicate) }), /invalid or duplicate entry/);
  const unsafe = f.candidateFiles.map((entry) => ({ ...entry }));
  unsafe[0].path = '../outside';
  await assert.rejects(f.assess({ candidateManifestFiles: unsafe, candidateManifestSha256: candidateManifestHash(unsafe) }), /invalid or duplicate entry/);
});

test('rejects incomplete inventory and unresolved source ownership', async (t) => {
  const f = await fixture(); t.after(() => f.close());
  const original = f.inventory.pages;
  f.inventory.pages = original.slice(1);
  await assert.rejects(f.assess(), /affected-page ownership inventory is incomplete/);
  f.inventory.pages = original;
  f.inventory.pages[0] = { ...original[0], ownershipStatus: 'UNRESOLVED' };
  await assert.rejects(f.assess(), /page ownership is unresolved/);
});

test('rejects any unapproved package change, including form and tracking edits', async (t) => {
  const f = await fixture(); t.after(() => f.close());
  const contact = join(f.candidateRoot, 'site-copy/contact/index.html');
  await writeFile(contact, '<html><body>changed contact</body></html>');
  await assert.rejects(f.assess(), /candidate package integrity mismatch/);
});

test('rejects added or replacement analytics/runtime references and form changes', async (t) => {
  const f = await fixture(); t.after(() => f.close());
  const page = join(f.candidateRoot, f.affectedPaths[0]);
  const valid = await readFile(page, 'utf8');
  await writeFile(page, valid.replace('</head>', '<script src="https://new-tracker.example/analytics.js"></script></head>'));
  await f.refreshCandidate();
  await assert.rejects(f.assess(), /page change is not only exact Manus script deletion/);
  await writeFile(page, valid.replace('action="/contact/"', 'action="/submit/"'));
  await f.refreshCandidate();
  await assert.rejects(f.assess(), /page change is not only exact Manus script deletion/);
  await writeFile(page, valid.replace('</head>', '<script src="https://manus-analytics.com/umami-v2"></script></head>'));
  await f.refreshCandidate();
  await assert.rejects(f.assess(), /page change is not only exact Manus script deletion/);
});

test('rejects missing, misclassified, or retired inherited limitations', async (t) => {
  const f = await fixture(); t.after(() => f.close());
  const original = f.baseline.behavioralLimitations[0].status;
  f.baseline.behavioralLimitations = [];
  await assert.rejects(f.assess(), /inherited limitation is missing, misclassified, or retired/);
  f.baseline.behavioralLimitations = [{ id: 'gcvl-agent-estimate-cta-production-verification-incomplete', status: 'RETIRED' }];
  await assert.rejects(f.assess(), /inherited limitation is missing, misclassified, or retired/);
  f.baseline.behavioralLimitations = [{ id: 'gcvl-agent-estimate-cta-production-verification-incomplete', status: original }];
  f.baseline.resolvedBehavioralLimitations = ['historical-asset-inventory-owner-attested'];
  await assert.rejects(f.assess(), /inherited limitation is missing, misclassified, or retired/);
  f.baseline.resolvedBehavioralLimitations = [];
  f.baseline.behavioralLimitations = [{ id: 'historical-asset-inventory-owner-attested', status: 'RETIRED' }, { id: 'gcvl-agent-estimate-cta-production-verification-incomplete', status: 'INCOMPLETE' }];
  await assert.rejects(f.assess(), /inherited limitation is missing, misclassified, or retired/);
});

