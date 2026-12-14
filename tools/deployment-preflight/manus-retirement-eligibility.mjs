import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { canonicalManifest } from './guarded-deployment-runner.mjs';
import { baselineAcceptedLimitations } from './owner-attested-baseline.mjs';

export const MANUS_RETIREMENT_DEPENDENCY = Object.freeze({
  id: 'manus-analytics-umami',
  scriptUrl: 'https://manus-analytics.com/umami',
  endpointUrl: 'https://manus-analytics.com/api/send',
});

export const MANUS_RETIREMENT_INVENTORY_SCHEMA = 'pcm-manus-retirement-inventory/v1';
export const MANUS_RETIREMENT_ELIGIBILITY_SCHEMA = 'pcm-manus-retirement-eligibility/v1';
const REQUIRED_LIMITATIONS = Object.freeze([
  'historical-asset-inventory-owner-attested',
  'gcvl-agent-estimate-cta-production-verification-incomplete',
]);
const ARCHITECTURES = new Set([
  'independent_route',
  'shared_template',
  'application_generated',
  'authoritative_static_html',
  'legacy_generated',
]);
const SOURCE_ROLES = new Set(['writer', 'template', 'application_source', 'static_html', 'test']);
const HEX_64 = /^[a-f0-9]{64}$/;
const HEX_40 = /^[a-f0-9]{40}$/;
const sha = (value) => createHash('sha256').update(value).digest('hex');
const fail = (message) => { throw new Error(`Manus retirement eligibility blocked: ${message}`); };

function canonicalManifestHash(files) { return sha(canonicalManifest(files)); }

function validateManifestEntries(files, label) {
  const seen = new Set();
  const folded = new Set();
  for (const entry of files) {
    if (!entry || !isSafeRepoPath(entry.path) || seen.has(entry.path)
        || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || !HEX_64.test(entry.sha256 ?? '')) fail(`${label} manifest contains an invalid or duplicate entry`);
    const key = entry.path.toLocaleLowerCase('en-US');
    if (folded.has(key)) fail(`${label} manifest contains a case-ambiguous path`);
    seen.add(entry.path); folded.add(key);
  }
}

function isSafeRepoPath(path) {
  return typeof path === 'string' && path.length > 0 && !path.includes('\\')
    && !isAbsolute(path) && !/^[a-z]:/i.test(path)
    && !path.split('/').some((part) => !part || part === '.' || part === '..');
}

