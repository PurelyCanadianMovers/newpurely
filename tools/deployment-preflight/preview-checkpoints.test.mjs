import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPreviewCheckpointStore, resumeOrRunPreviewCheck } from './preview-checkpoints.mjs';
import { OWNER_APPROVED_OVERLAY_CRITERIA_ID, reassessOwnerApprovedOverlayFindings } from './approved-mobile-overlay-criteria.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const context = () => ({
  phase: 'preview', worker: 'newpurely', versionId: '2e67b367-f395-4b5c-8376-97c47bc172dc',
  candidateManifestSha256: 'a'.repeat(64), releaseStatePath: 'C:/run/release/release-state-revalidated.json',
  releaseStateSha256: 'b'.repeat(64), releasePlanSha256: 'c'.repeat(64),
  origin: 'https://2e67b367-newpurely.edwardkita.workers.dev',
});
const checkpointHash = record => {
  const { recordSha256, ...unsigned } = record;
  return sha(Buffer.from(JSON.stringify(unsigned, null, 2) + '\n'));
};

async function freshStore(t) {
  const root = await mkdtemp(join(tmpdir(), 'pcm-preview-checkpoints-'));
  const evidence = join(root, 'evidence');
  await mkdir(evidence);
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, evidence, store: await openPreviewCheckpointStore({ outputDir: evidence, context: context(), maxAgeMinutes: 120 }) };
}

test('preview checkpoints resume after interruption without repeating completed desktop and mobile reviews', async t => {
  const { evidence, store } = await freshStore(t);
  let ownerReviews = 0, laterCheckRuns = 0;
  const completeReview = async (id, viewport) => {
    const screenshot = Buffer.from(`fixture screenshot ${viewport}`);
    const file = join(evidence, `${id}.png`);
    await writeFile(file, screenshot);
    return resumeOrRunPreviewCheck({ store, id, scope: { route: '/toronto-long-distance-movers/', viewport }, run: async () => {
      ownerReviews++;
      return { rows: [{ name: 'layout', route: '/toronto-long-distance-movers/', status: 'PASS', viewport }], evidenceFiles: [{ path: file, sha256: sha(screenshot) }] };
    } });
  };
  await completeReview('desktop-layout', '1440x900');
  await completeReview('mobile-layout', '390x844');
  await assert.rejects(resumeOrRunPreviewCheck({ store, id: 'navigation', scope: { route: '/toronto-long-distance-movers/', viewport: '1440x900' }, run: async () => { laterCheckRuns++; throw new Error('simulated interruption'); } }), /simulated interruption/);

  const resumedStore = await openPreviewCheckpointStore({ outputDir: evidence, context: context(), maxAgeMinutes: 120 });
  for (const [id, viewport] of [['desktop-layout', '1440x900'], ['mobile-layout', '390x844']]) {
    const resumed = await resumeOrRunPreviewCheck({ store: resumedStore, id, scope: { route: '/toronto-long-distance-movers/', viewport }, run: async () => { ownerReviews++; return { rows: [] }; } });
    assert.equal(resumed.resumed, true);
  }
  const completed = await resumeOrRunPreviewCheck({ store: resumedStore, id: 'navigation', scope: { route: '/toronto-long-distance-movers/', viewport: '1440x900' }, run: async () => { laterCheckRuns++; return { rows: [{ name: 'navigation', status: 'PASS' }] }; } });
  assert.equal(completed.resumed, false);
  assert.equal(ownerReviews, 2, 'valid saved layout approvals are not requested again');
  assert.equal(laterCheckRuns, 2, 'the incomplete check runs only when collection resumes');
  await resumedStore.require(['desktop-layout', 'mobile-layout', 'navigation']);
});

test('preview checkpoints reject changed screenshot evidence and altered checkpoint records', async t => {
  const { evidence, store } = await freshStore(t);
  const file = join(evidence, 'desktop.png');
  await writeFile(file, 'original screenshot');
  await store.save('desktop-layout', { route: '/', viewport: '1440x900' }, 'PASS', { rows: [{ status: 'PASS' }] }, [{ path: file, sha256: sha('original screenshot') }]);
  await writeFile(file, 'altered screenshot');
  await assert.rejects(store.get('desktop-layout', { route: '/', viewport: '1440x900' }), /missing or changed/);

  const checkpointPath = store.path;
  const checkpoint = JSON.parse(await readFile(checkpointPath, 'utf8'));
  checkpoint.records['desktop-layout'].status = 'FAIL';
  await writeFile(checkpointPath, JSON.stringify(checkpoint, null, 2) + '\n');
  await assert.rejects(openPreviewCheckpointStore({ outputDir: evidence, context: context() }), /record is incomplete or changed/);
});

