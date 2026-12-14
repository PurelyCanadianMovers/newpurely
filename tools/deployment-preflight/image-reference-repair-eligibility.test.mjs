import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { assessHeroImageReferenceRepair, HERO_IMAGE_REPAIR_POLICY, isExactHeroImageBundleChange } from './image-reference-repair-eligibility.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const manifestHash = bytes => `${bytes.length}:${sha(bytes)}`;
const approvedAssetBytes = Buffer.from('verified approved hero asset');
const exactOld = Buffer.from(`<!doctype html><html><head><style>.hero{color:red}</style></head><body><p>Approved hero copy. Planning range $2,400+–$13,000+</p><form action="/contact/" method="get"><input name="from"></form><div class="absolute inset-0 bg-cover bg-center opacity-25" style="background-image:url('${HERO_IMAGE_REPAIR_POLICY.oldImageUrl}')"></div><div class="absolute inset-0 ${HERO_IMAGE_REPAIR_POLICY.oldHorizontalGradient}"></div></body></html>`);
const exactNew = Buffer.from(exactOld.toString()
  .replace(HERO_IMAGE_REPAIR_POLICY.oldImageUrl, HERO_IMAGE_REPAIR_POLICY.replacementUrl)
  .replace(HERO_IMAGE_REPAIR_POLICY.oldImageClass, HERO_IMAGE_REPAIR_POLICY.replacementImageClass)
  .replace(HERO_IMAGE_REPAIR_POLICY.oldHorizontalGradient, HERO_IMAGE_REPAIR_POLICY.replacementHorizontalGradient)
  .replace(`${HERO_IMAGE_REPAIR_POLICY.replacementHorizontalGradient}"></div>`, `${HERO_IMAGE_REPAIR_POLICY.replacementHorizontalGradient}"></div>${HERO_IMAGE_REPAIR_POLICY.bottomGradientHtml}`));
const bundleOld = Buffer.from(Array.from({ length: 24 }, (_, i) =>
  `a.jsx("div",{"data-loc":"client/src/pages/services/Route${i}.tsx:104",className:"absolute inset-0 ${HERO_IMAGE_REPAIR_POLICY.oldHorizontalGradient}"}),`+
  `a.jsx("div",{"data-loc":"client/src/pages/services/Route${i}.tsx:100",className:"absolute inset-0 bg-cover bg-center opacity-25",style:{backgroundImage:"${HERO_IMAGE_REPAIR_POLICY.oldImageUrl}"}})`
).join(String.fromCharCode(10)));
let bundleGradientMatches = 0;
const bundleText = bundleOld.toString()
  .replaceAll(HERO_IMAGE_REPAIR_POLICY.oldImageUrl, HERO_IMAGE_REPAIR_POLICY.replacementUrl)
  .replaceAll(HERO_IMAGE_REPAIR_POLICY.oldImageClass, HERO_IMAGE_REPAIR_POLICY.replacementImageClass)
  .replace(/a\.jsx\("div",\{"data-loc":"client\/src\/pages\/services\/[^"\\]+\.tsx:\d+",className:"absolute inset-0 bg-gradient-to-r from-gray-900\/90 via-gray-900\/70 to-transparent"\}\),/g, match => {
    bundleGradientMatches++;
    return match.replace(HERO_IMAGE_REPAIR_POLICY.oldHorizontalGradient, HERO_IMAGE_REPAIR_POLICY.replacementHorizontalGradient)
      + HERO_IMAGE_REPAIR_POLICY.bottomGradientJsx;
  });
assert.equal(bundleGradientMatches, 24);
const bundleNew = Buffer.from(bundleText);

