// Local coordination for the canonical deployment environment. This is not a
// distributed lock. Only this module can establish an in-process ownership scope.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { hostname, tmpdir, uptime as hostUptime } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { lstat, mkdir, open, readFile, readdir, realpath, link, unlink, rmdir, rename } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { readAccountBinding, validateAccountEnvironment } from './account-binding.mjs';

export const PERMANENT_OPERATION_ROOT = 'C:\\Users\\HP\\PCM-deployment';
const hex = /^[a-f0-9]{64}$/;
const sha = b => createHash('sha256').update(b).digest('hex');
const bytes = x => Buffer.from(JSON.stringify(x, null, 2) + '\n');
const fail = m => { throw Error('Operation coordinator: ' + m); };
const same = (a,b) => process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);
const inside = (root,path) => { const r=relative(resolve(root),resolve(path)); return r !== '..' && !r.startsWith('..'+sep) && !isAbsolute(r); };
const parse = async p => JSON.parse(await readFile(p,'utf8'));
const optional = async p => { try{return await lstat(p);}catch(e){if(e.code==='ENOENT')return null;throw e;} };
async function ordinaryDir(p) {
  const st=await lstat(p);
  if(!st.isDirectory() || st.isSymbolicLink() || st.isReparsePoint?.() || !same(await realpath(p),p)) fail('unsafe directory '+p);
}
async function childDir(parent,name) {
  const p=join(parent,name);
  try{await mkdir(p);}catch(e){if(e.code!=='EEXIST')throw e;}
  await ordinaryDir(p);return p;
}
async function immutable(p,b) {
  const tmp=p+'.'+randomUUID()+'.tmp';let f;
  try {
    f=await open(tmp,'wx');await f.writeFile(b);await f.sync();await f.close();f=null;
    await link(tmp,p);
  } finally {if(f)await f.close().catch(()=>{});await unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e;});}
}
async function safeExisting(root,p) {
  if(!isAbsolute(p??'') || !inside(root,p))fail('path must be inside the canonical deployment root');
  const st=await lstat(p);
  if(st.isSymbolicLink() || st.isReparsePoint?.() || !same(await realpath(p),p))fail('unsafe path '+p);
}
async function fileHash(p) {try{return sha(await readFile(p));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
const terminal = new Set(['COMPLETED','REJECTED','NO_EFFECT']);
const kinds = new Set(['UPLOAD','PROMOTE','ROLLBACK','CONFIRM','BASELINE_ACCEPT','SELECTION_REPLACE','SELECTION_RECOVER','CLOSEOUT','UPLOAD_RECOVER','UPLOAD_REVALIDATE','PROMOTION_RECOVER','PREVIEW','EVIDENCE_RECONCILE','AUTH_ARCHIVE','SOURCE_BIND','TOOLING_SUCCESSOR','BASELINE_RECOVER','BASELINE_FINALIZE']);
const children = {
  BASELINE_ACCEPT:['SELECTION_REPLACE','SELECTION_RECOVER'], BASELINE_RECOVER:['SELECTION_REPLACE','SELECTION_RECOVER'],
  SELECTION_RECOVER:['SELECTION_REPLACE'], TOOLING_SUCCESSOR:['TOOLING_SUCCESSOR'],
  BASELINE_FINALIZE:['BASELINE_ACCEPT','CLOSEOUT','SELECTION_RECOVER'], UPLOAD:['UPLOAD_RECOVER'], PROMOTE:['PROMOTION_RECOVER'],
};
const nestedOnly = new Set(['SELECTION_REPLACE','SELECTION_RECOVER']);
// Windows process creation time distinguishes PID reuse. An inaccessible process
// identity is never treated as a dead process.
function processStart(pid) {
  if(!Number.isSafeInteger(pid)||pid<1)fail('invalid process identity');
  if(process.platform!=='win32') {
    try {
      const r=spawnSync('ps',['-p',String(pid),'-o','lstart='],{encoding:'utf8',windowsHide:true});
      if(r.status===1 && !r.stdout.trim())return null;
      if(r.status!==0 || !r.stdout.trim())fail('cannot establish process identity');
      return r.stdout.trim();
    } catch(e){throw e;}
  }
  const exe=join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const command="try { $p=[Diagnostics.Process]::GetProcessById("+pid+"); [Console]::Write($p.StartTime.ToUniversalTime().Ticks) } catch [ArgumentException] { [Console]::Write('ABSENT') } catch { exit 2 }";
  const r=spawnSync(exe,['-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',windowsHide:true,timeout:15000});
  if(r.status!==0||r.error||!(/^(?:[0-9]+|ABSENT)$/.test(r.stdout.trim())))fail('cannot establish Windows process-start identity');
  return r.stdout.trim()==='ABSENT'?null:r.stdout.trim();
}
const processIdentity = () => {
  const startedAt=processStart(process.pid);if(!startedAt)fail('current process identity unavailable');
  return {host:hostname(),pid:process.pid,startedAt};
};
function makeOperationCoordinator({root, getAccount=readAccountBinding, recoveryDependencies={}}={}) {
  if(!isAbsolute(root??''))fail('absolute coordinator root required');
  root=resolve(root);
  const local=new AsyncLocalStorage();
  async function descriptor(spec) {
    if(!kinds.has(spec.kind))fail('unknown operation');
    await ordinaryDir(root);
    if(spec.selectionPath && !same(spec.selectionPath,join(root,'current-selection.json')))fail('selection is not the canonical permanent selection');
    if(spec.releaseDir)await safeExisting(root,spec.releaseDir);
    if(!spec.releaseDir && !spec.selectionPath)fail('release or canonical selection required');
    const account=await getAccount();validateAccountEnvironment(account.id);
    let plan=null, planHash=null, candidateId=null;
    if(spec.releaseDir) {
      const p=join(spec.releaseDir,'release-plan.json');await safeExisting(root,p);
      const raw=await readFile(p);plan=JSON.parse(raw);
      if(!plan.account?.id)fail('Historical plan has no account binding; prepare a new release');
      if(plan.account.id!==account.id || plan.worker!=='newpurely' || !hex.test(plan.candidateManifestSha256??'') || !hex.test(plan.releasePlanSha256??''))fail('release identity or account is invalid');
      planHash=plan.releasePlanSha256;
      const idPath=join(dirname(spec.releaseDir),'candidate-identity.json');
      if(await optional(idPath)){await safeExisting(root,idPath);const id=await parse(idPath);candidateId=id.candidateId??null;if(!/^cand-[a-f0-9]{64}$/.test(candidateId??''))fail('invalid managed candidate identity');}
      if(spec.expectedCandidateId && candidateId!==spec.expectedCandidateId)fail('requested candidate identity differs from the retained release');
    }
    if(spec.identityEvidencePath)await safeExisting(root,spec.identityEvidencePath);
    if(spec.authorizationPath)await safeExisting(root,spec.authorizationPath);
    const selectionPath=join(root,'current-selection.json');
    return {kind:spec.kind,accountId:account.id,worker:'newpurely',
      releaseDir:spec.releaseDir?resolve(spec.releaseDir):null,candidateId,
      candidateManifestSha256:plan?.candidateManifestSha256??null,releasePlanSha256:planHash,
      selectionSha256:await fileHash(selectionPath),
      authorizationSha256:spec.authorizationPath?await fileHash(spec.authorizationPath):null,
      identityEvidencePath:spec.identityEvidencePath?resolve(spec.identityEvidencePath):null,
      identityEvidenceSha256:spec.identityEvidencePath?await fileHash(spec.identityEvidencePath):null,
      requestedIdentity:spec.identity??null};
  }
  async function paths(accountId) {
    const control=await childDir(root,'operation-control');
    const scope=await childDir(control,sha(Buffer.from(accountId+':newpurely')));
    const operations=await childDir(scope,'operations');
    return {scope,operations,lock:join(scope,'active.lock'),recovery:join(scope,'recovery.lock'),retirement:join(scope,'recovery-retirement.lock')};
  }

  async function unresolved(p) {
    const entries=await readdir(p.operations,{withFileTypes:true}),pending=[];
    const optionalJson=async path=>{try{return await parse(path);}catch(e){if(e.code==='ENOENT')return null;throw e;}};
    for(const e of entries) {
      if(!e.isDirectory()||!/^[a-f0-9-]{36}$/.test(e.name))fail('unexpected operation journal entry');
      const dir=join(p.operations,e.name);await ordinaryDir(dir);
      let records;
      try {records=await Promise.all(['reservation.json','intent.json','result.json','event-0000.json','event-0001.json','recovery-result.json','recovery-required.json'].map(n=>optionalJson(join(dir,n))));}
      catch(error){if(error instanceof SyntaxError){pending.push(e.name);continue;}throw error;}
      const [reservation,intent,result,first,last,recovery,required]=records;
      const invalid=()=>fail('inconsistent operation journal '+e.name);
      if(reservation && (reservation.schema!=='pcm-operation-reservation/v1'||reservation.operationId!==e.name||
        !hex.test(reservation.ownerNonceSha256??'')||!kinds.has(reservation.descriptor?.kind)))invalid();
      if(intent && (!reservation||intent.schema!=='pcm-operation-intent/v1'||intent.operationId!==e.name||
        intent.reservationSha256!==await fileHash(join(dir,'reservation.json'))||!bytes(intent.descriptor).equals(bytes(reservation.descriptor))))invalid();
      const intentHash=intent?await fileHash(join(dir,'intent.json')):null;
      if(first && (!intent||first.schema!=='pcm-operation-event/v1'||first.operationId!==e.name||first.sequence!==0||first.status!=='EFFECT_MAY_BE_ATTEMPTED'))invalid();
      if(last && (!first||last.schema!=='pcm-operation-event/v1'||last.operationId!==e.name||last.sequence!==1||
        last.status!=='OUTCOME_VERIFIED'||last.intentSha256!==intentHash||last.effectEventSha256!==await fileHash(join(dir,'event-0000.json'))))invalid();
      if(result) {
        if(!intent||result.schema!=='pcm-operation-result/v1'||result.operationId!==e.name||result.intentSha256!==intentHash||!terminal.has(result.status))invalid();
        if(result.status==='COMPLETED') {
          if(!last||result.eventSha256!==await fileHash(join(dir,'event-0001.json')))invalid();
        } else if(first||last||result.eventSha256)invalid();
      } else if(last) {
        // Publication stopped between outcome and terminal result. Recovery is required.
      }
      if(recovery) {
        const rp=recovery.recoveryRecordPath;
        if(recovery.schema!=='pcm-operation-recovery-result/v1'||recovery.operationId!==e.name||
          recovery.intentSha256!==intentHash||!rp||!inside(join(p.scope,'recovery-records'),rp)||
          !hex.test(recovery.recoveryRecordSha256??'')||await fileHash(rp)!==recovery.recoveryRecordSha256)invalid();
        const record=await parse(rp);
        if(record.schema!=='pcm-operation-recovery/v1'||record.operationId!==e.name||record.intentSha256!==intentHash||
          record.status!=='RECONCILED_WITHOUT_REMOTE_MUTATION'||!hex.test(record.originalOwnerNonceSha256??'')||
          (reservation&&record.originalOwnerNonceSha256!==reservation.ownerNonceSha256))invalid();
        continue;
      }
      if(!result||required){pending.push(e.name);continue;}
    }
    return pending;
  }
  async function owns(p,owner) {
    await ordinaryDir(p.lock);
    const actual=await parse(join(p.lock,'owner.json'));
    if(actual.operationId!==owner.operationId || actual.nonce!==owner.nonce ||
      actual.accountId!==owner.accountId || actual.worker!==owner.worker ||
      actual.process?.host!==owner.process.host || actual.process?.pid!==owner.process.pid ||
      actual.process?.startedAt!==owner.process.startedAt)fail('lock ownership changed; preserve for recovery');
  }
  async function release(p,owner) {
    await owns(p,owner);
    await unlink(join(p.lock,'owner.json'));await rmdir(p.lock);
  }

  async function mark() {
    const ctx=local.getStore();
    if(!ctx?.life.active)fail('no active protected operation');
    await owns(ctx.paths,ctx.owner);
    if(!ctx.effectState.marking) {
      if(['UPLOAD','PROMOTE','ROLLBACK'].includes(ctx.descriptor.kind)&&hex.test(ctx.descriptor.authorizationSha256??'')&&
        await optional(join(ctx.paths.scope,'authorizations',ctx.descriptor.authorizationSha256+'.json')))fail('authorization already exists or was consumed');
      ctx.effectState.marked=true;
      ctx.effectState.marking=(async()=>{
        const dir=join(ctx.paths.operations,ctx.owner.operationId);
        if(['UPLOAD','PROMOTE','ROLLBACK'].includes(ctx.descriptor.kind)){
          const hash=ctx.descriptor.authorizationSha256;
          if(!hex.test(hash??''))fail('exact authorization file is required');
          const ledger=await childDir(ctx.paths.scope,'authorizations');
          await owns(ctx.paths,ctx.owner);
          await immutable(join(ledger,hash+'.json'),bytes({schema:'pcm-operation-authorization-consumption/v1',
            authorizationSha256:hash,operationId:ctx.owner.operationId,kind:ctx.descriptor.kind,
            descriptorSha256:sha(bytes(ctx.descriptor)),consumedAtUtc:new Date().toISOString()}));
        }
        await owns(ctx.paths,ctx.owner);
        await immutable(join(dir,'event-0000.json'),bytes({schema:'pcm-operation-event/v1',operationId:ctx.owner.operationId,
          sequence:0,status:'EFFECT_MAY_BE_ATTEMPTED',atUtc:new Date().toISOString()}));
      })();
    }
    await ctx.effectState.marking;
    await owns(ctx.paths,ctx.owner);
  }
  async function scoped(ctx,fn) {
    const life=ctx.life={active:true,closing:false,pending:new Set(),errors:[]};
    let value,error;
    try {value=await local.run(ctx,fn);}catch(e){error=e;}
    life.closing=true;
    while(life.pending.size)await Promise.allSettled([...life.pending]);
    life.active=false;
    if(error)throw error;
    if(life.errors.length)throw life.errors[0];
    return value;
  }
  function run(spec,fn) {
    const parent=local.getStore();
    if(!parent)return runRoot(spec,fn);
    try {
      if(typeof fn!=='function'||!parent.life.active||parent.life.closing)fail('operation ownership scope has ended');
      if(!children[parent.descriptor.kind]?.includes(spec.kind))fail('unsupported nested operation');
      if(spec.expectedCandidateId&&parent.descriptor.candidateId!==spec.expectedCandidateId)fail('nested candidate identity mismatch');
      if(spec.selectionPath&&!same(spec.selectionPath,join(root,'current-selection.json')))fail('nested selection mismatch');
      if(spec.releaseDir&&(!parent.descriptor.releaseDir||!same(spec.releaseDir,parent.descriptor.releaseDir)))fail('nested release mismatch');
      if(spec.authorizationPath&&spec.authorizationPath!==parent.descriptor.authorizationPath)fail('nested authorization mismatch');
      const child={...parent,descriptor:{...parent.descriptor,kind:spec.kind}};
      const task=scoped(child,async()=>{await owns(parent.paths,parent.owner);return fn();});
      parent.life.pending.add(task);
      task.then(()=>parent.life.pending.delete(task),e=>{parent.life.pending.delete(task);parent.life.errors.push(e);});
      return task;
    }catch(e){return Promise.reject(e);}
  }
  async function runRoot(spec,fn) {
    if(typeof fn!=='function')fail('operation callback required');
    if(nestedOnly.has(spec.kind))fail('selection mutation requires a validated parent operation');
    const d=await descriptor(spec),p=await paths(d.accountId);
    if(await optional(p.recovery)||await optional(p.retirement))fail('recovery is active');
    try{await mkdir(p.lock);}catch(e){if(e.code==='EEXIST')fail('environment locked; inspect owner and operation journal');throw e;}
    const id=randomUUID(),nonce=randomBytes(32).toString('hex');
    const owner={schema:'pcm-operation-lock/v1',operationId:id,nonce,accountId:d.accountId,worker:d.worker,
      kind:d.kind,candidateId:d.candidateId,releasePlanSha256:d.releasePlanSha256,
      process:processIdentity(),acquiredAtUtc:new Date().toISOString()};
    let published=false,started=false,context=null;
    try {
      await immutable(join(p.lock,'owner.json'),bytes(owner));published=true;
      if(await optional(p.recovery)||await optional(p.retirement))fail('recovery started during acquisition');
      const pending=await unresolved(p);if(pending.length)fail('unresolved operation journal '+pending.join(', '));
      // Re-read identities after acquisition. The original guarded function
      // performs its full candidate, approval, dependency and freshness checks here.
      const fresh=await descriptor(spec);
      if(!bytes(fresh).equals(bytes(d)))fail('operation identity changed during acquisition');
      const dir=join(p.operations,id);await mkdir(dir);
      await immutable(join(dir,'reservation.json'),bytes({schema:'pcm-operation-reservation/v1',operationId:id,ownerNonceSha256:sha(Buffer.from(nonce)),descriptor:d,process:owner.process,atUtc:owner.acquiredAtUtc}));
      // A durable intent precedes every possible consequential action. Errors
      // after this point are conservatively uncertain, including process death.
      await immutable(join(dir,'intent.json'),bytes({schema:'pcm-operation-intent/v1',operationId:id,
        reservationSha256:await fileHash(join(dir,'reservation.json')),descriptor:d,atUtc:new Date().toISOString()}));
      started=true;
      if(d.kind==='BASELINE_RECOVER'&&d.identityEvidencePath?.endsWith('selection-operation.json')) {
        const input=await readFile(d.identityEvidencePath);
        if(sha(input)!==d.identityEvidenceSha256)fail('selection recovery input changed');
        await immutable(join(dir,'selection-input.json'),input);
      }
      await owns(p,owner);
      context={descriptor:d,paths:p,owner,effectState:{marked:false}};
      const result=await scoped(context,fn);
      await owns(p,owner);
      if(!context.effectState.marked) {
        const dir=join(p.operations,id);
        await immutable(join(dir,'result.json'),bytes({schema:'pcm-operation-result/v1',operationId:id,
          intentSha256:await fileHash(join(dir,'intent.json')),status:'NO_EFFECT',atUtc:new Date().toISOString()}));
        await release(p,owner);published=false;return result;
      }
      const state=String(result?.stage??result?.status??'');
      const acknowledgedIncompleteUpload=['UPLOAD','UPLOAD_RECOVER','UPLOAD_REVALIDATE'].includes(d.kind) && state==='UPLOADED_INCOMPLETE_NOT_PROMOTED';
      const safelyPendingCloseout=d.kind==='CLOSEOUT' && state==='BASELINE_RECONCILIATION_PENDING';
      if(!acknowledgedIncompleteUpload && !safelyPendingCloseout && /FAILED|MISMATCH|INCOMPLETE|BLOCKED|RECOVERY_REQUIRED|RECONCILIATION_PENDING/.test(state)) {
        const dir=join(p.operations,id);
        await immutable(join(dir,'recovery-required.json'),bytes({schema:'pcm-operation-recovery-required/v1',operationId:id,status:'RECOVERY_REQUIRED',atUtc:new Date().toISOString(),reason:'Returned outcome requires reconciliation.'}));
        // Preserve the reported state for legacy callers while retaining the lock.
        return {...result,operationRecoveryRequired:true,operationId:id};
      }
      await owns(p,owner);
      await immutable(join(dir,'event-0001.json'),bytes({schema:'pcm-operation-event/v1',operationId:id,sequence:1,status:'OUTCOME_VERIFIED',intentSha256:await fileHash(join(dir,'intent.json')),effectEventSha256:await fileHash(join(dir,'event-0000.json')),atUtc:new Date().toISOString()}));
      await owns(p,owner);
      await immutable(join(dir,'result.json'),bytes({schema:'pcm-operation-result/v1',operationId:id,
        intentSha256:await fileHash(join(dir,'intent.json')),eventSha256:await fileHash(join(dir,'event-0001.json')),status:'COMPLETED',outcome:state||'VERIFIED',atUtc:new Date().toISOString()}));
      await release(p,owner);published=false;
      return result;
    } catch(e) {
      if(started && context && !context.effectState.marked) {
        const dir=join(p.operations,id);
        await owns(p,owner);
        await immutable(join(dir,'result.json'),bytes({schema:'pcm-operation-result/v1',operationId:id,intentSha256:await fileHash(join(dir,'intent.json')),status:'REJECTED',atUtc:new Date().toISOString()}));
        await release(p,owner);published=false;throw e;
      }
      if(started) {
        const dir=join(p.operations,id);
        await immutable(join(dir,'recovery-required.json'),bytes({schema:'pcm-operation-recovery-required/v1',operationId:id,status:'RECOVERY_REQUIRED',atUtc:new Date().toISOString(),reason:'Operation did not complete with a verified outcome; inspect retained evidence.'})).catch(()=>{});
      }
      if(!started && published) {
        // No intent or callback was entered. Preserve incomplete reservations
        // if one exists, so a later operator can inspect them.
        await release(p,owner);
      }
      // After intent, keep the lock and journal even on a nonzero subprocess
      // result. An exception cannot establish that no remote mutation occurred.
      throw e;
    }
  }
  async function inspect() {
    await ordinaryDir(root);const account=await getAccount();
    const scope=join(root,'operation-control',sha(Buffer.from(account.id+':newpurely')));
    if(!await optional(scope))return {scope,lock:null,lockPresent:false,unresolved:[],recoveryLocked:false,recoveryOwnerSha256:null};
    await ordinaryDir(scope);const p={scope,operations:join(scope,'operations'),lock:join(scope,'active.lock'),recovery:join(scope,'recovery.lock'),retirement:join(scope,'recovery-retirement.lock')};
    const lockPresent=!!(await optional(p.lock));
    return {scope:p.scope,lockPresent,lock:lockPresent?await parse(join(p.lock,'owner.json')):null,
      unresolved:await unresolved(p),recoveryLocked:!!(await optional(p.recovery))||!!(await optional(p.retirement)),
      recoveryOwnerSha256:await fileHash(join(p.recovery,'owner.json')).catch(()=>null)};
  }
  async function recoveryInfo(operationId) {
    if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(operationId??''))fail('exact operation UUID required');
    const account=await getAccount(),p=await paths(account.id);
    await ordinaryDir(p.lock);
    const owner=await parse(join(p.lock,'owner.json')),dir=join(p.operations,operationId);
    if(owner.operationId!==operationId || owner.accountId!==account.id || owner.worker!=='newpurely')fail('lock does not match requested operation');
    const ownerSha256=await fileHash(join(p.lock,'owner.json'));
    if(!await optional(dir))return {p,owner,dir,descriptor:null,intentSha256:null,checkpointSha256:ownerSha256};
    await ordinaryDir(dir);
    if(!await optional(join(dir,'reservation.json'))) {
      if((await readdir(dir)).length)fail('unrecognized incomplete reservation');
      return {p,owner,dir,descriptor:null,intentSha256:null,checkpointSha256:ownerSha256};
    }
    const reservation=await parse(join(dir,'reservation.json'));
    if(reservation.operationId!==operationId || reservation.ownerNonceSha256!==sha(Buffer.from(owner.nonce)) ||
      reservation.descriptor.accountId!==account.id)fail('recovery reservation or lock identity is inconsistent');
    const intentPath=join(dir,'intent.json');
    if(!await optional(intentPath)) {
      if((await readdir(dir)).some(n=>n!=='reservation.json'))fail('unexpected pre-intent artifacts');
      return {p,owner,dir,descriptor:reservation.descriptor,intentSha256:null,checkpointSha256:ownerSha256};
    }
    const intent=await parse(intentPath),intentSha256=await fileHash(intentPath);
    if(intent.operationId!==operationId || intent.reservationSha256!==await fileHash(join(dir,'reservation.json')))
      fail('recovery intent identity is inconsistent');
    return {p,owner,dir,descriptor:reservation.descriptor,intentSha256,checkpointSha256:intentSha256};
  }
  function requireDead(identity) {
    if(identity?.host!==hostname() || !identity.startedAt)fail('owner host or process-start identity cannot be established');
    const start=processStart(identity.pid);
    if(start===identity.startedAt)fail('original owner process is still running');
  }
  async function recover({operationId,expectedCheckpointSha256,versionId,authorizationPath,approver}) {
    const info=await recoveryInfo(operationId),{p,owner,dir,descriptor:d}=info;
    if(info.checkpointSha256!==expectedCheckpointSha256 || typeof approver!=='string'||!approver.trim())fail('recovery approval does not match checkpoint');
    requireDead(owner.process);
    if(await optional(p.retirement))fail('recovery gate retirement is active');
    try{await mkdir(p.recovery);}catch(e){if(e.code==='EEXIST')fail('recovery is locked; inspect and explicitly retire the abandoned recovery lock');throw e;}
    if(await optional(p.retirement)){await rmdir(p.recovery);fail('recovery gate retirement started during acquisition');}
    const recoveryOwner={schema:'pcm-operation-recovery-lock/v1',operationId,nonce:randomBytes(32).toString('hex'),process:processIdentity(),atUtc:new Date().toISOString()};
    let gatePublished=false;
    try {
      await immutable(join(p.recovery,'owner.json'),bytes(recoveryOwner));gatePublished=true;
      const current=await recoveryInfo(operationId);
      if(current.checkpointSha256!==expectedCheckpointSha256 || current.owner.nonce!==owner.nonce)fail('original operation changed during recovery');
      requireDead(current.owner.process);
      const pending=await unresolved(p);
      if(pending.some(id=>id!==operationId))fail('other unresolved operations require investigation');
      if(!info.intentSha256) {
        if(process.platform!=='win32'||!/^\d+$/.test(owner.process.startedAt??''))fail('pre-intent recovery requires a verifiable Windows boot identity');
        const startMs=Number(BigInt(owner.process.startedAt)/10000n-62135596800000n);
        if(!Number.isFinite(startMs)||startMs<Date.now()-hostUptime()*1000-2000)fail('host restarted since acquisition; owner investigation required');
        const records=await childDir(p.scope,'recovery-records');
        const record={schema:'pcm-operation-recovery/v1',operationId,intentSha256:null,
          originalOwnerNonceSha256:sha(Buffer.from(owner.nonce)),status:'RECONCILED_WITHOUT_REMOTE_MUTATION',
          approver,proof:{kind:'PRE_INTENT_PROCESS_EXIT_NO_HOST_RESTART'},atUtc:new Date().toISOString()};
        const recordPath=join(records,operationId+'-'+randomUUID()+'.json');await immutable(recordPath,bytes(record));
        if(await optional(dir))await immutable(join(dir,'recovery-result.json'),bytes({schema:'pcm-operation-recovery-result/v1',
          operationId,intentSha256:null,recoveryRecordPath:recordPath,recoveryRecordSha256:await fileHash(recordPath)}));
        await release(p,owner);return {status:record.status,recordPath,remoteMutationPerformed:false};
      }
      const releaseDir=d.releaseDir;
      if(!releaseDir) {
        if(d.kind!=='BASELINE_RECOVER'||!d.identityEvidencePath||
          !same(d.identityEvidencePath,join(d.requestedIdentity?.recoveryDir??'', 'selection-operation.json')))
          fail('selection-only recovery lacks the exact original journal');
        await safeExisting(root,d.identityEvidencePath);
        const inputPath=join(dir,'selection-input.json');
        if(await fileHash(inputPath)!==d.identityEvidenceSha256)fail('selection recovery input is not bound to the intent');
        const original=await parse(inputPath),journal=await parse(d.identityEvidencePath);
        const journalUnchanged=await fileHash(d.identityEvidencePath)===d.identityEvidenceSha256;
        if(!journalUnchanged && (!['ABORTED_BEFORE_SELECTION','ROLLED_BACK_AFTER_RESTART','COMPLETED_AFTER_RESTART'].includes(journal.status)||
          journal.recoveryId!==original.recoveryId||!same(journal.selectionPath,original.selectionPath)))fail('selection recovery journal changed unexpectedly');
        if(journal.schema!=='pcm-baseline-selection-operation/v1'||!same(journal.selectionPath,join(root,'current-selection.json')))
          fail('selection recovery journal is inconsistent');
        if(!journalUnchanged) {
          const selected=await (await import('./owner-attested-baseline.mjs')).readAcceptedSelection(journal.selectionPath);
          const expected=journal.status==='COMPLETED_AFTER_RESTART'?original.nextSelection?.sha256:original.previousSelection?.sha256;
          if(!expected||await fileHash(journal.selectionPath)!==expected)fail('interrupted selection recovery does not match its recorded outcome');
          const record=await publishRecovery({kind:'SELECTION',status:journal.status,selectionSha256:expected});
          await release(p,owner);return {status:record.status,recordPath:record.recordPath,remoteMutationPerformed:false};
        }
        const {recoverInterruptedSelection}=await import('./baseline-selection.mjs');
        const recovered=await scoped({descriptor:d,paths:p,owner,effectState:{marked:true,marking:Promise.resolve()},recoveryApprovalTime:Date.now()},
          ()=>recoverInterruptedSelection({selectionPath:journal.selectionPath,recoveryDir:dirname(d.identityEvidencePath)}));
        const record=await publishRecovery({kind:'SELECTION',status:recovered.status,selectionSha256:await fileHash(journal.selectionPath)});
        await release(p,owner);return {status:record.status,recordPath:record.recordPath,remoteMutationPerformed:false};
      }
      async function publishRecovery(proof) {
        const records=await childDir(p.scope,'recovery-records');
        const record={schema:'pcm-operation-recovery/v1',operationId,intentSha256:info.intentSha256,
          originalOwnerNonceSha256:sha(Buffer.from(owner.nonce)),status:'RECONCILED_WITHOUT_REMOTE_MUTATION',approver,proof,atUtc:new Date().toISOString()};
        const recordPath=join(records,operationId+'-'+randomUUID()+'.json');await immutable(recordPath,bytes(record));
        if(!await optional(join(dir,'recovery-result.json')))await immutable(join(dir,'recovery-result.json'),bytes({
          schema:'pcm-operation-recovery-result/v1',operationId,intentSha256:info.intentSha256,
          recoveryRecordPath:recordPath,recoveryRecordSha256:await fileHash(recordPath)}));
        return {status:record.status,recordPath};
      }
      if(!['UPLOAD','PROMOTE','ROLLBACK','BASELINE_FINALIZE','BASELINE_ACCEPT','CLOSEOUT'].includes(d.kind))
        fail('no conclusive automated local recovery for '+d.kind+'; preserve the lock for owner investigation');
      const plan=await parse(join(releaseDir,'release-plan.json'));
      const account=await getAccount();
      if(plan.account?.id!==account.id||plan.releasePlanSha256!==d.releasePlanSha256||plan.candidateManifestSha256!==d.candidateManifestSha256)fail('recovery release identity changed');
      const runDir=dirname(releaseDir);
      const {fileURLToPath}=await import('node:url');
      const {verifyTrackedCheckout}=await import('./candidate-lifecycle.mjs');
      const repo=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
      const checkout=await (recoveryDependencies.verifyTrackedCheckout??verifyTrackedCheckout)(repo,{requireDependencies:true});
      const runner=recoveryDependencies.runner??await import('./guarded-deployment-runner.mjs');
      const workflow=recoveryDependencies.workflow??await import('./deployment-workflow.mjs');
      const {validateAccountEvidence}=await import('./account-binding.mjs');
      const verifierFiles=await Promise.all([runner.PRODUCTION_VERIFIER,join(dirname(runner.PRODUCTION_VERIFIER),'CloudflareProductionVerifier.psm1')]
        .map(async path=>({path,sha256:await fileHash(path)})));
      if(verifierFiles.some(v=>!checkout.files.some(f=>same(join(repo,...f.path.split('/')),v.path)&&f.sha256===v.sha256)))fail('recovery verifier is not pinned to the clean checkout');
      const trust={verifierFiles};
      const intent=await parse(join(dir,'intent.json'));
      const context={descriptor:d,paths:p,owner,effectState:{marked:true,marking:Promise.resolve()},recoveryApprovalTime:Date.parse(intent.atUtc)};
      // Only read-only remote verifiers and existing local recovery routines are
      // reachable here. No upload, promotion or rollback implementation is called.
      let proof;
      if(d.kind==='UPLOAD') {
        if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(versionId??'') || !authorizationPath ||
          await fileHash(authorizationPath)!==d.authorizationSha256)fail('exact original upload authorization and version required');
        let uploaded;
        try{uploaded=await runner.readGuardedUploadedState(releaseDir);}
        catch(e){if(e.code!=='ENOENT')throw e;
          await scoped({...context},()=>runner.recoverUploadedRelease({releaseDir,authorizationPath,expectedVersionId:versionId}));
          uploaded=await runner.readGuardedUploadedState(releaseDir);
        }
        if(uploaded.baseState.versionId!==versionId || uploaded.baseState.uploadAuthorizationSha256!==d.authorizationSha256)fail('uploaded version or authorization differs');
        const version=await runner.inspectUploadedVersionForCheck({plan,versionId,releaseDir},{executableTrust:trust});
        if(!['PASS','INCOMPLETE'].includes(version.status)||!version.scriptEtag)fail('uploaded version cannot be verified');
        const evidenceDir=await childDir(dir,'recovery-evidence');
        const baseline=await parse(plan.baselinePath),path=join(evidenceDir,'production-'+randomUUID()+'.json');
        const verified=await runner.productionVerifyForCheck({versionId:plan.productionVersion,evidencePath:path,
          expectedSettings:baseline.expected_settings,rollbackVersion:plan.rollbackVersion,accountId:account.id},trust);
        const ev=verified.evidence??await parse(path);validateAccountEvidence(ev,account.id,plan.productionVersion);
        if(verified.exitCode!==0||ev.result!=='PASS')fail('production baseline could not be confirmed');
        proof={kind:'UPLOAD',versionId,version,productionEvidenceSha256:await fileHash(path)};
      } else if(d.kind==='PROMOTE') {
        let post;
        try{post=await (await import('./post-promotion-recovery.mjs')).readPostPromotionState(releaseDir);}
        catch(e){fail('promotion receipt is missing or invalid; owner investigation required');}
        if(post.state.stage==='PROMOTED_VERIFICATION_INCOMPLETE') {
          await scoped({...context},()=>workflow.recoverPostPromotionWorkflow({runDir}));
          post=await (await import('./post-promotion-recovery.mjs')).readPostPromotionState(releaseDir);
        }
        if(post.state.stage!=='PROMOTED_VERIFIED'||post.state.candidateManifestSha256!==d.candidateManifestSha256||
          post.state.releasePlanSha256!==d.releasePlanSha256||post.state.promotionAuthorizationSha256!==d.authorizationSha256)fail('promotion receipt is not bound to the original operation');
        const uploaded=await runner.readGuardedUploadedState(releaseDir);
        await runner.verifyPromotionProvenanceForCheck({plan,postState:post.state,uploaded,releaseDir});
        proof=await verifyProduction(post.state.versionId,post.state.productionVersionBeforeUpload,post.state.productionDeploymentIdAfterPromotion);
      } else if(d.kind==='ROLLBACK') {
        const state=await parse(join(releaseDir,'release-state-post-rollback.json'));
        if(state.rollbackAuthorizationSha256!==d.authorizationSha256)fail('rollback authorization differs');
        const uploaded=await runner.readGuardedUploadedState(releaseDir),baseline=await parse(plan.baselinePath);
        const version=await runner.inspectUploadedVersionForCheck({plan,versionId:uploaded.baseState.versionId,releaseDir},{executableTrust:trust});
        await runner.verifyRollbackProvenanceForCheck({plan,uploaded,releaseDir,settings:baseline.expected_settings,uploadedVersion:version});
        proof=await verifyProduction(state.rollbackVersion,plan.rollbackVersion,null);
      } else if(['BASELINE_FINALIZE','BASELINE_ACCEPT','CLOSEOUT'].includes(d.kind)) {
        const readSelection=recoveryDependencies.readAcceptedSelection??(await import('./owner-attested-baseline.mjs')).readAcceptedSelection;
        const selectionPath=join(root,'current-selection.json'),selected=await readSelection(selectionPath);
        const selectedHash=await fileHash(selected.baselinePath),selectionHash=await fileHash(selectionPath);
        const post=await (recoveryDependencies.readPostPromotionState??(await import('./post-promotion-recovery.mjs')).readPostPromotionState)(releaseDir);
        const accepting=['BASELINE_FINALIZE','BASELINE_ACCEPT'].includes(d.kind);
        const adopted=accepting&&selectedHash===d.requestedIdentity?.baselineSha256;
        if(accepting&&!adopted) {
          if(selectionHash!==d.selectionSha256)fail('selection differs from both approved baseline and original predecessor');
          proof=await verifyProduction(post.state.versionId,post.state.productionVersionBeforeUpload,post.state.productionDeploymentIdAfterPromotion);
          const output=d.requestedIdentity?.outputDir;
          if(output&&inside(root,output)&&await optional(join(output,'selection-operation.json'))) {
            const j=await parse(join(output,'selection-operation.json'));
            if(j.previousSelection?.sha256!==d.selectionSha256||j.nextSelection?.sha256==null||
              j.nextBaselinePath!==join(output,'baseline.json')||j.nextAcceptancePath!==join(output,'acceptance.json'))
              fail('interrupted selection journal differs from approved predecessor');
            const {recoverInterruptedSelection}=await import('./baseline-selection.mjs');
            await scoped({...context,recoveryApprovalTime:Date.now()},()=>recoverInterruptedSelection({selectionPath,recoveryDir:output},{readSelection}));
          }
          proof={...proof,kind:'BASELINE_NOT_SELECTED',selectionSha256:selectionHash};
        } else {
          if(selected.workerVersion!==post.state.versionId)fail('selected baseline does not match the promoted release');
          if(adopted) {
            const id=d.requestedIdentity,output=id.outputDir;
            if(!output||!inside(root,output)||!same(selected.baselinePath,join(output,'baseline.json'))||
              !same(selected.acceptancePath,join(output,'acceptance.json'))||id.approver!=='Edward Kita')
              fail('selected baseline lacks the original owner acceptance context');
            const baseline=await parse(selected.baselinePath);
            const {baselineApprovalPhraseForDraft}=await import('./accept-production-baseline.mjs');
            const phrase=baselineApprovalPhraseForDraft({version:selected.workerVersion,baselineSha256:selectedHash,baseline});
            if(sha(Buffer.from(phrase))!==id.approvalSha256||baseline.production_evidence?.retained_release?.manifest?.sha256!==d.candidateManifestSha256)
              fail('selected baseline does not authenticate the original approval and candidate');
          }
          proof=await verifyProduction(post.state.versionId,post.state.productionVersionBeforeUpload,post.state.productionDeploymentIdAfterPromotion);
          if(adopted&&await optional(join(d.requestedIdentity.outputDir,'selection-operation.json'))) {
            const output=d.requestedIdentity.outputDir,j=await parse(join(output,'selection-operation.json'));
            if(j.previousSelection?.sha256!==d.selectionSha256 && j.previousSelectionSha256!==d.selectionSha256)
              fail('selection journal predecessor differs from the approved operation');
            if(['PREPARED','POST_SELECTION_VERIFIED'].includes(j.status)) {
              const {recoverInterruptedSelection}=await import('./baseline-selection.mjs');
              await scoped({...context,recoveryApprovalTime:Date.now(),selectionCompletion:true},
                ()=>recoverInterruptedSelection({selectionPath,recoveryDir:output},{readSelection}));
            } else if(!['COMPLETED','COMPLETED_AFTER_RESTART'].includes(j.status)||j.selectedSelectionSha256!==selectionHash)
              fail('selection journal does not prove completed adoption');
          }
          if(!adopted&&selectedHash!==d.selectionSha256&&d.kind==='CLOSEOUT' && selected.workerVersion!==post.state.versionId)
            fail('closeout selection changed');
          if(d.kind!=='BASELINE_ACCEPT') {
            const closePath=join(runDir,'release-closeout.json');
            if(!await optional(closePath)) {
              const closed=await scoped({...context},()=>workflow.closeoutWorkflow({runDir,expectedCandidateId:d.candidateId??undefined}));
              if(closed.status!=='FULLY_VERIFIED_AND_CLOSED')fail('closeout remains pending');
            }
            const closed=await parse(closePath);
            if(closed.status!=='FULLY_VERIFIED_AND_CLOSED'||closed.versionId!==post.state.versionId||
              closed.baselineSha256!==selectedHash||closed.candidateManifestSha256!==d.candidateManifestSha256||
              closed.deploymentId!==post.state.productionDeploymentIdAfterPromotion)fail('closeout does not bind selected production');
          }
        }
      } else fail('no conclusive automated local recovery for '+d.kind+'; preserve the lock for owner investigation');
      async function verifyProduction(version,rollback,deploymentId) {
        const baseline=await parse(plan.baselinePath),evidenceDir=await childDir(dir,'recovery-evidence');
        const path=join(evidenceDir,'production-'+randomUUID()+'.json');
        const result=await runner.productionVerifyForCheck({versionId:version,evidencePath:path,expectedSettings:baseline.expected_settings,
          rollbackVersion:rollback,accountId:account.id},trust);
        const evidence=result.evidence??await parse(path);validateAccountEvidence(evidence,account.id,version);
        const deployment=evidence.api_evidence.find(e=>/\/deployments(?:\?|$)/.test(e.endpoint??''))?.result?.deployments?.value?.[0]?.id?.value;
        if(result.exitCode!==0||evidence.result!=='PASS'||!deployment||(deploymentId&&deployment!==deploymentId))fail('fresh production identity does not match');
        return {versionId:version,deploymentId:deployment,evidenceSha256:await fileHash(path)};
      }
      const record=await publishRecovery(proof);
      await release(p,owner);
      return {...record,remoteMutationPerformed:false};
    } finally {
      if(gatePublished) {
        const actual=await parse(join(p.recovery,'owner.json')).catch(()=>null);
        if(actual?.nonce===recoveryOwner.nonce && actual.operationId===operationId) {
          await unlink(join(p.recovery,'owner.json'));await rmdir(p.recovery);
        }
      }
    }
  }

  async function retireRecoveryGate(expectedHash,approver) {
    const account=await getAccount(),p=await paths(account.id),nonce=randomBytes(32).toString('hex');
    try{await mkdir(p.retirement);}catch(e){if(e.code==='EEXIST')fail('recovery gate retirement already in progress');throw e;}
    let published=false;
    try {
      await immutable(join(p.retirement,'owner.json'),bytes({nonce,process:processIdentity()}));published=true;
      await ordinaryDir(p.recovery);
      const path=join(p.recovery,'owner.json'),owner=await parse(path);
      if(await fileHash(path)!==expectedHash||!approver?.trim()||!hex.test(expectedHash??''))fail('recovery gate identity changed');
      requireDead(owner.process);
      if(!hex.test(owner.nonce??''))fail('invalid recovery gate nonce');
      const archived=p.recovery+'.retired-'+owner.nonce;
      if(await optional(archived))fail('recovery gate retirement already exists');
      if(await fileHash(path)!==expectedHash)fail('recovery gate changed during retirement');
      await rename(p.recovery,archived);
      if(await fileHash(join(archived,'owner.json'))!==expectedHash)fail('retired recovery gate identity differs; preserve and investigate');
      const records=await childDir(p.scope,'recovery-records');
      const recordPath=join(records,'retired-gate-'+randomUUID()+'.json');
      await immutable(recordPath,bytes({schema:'pcm-operation-recovery-gate-retirement/v1',ownerSha256:expectedHash,archived,approver,atUtc:new Date().toISOString()}));
      return {status:'RECOVERY_GATE_RETIRED',recordPath,originalOperationStillBlocked:true};
    } finally {
      if(published) {
        const actual=await parse(join(p.retirement,'owner.json')).catch(()=>null);
        if(actual?.nonce===nonce){await unlink(join(p.retirement,'owner.json'));await rmdir(p.retirement);}
      }
    }
  }
  function recoveryLockProof(){const ctx=local.getStore();return ctx?.life?.active&&ctx.recoveryApprovalTime?{operationId:ctx.owner.operationId,nonceSha256:sha(Buffer.from(ctx.owner.nonce)),process:ctx.owner.process,selectionCompletion:ctx.selectionCompletion??false}:null;}
  function operationLockIdentity(){const ctx=local.getStore();return ctx?.life?.active?{operationId:ctx.owner.operationId,nonceSha256:sha(Buffer.from(ctx.owner.nonce)),process:ctx.owner.process}:null;}
  function recoveryApprovalTime(){const ctx=local.getStore();return ctx?.life?.active?ctx.recoveryApprovalTime??null:null;}
  return Object.freeze({run,inspect,mark,recoveryInfo,recover,requireDead,recoveryApprovalTime,recoveryLockProof,operationLockIdentity,retireRecoveryGate});
}
// The test factory cannot coordinate the permanent environment. Production
// entry points always use the private, fixed-root coordinator below.
export function createOperationCoordinator({root,getAccount}={}) {
  if(!isAbsolute(root??'') || !inside(tmpdir(),root) || !/^pcm-operation-test-/.test(resolve(root).split(sep).at(-1)))fail('test coordinator requires a disposable temporary root');
  const test=makeOperationCoordinator({root,getAccount});return Object.freeze({run:test.run,mark:test.mark,inspect:test.inspect,
    recoveryInfo:test.recoveryInfo,recover:test.recover,requireDead:test.requireDead,recoveryApprovalTime:test.recoveryApprovalTime,operationLockIdentity:test.operationLockIdentity,recoveryLockProof:test.recoveryLockProof,retireRecoveryGate:test.retireRecoveryGate});
}
const coordinator=makeOperationCoordinator({root:PERMANENT_OPERATION_ROOT});
export const protectOperation=(spec,fn)=>coordinator.run(spec,fn);
export const inspectOperationControl=()=>coordinator.inspect();
export const operationRecoveryApprovalTime=()=>coordinator.recoveryApprovalTime();
async function ownerDecision(challenge,details) {
  if(!stdin.isTTY||!stdout.isTTY)fail('recovery requires a visible interactive owner terminal');
  console.log(details+'\nType exactly: '+challenge);
  const rl=createInterface({input:stdin,output:stdout});
  try {
    const entered=await rl.question('Confirmation: '),approver=await rl.question('Business owner name: ');
    if(entered!==challenge||approver!=='Edward Kita')fail('exact owner confirmation required');
    return approver;
  } finally {rl.close();}
}
export async function recoverOperation(operationId,versionId,authorizationPath) {
  const info=await coordinator.recoveryInfo(operationId);
  const approver=await ownerDecision('RECOVER LOCAL OPERATION '+operationId+' '+info.checkpointSha256,
    'Reconcile existing evidence only. No upload, promotion or rollback will be attempted. Kind: '+(info.descriptor?.kind??info.owner.kind));
  return coordinator.recover({operationId,expectedCheckpointSha256:info.checkpointSha256,versionId,authorizationPath,approver});
}
export async function retireOperationRecoveryGate(ownerSha256) {
  if(!/^[a-f0-9]{64}$/.test(ownerSha256??''))fail('exact recovery-owner hash required');
  const approver=await ownerDecision('RETIRE ABANDONED RECOVERY GATE '+ownerSha256,
    'Only an abandoned recovery gate may be archived. The original operation remains blocked.');
  return coordinator.retireRecoveryGate(ownerSha256,approver);
}
export const markOperationEffect=()=>coordinator.mark();
export const operationLockIdentity=()=>coordinator.operationLockIdentity();
export const operationRecoveryLockProof=()=>coordinator.recoveryLockProof();