test('preview checkpoints reject stale, mismatched, incomplete, and wrong-route evidence', async t => {
  const { evidence, store } = await freshStore(t);
  const file = join(evidence, 'mobile.png');
  await writeFile(file, 'mobile screenshot');
  await store.save('mobile-layout', { route: '/toronto-long-distance-movers/', viewport: '390x844' }, 'PASS', { rows: [{ status: 'PASS' }] }, [{ path: file, sha256: sha('mobile screenshot') }]);
  await assert.rejects(store.get('mobile-layout', { route: '/toronto-long-distance-movers/', viewport: '1440x900' }), /scope does not match/);
  await assert.rejects(openPreviewCheckpointStore({ outputDir: evidence, context: { ...context(), versionId: 'different' } }), /do not match the selected candidate/);

  const document = JSON.parse(await readFile(store.path, 'utf8'));
  const record = document.records['mobile-layout'];
  record.completedAtUtc = '2000-01-01T00:00:00.000Z';
  record.recordSha256 = checkpointHash(record);
  await writeFile(store.path, JSON.stringify(document, null, 2) + '\n');
  const staleStore = await openPreviewCheckpointStore({ outputDir: evidence, context: context() });
  assert.equal(await staleStore.get('mobile-layout', { route: '/toronto-long-distance-movers/', viewport: '390x844' }), null);
  await assert.rejects(staleStore.require(['mobile-layout']), /stale or invalidated/);
});

test('owner-approved mobile overlay criteria retain the original FAIL and only clear overlay-only notes', async t => {
  const { evidence, store } = await freshStore(t);
  const screenshot = Buffer.from('reviewed screenshot');
  const file = join(evidence, 'mobile.png');
  await writeFile(file, screenshot);
  const id = 'browser:/toronto-to-ottawa-movers/:mobile-layout';
  const scope = { route: '/toronto-to-ottawa-movers/', viewport: '390x844' };
  const findings = ['PASS (pre-existing sticky estimate/chat overlap remains deferred; no new hero issue)'];
  await store.save(id, scope, 'FAIL', { rows: [{ name: 'mobile-layout', route: scope.route, status: 'FAIL', viewport: { width: 390, height: 844 }, blockingDefects: findings }], evidenceFiles: [{ path: file, sha256: sha(screenshot) }] }, [{ path: file, sha256: sha(screenshot) }]);

  assert.deepEqual(reassessOwnerApprovedOverlayFindings(findings), { accepted: findings, blocking: [] });
  assert.deepEqual(reassessOwnerApprovedOverlayFindings(['PASS (pre-existing sticky estimate/chat overlap deferred; no new hero issue)']).blocking, []);
  assert.deepEqual(reassessOwnerApprovedOverlayFindings(['PASS (pre-existing sticky estimate/chat overlay deferred; approved hero visible and readable)']).blocking, []);
  assert.deepEqual(reassessOwnerApprovedOverlayFindings(['PASS (no new hero defect)']).blocking, []);
  assert.deepEqual(reassessOwnerApprovedOverlayFindings(['chat button overlaps Call button']), { accepted: ['chat button overlaps Call button'], blocking: [] });
  assert.deepEqual(reassessOwnerApprovedOverlayFindings(['Call button partially overlaps the chat button']), { accepted: ['Call button partially overlaps the chat button'], blocking: [] });
  assert.deepEqual(reassessOwnerApprovedOverlayFindings(['sticky estimate bar overlaps Call button']), { accepted: ['sticky estimate bar overlaps Call button'], blocking: [] });
  assert.deepEqual(reassessOwnerApprovedOverlayFindings(['sticky estimate bar overlaps estimate form']), { accepted: ['sticky estimate bar overlaps estimate form'], blocking: [] });
  assert.deepEqual(reassessOwnerApprovedOverlayFindings(['chat button overlaps page content']), { accepted: ['chat button overlaps page content'], blocking: [] });
  for (const defect of [
    'sticky estimate bar overlaps estimate form; form field is inaccessible',
    'chat button overlaps Call button; Call button is not clickable',
    'horizontal overflow at mobile width',
  ]) assert.deepEqual(reassessOwnerApprovedOverlayFindings([defect]).blocking, [defect]);

  assert.equal(await store.reassessOwnerApprovedOverlayCheckpoint(id, scope), true);
  const result = await store.get(id, scope);
  assert.equal(result.rows[0].status, 'PASS');
  assert.deepEqual(result.rows[0].blockingDefects, []);
  assert.deepEqual(result.rows[0].ownerApprovedNonBlockingFindings, findings);
  const stored = store.snapshot().records[id];
  assert.equal(stored.ownerApprovedCriteriaAdjudication.criteriaId, OWNER_APPROVED_OVERLAY_CRITERIA_ID);
  assert.equal(stored.ownerApprovedCriteriaAdjudication.priorFailRecord.status, 'FAIL');
  assert.deepEqual(stored.ownerApprovedCriteriaAdjudication.priorFailRecord.result.rows[0].blockingDefects, findings);
  assert.equal(stored.completedAtUtc, stored.ownerApprovedCriteriaAdjudication.priorFailRecord.completedAtUtc, 'reassessment must not refresh observation time');

  const reopened = await openPreviewCheckpointStore({ outputDir: evidence, context: context(), maxAgeMinutes: 120 });
  assert.equal((await reopened.get(id, scope)).rows[0].status, 'PASS');
  const tampered = JSON.parse(await readFile(reopened.path, 'utf8'));
  tampered.records[id].ownerApprovedCriteriaAdjudication.priorFailRecord.result.rows[0].blockingDefects = ['customer form is inaccessible'];
  await writeFile(reopened.path, JSON.stringify(tampered, null, 2) + '\n');
  await assert.rejects(openPreviewCheckpointStore({ outputDir: evidence, context: context() }), /record is incomplete or changed/);
});