const fixturePolicy = Object.freeze({
  ...HERO_IMAGE_REPAIR_POLICY,
  acceptedBaselineSha256: 'a'.repeat(64),
  expectedManifestFileCount: 364,
  expectedChangedPageCount: 25,
  expectedChangedFileCount: 26,
  expectedUnchangedFileCount: 338,
  acceptedBundleBytes: bundleOld.length,
  acceptedBundleSha256: sha(bundleOld),
  expectedBundleReplacementCount: 24,
  approvedBundleBytes: bundleNew.length,
  approvedBundleSha256: sha(bundleNew),
  approvedPages: HERO_IMAGE_REPAIR_POLICY.approvedPages,
  replacementAssetSha256: sha(approvedAssetBytes),
});
const fillerPaths = Array.from({ length: 337 }, (_, index) => `site-copy/fixture-${String(index).padStart(3, '0')}.txt`);
const allPaths = [...fixturePolicy.approvedPages.map(page => page.path), fixturePolicy.bundlePath, fixturePolicy.replacementAssetPath, ...fillerPaths];

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'pcm-hero-repair-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const baselineRoot = join(root, 'baseline'), candidateRoot = join(root, 'candidate');
  const baselineBytes = new Map(), candidateBytes = new Map();
  for (const path of allPaths) {
    const bytes = path === fixturePolicy.replacementAssetPath ? Buffer.from(approvedAssetBytes)
      : path === fixturePolicy.bundlePath ? Buffer.from(bundleOld)
      : fixturePolicy.approvedPages.some(page => page.path === path) ? exactOld : Buffer.from(`unchanged ${path}`);
    baselineBytes.set(path, bytes); candidateBytes.set(path, Buffer.from(bytes));
  }
  assert.equal(sha(baselineBytes.get(fixturePolicy.replacementAssetPath)), fixturePolicy.replacementAssetSha256);
  async function writePackage(packageRoot, map) {
    await mkdir(packageRoot, { recursive: true });
    for (const [path, bytes] of map) {
      const target = join(packageRoot, ...path.split('/'));
      await mkdir(join(target, '..'), { recursive: true });
      await writeFile(target, bytes);
    }
  }
  const owners = fixturePolicy.approvedPages.map(page => ({
    path: page.path, route: page.route, owner: 'verified route owner', sourcePath: 'tools/verified-writer.mjs', kind: 'full-page-generator',
  }));
  owners.push({ path: fixturePolicy.bundlePath, owner: 'checked-in asset', sourcePath: fixturePolicy.bundlePath, kind: 'asset' });
  const changed = [
    ...fixturePolicy.approvedPages.map(page => ({ path: page.path, before: manifestHash(exactOld), after: manifestHash(exactNew) })),
    { path: fixturePolicy.bundlePath, before: manifestHash(bundleOld), after: manifestHash(bundleNew) },
  ];
  async function assess({ baselineSha256 = fixturePolicy.acceptedBaselineSha256, files = candidateBytes, registeredOwners = owners, changes = changed } = {}) {
    await writePackage(baselineRoot, baselineBytes);
    await writePackage(candidateRoot, files);
    const baselineFiles = [...baselineBytes].map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: sha(bytes) }));
    const candidateFiles = [...files].map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: sha(bytes) }));
    return assessHeroImageReferenceRepair({ baselineSha256, changes, owners: registeredOwners, baselinePackageRoot: baselineRoot, candidatePackageRoot: candidateRoot, baselineFiles, candidateFiles }, fixturePolicy);
  }
  return { assess, baselineBytes, candidateBytes, owners, changed, policy: fixturePolicy };
}

test('exact 25-page image and approved hero-style transformations plus 24 hash-bound bundle changes pass', async t => {
  const f = await fixture(t);
  for (const page of f.policy.approvedPages) f.candidateBytes.set(page.path, exactNew);
  f.candidateBytes.set(f.policy.bundlePath, bundleNew);
  const result = await f.assess();
  assert.equal(result.status, 'PASS', result.reason);
  assert.equal(result.changedPageCount, 25);
  assert.equal(result.changedBundleCount, 1);
  assert.equal(result.changedBundleReplacementCount, 24);
  assert.equal(result.changedFileCount, 26);
  assert.equal(result.unchangedFileCount, 338);
  assert.equal(result.packageFileCount, 364);
  assert.equal(result.retiredImageFilenameReferencesRemaining, 0);
});

