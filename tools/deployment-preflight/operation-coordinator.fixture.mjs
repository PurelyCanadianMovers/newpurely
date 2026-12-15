// Test-only process fixture and Node loader. Production never imports this file.
// The loader redirects only a disposable test process to its temporary root.
import { register } from 'node:module';
import { isMainThread } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash, randomUUID, randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { spawnSync } from 'node:child_process';
let fixtureRoot;
export function initialize(data) { fixtureRoot=data.root; }
export async function load(url,context,nextLoad) {
  const result=await nextLoad(url,context);
  if(!fixtureRoot || !url.endsWith('/operation-coordinator.mjs'))return result;
  let source=typeof result.source==='string'?result.source:Buffer.from(result.source).toString('utf8');
  source=source.replace(/export const PERMANENT_OPERATION_ROOT = .*;/,'export const PERMANENT_OPERATION_ROOT = '+JSON.stringify(fixtureRoot)+';');
  source=source.replaceAll("!same(spec.selectionPath,join(root,'current-selection.json'))","!inside(root,spec.selectionPath)");
  // Legacy unit fixtures contain unrelated releases and intentionally leave uncertain
  // operations behind. Isolate their journals by release; native contention tests
  // use the real factory with a shared scope.
  source=source.replace('function makeOperationCoordinator({root, getAccount=readAccountBinding, recoveryDependencies={}}={})',
    'function makeOperationCoordinator({root, getAccount=readAccountBinding, recoveryDependencies={}, fixtureScope=""}={})');
  source=source.replaceAll("accountId+':newpurely'","accountId+':newpurely'+fixtureScope")
    .replaceAll("account.id+':newpurely'","account.id+':newpurely'+fixtureScope");
  const original="const coordinator=makeOperationCoordinator({root:PERMANENT_OPERATION_ROOT});";
  const replacement=[
    "const fixtureScopes=new AsyncLocalStorage(), fixtureCoordinators=new Map();",
    "const coordinator={",
    "  run(spec,fn){",
    "    const parent=fixtureScopes.getStore();if(parent)return parent.run(spec,fn);",
    "    const path=spec.releaseDir??spec.selectionPath;",
    "    if(!path||!inside(PERMANENT_OPERATION_ROOT,path))fail('test path outside disposable fixture root');",
    "    const root=resolve(PERMANENT_OPERATION_ROOT,relative(PERMANENT_OPERATION_ROOT,path).split(sep)[0]);",
    "    const key=root+'|'+path.toLowerCase();let c=fixtureCoordinators.get(key);if(!c){c=makeOperationCoordinator({root,fixtureScope:relative(root,path)});fixtureCoordinators.set(key,c);}",
    "    return fixtureScopes.run(c,()=>c.run(spec,fn));",
    "  },mark(){const c=fixtureScopes.getStore();if(!c)fail('missing fixture scope');return c.mark();},",
    "  recoveryApprovalTime(){return fixtureScopes.getStore()?.recoveryApprovalTime()??null;},",
    "  operationLockIdentity(){return fixtureScopes.getStore()?.operationLockIdentity()??null;},",
    "  recoveryLockProof(){return fixtureScopes.getStore()?.recoveryLockProof()??null;}",
    "};"
  ].join('\n');
  source=source.replace(original,replacement);
  source+=`
export function withFixtureCoordinatorForTest(path,method,args=[],recoveryDependencies=null) {
  if(!inside(PERMANENT_OPERATION_ROOT,path))fail('test path outside disposable fixture root');
  const root=resolve(PERMANENT_OPERATION_ROOT,relative(PERMANENT_OPERATION_ROOT,path).split(sep)[0]);
  const key=root+'|'+path.toLowerCase();let c=fixtureCoordinators.get(key);
  if(!c||recoveryDependencies){c=makeOperationCoordinator({root,fixtureScope:relative(root,path),recoveryDependencies:recoveryDependencies??{}});fixtureCoordinators.set(key,c);}
  return fixtureScopes.run(c,()=>c[method](...args));
}
`;
  return {...result,source};
}
if(isMainThread && process.env.PCM_PHASE8_FIXTURE_ROOT && process.argv[2]!=='--worker') {
  register(import.meta.url,{data:{root:resolve(process.env.PCM_PHASE8_FIXTURE_ROOT)}});
}
if(isMainThread && process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url && process.argv[2]==='--worker') {
  const {createOperationCoordinator}=await import('./operation-coordinator.mjs');
  const [root,releaseDir,mode]=process.argv.slice(3);
  const c=createOperationCoordinator({root,getAccount:async()=>({id:'11111111111111111111111111111111'})});
  if(mode==='preintent') {
    const accountId='11111111111111111111111111111111',scope=join(root,'operation-control',createHash('sha256').update(accountId+':newpurely').digest('hex'));
    await mkdir(join(scope,'operations'),{recursive:true});await mkdir(join(scope,'active.lock'));
    const p=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"[Console]::Write((Get-Process -Id "+process.pid+").StartTime.ToUniversalTime().Ticks)"],{encoding:'utf8',windowsHide:true});
    if(p.status!==0)throw Error('Cannot establish process start');
    const owner={schema:'pcm-operation-lock/v1',operationId:randomUUID(),nonce:randomBytes(32).toString('hex'),accountId,worker:'newpurely',kind:'CONFIRM',process:{host:hostname(),pid:process.pid,startedAt:p.stdout.trim()},acquiredAtUtc:new Date().toISOString()};
    await writeFile(join(scope,'active.lock','owner.json'),JSON.stringify(owner));console.log('ACQUIRED');process.exit(43);
  }
  try {
    await c.run({kind:'CONFIRM',releaseDir},async()=>{
      await c.mark();console.log('ACQUIRED');
      if(mode==='crash')process.exit(42);
      await new Promise(r=>setTimeout(r,Number(mode)||1500));return {status:'CONFIRMED'};
    });
  } catch(e){console.error(e.message);process.exitCode=2;}
}
