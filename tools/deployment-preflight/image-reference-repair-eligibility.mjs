import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERO_IMAGE_REPAIR_RELEASE_TYPE = 'approved-hero-image-reference-repair';
export const HERO_IMAGE_REPAIR_POLICY_PATH = fileURLToPath(import.meta.url);

const routes = [
  '/bc-to-washington-movers/',
  '/calgary-to-halifax-movers/',
  '/calgary-to-toronto-movers/',
  '/calgary-to-vancouver-movers/',
  '/calgary-to-winnipeg-movers/',
  '/edmonton-to-halifax-movers/',
  '/edmonton-to-montreal-movers/',
  '/edmonton-to-toronto-movers/',
  '/edmonton-to-vancouver-movers/',
  '/edmonton-to-winnipeg-movers/',
  '/halifax-to-calgary-movers/',
  '/halifax-to-edmonton-movers/',
  '/montreal-to-edmonton-movers/',
  '/montreal-to-toronto-movers/',
  '/ottawa-to-toronto-movers/',
  '/toronto-to-calgary-movers/',
  '/toronto-to-edmonton-movers/',
  '/toronto-to-montreal-movers/',
  '/toronto-to-ottawa-movers/',
  '/toronto-to-vancouver-movers/',
  '/vancouver-to-calgary-movers/',
  '/vancouver-to-edmonton-movers/',
  '/vancouver-to-toronto-movers/',
  '/winnipeg-to-calgary-movers/',
  '/winnipeg-to-edmonton-movers/',
];

