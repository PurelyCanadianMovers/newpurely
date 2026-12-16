import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {excluded,sensitiveBytes,snapshot,verifyLocal,verifyArchive,restoreArchive,archiveReadArguments} from './backup.mjs';

const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function fixture(){
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'p9f')),repo=path.join(base,'repo'),dep=path.join(base,'deployment');
  const put=(p,s)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,s);};
  const git=(args)=>{const r=spawnSync('git',args,{cwd:repo,encoding:'utf8',env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0'}});assert.equal(r.status,0);return r.stdout;};
  fs.mkdirSync(repo);git(['init','-b','main']);put(path.join(repo,'tracked.txt'),'tracked\n');
  git(['add','tracked.txt']);git(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','-c','core.hooksPath='+path.join(base,'no-hooks'),'commit','-m','fixture']);
  put(path.join(repo,'notes.txt'),'valuable untracked work\n');
  const pkg=path.join(dep,'runs','example','new-baseline-draft','package'),body=Buffer.from('approved bytes\n');
  put(path.join(pkg,'index.html'),body);
  const baseline=path.join(dep,'accepted','example','baseline.json'),acceptance=path.join(dep,'accepted','example','acceptance.json');
  const b=JSON.stringify({package:{root:pkg},file_hashes:[{path:'index.html',bytes:body.length,sha256:sha(body)}]});
  put(baseline,b);put(acceptance,'{"accepted":true}\n');
  put(path.join(dep,'current-selection.json'),JSON.stringify({baseline:{path:baseline,sha256:sha(b)},acceptance:{path:acceptance,sha256:sha(fs.readFileSync(acceptance))}}));
  const evidence=path.join(dep,'evidence','phase8-post-merge-fixture.json');put(evidence,'{"status":"closed"}\n');
  return {base,repo,dep,evidence,put,dest:n=>path.join(base,n)};
}
test('excludes credentials, profiles, dependencies and backup output',()=>{
  for(const p of ['.env','private-keys/key.pem','browser-profiles/data','tools/node_modules/pkg','x/.wrangler/cache','x/key.pfx'])assert.equal(excluded(p),true);
  assert.equal(excluded('tools/route-ownership-owner-public-key.pem'),false);
});
test('detects literal secrets and permits references',()=>{
  assert.equal(sensitiveBytes(Buffer.from(['ghp_','A'.repeat(36)].join(''))),true);
  assert.equal(sensitiveBytes(Buffer.from('CLOUDFLARE_API_TOKEN is read interactively')),false);
});
test('full and incremental snapshots preserve working files and Git identities',()=>{
  const f=fixture(),first=f.dest('full'),next=f.dest('delta');
  const a=snapshot({...f,dest:first,mode:'pilot'});assert.equal(a.state,'LOCAL_VERIFIED');
  const v=verifyLocal(first);assert.ok(v.files.some(x=>x.path==='worktrees/0/notes.txt'));
  assert.ok(v.files.some(x=>x.path==='git/history.bundle'));
  f.put(f.evidence,'{"status":"updated"}\n');
  const d=snapshot({...f,dest:next,mode:'pilot',previous:first});assert.equal(d.state,'LOCAL_VERIFIED');assert.ok(d.storedFiles<d.files);
  assert.equal(verifyLocal(next).manifest.kind,'incremental');assert.equal(verifyLocal(next).manifest.files.find(x=>x.path==='git/history.bundle').stored,false);
  const m=JSON.parse(fs.readFileSync(path.join(first,'payload','manifest.json')));
  const target=m.files.find(x=>x.path==='worktrees/0/notes.txt');
  fs.writeFileSync(path.join(first,'payload','files',...target.path.split('/')),'changed');
  assert.throws(()=>verifyLocal(next),/mismatch/);
});
test('rejects a mismatched selection and changed package',()=>{
  const f=fixture();fs.writeFileSync(path.join(f.dep,'runs','example','new-baseline-draft','package','index.html'),'bad');
  assert.throws(()=>snapshot({...f,dest:f.dest('bad'),mode:'pilot'}),/package byte mismatch/);
  assert.equal(fs.existsSync(f.dest('bad')),false);
});
test('rejects secret-bearing working files without writing a backup',()=>{
  const f=fixture();f.put(path.join(f.repo,'notes.txt'),['ghp_','A'.repeat(36)].join(''));
  assert.throws(()=>snapshot({...f,dest:f.dest('bad'),mode:'pilot'}),/Sensitive-content/);
  assert.equal(fs.existsSync(f.dest('bad')),false);
});
test('rejects live or existing destinations',()=>{
  const f=fixture();
  assert.throws(()=>snapshot({...f,dest:path.join(f.repo,'backup'),mode:'pilot'}),/Destination/);
  assert.throws(()=>snapshot({...f,dest:f.base,mode:'pilot'}),/already exists/);
});
test('rejects damaged archives before invoking 7-Zip',async()=>{
  const f=fixture(),dir=f.dest('snapshot'),enc=path.join(dir,'encrypted');fs.mkdirSync(enc,{recursive:true});
  f.put(path.join(enc,'recovery.7z'),'damaged');f.put(path.join(enc,'SHA256SUMS.txt'),'0'.repeat(64)+'  recovery.7z\n');
  const snap=f.dest('snapshot-valid');snapshot({...f,dest:snap,mode:'pilot'});
  await assert.rejects(verifyArchive(snap,'missing.exe',{encryptedDestination:enc}),/checksum mismatch/);
});
test('external restoration requires an independent checksum and a new destination',async()=>{
  const f=fixture(),dir=f.dest('external');fs.mkdirSync(dir);f.put(path.join(dir,'recovery.7z'),'bad');
  f.put(path.join(dir,'RECOVERY.json'),JSON.stringify({schema:'pcm-recovery-catalog/v1',archiveSha256:'0'.repeat(64),manifestSha256:'0'.repeat(64)}));
  await assert.rejects(restoreArchive(undefined,'missing.exe',{repo:f.repo,dep:f.dep,archiveDirectory:dir,restoreDestination:f.dest('restore')}),/independently recorded/);
  await assert.rejects(restoreArchive(undefined,'missing.exe',{repo:f.repo,dep:f.dep,archiveDirectory:dir,restoreDestination:f.dest('restore'),expectedArchiveSha256:'0'.repeat(64)}),/mismatch/);
  assert.equal(fs.existsSync(f.dest('restore')),false);
});

test('archive reads prompt without a bare password switch',()=>{assert.deepEqual(archiveReadArguments('test','a.7z'),['t','a.7z']);assert.deepEqual(archiveReadArguments('extract','a.7z','out'),['x','-oout','a.7z']);});

import {verifyRestoredInventory} from './backup.mjs';
test('restored inventory accepts exact bytes and rejects extras and alterations',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'p9restore')),dir=path.join(root,'files');
  fs.mkdirSync(dir);const bytes=Buffer.from('fixture');fs.writeFileSync(path.join(dir,'sample.txt'),bytes);
  const m={files:[{path:'sample.txt',bytes:bytes.length,sha256:sha(bytes)}]};
  fs.writeFileSync(path.join(root,'manifest.json'),JSON.stringify(m));verifyRestoredInventory(root,m);
  fs.writeFileSync(path.join(dir,'.env'),'unexpected');assert.throws(()=>verifyRestoredInventory(root,m),/Unexpected restored file/);
  fs.unlinkSync(path.join(dir,'.env'));fs.writeFileSync(path.join(dir,'sample.txt'),'altered');assert.throws(()=>verifyRestoredInventory(root,m),/mismatch/);
});