function inside(root, path) {
  const rel = relative(resolve(root), resolve(path));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function routeForPagePath(path) {
  if (!path.startsWith('site-copy/') || !path.endsWith('.html')) return null;
  const route = path === 'site-copy/index.html' ? '/' : `/${path.slice('site-copy/'.length).replace(/(?:index)?\.html$/, '')}`;
  return route.endsWith('/') ? route : `${route}/`;
}

function exactManusScriptCount(html) {
  const matcher = /<script\b(?=[^>]*\bsrc\s*=\s*["']https:\/\/manus-analytics\.com\/umami["'])[^>]*>[\s\S]*?<\/script\s*>/gi;
  return [...html.matchAll(matcher)].length;
}

function removeExactManusScripts(html) {
  const matcher = /<script\b(?=[^>]*\bsrc\s*=\s*["']https:\/\/manus-analytics\.com\/umami["'])[^>]*>[\s\S]*?<\/script\s*>/gi;
  const count = [...html.matchAll(matcher)].length;
  return { html: html.replace(matcher, ''), count };
}

function gitFileAt(root, commit, path) {
  const result = spawnSync('git', ['show', `${commit}:${path}`], { cwd: root, encoding: null, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0 || !Buffer.isBuffer(result.stdout)) fail(`source predecessor does not contain ${path}`);
  return result.stdout;
}

/**
 * Specialized, removal-only eligibility for the named Manus dependency.
 * This deliberately does not alter assessLimitedBaselineChangeImpact().
 */
export async function assessManusRetirementEligibility({
  baseline,
  baselineBytes,
  selectedBaselineSha256,
  baselinePackageRoot,
  candidatePackageRoot,
  baselineManifestFiles,
  candidateManifestFiles,
  candidateManifestSha256,
  ownershipInventory,
  repositoryRoot,
  localTestPaths = [],
}) {
  if (!baseline || !Buffer.isBuffer(baselineBytes) || !HEX_64.test(selectedBaselineSha256 ?? '')
      || sha(baselineBytes) !== selectedBaselineSha256) fail('accepted predecessor baseline hash does not match the selected baseline');
  if (baseline.file_hashes?.length !== 364 || baselineManifestFiles?.length !== 364
      || candidateManifestFiles?.length !== 364) fail('predecessor and candidate must each contain exactly 364 manifest files');
  if (!Array.isArray(baselineManifestFiles) || !Array.isArray(candidateManifestFiles)) fail('package manifests are missing');

  validateManifestEntries(baselineManifestFiles, 'predecessor');
  validateManifestEntries(candidateManifestFiles, 'candidate');
  const predecessorManifestSha256 = canonicalManifestHash(baselineManifestFiles);
  const computedCandidateManifestSha256 = canonicalManifestHash(candidateManifestFiles);
  if (candidateManifestSha256 !== computedCandidateManifestSha256) fail('candidate manifest binding is incorrect');

  const inventory = ownershipInventory;
  if (!inventory || inventory.schema !== MANUS_RETIREMENT_INVENTORY_SCHEMA
      || JSON.stringify(inventory.dependency) !== JSON.stringify(MANUS_RETIREMENT_DEPENDENCY)) fail('inventory does not bind the exact approved Manus dependency');
  if (inventory.predecessor?.baselineSha256 !== selectedBaselineSha256
      || inventory.predecessor?.manifestSha256 !== predecessorManifestSha256
      || inventory.candidateManifestSha256 !== computedCandidateManifestSha256) fail('inventory predecessor or candidate binding is incorrect');
  if (!HEX_40.test(inventory.sourceBaseCommit ?? '') || !Array.isArray(inventory.pages) || !Array.isArray(inventory.sourceFiles)) fail('source ownership inventory is incomplete');

  const classifiedLimitations = new Set(baselineAcceptedLimitations(baseline));
  const behavioral = baseline.behavioralLimitations ?? [];
  const resolved = baseline.resolvedBehavioralLimitations ?? [];
  for (const id of REQUIRED_LIMITATIONS) {
    const explicit = behavioral.filter((item) => item?.id === id);
    const retired = resolved.some((item) => item === id || item?.id === id);
    if (!classifiedLimitations.has(id) || retired || explicit.length > 1
        || explicit.some((item) => item.status !== 'INCOMPLETE')
        || (id === 'gcvl-agent-estimate-cta-production-verification-incomplete' && explicit.length !== 1)) {
      fail('inherited limitation is missing, misclassified, or retired: ' + id);
    }
  }

  const baselineEntries = new Map(baselineManifestFiles.map((entry) => [entry.path, entry]));
  const candidateEntries = new Map(candidateManifestFiles.map((entry) => [entry.path, entry]));
  const baselineRecords = new Map(baseline.file_hashes.map((entry) => [entry.path, entry]));
  if (baselineEntries.size !== 364 || candidateEntries.size !== 364 || baselineRecords.size !== 364
      || [...baselineEntries.keys()].some((path) => !candidateEntries.has(path) || !baselineRecords.has(path))) fail('package path inventory differs from the accepted 364-file predecessor');

  const oldBytes = new Map();
  const newBytes = new Map();
  const changedPaths = [];
  const baselineDependencyFiles = [];
  for (const [path, entry] of baselineEntries) {
    const record = baselineRecords.get(path);
    if (record.bytes !== entry.bytes || record.sha256 !== entry.sha256) fail(`predecessor manifest differs from accepted baseline: ${path}`);
    const before = await readFile(resolve(baselinePackageRoot, ...path.split('/')));
    const after = await readFile(resolve(candidatePackageRoot, ...path.split('/')));
    if (before.length !== entry.bytes || sha(before) !== entry.sha256) fail(`predecessor package integrity mismatch: ${path}`);
    const candidateEntry = candidateEntries.get(path);
    if (after.length !== candidateEntry.bytes || sha(after) !== candidateEntry.sha256) fail(`candidate package integrity mismatch: ${path}`);
    oldBytes.set(path, before);
    newBytes.set(path, after);
    if (!before.equals(after)) changedPaths.push(path);
    if (before.toString('utf8').includes(MANUS_RETIREMENT_DEPENDENCY.scriptUrl)) baselineDependencyFiles.push(path);
    if (before.toString('utf8').includes(MANUS_RETIREMENT_DEPENDENCY.endpointUrl)) fail(`Manus send endpoint is embedded in a production package file: ${path}`);
  }

  const affectedPagePaths = baselineDependencyFiles.filter((path) => routeForPagePath(path));
  if (affectedPagePaths.length !== baselineDependencyFiles.length || !affectedPagePaths.length) fail('Manus reference exists outside an affected HTML page');
  const affectedSet = new Set(affectedPagePaths);
  if (changedPaths.length !== affectedPagePaths.length || changedPaths.some((path) => !affectedSet.has(path))) fail('candidate changes exceed the exact affected-page inventory');

  const inventoryPageMap = new Map();
  for (const page of inventory.pages) {
    if (!page || !affectedSet.has(page.path) || inventoryPageMap.has(page.path)) fail('inventory contains an unapproved or duplicate page path');
    if (page.ownershipStatus !== 'VERIFIED' || !ARCHITECTURES.has(page.architecture)
        || typeof page.ownerId !== 'string' || !page.ownerId.trim()
        || !Array.isArray(page.sourcePaths) || !page.sourcePaths.length
        || !Array.isArray(page.testPaths) || !page.testPaths.length) fail(`page ownership is unresolved: ${page?.path ?? '(missing path)'}`);
    inventoryPageMap.set(page.path, page);
  }
  if (inventoryPageMap.size !== affectedSet.size || affectedPagePaths.some((path) => !inventoryPageMap.has(path))) fail('affected-page ownership inventory is incomplete');

  const sourceMap = new Map();
  for (const source of inventory.sourceFiles) {
    if (!source || !isSafeRepoPath(source.path) || sourceMap.has(source.path)
        || !SOURCE_ROLES.has(source.role) || !HEX_64.test(source.beforeSha256 ?? '')
        || !HEX_64.test(source.afterSha256 ?? '')) fail('source evidence contains an invalid or duplicate file record');
    const current = resolve(repositoryRoot, ...source.path.split('/'));
    if (!inside(repositoryRoot, current)) fail('source evidence escapes the tooling/source checkout');
    const after = await readFile(current);
    if (sha(after) !== source.afterSha256) fail(`source evidence hash mismatch: ${source.path}`);
    const before = gitFileAt(repositoryRoot, inventory.sourceBaseCommit, source.path);
    if (sha(before) !== source.beforeSha256) fail(`source predecessor hash mismatch: ${source.path}`);
    if (source.role !== 'test') {
      const text = after.toString('utf8');
      if (text.includes(MANUS_RETIREMENT_DEPENDENCY.scriptUrl) || text.includes(MANUS_RETIREMENT_DEPENDENCY.endpointUrl)) fail(`source can reintroduce the retired dependency: ${source.path}`);
    } else if (!source.path.startsWith('tools/') || !/\.test\.mjs$/.test(source.path)) {
      fail(`source regression test is not an approved repository test: ${source.path}`);
    }
    sourceMap.set(source.path, source);
  }
  const executedTests = new Set(localTestPaths.map((path) => resolve(path)));
  for (const page of inventory.pages) {
    for (const sourcePath of page.sourcePaths) {
      if (!isSafeRepoPath(sourcePath) || !sourceMap.has(sourcePath) || sourceMap.get(sourcePath).role === 'test') fail(`page source is not hash-bound: ${page.path}`);
    }
    for (const testPath of page.testPaths) {
      if (!isSafeRepoPath(testPath) || sourceMap.get(testPath)?.role !== 'test'
          || !executedTests.has(resolve(repositoryRoot, ...testPath.split('/')))) fail(`page ownership regression test was not executed: ${page.path}`);
    }
    const after = newBytes.get(page.path).toString('utf8');
    const before = oldBytes.get(page.path).toString('utf8');
    const removed = removeExactManusScripts(before);
    if (!removed.count || after !== removed.html || exactManusScriptCount(after)) fail(`page change is not only exact Manus script deletion: ${page.path}`);
  }

  for (const [path, bytes] of newBytes) {
    const text = bytes.toString('utf8');
    if (text.includes(MANUS_RETIREMENT_DEPENDENCY.scriptUrl) || text.includes(MANUS_RETIREMENT_DEPENDENCY.endpointUrl)) fail(`candidate still contains the retired dependency: ${path}`);
  }

  const architectureCounts = {};
  for (const page of inventory.pages) architectureCounts[page.architecture] = (architectureCounts[page.architecture] ?? 0) + 1;
  return Object.freeze({
    schema: MANUS_RETIREMENT_ELIGIBILITY_SCHEMA,
    status: 'PASS',
    dependency: MANUS_RETIREMENT_DEPENDENCY,
    predecessor: { baselineSha256: selectedBaselineSha256, manifestSha256: predecessorManifestSha256, fileCount: 364 },
    candidate: { manifestSha256: computedCandidateManifestSha256, fileCount: 364 },
    affectedPageCount: affectedPagePaths.length,
    changedPaths: [...changedPaths].sort(),
    ownershipArchitectureCounts: architectureCounts,
    inheritedLimitations: [...REQUIRED_LIMITATIONS],
    limitationRetirement: 'NOT_AUTHORIZED',
  });
}