export const HERO_IMAGE_REPAIR_POLICY = Object.freeze({
  schema: 'pcm-limited-baseline-image-reference-repair-policy/v1',
  releaseType: HERO_IMAGE_REPAIR_RELEASE_TYPE,
  acceptedBaselineSha256: '69a8dad13d70d20cd13a9605e9e0fbd8ba7203bb6339e6c8d56faafa44174413',
  expectedManifestFileCount: 364,
  expectedChangedPageCount: 25,
  expectedChangedFileCount: 26,
  expectedUnchangedFileCount: 338,
  bundlePath: 'site-copy/assets/index-CNBNs70h.js',
  acceptedBundleBytes: 2763290,
  acceptedBundleSha256: 'abe192f98f4777d71344eb875dbcedbeef547c5d9dfff6cb863f6de0d94e0a88',
  expectedBundleReplacementCount: 24,
  expectedPageImageClassChangeCount: 25,
  expectedPageHorizontalGradientChangeCount: 25,
  expectedPageBottomGradientCount: 25,
  expectedBundleImageClassChangeCount: 24,
  expectedBundleHorizontalGradientChangeCount: 24,
  expectedBundleBottomGradientCount: 24,
  oldImageClass: 'bg-cover bg-center opacity-25',
  replacementImageClass: 'bg-cover bg-center bg-no-repeat',
  oldHorizontalGradient: 'bg-gradient-to-r from-gray-900/90 via-gray-900/70 to-transparent',
  replacementHorizontalGradient: 'bg-gradient-to-r from-gray-900/92 via-gray-900/70 to-gray-900/30',
  bottomGradientHtml: '<div class="absolute inset-0 bg-gradient-to-t from-gray-900/60 via-transparent to-transparent"></div>',
  bottomGradientJsx: 'a.jsx("div",{className:"absolute inset-0 bg-gradient-to-t from-gray-900/60 via-transparent to-transparent"}),',
  approvedBundleBytes: 2764562,
  approvedBundleSha256: '155665873f9897eb7cae569e49a2fbe2b9e755cab8f88a484adc1f9630ecceb8',
  oldImageUrl: 'https://d2xsxph8kpxj0f.cloudfront.net/310519663508689911/FhisZ7WXCdcqNnJdX5VyAC/PCM042_4a5c0d20.jpg',
  retiredImageFilename: 'PCM042_4a5c0d20.jpg',
  replacementUrl: '/assets/step44-calgary-winnipeg-hero.webp',
  replacementAssetPath: 'site-copy/assets/step44-calgary-winnipeg-hero.webp',
  replacementAssetSha256: 'bb5d622818d0c5be0e06041f7dfd54ecdb3ff13a50d37881d9d8ab17b2a58677',
  approvedPages: Object.freeze(routes.map((route) => Object.freeze({
    route,
    path: `site-copy/${route.slice(1, -1)}/index.html`,
  }))),
});

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const manifestRef = (bytes) => `${bytes.length}:${sha(bytes)}`;
const jsonSha = (value) => sha(Buffer.from(JSON.stringify(value), 'utf8'));
const asBuffer = (value) => Buffer.isBuffer(value) ? value : Buffer.from(value ?? '');
const count = (bytes, needle) => {
  let total = 0, at = 0;
  while ((at = bytes.indexOf(needle, at)) >= 0) { total++; at += needle.length; }
  return total;
};
const pathMap = (files) => new Map(files.map((file) => [file.path, file]));
const exactKeys = (map, keys) => map.size === keys.length && keys.every((key) => map.has(key));
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function replaceAllBytes(input, search, replacement) {
  const parts = [];
  let cursor = 0, found = 0, at;
  while ((at = input.indexOf(search, cursor)) >= 0) {
    parts.push(input.subarray(cursor, at), replacement);
    cursor = at + search.length;
    found++;
  }
  parts.push(input.subarray(cursor));
  return { bytes: Buffer.concat(parts), count: found };
}
function replaceExactCount(input, search, replacement, expectedCount) {
  const result = replaceAllBytes(input, Buffer.from(search, 'utf8'), Buffer.from(replacement, 'utf8'));
  return result.count === expectedCount ? result.bytes : null;
}
function transformBundleFromAccepted(beforeBytes, policy) {
  let bytes = asBuffer(beforeBytes);
  bytes = replaceExactCount(bytes, policy.oldImageUrl, policy.replacementUrl, policy.expectedBundleReplacementCount);
  if (!bytes) return null;
  bytes = replaceExactCount(bytes, policy.oldImageClass, policy.replacementImageClass, policy.expectedBundleImageClassChangeCount);
  if (!bytes) return null;
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) return null;
  const prefix = escapeRegex('a.jsx("div",{"data-loc":"client/src/pages/services/');
  const suffix = escapeRegex(`",className:"absolute inset-0 ${policy.oldHorizontalGradient}"}),`);
  const pattern = new RegExp(`${prefix}[^\"]+\\.tsx:\\d+${suffix}`, 'g');
  let count = 0;
  const transformed = text.replace(pattern, (match) => {
    count++;
    return match.replace(policy.oldHorizontalGradient, policy.replacementHorizontalGradient) + policy.bottomGradientJsx;
  });
  if (count !== policy.expectedBundleHorizontalGradientChangeCount) return null;
  return Buffer.from(transformed, 'utf8');
}
export function isExactHeroImageBundleChange({ path, beforeBytes, afterBytes }, policy = HERO_IMAGE_REPAIR_POLICY) {
  if (path !== policy.bundlePath) return false;
  const before = asBuffer(beforeBytes), after = asBuffer(afterBytes);
  if (before.length !== policy.acceptedBundleBytes || sha(before) !== policy.acceptedBundleSha256
    || after.length !== policy.approvedBundleBytes || sha(after) !== policy.approvedBundleSha256) return false;
  const oldUrl = Buffer.from(policy.oldImageUrl, 'utf8');
  const oldName = Buffer.from(policy.retiredImageFilename, 'utf8');
  const replacement = Buffer.from(policy.replacementUrl, 'utf8');
  const expected = transformBundleFromAccepted(before, policy);
  return expected !== null
    && count(before, oldName) === policy.expectedBundleReplacementCount
    && count(before, replacement) === 0
    && expected.equals(after)
    && count(after, oldUrl) === 0
    && count(after, oldName) === 0
    && count(after, replacement) === policy.expectedBundleReplacementCount;
}
const safePackagePath = (path) => typeof path === 'string' && path.length > 0 && !path.startsWith('/') && !path.includes('\\')
  && !/^[a-z]:/i.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..');
const blocked = (reason) => ({
  schema: 'pcm-limited-baseline-image-reference-repair/v1',
  status: 'BLOCKED',
  reason,
});

function hasImageDelta(before, after, policy) {
  const oldUrl = Buffer.from(policy.oldImageUrl, 'utf8');
  const oldName = Buffer.from(policy.retiredImageFilename, 'utf8');
  const newUrl = Buffer.from(policy.replacementUrl, 'utf8');
  return count(before, oldUrl) !== count(after, oldUrl)
    || count(before, oldName) !== count(after, oldName)
    || count(before, newUrl) !== count(after, newUrl);
}
/**
 * This is the only limited-baseline markup exception. The workflow calls it
 * with the compiled policy below; the optional policy argument exists only to
 * let regression tests use small synthetic asset bytes and baseline bindings.
 */
