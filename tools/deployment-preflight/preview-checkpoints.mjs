import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { OWNER_APPROVED_OVERLAY_CRITERIA_ID, reassessOwnerApprovedOverlayFindings } from './approved-mobile-overlay-criteria.mjs';
import { evaluateEvidenceFreshness } from './evidence-freshness-policy.mjs';

const SCHEMA = 'pcm-guarded-preview-checkpoints/v1';
const sha256 = value => createHash('sha256').update(value).digest('hex');
const jsonBytes = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const fail = message => { throw new Error(message); };

function within(root, path) {
  const rel = relative(resolve(root), resolve(path));
  return rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel));
}

function unsigned(record) {
  const { recordSha256, ...value } = record;
  return value;
}

async function verifyEvidenceFiles(outputDir, files) {
  if (!Array.isArray(files)) fail('Preview checkpoint evidence file list is invalid');
  for (const file of files) {
    if (!file || typeof file.path !== 'string' || !isAbsolute(file.path) || !/^[a-f0-9]{64}$/i.test(file.sha256 ?? '') || !within(outputDir, file.path)) {
      fail('Preview checkpoint evidence reference is invalid or outside its evidence directory');
    }
    const stat = await lstat(file.path).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
    if (!stat?.isFile() || stat.isSymbolicLink() || sha256(await readFile(file.path)) !== file.sha256) {
      fail(`Preview checkpoint evidence is missing or changed: ${file.path}`);
    }
  }
}