test('wrong bindings, missing owner, unrelated markup, unexpected files, asset drift, and residual references block', async t => {
  const f = await fixture(t);
  for (const page of f.policy.approvedPages) f.candidateBytes.set(page.path, exactNew);
  f.candidateBytes.set(f.policy.bundlePath, bundleNew);
  assert.match((await f.assess({ baselineSha256: 'c'.repeat(64) })).reason, /accepted baseline/);
  assert.match((await f.assess({ registeredOwners: f.owners.slice(1) })).reason, /registered owner/);
  assert.match((await f.assess({ registeredOwners: f.owners.filter(owner => owner.path !== f.policy.bundlePath) })).reason, /registered owner/);
  assert.match((await f.assess({ registeredOwners: f.owners.map(owner => owner.path === f.policy.bundlePath ? { ...owner, kind: 'full-page-generator' } : owner) })).reason, /bundle owner/);
  assert.match((await f.assess({ registeredOwners: [...f.owners, { path: 'site-copy/unauthorized/index.html', route: '/unauthorized/', owner: 'unverified', sourcePath: 'tools/unknown.mjs', kind: 'full-page-generator' }] })).reason, /registered owner/);
  const wrongBefore=[...f.changed];wrongBefore[0]={...wrongBefore[0],before:'0:'.concat('0'.repeat(64))};
  assert.equal((await f.assess({changes:wrongBefore})).status,'BLOCKED','incorrect predecessor file binding');
  const duplicate=[...f.changed];duplicate[1]={...duplicate[1],path:duplicate[0].path};
  assert.equal((await f.assess({changes:duplicate})).status,'BLOCKED','duplicate and omitted route changes');
  assert.equal((await f.assess({changes:[...f.changed.slice(1),{path:'../../outside',before:null,after:'1:'.concat('0'.repeat(64))}]})).status,'BLOCKED','unsafe unregistered path');

  for (const [label, mutate] of [
    ['pricing/text', bytes => Buffer.from(bytes.toString().replace('Approved hero copy.', 'Different page copy.'))],
    ['price text', bytes => Buffer.from(bytes.toString().replace('$2,400+', '$2,500+'))],
    ['html attribute', bytes => Buffer.from(bytes.toString().replace('style="background-image:', 'style="background-color:'))],
    ['styling', bytes => Buffer.from(bytes.toString().replace('color:red', 'color:blue'))],
    ['unapproved hero opacity', bytes => Buffer.from(bytes.toString().replace('bg-no-repeat', 'opacity-25'))],
    ['unapproved hero gradient', bytes => Buffer.from(bytes.toString().replace(f.policy.replacementHorizontalGradient, 'bg-gradient-to-r from-red-900 to-red-100'))],
    ['extra bottom overlay', bytes => Buffer.from(bytes.toString().replace('</body>', `${f.policy.bottomGradientHtml}</body>`))],
    ['form', bytes => Buffer.from(bytes.toString().replace('action="/contact/"', 'action="/other/"'))],
    ['script', bytes => Buffer.from(bytes.toString().replace('</body>', '<script>changed()</script></body>'))],
    ['structure', bytes => Buffer.from(bytes.toString().replace('<p>Planning range', '<section><p>Planning range').replace('</p><form', '</p></section><form'))],
    ['wrong image URL', bytes => Buffer.from(bytes.toString().replace(f.policy.replacementUrl, '/assets/unapproved.webp'))],
  ]) {
    const files = new Map(f.candidateBytes); files.set(f.policy.approvedPages[0].path, mutate(files.get(f.policy.approvedPages[0].path)));
    const result = await f.assess({ files });
    assert.equal(result.status, 'BLOCKED', label);
  }

  const extra = new Map(f.candidateBytes); extra.set('site-copy/unauthorized/index.html', Buffer.from('extra page'));
  const extraChanges = [...f.changed, { path: 'site-copy/unauthorized/index.html', before: null, after: manifestHash(extra.get('site-copy/unauthorized/index.html')) }];
  assert.equal((await f.assess({ files: extra, changes: extraChanges })).status, 'BLOCKED', 'additional unapproved page');
  const extraAsset = new Map(f.candidateBytes); extraAsset.set('site-copy/assets/unapproved.webp', Buffer.from('unapproved asset'));
  assert.equal((await f.assess({ files: extraAsset })).status, 'BLOCKED', 'additional unapproved asset');

  const assetDrift = new Map(f.candidateBytes); assetDrift.set(f.policy.replacementAssetPath, Buffer.from('unapproved asset bytes'));
  assert.equal((await f.assess({ files: assetDrift })).status, 'BLOCKED', 'replacement asset hash drift');

  const residual = new Map(f.candidateBytes); residual.set(fillerPaths[0], Buffer.from(f.policy.retiredImageFilename));
  assert.equal((await f.assess({ files: residual })).status, 'BLOCKED', 'retired filename remains elsewhere in package');
});

