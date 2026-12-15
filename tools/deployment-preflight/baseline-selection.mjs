import { protectOperation, markOperationEffect, operationLockIdentity, operationRecoveryLockProof } from './operation-coordinator.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile, unlink, rmdir } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { readAcceptedSelection } from './owner-attested-baseline.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const jsonBytes = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
const fail = (message) => { throw new Error(message); };

async function atomicReplace(path, bytes, io) {
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await io.writeFile(temp, bytes, { flag: 'wx' });
    await io.rename(temp, path);
  } finally {
    await io.rm(temp, { force: true }).catch(() => {});
  }
}

async function acquireLock(selectionPath, recoveryId, io) {
  const lockPath = `${selectionPath}.pcm-baseline.lock`;
  try {
    await io.mkdir(lockPath, { recursive: false });
  } catch (error) {
    if (error.code === 'EEXIST') fail(`baseline selection is locked at ${lockPath}; inspect the lock owner and recover the recorded operation before retrying`);
    throw error;
  }
  try {
    await io.writeFile(join(lockPath, 'owner.json'), jsonBytes({ schema: 'pcm-baseline-selection-lock/v1', recoveryId, pid: process.pid, operation:operationLockIdentity(), createdAtUtc: new Date().toISOString() }), { flag: 'wx' });
  } catch (error) {
    // Preserve an incomplete lock for explicit investigation.
    throw error;
  }
  return lockPath;
}

async function releaseSelectionLock(lockPath,recoveryId,io) {
  const owner=JSON.parse((await io.readFile(join(lockPath,'owner.json'))).toString('utf8'));
  if(owner.recoveryId!==recoveryId||owner.pid!==process.pid)fail('selection lock ownership changed');
  await unlink(join(lockPath,'owner.json'));await rmdir(lockPath);
}

async function acceptedSelection(readSelection, selectionPath) {
  try { return await readSelection(selectionPath); }
  catch (error) { fail(`baseline selection is not currently valid: ${error.message}`); }
}

/**
 * Replace the explicit accepted selection only if its exact predecessor bytes
 * still match. A same-directory temporary and rename prevent partial JSON.
 * Recovery commits retain a journal and the exact prior selection for restart.
 */
async function replaceAcceptedSelectionUnprotected(options, dependencies = {}) {
  const io = { mkdir, readFile, rename, rm, writeFile, ...(dependencies.fs ?? {}) };
  const readSelection = dependencies.readSelection ?? readAcceptedSelection;
  const selectionPath = resolve(options.selectionPath);
  const previousBytes = Buffer.from(options.previousSelectionBytes);
  const nextBytes = Buffer.from(options.nextSelectionBytes);
  const previousHash = sha(previousBytes);
  const nextHash = sha(nextBytes);
  const recoveryId = options.recoveryId ?? randomUUID();
  const journalPath = options.recoveryDir ? join(resolve(options.recoveryDir), 'selection-operation.json') : null;
  if (journalPath) {
    await markOperationEffect();
    const previousPath = join(resolve(options.recoveryDir), 'previous-selection.json');
    await io.writeFile(previousPath, previousBytes, { flag: 'wx' });
    await io.writeFile(journalPath, jsonBytes({ schema: 'pcm-baseline-selection-operation/v1', status: 'PREPARED', operation: 'NO_DEPLOY_PRODUCTION_RECOVERY', recoveryId,
      createdAtUtc: new Date().toISOString(), selectionPath, previousSelection: { path: previousPath, sha256: previousHash }, nextSelection: { sha256: nextHash },
      previousVersion: options.expectedPreviousVersion, nextVersion: options.nextVersion, nextBaselinePath: options.nextBaselinePath, nextAcceptancePath: options.nextAcceptancePath }), { flag: 'wx' });
  }
  const lockPath = await acquireLock(selectionPath, recoveryId, io);
  let replaced = false;
  try {
    const currentBytes = await io.readFile(selectionPath);
    if (sha(currentBytes) !== options.expectedPreviousSelectionSha256 || sha(currentBytes) !== previousHash) fail('current selection changed concurrently since recovery preparation; selection was not updated');
    const current = await acceptedSelection(readSelection, selectionPath);
    if (current.workerVersion !== options.expectedPreviousVersion) fail('selected predecessor version changed since preparation; selection was not updated');
    if (options.beforeReplace) await options.beforeReplace();

    await markOperationEffect();
    await atomicReplace(selectionPath, nextBytes, io);
    replaced = true;
    try {
      const postSelectionVerification = options.afterReplace ? await options.afterReplace() : null;
      if (journalPath && options.afterReplace && postSelectionVerification) {
        const proofPath = resolve(postSelectionVerification?.path ?? '');
        const proofRelative = relative(resolve(options.recoveryDir), proofPath);
        if (!proofRelative || proofRelative.startsWith(`..${sep}`) || proofRelative === '..' || !/^[a-f0-9]{64}$/i.test(postSelectionVerification?.sha256 ?? '')
          || sha(await io.readFile(proofPath)) !== postSelectionVerification.sha256) fail('post-selection verifier evidence is missing, unbound, or outside the recovery directory');
        await atomicReplace(journalPath, jsonBytes({ schema: 'pcm-baseline-selection-operation/v1', status: 'POST_SELECTION_VERIFIED', operation: 'NO_DEPLOY_PRODUCTION_RECOVERY', recoveryId,
          selectionPath, previousSelectionSha256: previousHash, nextSelection: { sha256: nextHash }, nextVersion: options.nextVersion,
          nextBaselinePath: options.nextBaselinePath, nextAcceptancePath: options.nextAcceptancePath, postSelectionVerification: { path: proofPath, sha256: postSelectionVerification.sha256 }, verifiedAtUtc: new Date().toISOString() }), io);
      }
      const selected = await acceptedSelection(readSelection, selectionPath);
      if (selected.workerVersion !== options.nextVersion || resolve(selected.baselinePath) !== resolve(options.nextBaselinePath)
        || resolve(selected.acceptancePath) !== resolve(options.nextAcceptancePath)) fail('selected baseline read-back mismatch');
    } catch (error) {
      const afterBytes = await io.readFile(selectionPath);
      if (sha(afterBytes) === nextHash) {
        await atomicReplace(selectionPath, previousBytes, io);
        replaced = false;
        const restored = await acceptedSelection(readSelection, selectionPath);
        if (restored.workerVersion !== options.expectedPreviousVersion) fail('selection rollback read-back did not restore the prior baseline');
        if (journalPath) await atomicReplace(journalPath, jsonBytes({ schema: 'pcm-baseline-selection-operation/v1', status: 'ROLLED_BACK', recoveryId,
          selectionPath, previousSelectionSha256: previousHash, rejectedSelectionSha256: nextHash, detail: error.message, completedAtUtc: new Date().toISOString() }), io);
      }
      throw error;
    }
    if (journalPath) await atomicReplace(journalPath, jsonBytes({ schema: 'pcm-baseline-selection-operation/v1', status: 'COMPLETED', operation: 'NO_DEPLOY_PRODUCTION_RECOVERY', recoveryId,
      selectionPath, previousSelectionSha256: previousHash, selectedSelectionSha256: nextHash, selectedVersion: options.nextVersion, completedAtUtc: new Date().toISOString() }), io);
    return { status: 'SELECTED_AND_READ_BACK', selectionPath, previousSelectionSha256: previousHash, selectionSha256: nextHash, selectedVersion: options.nextVersion, recoveryId };
  } catch (error) {
    if (replaced) {
      const currentBytes = await io.readFile(selectionPath).catch(() => null);
      if (currentBytes && sha(currentBytes) === nextHash) await atomicReplace(selectionPath, previousBytes, io).catch(() => {});
    }
    throw error;
  } finally {
    await releaseSelectionLock(lockPath,recoveryId,io);
  }
}