test('owner-approved overlay reassessment refuses unrelated or mixed-defect checkpoints', async t => {
  const { evidence, store } = await freshStore(t);
  const screenshot = Buffer.from('reviewed screenshot');
  const file = join(evidence, 'mobile.png');
  await writeFile(file, screenshot);
  const scope = { route: '/toronto-to-ottawa-movers/', viewport: '390x844' };
  const ref = [{ path: file, sha256: sha(screenshot) }];
  await store.save('browser:/toronto-to-ottawa-movers/:mobile-layout', scope, 'FAIL', { rows: [{ name: 'mobile-layout', route: scope.route, status: 'FAIL', viewport: { width: 390, height: 844 }, blockingDefects: ['chat button overlaps Call button', 'estimate field is unreachable'] }] }, ref);
  await store.save('browser:/toronto-to-ottawa-movers/:console-errors', { ...scope, viewport: '1440x900' }, 'FAIL', { rows: [{ name: 'console-errors', route: scope.route, status: 'FAIL', viewport: { width: 1440, height: 900 }, blockingDefects: ['chat button overlaps Call button'] }] }, ref);
  assert.equal(await store.reassessOwnerApprovedOverlayCheckpoint('browser:/toronto-to-ottawa-movers/:mobile-layout', scope), false);
  assert.equal(await store.reassessOwnerApprovedOverlayCheckpoint('browser:/toronto-to-ottawa-movers/:console-errors', { ...scope, viewport: '1440x900' }), false);
  assert.equal(store.snapshot().records['browser:/toronto-to-ottawa-movers/:mobile-layout'].status, 'FAIL');
  assert.equal(store.snapshot().records['browser:/toronto-to-ottawa-movers/:console-errors'].status, 'FAIL');
});

test('owner-approved overlay geometry rule applies to hash-bound desktop layout findings too', async t => {
  const { evidence, store } = await freshStore(t);
  const screenshot = Buffer.from('desktop reviewed screenshot');
  const file = join(evidence, 'desktop.png');
  await writeFile(file, screenshot);
  const id = 'browser:/toronto-to-ottawa-movers/:desktop-layout';
  const scope = { route: '/toronto-to-ottawa-movers/', viewport: '1440x900' };
  const findings = ['sticky estimate bar overlaps Call button'];
  const refs = [{ path: file, sha256: sha(screenshot) }];
  await store.save(id, scope, 'FAIL', { rows: [{ name: 'desktop-layout', route: scope.route, status: 'FAIL', viewport: { width: 1440, height: 900 }, blockingDefects: findings }] }, refs);
  assert.equal(await store.reassessOwnerApprovedOverlayCheckpoint(id, scope), true);
  const record = store.snapshot().records[id];
  assert.equal(record.status, 'PASS');
  assert.equal(record.ownerApprovedCriteriaAdjudication.priorFailRecord.status, 'FAIL');
  assert.deepEqual(record.result.rows[0].ownerApprovedNonBlockingFindings, findings);
});

test('legacy partial preview screenshots without collector checkpoints remain historical and are not imported', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pcm-preview-legacy-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'desktop.png'), 'old screenshot');
  await assert.rejects(openPreviewCheckpointStore({ outputDir: root, context: context() }), /no checkpoint record/);
});