test('ordinary changes without the exact image-reference attempt are not eligible under this exception', async t => {
  const f = await fixture(t);
  const unchanged = await f.assess({ changes: [] });
  assert.equal(unchanged.status, 'NOT_APPLICABLE');
  const ordinaryText = new Map(f.candidateBytes);
  ordinaryText.set(f.policy.approvedPages[0].path, Buffer.from(exactOld.toString().replace('approved hero', 'ordinary wording')));
  const result = await f.assess({ files: ordinaryText, changes: [{ path: f.policy.approvedPages[0].path, before: manifestHash(exactOld), after: manifestHash(ordinaryText.get(f.policy.approvedPages[0].path)) }] });
  assert.equal(result.status, 'NOT_APPLICABLE');
});

test('only the exact approved bundle image and hero-style changes qualify for the scoped feature-inference exception', () => {
  assert.equal(isExactHeroImageBundleChange({ path: fixturePolicy.bundlePath, beforeBytes: bundleOld, afterBytes: bundleNew }, fixturePolicy), true);
  assert.equal(isExactHeroImageBundleChange({ path: fixturePolicy.bundlePath, beforeBytes: bundleOld, afterBytes: Buffer.from(bundleNew.toString().replace('Route0.tsx', 'Changed0.tsx')) }, fixturePolicy), false);
  assert.equal(isExactHeroImageBundleChange({ path: 'site-copy/assets/other.js', beforeBytes: bundleOld, afterBytes: bundleNew }, fixturePolicy), false);
  assert.equal(isExactHeroImageBundleChange({ path: fixturePolicy.bundlePath, beforeBytes: bundleOld, afterBytes: bundleOld }, fixturePolicy), false);
});

test('bundle bytes must equal exactly 24 bound image and hero-style changes with no other byte changes', async t => {
  const f = await fixture(t);
  for (const page of f.policy.approvedPages) f.candidateBytes.set(page.path, exactNew);
  f.candidateBytes.set(f.policy.bundlePath, bundleNew);
  assert.equal((await f.assess()).status, 'PASS');

  const wrongCount = Buffer.from(bundleOld.toString().replace(HERO_IMAGE_REPAIR_POLICY.oldImageUrl, HERO_IMAGE_REPAIR_POLICY.replacementUrl));
  const wrongCountCandidate = new Map(f.candidateBytes);
  wrongCountCandidate.set(f.policy.bundlePath, wrongCount);
  assert.equal((await f.assess({ files: wrongCountCandidate })).status, 'BLOCKED', 'bundle with only one replacement is rejected');

  const alteredCandidate = new Map(f.candidateBytes);
  alteredCandidate.set(f.policy.bundlePath, Buffer.from(bundleNew.toString().replace('Route0.tsx', 'Changed0.tsx')));
  assert.equal((await f.assess({ files: alteredCandidate })).status, 'BLOCKED', 'unrelated bundle byte change is rejected');
});

test('registered route identity is checked against the exact approved route mapping', async t => {
  const f = await fixture(t);
  for (const page of f.policy.approvedPages) f.candidateBytes.set(page.path, exactNew);
  f.candidateBytes.set(f.policy.bundlePath, bundleNew);
  const result = await f.assess();
  assert.equal(result.status, 'PASS');
  const owners = [...f.owners]; owners[0] = { ...owners[0], route: '/unregistered-route/' };
  assert.match((await f.assess({ registeredOwners: owners })).reason, /registered source owner/);
});