test('legacy duplicate Git bundle must match its manifest record',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'p9legacy'));
  const bytes=Buffer.from('synthetic bundle');
  for(const d of ['files/git','git']){fs.mkdirSync(path.join(root,d),{recursive:true});fs.writeFileSync(path.join(root,d,'history.bundle'),bytes);}
  fs.writeFileSync(path.join(root,'manifest.json'),'{}');
  const m={files:[{path:'git/history.bundle',bytes:bytes.length,sha256:sha(bytes)}]};
  verifyRestoredInventory(root,m);
  fs.writeFileSync(path.join(root,'git','history.bundle'),'altered');
  assert.throws(()=>verifyRestoredInventory(root,m),/Legacy Git bundle mismatch/);
});


import {plan,verifyPayload,verifyArchiveListing,restoreGitWorkingState,validateRestoreOptions,validateExternalArchive} from './backup.mjs';

function fixtureGit(repo,args){
  const r=spawnSync('git',['-c','core.autocrlf=false','-c','core.hooksPath=NUL',...args],{cwd:repo,encoding:'utf8',env:{...process.env,GIT_TERMINAL_PROMPT:'0'}});
  assert.equal(r.status,0,r.stderr);return r.stdout;
}
test('restores staged, unstaged, mixed, untracked and deleted files in an independent checkout',()=>{
  const f=fixture();
  for(const name of ['mixed.txt','deleted.txt'])f.put(path.join(f.repo,name),'original\n');
  fixtureGit(f.repo,['add','mixed.txt','deleted.txt']);
  fixtureGit(f.repo,['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','commit','-m','more fixture files']);
  fixtureGit(f.repo,['branch','fixture-topic']);
  f.put(path.join(f.repo,'tracked.txt'),'staged only\n');fixtureGit(f.repo,['add','tracked.txt']);
  f.put(path.join(f.repo,'tracked.txt'),'tracked\n');
  f.put(path.join(f.repo,'mixed.txt'),'staged mixed\n');fixtureGit(f.repo,['add','mixed.txt']);
  f.put(path.join(f.repo,'mixed.txt'),'unstaged mixed\n');
  fs.unlinkSync(path.join(f.repo,'deleted.txt'));
  const dest=f.dest('snapshot');snapshot({...f,dest,mode:'pilot'});
  const restored=f.dest('recovered');
  const result=restoreGitWorkingState({payloadRoot:path.join(dest,'payload'),worktreeIndex:0,destination:restored,repo:f.repo,dep:f.dep,expectedManifestSha256:JSON.parse(fs.readFileSync(path.join(dest,'snapshot-status.json'))).manifestSha256});
  assert.equal(result.state,'ISOLATED_GIT_STATE_RESTORED');
  assert.equal(fixtureGit(restored,['show',':tracked.txt']),'staged only\n');
  assert.equal(fs.readFileSync(path.join(restored,'tracked.txt'),'utf8'),'tracked\n');
  assert.equal(fixtureGit(restored,['show',':mixed.txt']),'staged mixed\n');
  assert.equal(fs.readFileSync(path.join(restored,'mixed.txt'),'utf8'),'unstaged mixed\n');
  assert.equal(fs.readFileSync(path.join(restored,'notes.txt'),'utf8'),'valuable untracked work\n');
  assert.equal(fs.existsSync(path.join(restored,'deleted.txt')),false);
  assert.equal(fixtureGit(restored,['status','--porcelain=v1','-z']),fixtureGit(f.repo,['status','--porcelain=v1','-z']));
  assert.equal(fixtureGit(restored,['rev-parse','refs/remotes/origin/fixture-topic']),fixtureGit(f.repo,['rev-parse','fixture-topic']));
  assert.equal(fixtureGit(restored,['symbolic-ref','HEAD']),fixtureGit(f.repo,['symbolic-ref','HEAD']));
});
test('rejects unsupported index flags and sensitive staged-only content',()=>{
  const f=fixture();fixtureGit(f.repo,['update-index','--assume-unchanged','tracked.txt']);
  assert.throws(()=>snapshot({...f,dest:f.dest('flags'),mode:'pilot'}),/index flags/);
  fixtureGit(f.repo,['update-index','--no-assume-unchanged','tracked.txt']);
  f.put(path.join(f.repo,'tracked.txt'),['ghp_','A'.repeat(36)].join(''));fixtureGit(f.repo,['add','tracked.txt']);
  f.put(path.join(f.repo,'tracked.txt'),'tracked\n');
  assert.throws(()=>snapshot({...f,dest:f.dest('secret'),mode:'pilot'}),/Sensitive staged/);
});
test('payload verification rejects extra, missing and changed files',()=>{
  const f=fixture(),dest=f.dest('snapshot');snapshot({...f,dest,mode:'pilot'});
  const root=path.join(dest,'payload'),m=JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));
  const extra=path.join(root,'unexpected.txt');fs.writeFileSync(extra,'synthetic');
  assert.throws(()=>verifyPayload(root,m),/Unexpected payload/);fs.unlinkSync(extra);
  const record=m.files.find(x=>x.path==='worktrees/0/notes.txt'),target=path.join(root,'files',...record.path.split('/'));
  const original=fs.readFileSync(target);fs.unlinkSync(target);
  assert.throws(()=>verifyPayload(root,m),/Incomplete payload/);
  fs.writeFileSync(target,'changed');assert.throws(()=>verifyPayload(root,m),/Payload file mismatch/);
  fs.writeFileSync(target,original);assert.ok(verifyPayload(root,m).has('manifest.json'));
});
test('archive listing must match all approved files and encrypted sizes',()=>{
  const expected=new Map([['manifest.json',{size:2}],['files/a.txt',{size:3}]]);
  const listing='Path = manifest.json\nSize = 2\nAttributes = A\nEncrypted = +\n\nPath = files\nSize = 0\nAttributes = D\n\nPath = files\\a.txt\nSize = 3\nAttributes = A\nEncrypted = +\n';
  verifyArchiveListing(listing,expected);
  assert.throws(()=>verifyArchiveListing(listing.replace('Size = 3','Size = 4'),expected),/mismatch/);
  assert.throws(()=>verifyArchiveListing(listing.replace('Encrypted = +','Encrypted = -'),expected),/mismatch/);
  assert.throws(()=>verifyArchiveListing(listing+'\nPath = extra.txt\nSize = 1\nAttributes = A\nEncrypted = +',expected),/mismatch/);
  assert.throws(()=>verifyArchiveListing(listing.split('\n\n')[0],expected),/Incomplete/);
});
test('native 7-Zip lists and streams an encrypted synthetic payload as expected',async t=>{
  const exe='C:\\Program Files\\7-Zip\\7z.exe';if(!fs.existsSync(exe)){t.skip('7-Zip unavailable');return;}
  const f=fixture(),dest=f.dest('snapshot');snapshot({...f,dest,mode:'pilot'});
  const root=path.join(dest,'payload'),m=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'))),expected=verifyPayload(root,m),archive=f.dest('synthetic.7z');
  const run=args=>{const r=spawnSync(exe,args,{cwd:root,encoding:'utf8',windowsHide:true});assert.equal(r.status,0,r.stderr);return r.stdout;};
  run(['a','-t7z','-mhe=on','-pfixture-public-only',archive,'.']);
  const listing=run(['l','-slt','-ba','-sccUTF-8','-pfixture-public-only',archive]);
  const ordered=verifyArchiveListing(listing,expected);
  const raw=spawnSync(exe,['x','-so','-bso0','-bsp0','-bse2','-pfixture-public-only',archive],{cwd:root,encoding:null,windowsHide:true});
  assert.equal(raw.status,0);await verifyByteStream(Readable.from([raw.stdout]),ordered);
});
test('restore modes reject conflicts, missing and mismatched independent hashes',async()=>{
  const f=fixture(),dir=f.dest('external');fs.mkdirSync(dir);
  f.put(path.join(dir,'recovery.7z'),'synthetic archive');
  const good=sha(fs.readFileSync(path.join(dir,'recovery.7z')));
  f.put(path.join(dir,'RECOVERY.json'),JSON.stringify({schema:'pcm-recovery-catalog/v1',archiveSha256:good,manifestSha256:'1'.repeat(64)}));
  const external={archiveDirectory:dir,restoreDestination:f.dest('restored'),expectedArchiveSha256:good};
  assert.doesNotThrow(()=>validateRestoreOptions(undefined,external));
  assert.equal(validateExternalArchive(dir,good).catalog.archiveSha256,good);
  for(const opts of [{...external,expectedArchiveSha256:undefined},{...external,encryptedDestination:dir},{...external,restoreDestination:undefined}]){
    assert.throws(()=>validateRestoreOptions(undefined,opts));
  }
  await assert.rejects(restoreArchive(f.dest('snapshot'),'unused',{...external,repo:f.repo,dep:f.dep}),/conflicts/);
  assert.throws(()=>validateRestoreOptions(f.dest('snapshot'),{expectedArchiveSha256:good}),/requires external/);
  assert.throws(()=>validateExternalArchive(dir,'0'.repeat(64)),/mismatch/);
  assert.throws(()=>validateExternalArchive(dir,undefined),/required/);
  assert.equal(fs.existsSync(external.restoreDestination),false);
});
test('full scope includes unclassified root records and requires independently approved binaries',()=>{
  const f=fixture();f.put(path.join(f.dep,'legacy-record.json'),'{"legacy":true}');
  const binary=Buffer.from([0,1,2,3]),file=path.join(f.dep,'evidence','sample.bin');f.put(file,binary);
  assert.throws(()=>plan({...f,mode:'full'}),/Unclassified binary/);
  const policy=f.dest('approvals.json');f.put(policy,JSON.stringify({schema:'pcm-backup-binary-approvals/v1',sha256:[sha(binary)]}));
  const opts={...f,mode:'full',binaryApprovalFile:policy,binaryApprovalSha256:sha(fs.readFileSync(policy))};
  assert.equal(plan(opts).state,'PLAN_ONLY');
  assert.throws(()=>plan({...opts,binaryApprovalSha256:'0'.repeat(64)}),/checksum mismatch/);
  const dest=f.dest('full');snapshot({...opts,dest});
  const paths=verifyLocal(dest).files.map(x=>x.path);
  assert.ok(paths.includes('deployment/legacy-record.json'));assert.ok(paths.includes('policy/binary-approvals.json'));
});