export async function assessHeroImageReferenceRepair({
  baselineSha256,
  changes,
  owners,
  baselinePackageRoot,
  candidatePackageRoot,
  baselineFiles,
  candidateFiles,
}, policy = HERO_IMAGE_REPAIR_POLICY) {
  try {
    if (!Array.isArray(changes) || !Array.isArray(owners) || !Array.isArray(baselineFiles) || !Array.isArray(candidateFiles)) {
      return blocked('Required change, owner, or complete package manifest evidence is missing.');
    }
    if ([...baselineFiles, ...candidateFiles].some(file => !file || !safePackagePath(file.path))
      || changes.some(change => !change || !safePackagePath(change.path))) {
      return blocked('The package or change evidence contains an unsafe path.');
    }
    const baselineMap = pathMap(baselineFiles), candidateMap = pathMap(candidateFiles);
    const oldUrlBytes = Buffer.from(policy.oldImageUrl, 'utf8');
    const oldFilenameBytes = Buffer.from(policy.retiredImageFilename, 'utf8');
    const replacementBytes = Buffer.from(policy.replacementUrl, 'utf8');

    let attempted = false;
    for (const change of changes) {
      if (change.before === change.after) continue;
      const prior = baselineMap.get(change.path), next = candidateMap.get(change.path);
      const beforeBytes = prior ? await readFile(join(baselinePackageRoot, ...change.path.split('/'))) : Buffer.alloc(0);
      const afterBytes = next ? await readFile(join(candidatePackageRoot, ...change.path.split('/'))) : Buffer.alloc(0);
      if (hasImageDelta(beforeBytes, afterBytes, policy)) attempted = true;
    }
    if (!attempted) return { schema: 'pcm-limited-baseline-image-reference-repair/v1', status: 'NOT_APPLICABLE' };

    if (baselineSha256 !== policy.acceptedBaselineSha256) return blocked('The accepted baseline is not the baseline authorized by this image-repair policy.');
    if (baselineFiles.length !== policy.expectedManifestFileCount || candidateFiles.length !== policy.expectedManifestFileCount
      || !exactKeys(baselineMap, candidateFiles.map((file) => file.path))
      || !exactKeys(candidateMap, baselineFiles.map((file) => file.path))) {
      return blocked('The predecessor and candidate must contain the same complete approved package inventory.');
    }
    const approvedByPath = new Map(policy.approvedPages.map((page) => [page.path, page]));
    const changed = changes.filter((change) => change.before !== change.after);
    const bundlePath = policy.bundlePath;
    if (changed.length !== policy.expectedChangedFileCount || changes.length !== policy.expectedChangedFileCount) {
      return blocked('The image-repair release must change exactly the 25 approved route pages and the authorized JavaScript bundle.');
    }
    const approvedChangePaths = [...approvedByPath.keys(), bundlePath].sort();
    if (new Set(changes.map((change) => change.path)).size !== changes.length
      || !exactKeys(new Map(changes.map((change) => [change.path, change])), approvedChangePaths)) {
      return blocked('The changed file inventory does not exactly match the 25 approved routes and authorized bundle.');
    }

    const ownersByPath = new Map(owners.map((owner) => [owner.path, owner]));
    const bundleOwner = ownersByPath.get(policy.bundlePath);
    const routeOwners = owners.filter((owner) => owner.path !== policy.bundlePath);
    if (ownersByPath.size !== owners.length || owners.length !== policy.expectedChangedPageCount + 1
      || routeOwners.length !== policy.expectedChangedPageCount || !bundleOwner) {
      return blocked('Every approved route and bundle must have exactly one registered owner.');
    }
    if (bundleOwner.path !== policy.bundlePath || bundleOwner.kind !== 'asset'
      || bundleOwner.sourcePath !== policy.bundlePath || typeof bundleOwner.owner !== 'string' || !bundleOwner.owner.trim()) {
      return blocked('The bundle owner is not the exact registered asset owner.');
    }
    for (const page of policy.approvedPages) {
      const owner = ownersByPath.get(page.path);
      if (!owner || owner.path !== page.path || owner.route !== page.route || typeof owner.owner !== 'string' || !owner.owner.trim()
        || typeof owner.sourcePath !== 'string' || !owner.sourcePath.trim()
        || !['full-page-generator', 'static-finalizer', 'checked-in-static-source'].includes(owner.kind)) {
        return blocked(`The approved route lacks a valid registered source owner: ${page.route}`);
      }
    }

    const actualDiffs = [...new Set([...baselineMap.keys(), ...candidateMap.keys()])].filter((path) => {
      const before = baselineMap.get(path), after = candidateMap.get(path);
      return !before || !after || before.bytes !== after.bytes || before.sha256 !== after.sha256;
    }).sort();
    const approvedPaths = approvedChangePaths;
    if (JSON.stringify(actualDiffs) !== JSON.stringify(approvedPaths)) {
      return blocked('The complete package differs outside the exact 25 approved HTML pages and authorized JavaScript bundle.');
    }

    const baselineAsset = baselineMap.get(policy.replacementAssetPath), candidateAsset = candidateMap.get(policy.replacementAssetPath);
    if (!baselineAsset || !candidateAsset || baselineAsset.sha256 !== policy.replacementAssetSha256
      || candidateAsset.sha256 !== policy.replacementAssetSha256 || baselineAsset.sha256 !== candidateAsset.sha256) {
      return blocked('The approved replacement asset is missing, altered, or has the wrong SHA-256.');
    }
    const assetBytes = await readFile(join(candidatePackageRoot, ...policy.replacementAssetPath.split('/')));
    if (assetBytes.length !== candidateAsset.bytes || sha(assetBytes) !== policy.replacementAssetSha256) {
      return blocked('The replacement asset bytes do not match the verified approved asset.');
    }

    const bundleChange = changes.find((item) => item.path === bundlePath);
    const baselineBundle = baselineMap.get(bundlePath), candidateBundle = candidateMap.get(bundlePath);
    if (!bundleChange || !baselineBundle || !candidateBundle
      || baselineBundle.bytes !== policy.acceptedBundleBytes || baselineBundle.sha256 !== policy.acceptedBundleSha256
      || candidateBundle.bytes !== policy.approvedBundleBytes || candidateBundle.sha256 !== policy.approvedBundleSha256
      || bundleChange.before !== String(baselineBundle.bytes) + ':' + baselineBundle.sha256
      || bundleChange.after !== String(candidateBundle.bytes) + ':' + candidateBundle.sha256) {
      return blocked('The JavaScript bundle is not bound to its exact accepted and authorized repair hashes.');
    }
    const oldBundleBytes = await readFile(join(baselinePackageRoot, ...bundlePath.split('/')));
    const newBundleBytes = await readFile(join(candidatePackageRoot, ...bundlePath.split('/')));
    if (oldBundleBytes.length !== policy.acceptedBundleBytes || sha(oldBundleBytes) !== policy.acceptedBundleSha256
      || newBundleBytes.length !== policy.approvedBundleBytes || sha(newBundleBytes) !== policy.approvedBundleSha256) {
      return blocked('The bundle bytes do not match their exact accepted and authorized hashes.');
    }
    const expectedBundle = transformBundleFromAccepted(oldBundleBytes, policy);
    if (!expectedBundle
      || count(oldBundleBytes, oldFilenameBytes) !== policy.expectedBundleReplacementCount
      || count(oldBundleBytes, replacementBytes) !== 0
      || !expectedBundle.equals(newBundleBytes)
      || count(newBundleBytes, oldUrlBytes) !== 0
      || count(newBundleBytes, oldFilenameBytes) !== 0
      || count(newBundleBytes, replacementBytes) !== policy.expectedBundleReplacementCount) {
      return blocked('The bundle differs beyond the exact 24 approved image and hero-style transformations.');
    }

    const pageEvidence = [];
    for (const page of policy.approvedPages) {
      const change = changes.find((item) => item.path === page.path);
      const beforeRecord = baselineMap.get(page.path), afterRecord = candidateMap.get(page.path);
      if (!change || !beforeRecord || !afterRecord || change.before !== `${beforeRecord.bytes}:${beforeRecord.sha256}`
        || change.after !== `${afterRecord.bytes}:${afterRecord.sha256}`) {
        return blocked(`A route change is not bound to its exact accepted predecessor and candidate bytes: ${page.route}`);
      }
      const beforeBytes = await readFile(join(baselinePackageRoot, ...page.path.split('/')));
      const afterBytes = await readFile(join(candidatePackageRoot, ...page.path.split('/')));
      if (beforeBytes.length !== beforeRecord.bytes || sha(beforeBytes) !== beforeRecord.sha256
        || afterBytes.length !== afterRecord.bytes || sha(afterBytes) !== afterRecord.sha256) {
        return blocked(`A route file differs from its bound package manifest: ${page.route}`);
      }
      if (count(beforeBytes, oldUrlBytes) !== 1 || count(beforeBytes, oldFilenameBytes) !== 1
        || count(beforeBytes, replacementBytes) !== 0) {
        return blocked(`The accepted route does not contain exactly the approved failed image reference: ${page.route}`);
      }
      const oldAt = beforeBytes.indexOf(oldUrlBytes);
      if (count(beforeBytes, Buffer.from(policy.oldImageClass, 'utf8')) !== policy.expectedPageImageClassChangeCount / policy.expectedChangedPageCount
        || count(beforeBytes, Buffer.from(policy.oldHorizontalGradient, 'utf8')) !== policy.expectedPageHorizontalGradientChangeCount / policy.expectedChangedPageCount
        || count(beforeBytes, Buffer.from(policy.bottomGradientHtml, 'utf8')) !== 0) {
        return blocked(`The accepted route does not contain the exact authorized hero styling: ${page.route}`);
      }
      let expectedAfter = Buffer.concat([
        beforeBytes.subarray(0, oldAt),
        replacementBytes,
        beforeBytes.subarray(oldAt + oldUrlBytes.length),
      ]);
      expectedAfter = replaceExactCount(expectedAfter, policy.oldImageClass, policy.replacementImageClass, 1);
      expectedAfter = expectedAfter && replaceExactCount(expectedAfter, policy.oldHorizontalGradient, policy.replacementHorizontalGradient, 1);
      expectedAfter = expectedAfter && replaceExactCount(expectedAfter,
        Buffer.from(policy.replacementHorizontalGradient + '"></div>', 'utf8'),
        Buffer.from(policy.replacementHorizontalGradient + '"></div>' + policy.bottomGradientHtml, 'utf8'), 1);
      if (!expectedAfter || !expectedAfter.equals(afterBytes) || count(afterBytes, oldUrlBytes) !== 0
        || count(afterBytes, oldFilenameBytes) !== 0 || count(afterBytes, replacementBytes) !== 1) {
        return blocked(`A route contains changes beyond the exact image and approved hero-style transformations: ${page.route}`);
      }
      pageEvidence.push({ path: page.path, route: page.route, beforeSha256: beforeRecord.sha256, afterSha256: afterRecord.sha256 });
    }

    const candidatePaths = [...candidateMap.keys()].sort();
    for (const candidatePath of candidatePaths) {
      const bytes = await readFile(join(candidatePackageRoot, ...candidatePath.split('/')));
      if (bytes.includes(oldFilenameBytes)) return blocked(`The retired image filename remains in the candidate package: ${candidatePath}`);
    }

    return {
      schema: 'pcm-limited-baseline-image-reference-repair/v1',
      status: 'PASS',
      releaseType: policy.releaseType,
      policySha256: jsonSha(policy),
      acceptedBaselineSha256: baselineSha256,
      approvedPageCount: policy.expectedChangedPageCount,
      changedPageCount: pageEvidence.length,
      changedPageImageClassChangeCount: policy.expectedPageImageClassChangeCount,
      changedPageHorizontalGradientChangeCount: policy.expectedPageHorizontalGradientChangeCount,
      changedPageBottomGradientCount: policy.expectedPageBottomGradientCount,
      changedBundleCount: 1,
      changedBundlePath: bundlePath,
      changedBundleReplacementCount: policy.expectedBundleReplacementCount,
      changedBundleImageClassChangeCount: policy.expectedBundleImageClassChangeCount,
      changedBundleHorizontalGradientChangeCount: policy.expectedBundleHorizontalGradientChangeCount,
      changedBundleBottomGradientCount: policy.expectedBundleBottomGradientCount,
      changedBundleBeforeSha256: baselineBundle.sha256,
      changedBundleAfterSha256: candidateBundle.sha256,
      changedFileCount: pageEvidence.length + 1,
      unchangedFileCount: policy.expectedUnchangedFileCount,
      packageFileCount: candidateFiles.length,
      oldImageUrl: policy.oldImageUrl,
      replacementUrl: policy.replacementUrl,
      replacementAssetPath: policy.replacementAssetPath,
      replacementAssetSha256: policy.replacementAssetSha256,
      retiredImageFilenameReferencesRemaining: 0,
      pages: pageEvidence,
    };
  } catch {
    return blocked('The exact image-reference repair evidence could not be read or validated.');
  }
}
