export const EVIDENCE_FRESHNESS_POLICY = Object.freeze({
  id: 'pcm-bounded-evidence-bundle-freshness/v1',
  maxBundleAgeMs: 24 * 60 * 60_000,
  maxCollectionWindowMs: 24 * 60 * 60_000,
  maxFinalizationDelayMs: 15 * 60_000,
  clockSkewToleranceMs: 60_000,
});

const fail = message => { throw new Error(message); };
function time(value, label) {
  const result = typeof value === 'number' ? value : Date.parse(value ?? '');
  if (!Number.isFinite(result)) fail(`Evidence freshness ${label} timestamp is invalid`);
  return result;
}

export function evaluateEvidenceFreshness({ checkpointTimes, bundleVerifiedAtUtc = null, observationTimes = [], nowMs = Date.now(), policy = EVIDENCE_FRESHNESS_POLICY }) {
  if (!Array.isArray(checkpointTimes) || !checkpointTimes.length) fail('Evidence freshness checkpoint timestamps are missing');
  const checkpoints = checkpointTimes.map((value, index) => time(value, `checkpoint ${index + 1}`)).sort((a, b) => a - b);
  const startedAtMs = checkpoints[0], completedAtMs = checkpoints.at(-1);
  if (completedAtMs - startedAtMs > policy.maxCollectionWindowMs) fail('Evidence collection exceeded the 24-hour maximum window');
  if (completedAtMs > nowMs + policy.clockSkewToleranceMs || nowMs - completedAtMs > policy.maxBundleAgeMs) fail('Completed verification bundle is stale or has an invalid completion time');
  for (const [index, value] of observationTimes.entries()) {
    const observed = time(value, `observation ${index + 1}`);
    if (observed < startedAtMs - policy.clockSkewToleranceMs || observed > completedAtMs + policy.maxFinalizationDelayMs) {
      fail('Evidence artifact timestamp is outside its original checkpoint collection window');
    }
  }
  if (bundleVerifiedAtUtc !== null) {
    const finalizedAtMs = time(bundleVerifiedAtUtc, 'bundle finalization');
    if (finalizedAtMs < completedAtMs - policy.clockSkewToleranceMs || finalizedAtMs > completedAtMs + policy.maxFinalizationDelayMs) {
      fail('Evidence bundle was finalized too long after its original checkpoint completion');
    }
  }
  return {
    policyId: policy.id,
    collectionStartedAtUtc: new Date(startedAtMs).toISOString(),
    collectionCompletedAtUtc: new Date(completedAtMs).toISOString(),
    collectionWindowMs: completedAtMs - startedAtMs,
    bundleExpiresAtUtc: new Date(completedAtMs + policy.maxBundleAgeMs).toISOString(),
  };
}

export function assertArtifactWithinEvidenceWindow(value, timeline, policy = EVIDENCE_FRESHNESS_POLICY) {
  const observed = time(value, 'artifact');
  const startedAtMs = time(timeline.collectionStartedAtUtc, 'collection start');
  const completedAtMs = time(timeline.collectionCompletedAtUtc, 'collection completion');
  if (observed < startedAtMs - policy.clockSkewToleranceMs || observed > completedAtMs + policy.maxFinalizationDelayMs) {
    fail('Evidence artifact timestamp is outside its original checkpoint collection window');
  }
}
