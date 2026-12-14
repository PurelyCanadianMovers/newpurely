import test from 'node:test';
import assert from 'node:assert/strict';
import { EVIDENCE_FRESHNESS_POLICY, evaluateEvidenceFreshness, assertArtifactWithinEvidenceWindow } from './evidence-freshness-policy.mjs';

const now = Date.parse('2026-12-11T14:00:00.000Z');
const start = '2026-12-10T22:00:00.000Z';
const complete = '2026-12-11T00:00:00.000Z';

test('a complete bundle remains valid for 24 hours from original completion within a bounded 24-hour collection window', () => {
  const result = evaluateEvidenceFreshness({ checkpointTimes: [start, complete], bundleVerifiedAtUtc: '2026-12-11T00:00:10.000Z', nowMs: now });
  assert.equal(result.policyId, EVIDENCE_FRESHNESS_POLICY.id);
  assert.equal(result.collectionWindowMs, 2 * 60 * 60_000);
  assert.equal(result.bundleExpiresAtUtc, '2026-12-12T00:00:00.000Z');
});

test('an artifact regenerated later cannot renew the original checkpoint expiry', () => {
  const timeline = evaluateEvidenceFreshness({ checkpointTimes: [start, complete], nowMs: now });
  assert.throws(() => assertArtifactWithinEvidenceWindow('2026-12-11T12:00:00.000Z', timeline), /outside its original checkpoint/);
  assert.throws(() => evaluateEvidenceFreshness({ checkpointTimes: [start, complete], bundleVerifiedAtUtc: '2026-12-11T12:00:00.000Z', nowMs: now }), /finalized too long/);
});

test('the collection cannot be stretched past 24 hours by appending newer checkpoints', () => {
  assert.throws(() => evaluateEvidenceFreshness({ checkpointTimes: [start, '2026-12-11T22:00:00.001Z'], nowMs: now }), /maximum window/);
});

test('completed evidence expires after 24 hours and rejects future or malformed timestamps', () => {
  assert.throws(() => evaluateEvidenceFreshness({ checkpointTimes: [complete], nowMs: Date.parse('2026-12-12T00:00:00.001Z') }), /stale/);
  assert.throws(() => evaluateEvidenceFreshness({ checkpointTimes: ['not-a-time'], nowMs: now }), /timestamp is invalid/);
  assert.throws(() => evaluateEvidenceFreshness({ checkpointTimes: ['2026-12-11T15:00:00Z'], nowMs: now }), /stale or has an invalid/);
});

test('observation timestamps must remain inside the original collection and finalization window', () => {
  assert.throws(() => evaluateEvidenceFreshness({ checkpointTimes: [start, complete], observationTimes: ['2026-12-11T12:00:00Z'], nowMs: now }), /outside its original checkpoint/);
});
