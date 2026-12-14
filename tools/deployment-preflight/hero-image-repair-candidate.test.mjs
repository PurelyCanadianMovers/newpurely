import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { HERO_IMAGE_REPAIR_POLICY as policy } from './image-reference-repair-eligibility.mjs';

const packageRoot = process.env.PCM_QA_PACKAGE_ROOT;
assert.ok(packageRoot && resolve(packageRoot) === packageRoot, 'candidate package root must be explicitly bound');
const bundlePath = join(packageRoot, policy.bundlePath.replaceAll('/', process.platform === 'win32' ? '\\' : '/'));
const bytes = readFileSync(bundlePath);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const text = bytes.toString('utf8');

function occurrences(haystack, needle) {
  let count = 0, at = 0;
  while ((at = haystack.indexOf(needle, at)) >= 0) { count++; at += needle.length; }
  return count;
}

test('candidate bundle is the exact approved repair with no retired filename and valid module syntax', () => {
  assert.equal(bytes.length, policy.approvedBundleBytes);
  assert.equal(sha256, policy.approvedBundleSha256);
  assert.equal(occurrences(text, policy.retiredImageFilename), 0);
  assert.equal(occurrences(text, policy.replacementUrl), policy.expectedBundleReplacementCount);
  const checked = spawnSync(process.execPath, ['--check', '--input-type=module'], { input: bytes, encoding: 'utf8' });
  assert.equal(checked.status, 0, checked.stderr || checked.stdout || 'Node module syntax check failed');
});