/** Resolve a crash between atomic selection rename and operation journal update. */
async function recoverInterruptedSelectionUnprotected({ selectionPath, recoveryDir }, dependencies = {}) {
  const io = { mkdir, readFile, rename, rm, writeFile, ...(dependencies.fs ?? {}) };
  const readSelection = dependencies.readSelection ?? readAcceptedSelection;
  const selectedPath = resolve(selectionPath);
  const journalPath = join(resolve(recoveryDir), 'selection-operation.json');
  const journal = JSON.parse((await io.readFile(journalPath)).toString('utf8'));
  if (journal.schema !== 'pcm-baseline-selection-operation/v1' || !['PREPARED', 'POST_SELECTION_VERIFIED'].includes(journal.status)
    || journal.operation !== 'NO_DEPLOY_PRODUCTION_RECOVERY' || resolve(journal.selectionPath) !== selectedPath) fail('recovery journal is not a pending no-deploy selection operation');
  const pendingLock = `${selectedPath}.pcm-baseline.lock`;
  try {
    const lockOwner=JSON.parse((await io.readFile(join(pendingLock,'owner.json'))).toString('utf8'));
    const proof=operationRecoveryLockProof();
    if(!proof||lockOwner.recoveryId!==journal.recoveryId||lockOwner.operation?.operationId!==proof.operationId||
      lockOwner.operation?.nonceSha256!==proof.nonceSha256||JSON.stringify(lockOwner.operation?.process)!==JSON.stringify(proof.process))
      fail('selection lock remains present without matching abandoned operation evidence');
    const archived=pendingLock+'.recovered-'+proof.operationId;
    await io.rename(pendingLock,archived);
    if(JSON.stringify(JSON.parse((await io.readFile(join(archived,'owner.json'))).toString('utf8')))!==JSON.stringify(lockOwner))
      fail('archived selection lock changed; preserve for investigation');
  } catch(error) {if(error.code!=='ENOENT')throw error;}
  const lockPath = await acquireLock(selectedPath, journal.recoveryId, io);
  try {
    const previousBytes = await io.readFile(join(resolve(recoveryDir), 'previous-selection.json'));
    if (sha(previousBytes) !== (journal.previousSelection?.sha256??journal.previousSelectionSha256)) fail('preserved predecessor selection hash does not match recovery journal');
    const currentBytes = await io.readFile(selectedPath);
    const currentHash = sha(currentBytes);
    if (currentHash === sha(previousBytes)) {
      const previous = await acceptedSelection(readSelection, selectedPath);
      const completed = { schema: 'pcm-baseline-selection-operation/v1', status: 'ABORTED_BEFORE_SELECTION', operation: journal.operation,
        recoveryId: journal.recoveryId, selectionPath: selectedPath, previousSelectionSha256: currentHash, completedAtUtc: new Date().toISOString() };
      await markOperationEffect();
      await atomicReplace(journalPath, jsonBytes(completed), io);
      return completed;
    }
    if (currentHash !== journal.nextSelection?.sha256) fail('selection differs from both the preserved predecessor and intended recovery selection; manual owner review is required');
    const rollbackSelection = async (reason) => {
      await markOperationEffect();
      await atomicReplace(selectedPath, previousBytes, io);
      const restored = await acceptedSelection(readSelection, selectedPath);
      if (journal.previousVersion && restored.workerVersion !== journal.previousVersion) fail('interrupted selection recovery could not verify the restored predecessor baseline');
      const rolledBack = { schema: 'pcm-baseline-selection-operation/v1', status: 'ROLLED_BACK_AFTER_RESTART', operation: journal.operation,
        recoveryId: journal.recoveryId, selectionPath: selectedPath, previousSelectionSha256: sha(previousBytes), rejectedSelectionSha256: currentHash,
        reason, completedAtUtc: new Date().toISOString() };
      await atomicReplace(journalPath, jsonBytes(rolledBack), io);
      return rolledBack;
    };
    if (journal.status === 'PREPARED' && !operationRecoveryLockProof()?.selectionCompletion) {
      return rollbackSelection('post-selection verification was not durably recorded before interruption');
    }
    const completion=operationRecoveryLockProof()?.selectionCompletion===true;
    if(completion) {
      const selected=await acceptedSelection(readSelection,selectedPath);
      if(selected.workerVersion!==journal.nextVersion||resolve(selected.baselinePath)!==resolve(journal.nextBaselinePath)||
        resolve(selected.acceptancePath)!==resolve(journal.nextAcceptancePath))fail('approved selection does not match journal');
      await markOperationEffect();
      const completed={schema:'pcm-baseline-selection-operation/v1',status:'COMPLETED_AFTER_RESTART',operation:journal.operation,
        recoveryId:journal.recoveryId,selectionPath:selectedPath,previousSelectionSha256:journal.previousSelection?.sha256??journal.previousSelectionSha256,
        selectedSelectionSha256:currentHash,selectedVersion:selected.workerVersion,completedAtUtc:new Date().toISOString()};
      await atomicReplace(journalPath,jsonBytes(completed),io);return completed;
    }
    const proofPath = resolve(journal.postSelectionVerification?.path ?? '');
    const proofRelative = relative(resolve(recoveryDir), proofPath);
    if (!proofRelative || proofRelative.startsWith(`..${sep}`) || proofRelative === '..' || !/^[a-f0-9]{64}$/i.test(journal.postSelectionVerification?.sha256 ?? '')
      || sha(await io.readFile(proofPath).catch(() => Buffer.from(''))) !== journal.postSelectionVerification.sha256)
      return rollbackSelection('post-selection verification proof is missing or no longer matches its recovery journal');
    const selected = await acceptedSelection(readSelection, selectedPath);
    if (selected.workerVersion !== journal.nextVersion
      || (journal.nextBaselinePath && resolve(selected.baselinePath) !== resolve(journal.nextBaselinePath))
      || (journal.nextAcceptancePath && resolve(selected.acceptancePath) !== resolve(journal.nextAcceptancePath)))
      return rollbackSelection('interrupted selection does not read back as the intended accepted baseline');
    await markOperationEffect();
    const completed = { schema: 'pcm-baseline-selection-operation/v1', status: 'COMPLETED_AFTER_RESTART', operation: journal.operation,
      recoveryId: journal.recoveryId, selectionPath: selectedPath, previousSelectionSha256: journal.previousSelection.sha256,
      selectedSelectionSha256: currentHash, selectedVersion: selected.workerVersion, completedAtUtc: new Date().toISOString() };
    await atomicReplace(journalPath, jsonBytes(completed), io);
    return completed;
  } finally {
    await releaseSelectionLock(lockPath,journal.recoveryId,io);
  }
}

// Authoritative entry points share the environment-wide operation boundary.
export async function replaceAcceptedSelection(options, dependencies = {}) {
  return protectOperation({ kind: 'SELECTION_REPLACE', selectionPath: options.selectionPath, identity: {} }, () => replaceAcceptedSelectionUnprotected(options, dependencies));
}
export async function recoverInterruptedSelection(options, dependencies = {}) {
  return protectOperation({ kind: 'SELECTION_RECOVER', selectionPath: options.selectionPath, identity: {} }, () => recoverInterruptedSelectionUnprotected(options, dependencies));
}