async function atomicWrite(filePath, bytes) {
  const temporary = `${filePath}.tmp-${randomUUID()}`;
  await writeFile(temporary, bytes, { flag: 'wx' });
  try {
    await rename(temporary, filePath);
    const readBack = await readFile(filePath);
    if (!readBack.equals(bytes)) fail('Atomic preview checkpoint read-back failed');
  } finally {
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

export async function openPreviewCheckpointStore({ outputDir, context }) {
  const root = resolve(outputDir);
  if (!isAbsolute(outputDir) || !context || typeof context !== 'object' || !/^[a-f0-9]{64}$/i.test(context.candidateManifestSha256 ?? '')
      || !/^[a-f0-9]{64}$/i.test(context.releaseStateSha256 ?? '') || !/^[a-f0-9]{64}$/i.test(context.releasePlanSha256 ?? '')
      || typeof context.versionId !== 'string' || typeof context.origin !== 'string') {
    fail('Preview checkpoint identity is incomplete');
  }
  const dirStat = await lstat(root).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (dirStat && (!dirStat.isDirectory() || dirStat.isSymbolicLink())) fail('Preview evidence output must be an ordinary directory');
  if (!dirStat) await mkdir(root, { recursive: false });
  const checkpointPath = join(root, 'preview-checkpoints.json');
  const checkpointStat = await lstat(checkpointPath).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  let document;
  if (checkpointStat) {
    if (!checkpointStat.isFile() || checkpointStat.isSymbolicLink()) fail('Preview checkpoint store is not an ordinary file');
    try { document = JSON.parse((await readFile(checkpointPath)).toString('utf8')); }
    catch { fail('Preview checkpoint store is malformed'); }
    if (document.schema !== SCHEMA || JSON.stringify(document.context) !== JSON.stringify(context) || !document.records || typeof document.records !== 'object' || Array.isArray(document.records)) {
      fail('Preview checkpoints do not match the selected candidate, Worker, release state, or plan');
    }
    for (const [id, record] of Object.entries(document.records)) {
      if (!record || record.id !== id || record.schema !== SCHEMA || !record.scope || !record.result
          || !['PASS', 'FAIL'].includes(record.status) || !/^[a-f0-9]{64}$/i.test(record.recordSha256 ?? '')
          || sha256(jsonBytes(unsigned(record))) !== record.recordSha256) fail(`Preview checkpoint record is incomplete or changed: ${id}`);
      if (record.ownerApprovedCriteriaAdjudication) {
        const adjudication = record.ownerApprovedCriteriaAdjudication;
        const prior = adjudication.priorFailRecord;
        if (adjudication.criteriaId !== OWNER_APPROVED_OVERLAY_CRITERIA_ID || !prior || prior.id !== id || prior.status !== 'FAIL'
            || prior.schema !== SCHEMA || prior.recordSha256 !== sha256(jsonBytes(unsigned(prior)))
            || JSON.stringify(prior.scope) !== JSON.stringify(record.scope)
            || prior.completedAtUtc !== record.completedAtUtc || !Array.isArray(prior.result?.rows) || prior.result.rows.length !== 1
            || prior.result.rows[0]?.name !== 'mobile-layout' || prior.result.rows[0]?.status !== 'FAIL') {
          fail(`Owner-approved mobile overlay adjudication is invalid: ${id}`);
        }
        const review = reassessOwnerApprovedOverlayFindings(prior.result.rows[0].blockingDefects);
        const row = record.result.rows?.[0];
        const expectedRow = { ...prior.result.rows[0], status: 'PASS', blockingDefects: [], ownerApprovedNonBlockingFindings: review.accepted };
        const expectedResult = { ...prior.result, rows: [expectedRow] };
        const mobileLayout = id.endsWith(':mobile-layout') && record.scope.viewport === '390x844' && prior.result.rows[0].viewport?.width === 390 && prior.result.rows[0].viewport?.height === 844;
        const desktopLayout = id.endsWith(':desktop-layout') && record.scope.viewport === '1440x900' && prior.result.rows[0].viewport?.width === 1440 && prior.result.rows[0].viewport?.height === 900;
        if (!id.startsWith('browser:') || (!mobileLayout && !desktopLayout) || prior.result.rows[0].route !== record.scope.route || review.blocking.length || !review.accepted.length
            || row?.status !== 'PASS' || row?.blockingDefects?.length || JSON.stringify(record.result) !== JSON.stringify(expectedResult)
            || JSON.stringify(record.evidenceFiles) !== JSON.stringify(prior.evidenceFiles)
            || !Number.isFinite(Date.parse(adjudication.appliedAtUtc))) {
          fail(`Owner-approved mobile overlay adjudication does not match the retained findings: ${id}`);
        }
      }
      await verifyEvidenceFiles(root, record.evidenceFiles);
    }
  } else {
    if (dirStat && (await readdir(root)).length) fail('Existing preview evidence has no checkpoint record; preserve it and choose a new output directory');
    document = { schema: SCHEMA, context, records: {} };
    await atomicWrite(checkpointPath, jsonBytes(document));
  }

  const writeDocument = async next => {
    const currentBytes = await readFile(checkpointPath);
    if (!currentBytes.equals(jsonBytes(document))) fail('Preview checkpoint store changed concurrently; refusing to overwrite it');
    await atomicWrite(checkpointPath, jsonBytes(next));
    document = next;
  };
  const assertDiskCurrent = async () => {
    const currentBytes = await readFile(checkpointPath);
    if (!currentBytes.equals(jsonBytes(document))) fail('Preview checkpoint store changed concurrently; refusing to use it');
  };
  const evaluateRecords = (records, nowMs = Date.now()) => evaluateEvidenceFreshness({
    checkpointTimes: Object.values(records).map(record => record.completedAtUtc), nowMs,
  });
  const store = {
    path: checkpointPath,
    context,
    async get(id, scope) {
      await assertDiskCurrent();
      const record = document.records[id];
      if (!record) return null;
      if (JSON.stringify(record.scope) !== JSON.stringify(scope)) fail(`Preview checkpoint scope does not match the required route or viewport: ${id}`);
      await verifyEvidenceFiles(root, record.evidenceFiles);
      try { evaluateRecords(document.records); } catch { return null; }
      return record.status === 'PASS' ? record.result : null;
    },
    async save(id, scope, status, result, evidenceFiles = []) {
      if (typeof id !== 'string' || !id || !scope || !['PASS', 'FAIL'].includes(status) || result === undefined) fail('Preview checkpoint completion is incomplete');
      if (document.records[id]) fail(`Preview checkpoint already exists and is immutable: ${id}; preserve it and use a new evidence directory for a fresh attempt`);
      await verifyEvidenceFiles(root, evidenceFiles);
      const record = { schema: SCHEMA, id, scope, status, completedAtUtc: new Date().toISOString(), result, evidenceFiles };
      record.recordSha256 = sha256(jsonBytes(record));
      const next = { ...document, records: { ...document.records, [id]: record } };
      evaluateRecords(next.records);
      await writeDocument(next);
      const readBack = JSON.parse((await readFile(checkpointPath)).toString('utf8'));
      if (readBack.records[id]?.recordSha256 !== record.recordSha256) fail(`Preview checkpoint read-back verification failed: ${id}`);
      return record;
    },
    async reassessOwnerApprovedOverlayCheckpoint(id, scope) {
      await assertDiskCurrent();
      const prior = document.records[id];
      if (!prior || prior.status !== 'FAIL' || !id.startsWith('browser:')) return false;
      const mobileLayout = id.endsWith(':mobile-layout') && scope.viewport === '390x844';
      const desktopLayout = id.endsWith(':desktop-layout') && scope.viewport === '1440x900';
      const expectedName = mobileLayout ? 'mobile-layout' : desktopLayout ? 'desktop-layout' : null;
      const expectedViewport = mobileLayout ? { width: 390, height: 844 } : desktopLayout ? { width: 1440, height: 900 } : null;
      if (!expectedName || JSON.stringify(prior.scope) !== JSON.stringify(scope) || !Array.isArray(prior.result?.rows) || prior.result.rows.length !== 1
          || prior.result.rows[0]?.name !== expectedName || prior.result.rows[0]?.status !== 'FAIL'
          || prior.result.rows[0]?.route !== scope.route || prior.result.rows[0]?.viewport?.width !== expectedViewport.width || prior.result.rows[0]?.viewport?.height !== expectedViewport.height) return false;
      await verifyEvidenceFiles(root, prior.evidenceFiles);
      const review = reassessOwnerApprovedOverlayFindings(prior.result.rows[0].blockingDefects);
      if (review.blocking.length || !review.accepted.length) return false;
      const priorFailRecord = structuredClone(prior);
      const revisedRow = { ...prior.result.rows[0], status: 'PASS', blockingDefects: [], ownerApprovedNonBlockingFindings: review.accepted };
      const result = { ...prior.result, rows: [revisedRow] };
      const record = {
        schema: SCHEMA, id, scope, status: 'PASS', completedAtUtc: prior.completedAtUtc, result,
        evidenceFiles: prior.evidenceFiles,
        ownerApprovedCriteriaAdjudication: { criteriaId: OWNER_APPROVED_OVERLAY_CRITERIA_ID, appliedAtUtc: new Date().toISOString(), priorFailRecord },
      };
      record.recordSha256 = sha256(jsonBytes(record));
      const next = { ...document, records: { ...document.records, [id]: record } };
      await writeDocument(next);
      return true;
    },
    async require(ids) {
      for (const id of ids) {
        const record = document.records[id];
        if (!record || record.status !== 'PASS') fail(`Required preview check is incomplete or failed: ${id}`);
        if (!(await this.get(id, record.scope))) fail(`Required preview check is stale or invalidated: ${id}`);
      }
      return true;
    },
    async freshness() {
      const bytes = await readFile(checkpointPath);
      if (!bytes.equals(jsonBytes(document))) fail('Preview checkpoint store changed before freshness evidence was captured');
      const timeline = evaluateRecords(document.records);
      return { ...timeline, checkpointStoreSha256: sha256(bytes) };
    },
    snapshot() { return document; },
  };
  return store;
}

function evidenceReferences(value, output = []) {
  if (!value || typeof value !== 'object') return output;
  if (Array.isArray(value)) { for (const item of value) evidenceReferences(item, output); return output; }
  if (typeof value.path === 'string' && /^[a-f0-9]{64}$/i.test(value.sha256 ?? '')) output.push({ path: value.path, sha256: value.sha256 });
  for (const [key, item] of Object.entries(value)) if (key !== 'path' && key !== 'sha256') evidenceReferences(item, output);
  return output;
}

export async function resumeOrRunPreviewCheck({ store, id, scope, run }) {
  const existing = await store.get(id, scope);
  if (existing) return { ...existing, resumed: true };
  const result = await run();
  if (!result || typeof result !== 'object') fail(`Preview check did not return an evidence record: ${id}`);
  const files = [...new Map([...(result.evidenceFiles ?? []), ...evidenceReferences(result)].map(file => [file.path, file])).values()];
  const rows = result.rows ?? [];
  const status = result.status ?? (rows.some(row => row.status !== 'PASS' || row.passed === false || row.blockingDefects?.length || row.materialErrors?.length) ? 'FAIL' : 'PASS');
  const saved = { ...result, evidenceFiles: files };
  await store.save(id, scope, status, saved, files);
  return { ...saved, resumed: false };
}

export const previewCheckpointSchema = SCHEMA;