import {verifyByteStream} from './backup.mjs';
import {Readable} from 'node:stream';
test('stream verification detects changed, truncated and surplus archive bytes',async()=>{
  const ordered=[{size:0,hash:sha(Buffer.alloc(0))},{size:3,hash:sha(Buffer.from('abc'))},{size:2,hash:sha(Buffer.from('de'))}];
  await verifyByteStream(Readable.from([Buffer.from('ab'),Buffer.from('cde')]),ordered);
  for(const b of ['abXde','abcd','abcdef'])await assert.rejects(verifyByteStream(Readable.from([Buffer.from(b)]),ordered),/hash mismatch|Incomplete|Unexpected/);
});

test('native encrypted archive verification checks the complete payload',async t=>{
  const exe='C:\\Program Files\\7-Zip\\7z.exe';if(!fs.existsSync(exe)){t.skip('7-Zip unavailable');return;}
  const f=fixture(),dest=f.dest('snapshot'),enc=f.dest('encrypted');snapshot({...f,dest,mode:'pilot'});fs.mkdirSync(enc);
  const archive=path.join(enc,'recovery.7z');
  const make=spawnSync(exe,['a','-t7z','-mhe=on','-pfixture-public-only',archive,'.'],{cwd:path.join(dest,'payload'),windowsHide:true});
  assert.equal(make.status,0);f.put(path.join(enc,'SHA256SUMS.txt'),sha(fs.readFileSync(archive))+'  recovery.7z\n');
  const runner=spawn(process.execPath,[fileURLToPath(new URL('./backup.mjs',import.meta.url)),'verify','--repo',f.repo,'--deployment',f.dep,'--destination',dest,'--encrypted-destination',enc,'--7zip',exe],{windowsHide:true});
  let out='',err='',sent=0;
  runner.stdout.on('data',b=>{
    out+=b.toString();
    const count=['Test archive','List archive inventory','Verify archive content hashes'].filter(x=>out.includes(x)).length;
    while(sent<count){sent++;setTimeout(()=>{if(!runner.stdin.destroyed)runner.stdin.write('fixture-public-only\n');},500);}
  });
  runner.stderr.on('data',b=>{err+=b.toString();});
  const timer=setTimeout(()=>runner.kill(),60000);
  const code=await new Promise((resolve,reject)=>{runner.once('error',reject);runner.once('close',resolve);});clearTimeout(timer);
  assert.equal(code,0,err);assert.match(out,/archiveInventoryVerified/);
});

test('rejects excluded historical paths even after their removal',()=>{
  const f=fixture();
  const git=args=>{const r=spawnSync('git',args,{cwd:f.repo,encoding:'utf8'});assert.equal(r.status,0,r.stderr);};
  f.put(path.join(f.repo,'.env'),'synthetic placeholder only');
  git(['add','-f','.env']);
  git(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','-c','core.hooksPath='+path.join(f.base,'no-hooks'),'commit','-m','historical fixture']);
  git(['rm','.env']);
  git(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','-c','core.hooksPath='+path.join(f.base,'no-hooks'),'commit','-m','remove fixture']);
  assert.throws(()=>snapshot({...f,dest:f.dest('blocked'),mode:'pilot'}),/Excluded historical Git path/);
  assert.equal(fs.existsSync(f.dest('blocked')),false);
  assert.equal(excluded('server/_core/cookies.ts'),false);
});
