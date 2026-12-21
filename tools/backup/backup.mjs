import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {PINNED_OWNER_PUBLIC_KEY_DER_SHA256,verifyRouteOwnershipAuthority} from '../deployment-preflight/route-ownership-authority.mjs';

const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const fail=m=>{throw Error(m);};
const win=process.platform==='win32';
const eq=(a,b)=>win?path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase():path.resolve(a)===path.resolve(b);
const inside=(r,p)=>{const q=path.relative(path.resolve(r),path.resolve(p));return q===''||(!q.startsWith('..'+path.sep)&&q!=='..'&&!path.isAbsolute(q));};
const safeRel=p=>typeof p==='string'&&p.length>0&&!p.includes('\\')&&!/[\x00-\x1f]/.test(p)&&!path.posix.isAbsolute(p)&&!p.split('/').some(x=>!x||x==='.'||x==='..'||x.includes(':'));
const rel=(r,p)=>path.relative(r,p).split(path.sep).join('/');
const json=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const write=(p,b)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,b,{flag:'wx'});};
const writeJson=(p,v)=>write(p,JSON.stringify(v,null,2)+'\n');
const hashFile=p=>{const h=crypto.createHash('sha256'),fd=fs.openSync(p,'r'),buf=Buffer.allocUnsafe(1024*1024);try{let n;while((n=fs.readSync(fd,buf,0,buf.length,null)))h.update(buf.subarray(0,n));return h.digest('hex');}finally{fs.closeSync(fd);}};
function plainFile(p){const st=fs.lstatSync(p);if(!st.isFile()||st.isSymbolicLink()||!eq(fs.realpathSync(p),p))fail('Unsafe or non-regular file');return st;}
function plainDir(p){const st=fs.lstatSync(p);if(!st.isDirectory()||st.isSymbolicLink()||!eq(fs.realpathSync(p),p))fail('Unsafe directory');}
function git(cwd,args,input){
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)));
  Object.assign(env,{GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:win?'NUL':'/dev/null',GIT_LFS_SKIP_SMUDGE:'1'});
  const r=spawnSync('git',['-c','core.fsmonitor=false','-c','core.hooksPath='+(win?'NUL':'/dev/null'),...args],{cwd,input,encoding:null,maxBuffer:512*1024*1024,windowsHide:true,env});
  if(r.status!==0||r.error)fail('Git read or isolated recovery operation failed');return r.stdout;
}
const gt=(cwd,args,input)=>git(cwd,args,input).toString('utf8').trim();
const split0=b=>b.toString('utf8').split('\0').filter(Boolean);
const excludedParts=new Set(['cdp-profile','cdp-profiles','user data','.git','node_modules','.wrangler','.cache','__pycache__','chrome-profiles','edge-profiles','browser-profiles','credentials','secrets','private-keys','backup-output']);
export function excluded(p){
  const parts=p.toLowerCase().split(/[\\/]/);
  return parts.some(x=>excludedParts.has(x)||/^(?:cdp|chromium|firefox|chrome|edge|browser)-profiles?(?:-|$)/.test(x)||/^(?:chrome|edge|browser)-profile(?:-|$)/.test(x)||/^\.env(?:\.|$)/.test(x)||/\.(?:key|pfx|p12|kdbx|pem\.private|sqlite-wal|sqlite-shm)$/.test(x)||/^cookies(?:$|[-_](?:journal|wal|shm)$|\.(?:sqlite|db)(?:$|[-_]))/.test(x)||/(?:^|[-_.])(?:private-key|signing-private|credential-store|login-data|access-token|api-token)(?:$|[-_.])/.test(x));
}
export function sensitiveBytes(b){
  const s=b.toString('latin1');
  return /(?:^|\n)-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----\r?\n[A-Za-z0-9+/=]{32}/.test(s)||
    /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,})\b/.test(s)||
    /\b(?:CLOUDFLARE_API_TOKEN|CF_API_TOKEN|RESEND_API_KEY|client_secret|password)\s*[:=]\s*["'][A-Za-z0-9_+\/=-]{28,}["']/i.test(s)||
    /\bBearer\s+[A-Za-z0-9_-]{40,}\b/.test(s);
}
function walk(dir,visit,base=dir,onSkip=()=>{}){
  plainDir(dir);
  for(const e of fs.readdirSync(dir,{withFileTypes:true})){
    const p=path.join(dir,e.name),r=rel(base,p);
    if(excluded(r)){onSkip(r,p);continue;}
    if(e.isSymbolicLink())fail('Reparse point requires review');
    if(e.isDirectory())walk(p,visit,base,onSkip);
    else if(e.isFile())visit(p,r);
    else fail('Special file requires review');
  }
}

// Only deployment run JSON gets strict decoded inspection. Original bytes remain authoritative.
export function inspectBackupContent(b, logicalPath=''){
  if(sensitiveBytes(b))return 'sensitive';
  const legacyBinary=b.includes(0)||b.toString('utf8').includes('\uFFFD');
  if(!legacyBinary||!safeRel(logicalPath)||!/^deployment\/runs\/.+\.json$/i.test(logicalPath)){
    return legacyBinary?'binary':'text';
  }
  if(b.includes(0))return 'binary';
  try{
    const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(b);
    const value=JSON.parse(text);
    if(!value||typeof value!=='object'||Array.isArray(value))return 'binary';
    // JSON.parse accepts duplicate keys. Reject them before interpreting the parsed object.
    const stack=[];
    const tokens=/"(?:\\[\s\S]|[^"\\])*"|[{}\[\]]/g;
    for(const match of text.matchAll(tokens)){
      const token=match[0];
      if(token==='{'){stack.push(new Set());}
      else if(token==='['){stack.push(null);}
      else if(token==='}'||token===']'){stack.pop();}
      else{
        let end=match.index+token.length;
        while(end<text.length&&/\s/.test(text[end]))end++;
        if(text[end]===':'){
          const keys=stack.at(-1),key=JSON.parse(token);
          if(!(keys instanceof Set)||keys.has(key))return 'binary';
          keys.add(key);
        }
      }
      if(stack.length>128)return 'binary';
    }
    const pending=[value];
    while(pending.length){
      const item=pending.pop();
      if(typeof item==='string'){
        if(Buffer.from(item,'utf8').toString('utf8')!==item)return 'binary';
        if(sensitiveBytes(Buffer.from(item,'utf8')))return 'sensitive';
      }else if(item&&typeof item==='object'){
        for(const [key,val] of Object.entries(item)){
          if(Buffer.from(key,'utf8').toString('utf8')!==key)return 'binary';
          if(sensitiveBytes(Buffer.from(key,'utf8')))return 'sensitive';
          const normalized=key.toLowerCase().replace(/[_-]/g,'');
          if(/^(?:password|passphrase|secret|token|credential|credentials|clientsecret|privatekey|signingprivatekey|apikey|apitoken|accesstoken|refreshtoken|sessiontoken|bearertoken|authorization|cloudflareapitoken|cfapitoken|resendapikey)$/.test(normalized)
             &&val!==null&&val!==''&&val!==false)return 'sensitive';
          pending.push(val);
        }
      }
    }
    return 'text';
  }catch{return 'binary';}
}

function checkedSource(p,allowedBinaryHashes=new Set(),logicalPath=''){
  const st=plainFile(p),b=fs.readFileSync(p),h=sha(b);
  const classification=inspectBackupContent(b,logicalPath);
  if(classification==='sensitive')fail('Sensitive-content finding; backup stopped for owner review');
  const binary=classification==='binary';
  if(binary&&!allowedBinaryHashes.has(h))fail('Unclassified binary requires owner review');
  return {bytes:st.size,sha256:h};
}
function parseIndex(repo,head){
  const entries=split0(git(repo,['ls-files','--stage','-z'])).map(row=>{
    const m=/^([0-9]{6}) ([a-f0-9]{40,64}) ([0-3])\t([\s\S]+)$/.exec(row);
    if(!m||m[3]!=='0'||!['100644','100755'].includes(m[1])||!safeRel(m[4]))fail('Unsupported Git index entry');
    return {path:m[4],mode:m[1],oid:m[2]};
  });
  const debug=git(repo,['ls-files','--debug','-z']).toString('utf8');
  const flags=[...debug.matchAll(/\bflags: ([a-f0-9]+)\r?\n/g)].map(m=>m[1]);
  if(flags.length!==entries.length||flags.some(f=>f!=='0'))fail('Unsupported Git index flags');
  const tree=new Map(split0(git(repo,['ls-tree','-r','-z',head])).map(row=>{
    const m=/^([0-9]{6}) \w+ ([a-f0-9]{40,64})\t([\s\S]+)$/.exec(row);
    if(!m)fail('Invalid Git tree');return [m[3],m[1]+' '+m[2]];
  }));
  const changed=entries.filter(e=>tree.get(e.path)!==e.mode+' '+e.oid);
  if(changed.some(e=>excluded(e.path)))fail('Staged excluded path requires review');
  return {entries,objects:[...new Set(changed.map(e=>e.oid))].sort()};
}
function getWorktrees(repo){
  const blocks=gt(repo,['worktree','list','--porcelain','-z']).split('\0\0').filter(Boolean);
  return blocks.map((block,i)=>{
    const fields=block.split('\0').filter(Boolean),root=fields.find(x=>x.startsWith('worktree '))?.slice(9),head=fields.find(x=>x.startsWith('HEAD '))?.slice(5),branch=fields.find(x=>x.startsWith('branch '))?.slice(7)??null;
    if(!root||!/^[a-f0-9]{40,64}$/.test(head??''))fail('Invalid worktree identity');plainDir(root);
    const indexState=parseIndex(root,head);
    const changed=[...new Set([
      ...split0(git(root,['diff','--name-only','--no-renames','-z','HEAD','--'])),
      ...split0(git(root,['diff','--cached','--name-only','--no-renames','-z','HEAD','--'])),
      ...split0(git(root,['diff','--name-only','--no-renames','-z','--']))
    ])];
    const untracked=split0(git(root,['ls-files','--others','--exclude-standard','-z']));
    const ignored=split0(git(root,['ls-files','--others','--ignored','--exclude-standard','-z']));
    const paths=[...new Set([...changed,...untracked,...ignored.filter(p=>!excluded(p))])].sort();
    const working=paths.filter(p=>!excluded(p)).map(p=>{if(!safeRel(p))fail('Unsafe worktree path');const f=path.join(root,...p.split('/'));if(!fs.existsSync(f))return {path:p,deleted:true};return {path:p,...checkedSource(f)};});
    return {index:i,root,head,branch,working,indexEntries:indexState.entries,indexObjects:indexState.objects};
  });
}
function state(repo,dep){
  const refs=gt(repo,['for-each-ref','--format=%(refname)%09%(objectname)']).split('\n').filter(Boolean);
  const worktrees=getWorktrees(repo);
  const selection=path.join(dep,'current-selection.json');plainFile(selection);
  const op=path.join(dep,'operation-control'),journal=[];
  if(fs.existsSync(op))walk(op,(p,r)=>journal.push([r,hashFile(p)]));
  journal.sort((a,b)=>a[0].localeCompare(b[0]));
  return {head:gt(repo,['rev-parse','HEAD']),refs,worktrees,selectionSha256:hashFile(selection),operationSha256:sha(JSON.stringify(journal))};
}
function screenHistory(repo,worktrees){
  // A bundle cannot omit a sensitive historical path without rewriting history.
  const paths=split0(git(repo,['log','--all',...worktrees.map(w=>w.head),'-m','--format=','--name-only','--no-renames','-z','--'])).map(p=>p.replace(/^\n+/,''));
  if(paths.some(p=>p&&excluded(p)))fail('Excluded historical Git path requires owner review');
  const ids=git(repo,['rev-list','--objects','--no-object-names','--all',...worktrees.map(w=>w.head)]);
  const objects=git(repo,['cat-file','--batch'],ids);
  if(sensitiveBytes(objects))fail('Potential sensitive Git history; owner review required');
}
function assertDestination(dest,repo,dep){
  if(!repo||!dep||!path.isAbsolute(dest)||inside(repo,dest)||inside(dep,dest)||/^(?:\\\\|\/\/)/.test(dest)||/(^|[\\/])OneDrive(?:[ -]|[\\/]|$)/i.test(dest))fail('Destination must be outside live and synchronized directories');
  for(const key of ['OneDrive','OneDriveCommercial','OneDriveConsumer']){
    const root=process.env[key];if(root&&inside(root,dest))fail('Synchronized destination is not permitted');
  }
  const worktrees=split0(git(repo,['worktree','list','--porcelain','-z']));
  for(const field of worktrees)if(field.startsWith('worktree ')&&inside(field.slice(9),dest))fail('Destination is inside a live worktree');
  if(win){
    const drive=path.parse(path.resolve(dest)).root;
    const check=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','([System.IO.DriveInfo]::new($env:PCM_BACKUP_DRIVE)).DriveType.ToString()'],{encoding:'utf8',windowsHide:true,timeout:15000,env:{...process.env,PCM_BACKUP_DRIVE:drive}});
    if(check.status!==0||check.stdout.trim()!=='Fixed')fail('Destination must be on a local fixed drive');
  }
  let p=path.resolve(dest);if(fs.existsSync(p))fail('Destination already exists');
  while(!fs.existsSync(p)){const next=path.dirname(p);if(next===p)fail('No existing destination parent');p=next;}
  plainDir(p);
}
function mirrorBundle(repo,scratch,st){
  const mirror=path.join(scratch,'history.git');
  git(scratch,['clone','--mirror','--no-local','--',repo,mirror]);
  for(const w of st.worktrees){
    const ref='refs/pcm-backup/worktree-'+w.index;
    git(mirror,['fetch','--no-tags',repo,w.head]);
    git(mirror,['update-ref',ref,w.head]);
  }
  const bundle=path.join(scratch,'git','history.bundle');fs.mkdirSync(path.dirname(bundle),{recursive:true});
  git(mirror,['bundle','create',bundle,'--all']);
  git(mirror,['bundle','verify',bundle]);
  return bundle;
}
function binaryPolicy(file,expected){
  if(!file&&!expected)return null;
  if(!file||!/^[a-f0-9]{64}$/.test(expected??''))fail('Binary approval file requires an independent SHA-256');
  plainFile(file);if(hashFile(file)!==expected)fail('Binary approval checksum mismatch');
  const doc=json(file);
  if(Object.keys(doc).some(k=>!['schema','sha256'].includes(k))||doc.schema!=='pcm-backup-binary-approvals/v1'||!Array.isArray(doc.sha256)||doc.sha256.some(h=>!/^[a-f0-9]{64}$/.test(h))||new Set(doc.sha256).size!==doc.sha256.length)fail('Invalid binary approval policy');
  return {file,hash:expected,hashes:doc.sha256};
}


export function verifyHistoricalReferences(entries,dep=null){
  if(!Array.isArray(entries))fail('Invalid historical references');
  const checked=new Map(),manifests=new Map(),proofs=new Map(),result=new Map();
  function dependency(d){
    if(!d||!path.isAbsolute(d.path??'')||!/^[a-f0-9]{64}$/.test(d.sha256??''))fail('Invalid historical dependency');
    const key=d.path+'|'+d.sha256;
    if(!checked.has(key)){plainFile(d.path);if(hashFile(d.path)!==d.sha256)fail('Historical dependency checksum mismatch');checked.set(key,true);}
  }
  for(const e of entries){
    if(!safeRel(e.sourcePath)||excluded(e.sourcePath)||result.has(e.sourcePath)||!Number.isSafeInteger(e.bytes)||e.bytes<0||!/^[a-f0-9]{64}$/.test(e.sha256??'')||e.manifestEntry!=='deployment/'+e.sourcePath)fail('Invalid historical entry');
    dependency(e.manifest);dependency(e.restoration);
    if(!Array.isArray(e.volumes)||!e.volumes.length||!Array.isArray(e.dependencies)||!e.dependencies.length)fail('Historical recovery dependencies missing');
    for(const d of [...e.volumes,...e.dependencies])dependency(d);
    let proof=proofs.get(e.restoration.path);
    if(!proof){proof=json(e.restoration.path);if(proof.schema!=='pcm-historical-restoration/v1'||proof.state!=='PRIOR_RESTORE_OWNER_ACCEPTED'||!proof.acceptanceEvidence)fail('Invalid historical restoration evidence');dependency(proof.acceptanceEvidence);proofs.set(e.restoration.path,proof);}
    if(proof.manifestSha256!==e.manifest.sha256||JSON.stringify(proof.volumeSha256)!==JSON.stringify(e.volumes.map(d=>d.sha256)))fail('Historical restoration binding mismatch');
    let index=manifests.get(e.manifest.path);
    if(!index){index=new Map();for(const line of fs.readFileSync(e.manifest.path,'utf8').split(/\r?\n/)){
      if(!line)continue;const r=JSON.parse(line);
      if(index.has(r.path))fail('Duplicate historical manifest path');index.set(r.path,r);
    }manifests.set(e.manifest.path,index);}
    const record=index.get(e.manifestEntry);if(!record||record.bytes!==e.bytes||record.sha256!==e.sha256)fail('Historical manifest identity mismatch');
    if(dep){const src=path.join(dep,...e.sourcePath.split('/'));plainFile(src);if(fs.statSync(src).size!==e.bytes||hashFile(src)!==e.sha256)fail('Historical source changed');}
    result.set(e.sourcePath,e);
  }
  return result;
}
export function historicalCoverage(file,expected,dep){
  if(!file&&!expected)return new Map();
  if(!file||!/^[a-f0-9]{64}$/.test(expected??''))fail('Historical policy requires independent SHA-256');
  plainFile(file);if(hashFile(file)!==expected)fail('Historical policy checksum mismatch');
  const doc=json(file);
  if(doc.schema!=='pcm-historical-coverage/v1'||!Array.isArray(doc.entries))fail('Invalid historical coverage policy');
  return verifyHistoricalReferences(doc.entries,dep);
}

function collect(repo,dep,mode,st,policy=null,historical=new Map(),planning=false,historicalFile=null){
  const selection=json(path.join(dep,'current-selection.json'));
  for(const k of ['baseline','acceptance']){
    if(!selection[k]?.path||!inside(dep,selection[k].path)||hashFile(selection[k].path)!==selection[k].sha256)fail('Baseline selection binding failed');
  }
  const baseline=json(selection.baseline.path),pkg=baseline.package?.root;
  if(!pkg||!inside(dep,pkg))fail('Selected package path outside deployment root');plainDir(pkg);
  const allowed=new Set(policy?.hashes??[]),items=new Map(),skipped=[],unresolved=[],historicalUsed=[],excludedCounts={files:0,bytes:0,links:0,byCategory:{}};
  const add=(src,dest,allow=false)=>{
    if(!safeRel(dest)||excluded(dest))fail('Unsafe backup path');
    if(items.has(dest)){if(items.get(dest)!==src)fail('Duplicate backup path');return;}
    plainFile(src);items.set(dest,src);
  };
  for(const f of baseline.file_hashes){
    if(!safeRel(f.path)||!/^[a-f0-9]{64}$/.test(f.sha256))fail('Invalid package manifest');
    const src=path.join(pkg,...f.path.split('/'));plainFile(src);
    if(fs.statSync(src).size!==f.bytes||hashFile(src)!==f.sha256)fail('Selected package byte mismatch');
    allowed.add(f.sha256);add(src,'deployment/'+rel(dep,src));
  }
  for(const p of [path.join(dep,'current-selection.json'),selection.baseline.path,selection.acceptance.path])add(p,'deployment/'+rel(dep,p));
  if(policy)add(policy.file,'policy/binary-approvals.json');
  if(historicalFile)add(historicalFile,'policy/historical-coverage.json');
  for(const w of st.worktrees)for(const f of w.working)if(!f.deleted)add(path.join(w.root,...f.path.split('/')),'worktrees/'+w.index+'/'+f.path);
  if(mode==='pilot'){
    const run=path.dirname(path.dirname(pkg));
    for(const name of ['approved-changes.json','workflow.json','local-verification.json','release-closeout.json','production-confirmed.json']){
      const p=path.join(run,name);if(fs.existsSync(p))add(p,'deployment/'+rel(dep,p));
    }
    for(const name of ['candidate-manifest.json','release-plan.json','asset-upload-verification.json','post-promotion-summary.json','post-promotion-verification.json']){
      const p=path.join(run,'release',name);if(fs.existsSync(p))add(p,'deployment/'+rel(dep,p));
    }
    for(const e of fs.readdirSync(path.join(dep,'evidence'),{withFileTypes:true})){
      if(!e.isFile()||!/^phase8-(?:post-merge-|final-acceptance-|owner-cloudflare-)/i.test(e.name))continue;
      const p=path.join(dep,'evidence',e.name);
      if(/\.png$/i.test(e.name)&&!allowed.has(hashFile(p))){skipped.push('historical-screenshot');continue;}
      add(p,'deployment/'+rel(dep,p));
    }
  }else if(mode==='full'){
    walk(dep,(src,r)=>{const key='deployment/'+r;if(historical.has(r)&&!items.has(key)){historicalUsed.push(r);return;}if(!items.has(key))add(src,key);},dep,(r,p)=>{
      skipped.push(r);
      const parts=r.toLowerCase().split(/[\\/]/);
      const browser=parts.some(x=>/^(?:cdp|chromium|firefox|chrome|edge|browser)-profiles?(?:-|$)/.test(x)||x==='user data');
      const reproducible=parts.some(x=>['node_modules','.cache','__pycache__'].includes(x));
      const category=browser?'browser-profile':reproducible?'dependency-cache':parts.includes('.git')?'git-metadata':'other-excluded';
      function count(q){const st=fs.lstatSync(q);
        if(st.isSymbolicLink()){excludedCounts.links++;return;}
        if(st.isDirectory()){for(const e of fs.readdirSync(q))count(path.join(q,e));return;}
        if(!st.isFile()){excludedCounts.links++;return;}
        const v=excludedCounts.byCategory[category]??={files:0,bytes:0};
        v.files++;v.bytes+=st.size;excludedCounts.files++;excludedCounts.bytes+=st.size;
      }count(p);
    });
  }else fail('Mode must be pilot or full');
  const records=[];
  for(const [dest,src] of [...items].sort(([a],[b])=>a.localeCompare(b))){
    let fp;
    if(planning){
      const st=plainFile(src),b=fs.readFileSync(src),h=sha(b);
      const classification=inspectBackupContent(b,dest);
      if(classification==='sensitive'||(classification==='binary'&&!allowed.has(h))){unresolved.push({bytes:st.size,sha256:h,extension:(path.extname(dest).toLowerCase().match(/^\.[a-z0-9]{1,12}$/)?.[0]??'(none)'),reason:classification==='sensitive'?'sensitive-screen':'unclassified-binary'});continue;}
      fp={bytes:st.size,sha256:h};
    }else fp=checkedSource(src,allowed,dest);
    records.push({path:dest,src,...fp});
  }
  return {records,allowed,packageEntries:baseline.file_hashes.length,skipped,unresolved,historicalUsed,excludedCounts};
}
function manifestHash(m){return sha(JSON.stringify(m));}
function readManifest(snapshot){const m=json(path.join(snapshot,'payload','manifest.json'));if(m.schema!=='pcm-backup/v1'||!Array.isArray(m.files)||!['full','incremental'].includes(m.kind))fail('Invalid snapshot manifest');return m;}
function chain(snapshot,seen=new Set(),allowPrepared=false){
  snapshot=path.resolve(snapshot);if(seen.has(snapshot))fail('Snapshot chain cycle');seen.add(snapshot);
  const m=readManifest(snapshot),s=json(path.join(snapshot,'snapshot-status.json'));
  if(s.manifestSha256!==manifestHash(m)||!(s.state==='LOCAL_VERIFIED'||(allowPrepared&&s.state==='LOCAL_PREPARED')))fail('Unverified snapshot');
  const result=[{snapshot,m}];
  if(m.kind==='incremental'){
    if(!s.parentRoot||!m.parentManifestSha256)fail('Missing parent');
    const parent=chain(s.parentRoot,seen);if(manifestHash(parent[0].m)!==m.parentManifestSha256)fail('Parent mismatch');result.push(...parent);
  }
  return result;
}
export function snapshot({repo,dep,dest,mode='full',previous,binaryApprovalFile,binaryApprovalSha256,historicalFile,historicalSha256}){
  const started=Date.now();
  repo=path.resolve(repo);dep=path.resolve(dep);dest=path.resolve(dest);assertDestination(dest,repo,dep);
  const before={...state(repo,dep),deploymentRoot:dep};screenHistory(repo,before.worktrees);
  const policy=binaryPolicy(binaryApprovalFile,binaryApprovalSha256);
  const historical=historicalCoverage(historicalFile,historicalSha256,dep);
  const collected=collect(repo,dep,mode,before,policy,historical,false,historicalFile);
  const parent=previous?chain(previous):null;if(parent&&parent[0].m.scope!==mode)fail('Incremental scope mismatch');
  const prior=new Map(parent?.[0].m.files.map(f=>[f.path,f])??[]);
  fs.mkdirSync(dest);const payload=path.join(dest,'payload'),scratch=path.join(dest,'work');fs.mkdirSync(payload);fs.mkdirSync(scratch);
  let bundle;
  if(parent){
    const previousFiles=verifyLocal(previous).files,previousState=previousFiles.find(f=>f.path==='git/worktree-state.json'),previousBundle=previousFiles.find(f=>f.path==='git/history.bundle');
    if(!previousState||!previousBundle)fail('Previous Git recovery material missing');
    const priorState=json(previousState.source),gitIdentity=s=>JSON.stringify({refs:s.refs,worktrees:s.worktrees.map(w=>[w.index,w.head])});
    bundle=gitIdentity(before)===gitIdentity(priorState)?previousBundle.source:mirrorBundle(repo,scratch,before);
  }else bundle=mirrorBundle(repo,scratch,before);
  const metadata=path.join(scratch,'worktree-state.json');
  fs.writeFileSync(metadata,JSON.stringify(before,null,2)+'\n');
  const indexRecords=[];
  for(const oid of [...new Set(before.worktrees.flatMap(w=>w.indexObjects))].sort()){
    const bytes=git(repo,['cat-file','blob',oid]),hash=sha(bytes);
    if(sensitiveBytes(bytes))fail('Sensitive staged content requires review');
    if((bytes.includes(0)||bytes.toString('utf8').includes('\uFFFD'))&&!collected.allowed.has(hash))fail('Unclassified staged binary requires review');
    const src=path.join(scratch,'index-objects',oid);write(src,bytes);
    indexRecords.push({path:'git/index-objects/'+oid,src,bytes:bytes.length,sha256:hash});
  }
  const sourceRecords=[...collected.records,...indexRecords,{path:'git/history.bundle',src:bundle,bytes:fs.statSync(bundle).size,sha256:hashFile(bundle)},{path:'git/worktree-state.json',src:metadata,bytes:fs.statSync(metadata).size,sha256:hashFile(metadata)}];
  const files=[];let stored=0;
  for(const r of sourceRecords.sort((a,b)=>a.path.localeCompare(b.path))){
    const same=prior.get(r.path)?.sha256===r.sha256;
    const entry={path:r.path,bytes:r.bytes,sha256:r.sha256,stored:!same};
    if(!same){
      const out=path.join(payload,'files',...r.path.split('/'));fs.mkdirSync(path.dirname(out),{recursive:true});fs.copyFileSync(r.src,out,fs.constants.COPYFILE_EXCL);
      if(hashFile(out)!==r.sha256)fail('Copy verification failed');stored++;
    }
    files.push(entry);
  }
  const after={...state(repo,dep),deploymentRoot:dep},again=collect(repo,dep,mode,after,binaryPolicy(binaryApprovalFile,binaryApprovalSha256),historicalCoverage(historicalFile,historicalSha256,dep),false,historicalFile);
  const sig=a=>sha(JSON.stringify(a.map(({path,bytes,sha256})=>({path,bytes,sha256}))));
  if(manifestHash(before)!==manifestHash(after)||sig(collected.records)!==sig(again.records)){
    writeJson(path.join(dest,'snapshot-status.json'),{state:'INCOMPLETE',reason:'Source or operation state changed during capture'});fail('Snapshot changed during capture');
  }
  const coverage={scope:mode,skippedEntries:collected.skipped.length,reasons:[...new Set(collected.skipped)],binaryPolicySha256:policy?.hash??null,historicalPolicySha256:historicalSha256??null,historicalReferences:collected.historicalUsed.map(p=>historical.get(p))};
  const m={schema:'pcm-backup/v1',scope:mode,kind:parent?'incremental':'full',createdAtUtc:new Date().toISOString(),parentManifestSha256:parent?manifestHash(parent[0].m):null,coverage,files};
  writeJson(path.join(payload,'manifest.json'),m);
  const status={state:'LOCAL_PREPARED',manifestSha256:manifestHash(m),parentRoot:previous?path.resolve(previous):null,files:files.length,storedFiles:stored,logicalBytes:files.reduce((n,f)=>n+f.bytes,0),storedBytes:files.filter(f=>f.stored).reduce((n,f)=>n+f.bytes,0),sourceStateSha256:manifestHash(before),elapsedSeconds:(Date.now()-started)/1000,offDevice:'PENDING'};
  writeJson(path.join(dest,'snapshot-status.json'),status);verifyLocal(dest,true);status.state='LOCAL_VERIFIED';fs.writeFileSync(path.join(dest,'snapshot-status.json'),JSON.stringify(status,null,2)+'\n');return status;
}
export function verifyLocal(snapshot,allowPrepared=false){
  const c=chain(snapshot,new Set(),allowPrepared),effective=new Map();
  for(const item of c){
    verifyHistoricalReferences(item.m.coverage?.historicalReferences??[]);
    const pin=item.m.coverage?.historicalPolicySha256;
    if((item.m.coverage?.historicalReferences?.length&&!pin)||(pin&&!item.m.files.some(f=>f.path==='policy/historical-coverage.json'&&f.sha256===pin)))fail('Historical policy binding missing');
  }
  for(const item of c){
    verifyPayload(path.join(item.snapshot,'payload'),item.m,{incremental:item.m.kind==='incremental'});
    for(const f of item.m.files){
      if(!safeRel(f.path)||!/^[a-f0-9]{64}$/.test(f.sha256)||!Number.isSafeInteger(f.bytes)||f.bytes<0)fail('Invalid file record');
      if(!f.stored)continue;
      const p=path.join(item.snapshot,'payload','files',...f.path.split('/'));plainFile(p);
      if(fs.statSync(p).size!==f.bytes||hashFile(p)!==f.sha256)fail('Snapshot file mismatch');
      if(!effective.has(f.path))effective.set(f.path,{...f,source:p});
    }
  }
  const target=c[0].m.files.map(f=>{const found=effective.get(f.path);if(!found||found.sha256!==f.sha256||found.bytes!==f.bytes)fail('Missing incremental dependency');return found;});
  return {manifest:c[0].m,files:target};
}
// Omitting -p on reads triggers the native password prompt. Bare -p means an empty password.
export function verifyPayload(root,m,{incremental=false}={}){
  plainDir(root);plainFile(path.join(root,'manifest.json'));
  if(!Array.isArray(m.files))fail('Invalid payload manifest');
  const expected=new Map(),dirs=new Set(),seen=new Set();
  const add=(r,size,hash)=>{expected.set(r,{size,hash});let d=path.posix.dirname(r);while(d!=='.'){dirs.add(d);d=path.posix.dirname(d);}};
  add('manifest.json',fs.statSync(path.join(root,'manifest.json')).size,hashFile(path.join(root,'manifest.json')));
  for(const f of m.files){
    const key=win?f.path?.toLowerCase():f.path;
    if(!safeRel(f.path)||seen.has(key)||!/^[a-f0-9]{64}$/.test(f.sha256)||!Number.isSafeInteger(f.bytes)||f.bytes<0||typeof f.stored!=='boolean')fail('Invalid payload manifest');
    seen.add(key);
    if(!f.stored){if(!incremental)fail('Incomplete full payload');continue;}
    add('files/'+f.path,f.bytes,f.sha256);
  }
  const legacy=path.join(root,'git','history.bundle');
  if(fs.existsSync(legacy)){
    const f=m.files.find(x=>x.path==='git/history.bundle'&&x.stored);
    if(!f)fail('Unlisted legacy Git bundle');add('git/history.bundle',f.bytes,f.sha256);
  }
  const found=new Set();
  function inspect(dir){
    plainDir(dir);
    for(const e of fs.readdirSync(dir,{withFileTypes:true})){
      const p=path.join(dir,e.name),r=rel(root,p);
      if(e.isDirectory()){if(!dirs.has(r))fail('Unexpected payload directory');inspect(p);}
      else{
        if(!e.isFile()||!expected.has(r)||found.has(r))fail('Unexpected payload file');
        const f=expected.get(r);plainFile(p);
        if(fs.statSync(p).size!==f.size||hashFile(p)!==f.hash)fail('Payload file mismatch');
        found.add(r);
      }
    }
  }
  inspect(root);if(found.size!==expected.size)fail('Incomplete payload inventory');
  return expected;
}
export function verifyArchiveListing(listing,expected){
  const files=new Set(),dirs=new Set(),ordered=[];
  for(const r of expected.keys()){let d=path.posix.dirname(r);while(d!=='.'){dirs.add(d);d=path.posix.dirname(d);}}
  for(const block of listing.replace(/\r\n/g,'\n').trim().split(/\n\s*\n/)){
    const fields=new Map(block.split('\n').filter(l=>l.includes(' = ')).map(l=>{const i=l.indexOf(' = ');return [l.slice(0,i),l.slice(i+3)];}));
    const raw=fields.get('Path');if(!raw)fail('Invalid archive listing');
    const r=raw.replaceAll('\\','/').replace(/^\.\//,'');
    if(!safeRel(r))fail('Unsafe archive path');
    if((fields.get('Attributes')??'').startsWith('D')){if(!dirs.has(r))fail('Unexpected archive directory');continue;}
    const f=expected.get(r);
    if(!f||files.has(r)||fields.get('Size')!==String(f.size)||(f.size>0&&fields.get('Encrypted')!=='+'))fail('Archive inventory mismatch');
    files.add(r);ordered.push(f);
  }
  if(files.size!==expected.size)fail('Incomplete archive inventory');
  return ordered;
}
function archiveListing(exe,archive,cwd){
  plainFile(exe);prompt('List archive inventory');
  const r=spawnSync(exe,['l','-slt','-ba','-sccUTF-8',archive],{cwd,stdio:['inherit','pipe','inherit'],encoding:'utf8',windowsHide:false,maxBuffer:128*1024*1024});
  if(r.error||r.status!==0)fail('Archive listing failed');return r.stdout;
}
export function archiveReadArguments(action,archive,dest){
  if(action==='test')return ['t',archive];
  if(action==='extract'&&dest)return ['x','-o'+dest,archive];
  fail('Invalid archive read action');
}
function seven(exe,args,cwd,{interactive=true}={}){
  plainFile(exe);
  const r=spawnSync(exe,args,{cwd,stdio:interactive?'inherit':['ignore','pipe','pipe'],encoding:'utf8',windowsHide:!interactive,timeout:interactive?undefined:15000,maxBuffer:32*1024*1024});
  if(r.error)fail('7-Zip could not run');return r;
}
function prompt(label){console.log(label+' — enter the backup passphrase directly at the 7-Zip prompt.');}
export function encrypt(snapshot,exe,{encryptedDestination,repo,dep}={}){
  const started=Date.now(),verified=verifyLocal(snapshot);if(verified.manifest.kind!=='full')fail('Off-device archive requires a standalone full snapshot');
  const dir=encryptedDestination?path.resolve(encryptedDestination):path.join(snapshot,'encrypted');if(encryptedDestination)assertDestination(dir,path.resolve(repo),path.resolve(dep));if(fs.existsSync(dir))fail('Encrypted output already exists');fs.mkdirSync(dir,{recursive:true});
  const archive=path.join(dir,'recovery.7z');prompt('Encrypt');
  const r=seven(exe,['a','-t7z','-mhe=on','-mx=5','-p',archive,'.'],path.join(snapshot,'payload'));
  if(r.status!==0||!fs.existsSync(archive))fail('Archive creation failed');
  write(path.join(dir,'SHA256SUMS.txt'),hashFile(archive)+'  recovery.7z\n');
  return {state:'ENCRYPTED_PENDING_VERIFICATION',sha256:hashFile(archive),bytes:fs.statSync(archive).size,elapsedSeconds:(Date.now()-started)/1000};
}
export async function verifyByteStream(stream,ordered){
  let i=0,remaining=0,h=null;
  function advance(){
    while(i<ordered.length&&remaining===0){
      if(h&&h.digest('hex')!==ordered[i].hash)fail('Archive content hash mismatch');
      if(h)i++;
      if(i===ordered.length){h=null;break;}
      remaining=ordered[i].size;h=crypto.createHash('sha256');
      if(remaining>0)break;
    }
  }
  advance();
  for await(const chunk of stream){
    let offset=0;
    while(offset<chunk.length){
      if(!h||i>=ordered.length)fail('Unexpected archive content');
      const n=Math.min(remaining,chunk.length-offset);
      h.update(chunk.subarray(offset,offset+n));offset+=n;remaining-=n;
      if(remaining===0)advance();
    }
  }
  if(i!==ordered.length||h)fail('Incomplete archive content');
}
async function verifyArchiveContents(exe,archive,cwd,ordered){
  prompt('Verify archive content hashes');
  const child=spawn(exe,['x','-so','-bso0','-bsp0','-bse2',archive],{cwd,stdio:['inherit','pipe','inherit'],windowsHide:false});
  const done=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>resolve(code));});
  try{
    await verifyByteStream(child.stdout,ordered);
    if(await done!==0)fail('Archive content extraction failed');
  }catch(e){child.kill();await done.catch(()=>{});throw e;}
}
export async function verifyArchive(snapshot,exe,{encryptedDestination}={}){
  const verified=verifyLocal(snapshot);
  if(verified.manifest.kind!=='full')fail('Archive verification requires a full snapshot');
  const expected=verifyPayload(path.join(snapshot,'payload'),verified.manifest);
  const dir=encryptedDestination?path.resolve(encryptedDestination):path.join(snapshot,'encrypted'),archive=path.join(dir,'recovery.7z');
  const sums=fs.readFileSync(path.join(dir,'SHA256SUMS.txt'),'utf8').trim().split(/\s+/);
  plainFile(archive);if(sums[1]!=='recovery.7z'||hashFile(archive)!==sums[0])fail('Archive checksum mismatch');
  const without=seven(exe,['l',archive],dir,{interactive:false});if(without.status===0)fail('Archive headers are not protected');
  prompt('Test archive');const test=seven(exe,archiveReadArguments('test',archive),dir);
  if(test.status!==0)fail('Archive integrity test failed (7-Zip exit '+test.status+')');
  const ordered=verifyArchiveListing(archiveListing(exe,archive,dir),expected);
  await verifyArchiveContents(exe,archive,dir,ordered);
  if(hashFile(archive)!==sums[0])fail('Archive changed during verification');
  const fd=fs.openSync(archive,'r'),start=Buffer.alloc(32);let header;
  try{if(fs.readSync(fd,start,0,32,0)!==32||start.subarray(0,6).toString('hex')!=='377abcaf271c')fail('Invalid 7z signature');
    const offset=Number(start.readBigUInt64LE(12)),length=Number(start.readBigUInt64LE(20));
    if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||length<1||length>16*1024*1024||32+offset+length>fs.fstatSync(fd).size)fail('Invalid 7z header bounds');
    header=Buffer.alloc(length);if(fs.readSync(fd,header,0,length,32+offset)!==length)fail('Incomplete 7z header');
  }finally{fs.closeSync(fd);}
  if(!header.includes(Buffer.from([6,241,7,1])))fail('7zAES encrypted-header marker missing');
  const result={state:'ENCRYPTED_VERIFIED',sha256:sums[0],bytes:fs.statSync(archive).size,headerEncrypted:true,method:'7zAES',testExitCode:test.status,archiveInventoryVerified:true};
  writeJson(path.join(snapshot,'archive-verification.json'),result);
  writeJson(path.join(dir,'RECOVERY.json'),{schema:'pcm-recovery-catalog/v1',archiveSha256:result.sha256,manifestSha256:json(path.join(snapshot,'snapshot-status.json')).manifestSha256});return result;
}
export function verifyRestoredInventory(dest,m){
  const expected=new Set();
  for(const f of m.files){
    if(!safeRel(f.path)||expected.has('files/'+f.path))fail('Unsafe or duplicate restored path');
    const p=path.join(dest,'files',...f.path.split('/'));plainFile(p);
    if(fs.statSync(p).size!==f.bytes||hashFile(p)!==f.sha256)fail('Restored file mismatch');expected.add('files/'+f.path);
  }
  const legacy=path.join(dest,'git','history.bundle');
  if(fs.existsSync(legacy)){
    const record=m.files.find(f=>f.path==='git/history.bundle');plainFile(legacy);
    if(!record||fs.statSync(legacy).size!==record.bytes||hashFile(legacy)!==record.sha256)fail('Legacy Git bundle mismatch');
    expected.add('git/history.bundle');
  }
  function inspect(dir){
    plainDir(dir);
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const p=path.join(dir,entry.name),r=rel(dest,p);
      if(entry.isSymbolicLink())fail('Unsafe restored entry');
      if(entry.isDirectory())inspect(p);
      else if(!entry.isFile()||(r!=='manifest.json'&&!expected.has(r)))fail('Unexpected restored file');
    }
  }
  inspect(dest);
}
// Recovery uses the trusted tool's owner-key pin. The signed payload determines
// the mapping count; production's separate fixed-payload pin remains unchanged.
export async function verifyCapturedOwnership(checkout,commit,{trustedOwnerKeySha256=PINNED_OWNER_PUBLIC_KEY_DER_SHA256}={}){
  if(!/^[a-f0-9]{40}$/.test(commit??'')||!/^[a-f0-9]{64}$/.test(trustedOwnerKeySha256??''))fail('Invalid recovery ownership binding');
  if(gt(checkout,['rev-parse','HEAD'])!==commit)fail('Recovered ownership revision mismatch');
  const paths=[
    'tools/deployment-preflight/route-ownership-authority.json',
    'tools/deployment-preflight/route-ownership-authority.sig',
    'tools/deployment-preflight/route-ownership-owner-public-key.pem',
    'tools/deployment-preflight/route-ownership-provenance.json',
    'tools/deployment-preflight/route-ownership-snapshot.json',
    'tools/route-page-ownership.mjs'
  ];
  for(const p of paths){
    const file=path.join(checkout,...p.split('/'));plainFile(file);
    if(!fs.readFileSync(file).equals(git(checkout,['cat-file','blob',commit+':'+p])))fail('Recovered ownership Git binding mismatch');
  }
  const base=path.join(checkout,'tools','deployment-preflight');
  const pem=fs.readFileSync(path.join(base,'route-ownership-owner-public-key.pem'),'utf8');
  let key;
  try{key=crypto.createPublicKey(pem);}catch{fail('Invalid recovery ownership public key');}
  if(key.asymmetricKeyType!=='ed25519'||sha(key.export({format:'der',type:'spki'}))!==trustedOwnerKeySha256)fail('Recovery ownership key fingerprint mismatch');
  const payload=fs.readFileSync(path.join(base,'route-ownership-authority.json'));
  const signature=fs.readFileSync(path.join(base,'route-ownership-authority.sig'));
  if(signature.length!==64||!crypto.verify(null,payload,key,signature))fail('Invalid recovery ownership signature');
  // The payload hash is trusted only after verification with the pinned owner key.
  // The existing verifier also checks canonical encoding, provenance and signed mappings.
  const authority=await verifyRouteOwnershipAuthority({root:checkout,trustedPublicKeyPem:pem,
    trustedPublicKeyDerSha256:trustedOwnerKeySha256,trustedAuthorityPayloadSha256:sha(payload)});
  return authority;
}

export async function verifyRestored(dest,baseDir,expectedManifestSha256){
  const m=json(path.join(dest,'manifest.json'));
  if(manifestHash(m)!==expectedManifestSha256||m.schema!=='pcm-backup/v1'||m.kind!=='full'||!Array.isArray(m.files))fail('Restored manifest mismatch');
  verifyRestoredInventory(dest,m);
  const refs=m.coverage?.historicalReferences??[];verifyHistoricalReferences(refs);
  const pin=m.coverage?.historicalPolicySha256;
  if((refs.length&&!pin)||(pin&&(!m.files.some(f=>f.path==='policy/historical-coverage.json'&&f.sha256===pin)||hashFile(path.join(dest,'files','policy','historical-coverage.json'))!==pin)))fail('Restored historical policy binding missing');
  const suffix=crypto.randomUUID(),scratch=path.join(baseDir,'restore-check-'+suffix+'.git');
  const bundle=path.join(dest,'files','git','history.bundle');git(baseDir,['clone','--mirror',bundle,scratch]);git(scratch,['fsck','--full','--no-reflogs']);
  const state=json(path.join(dest,'files','git','worktree-state.json'));
  for(const ref of state.refs){const [name,oid]=ref.split('\t');if(gt(scratch,['rev-parse',name])!==oid)fail('Restored Git ref mismatch');}
  for(const w of state.worktrees)if(gt(scratch,['rev-parse','refs/pcm-backup/worktree-'+w.index])!==w.head)fail('Restored worktree commit mismatch');
  let workingState='LEGACY_FILE_RECOVERY_ONLY';
  if(state.worktrees.every(w=>Array.isArray(w.indexEntries)&&Array.isArray(w.indexObjects))){
    const objects=[...new Set(state.worktrees.flatMap(w=>w.indexObjects))];
    for(const oid of objects){
      if(!/^[a-f0-9]{40,64}$/.test(oid))fail('Invalid staged object identity');
      const bytes=fs.readFileSync(path.join(dest,'files','git','index-objects',oid));
      if(gt(scratch,['hash-object','-w','--stdin'],bytes)!==oid)fail('Restored staged object mismatch');
    }
    const entries=state.worktrees.flatMap(w=>w.indexEntries);
    if(entries.some(e=>!safeRel(e.path)||!['100644','100755'].includes(e.mode)||!/^[a-f0-9]{40,64}$/.test(e.oid)))fail('Invalid restored index entry');
    const ids=[...new Set(entries.map(e=>e.oid))];
    const types=git(scratch,['cat-file','--batch-check=%(objectname) %(objecttype)'],Buffer.from(ids.join('\n')+'\n')).toString('utf8').trim().split('\n');
    if(types.length!==ids.length||types.some((line,i)=>line!==ids[i]+' blob'))fail('Missing restored index object');
    workingState='INDEX_AND_CHANGED_FILES_VERIFIED';
  }
  const selection=json(path.join(dest,'files','deployment','current-selection.json'));
  const logicalRoot=path.resolve(state.deploymentRoot??'');if(!state.deploymentRoot)fail('Missing original deployment root');
  const mapOriginal=p=>{if(!inside(logicalRoot,p))fail('Restored binding outside original deployment root');return path.join(dest,'files','deployment',...rel(logicalRoot,p).split('/'));};
  const bp=mapOriginal(selection.baseline.path);
  if(hashFile(bp)!==selection.baseline.sha256||hashFile(mapOriginal(selection.acceptance.path))!==selection.acceptance.sha256)fail('Restored selection mismatch');
  const b=json(bp),pkg=mapOriginal(b.package.root);
  for(const f of b.file_hashes){if(!safeRel(f.path))fail('Invalid package path');const p=path.join(pkg,...f.path.split('/'));plainFile(p);if(fs.statSync(p).size!==f.bytes||hashFile(p)!==f.sha256)fail('Restored package mismatch');}
  const checkout=path.join(baseDir,'restored-source-'+suffix);git(baseDir,['clone','--no-local','--branch','main',scratch,checkout]);
  const mainRefs=state.refs.filter(ref=>ref.startsWith('refs/heads/main\t'));
  const mainCommit=mainRefs.length===1?mainRefs[0].split('\t')[1]:null;
  const authority=await verifyCapturedOwnership(checkout,mainCommit);
  return {files:m.files.length,packageEntries:b.file_hashes.length,gitRefs:state.refs.length,worktreeCommits:state.worktrees.length,workingState,authenticatedMappings:authority.snapshot.routes.length,historicalReferencesVerified:refs.length,restoredSource:checkout};
}
// Reconstruct supported Git index and changed working files in a new checkout.
export function restoreGitWorkingState({payloadRoot,worktreeIndex,destination,repo,dep,expectedManifestSha256}){
  const root=path.resolve(payloadRoot),m=json(path.join(root,'manifest.json'));
  if(!/^[a-f0-9]{64}$/.test(expectedManifestSha256??'')||manifestHash(m)!==expectedManifestSha256)fail('Independent manifest checksum required');
  if(m.kind!=='full')fail('Working state recovery requires a full payload');
  verifyPayload(root,m);
  const state=json(path.join(root,'files','git','worktree-state.json'));
  const w=state.worktrees.find(x=>x.index===worktreeIndex);
  if(!w||!Array.isArray(w.indexEntries)||!Array.isArray(w.indexObjects))fail('Legacy snapshot lacks index state');
  const dest=path.resolve(destination);
  assertDestination(dest,path.resolve(repo),path.resolve(dep));
  if(inside(path.dirname(root),dest)||state.worktrees.some(x=>inside(x.root,dest))||(state.deploymentRoot&&inside(state.deploymentRoot,dest)))fail('Recovery destination is inside a preserved source or backup');
  const bundle=path.join(root,'files','git','history.bundle');
  git(path.dirname(dest),['clone','--no-checkout','--no-local','--',bundle,dest]);
  git(dest,['fetch','--no-tags',bundle,'refs/pcm-backup/worktree-'+w.index]);
  git(dest,['-c','core.autocrlf=false','checkout','--detach','--force',w.head]);
  if(w.branch){
    if(!/^refs\/heads\/[^\r\n\0]+$/.test(w.branch))fail('Invalid restored branch');
    git(dest,['check-ref-format',w.branch]);git(dest,['update-ref',w.branch,w.head]);git(dest,['symbolic-ref','HEAD',w.branch]);
  }
  for(const oid of w.indexObjects){
    if(!/^[a-f0-9]{40,64}$/.test(oid))fail('Invalid staged object identity');
    const bytes=fs.readFileSync(path.join(root,'files','git','index-objects',oid));
    if(gt(dest,['hash-object','-w','--stdin'],bytes)!==oid)fail('Restored staged object mismatch');
  }
  const rows=w.indexEntries.map(e=>{
    if(!safeRel(e.path)||!['100644','100755'].includes(e.mode)||!/^[a-f0-9]{40,64}$/.test(e.oid))fail('Unsupported restored index entry');
    return e.mode+' '+e.oid+'\t'+e.path+'\0';
  });
  git(dest,['read-tree','--empty']);
  if(rows.length)git(dest,['update-index','-z','--index-info'],Buffer.from(rows.join('')));
  for(const f of w.working){
    if(!safeRel(f.path)||excluded(f.path))fail('Unsafe restored working path');
    const target=path.join(dest,...f.path.split('/'));
    if(!inside(dest,target))fail('Unsafe restored working path');
    let parent=dest;
    for(const part of f.path.split('/').slice(0,-1)){
      parent=path.join(parent,part);if(!fs.existsSync(parent))fs.mkdirSync(parent);plainDir(parent);
    }
    if(fs.existsSync(target))plainFile(target);
    if(f.deleted){if(fs.existsSync(target))fs.unlinkSync(target);continue;}
    const src=path.join(root,'files','worktrees',String(w.index),...f.path.split('/'));plainFile(src);
    if(fs.statSync(src).size!==f.bytes||hashFile(src)!==f.sha256)fail('Restored working file mismatch');
    fs.copyFileSync(src,target);
  }
  return {state:'ISOLATED_GIT_STATE_RESTORED',indexEntries:w.indexEntries.length,workingRecords:w.working.length};
}
export function validateRestoreOptions(snapshot,{archiveDirectory,encryptedDestination,restoreDestination,expectedArchiveSha256}={}){
  if(archiveDirectory&&(snapshot||encryptedDestination))fail('External restore conflicts with a snapshot or encrypted destination');
  if(archiveDirectory&&(!restoreDestination||!/^[a-f0-9]{64}$/.test(expectedArchiveSha256??'')))fail('External recovery requires a new destination and independently recorded archive SHA-256');
  if(!archiveDirectory&&expectedArchiveSha256)fail('Independent checksum requires external archive directory');
  if(!archiveDirectory&&!snapshot)fail('Local restore requires a snapshot');
}
export function validateExternalArchive(archiveDirectory,expectedArchiveSha256){
  if(!/^[a-f0-9]{64}$/.test(expectedArchiveSha256??''))fail('Independent archive SHA-256 required');
  const dir=path.resolve(archiveDirectory),archive=path.join(dir,'recovery.7z');plainFile(archive);
  const catalogPath=path.join(dir,'RECOVERY.json');plainFile(catalogPath);const catalog=json(catalogPath);
  if(catalog.schema!=='pcm-recovery-catalog/v1'||catalog.archiveSha256!==expectedArchiveSha256||hashFile(archive)!==expectedArchiveSha256||!/^[a-f0-9]{64}$/.test(catalog.manifestSha256))fail('External archive or catalog mismatch');
  return {dir,archive,catalog};
}
export async function restoreArchive(snapshot,exe,{repo,dep,archiveDirectory,encryptedDestination,restoreDestination,expectedArchiveSha256}={}){
  const started=Date.now();
  validateRestoreOptions(snapshot,{archiveDirectory,encryptedDestination,restoreDestination,expectedArchiveSha256});
  if(archiveDirectory&&!snapshot){
    if(!restoreDestination||!/^[a-f0-9]{64}$/.test(expectedArchiveSha256??''))fail('External recovery requires a new destination and independently recorded archive SHA-256');
    const {dir,archive,catalog}=validateExternalArchive(archiveDirectory,expectedArchiveSha256);
    const baseDir=path.resolve(restoreDestination);assertDestination(baseDir,path.resolve(repo),path.resolve(dep));fs.mkdirSync(baseDir);
    const dest=path.join(baseDir,'payload');fs.mkdirSync(dest);
    prompt('Restore external copy');const r=seven(exe,archiveReadArguments('extract',archive,dest),baseDir);if(r.status!==0)fail('Extraction failed');
    const result={state:'EXTERNAL_COPY_RESTORATION_VERIFIED',...await verifyRestored(dest,baseDir,catalog.manifestSha256),elapsedSeconds:(Date.now()-started)/1000,offDevice:'NOT_INDEPENDENTLY_CONFIRMED'};
    writeJson(path.join(baseDir,'restoration-status.json'),result);return result;
  }
  const archive=path.join(encryptedDestination??path.join(snapshot,'encrypted'),'recovery.7z'),v=json(path.join(snapshot,'archive-verification.json'));plainFile(archive);
  if(v.state!=='ENCRYPTED_VERIFIED'||hashFile(archive)!==v.sha256)fail('Archive not verified');
  const dest=restoreDestination?path.resolve(restoreDestination):path.join(snapshot,'restored');
  assertDestination(dest,path.resolve(repo),path.resolve(dep));
  if(fs.existsSync(dest))fail('Restoration destination already exists');fs.mkdirSync(dest);
  prompt('Restore isolated copy');const r=seven(exe,archiveReadArguments('extract',archive,dest),snapshot);if(r.status!==0)fail('Extraction failed');
  const result={state:'LOCAL_RESTORATION_VERIFIED',
    ...await verifyRestored(dest,snapshot,json(path.join(snapshot,'snapshot-status.json')).manifestSha256),
    elapsedSeconds:(Date.now()-started)/1000,offDevice:'PENDING',downloadedCopy:'NOT_VERIFIED'};
  const statusPath=path.join(snapshot,'restoration-status.json');writeJson(fs.existsSync(statusPath)?path.join(snapshot,'restoration-status-'+crypto.randomUUID()+'.json'):statusPath,result);return result;
}
export function plan({repo,dep,mode,binaryApprovalFile,binaryApprovalSha256,historicalFile,historicalSha256}){
  const st=state(repo,dep),h=historicalCoverage(historicalFile,historicalSha256,dep),c=collect(repo,dep,mode,st,binaryPolicy(binaryApprovalFile,binaryApprovalSha256),h,true,historicalFile);
  return {state:c.unresolved.length?'PLAN_BLOCKED':'PLAN_ONLY',scope:mode,unresolvedFiles:c.unresolved.length,unresolvedBytes:c.unresolved.reduce((n,f)=>n+f.bytes,0),historicallyCovered:c.historicalUsed.length,excludedEntries:c.skipped.length,excludedFiles:c.excludedCounts.files,excludedBytes:c.excludedCounts.bytes,excludedLinks:c.excludedCounts.links,excludedByCategory:c.excludedCounts.byCategory,unresolvedUniqueHashes:new Set(c.unresolved.map(f=>f.sha256)).size,unresolvedByExtension:c.unresolved.reduce((a,f)=>(a[f.extension]=(a[f.extension]??0)+1,a),{}),unresolvedByReason:c.unresolved.reduce((a,f)=>(a[f.reason]=(a[f.reason]??0)+1,a),{}),files:c.records.length,logicalBytes:c.records.reduce((n,f)=>n+f.bytes,0),worktrees:st.worktrees.length,refs:st.refs.length,packageEntries:c.packageEntries,operationStateSha256:st.operationSha256,offDevice:'PENDING'};
}
function args(a){const o={};for(let i=0;i<a.length;i+=2){if(!a[i]?.startsWith('--')||!a[i+1]||o[a[i]])fail('Invalid arguments');o[a[i]]=a[i+1];}return o;}
async function main(){
  const [action,...rest]=process.argv.slice(2),a=args(rest);
  const opts={repo:a['--repo'],dep:a['--deployment'],dest:a['--destination'],mode:a['--mode']??'pilot',previous:a['--previous'],binaryApprovalFile:a['--binary-approval-file'],binaryApprovalSha256:a['--binary-approval-sha256'],historicalFile:a['--historical-file'],historicalSha256:a['--historical-sha256']};
  const exe=a['--7zip']??'C:\\Program Files\\7-Zip\\7z.exe';const encryption={encryptedDestination:a['--encrypted-destination'],repo:opts.repo,dep:opts.dep};let result;
  if(action==='plan')result=plan(opts);
  else if(action==='snapshot')result=snapshot(opts);
  else if(action==='verifylocal'){const v=verifyLocal(opts.dest);result={state:'LOCAL_VERIFIED',files:v.files.length};}
  else if(action==='encrypt')result=encrypt(opts.dest,exe,encryption);
  else if(action==='verify')result=await verifyArchive(opts.dest,exe,encryption);
  else if(action==='recoverworktree')result=restoreGitWorkingState({payloadRoot:a['--payload-root'],worktreeIndex:Number(a['--worktree-index']),destination:a['--restore-destination'],repo:opts.repo,dep:opts.dep,expectedManifestSha256:a['--expected-manifest-sha256']});
  else if(action==='restore')result=await restoreArchive(opts.dest,exe,{repo:opts.repo,dep:opts.dep,archiveDirectory:a['--archive-directory'],encryptedDestination:a['--encrypted-destination'],restoreDestination:a['--restore-destination'],expectedArchiveSha256:a['--expected-archive-sha256']});
  else if(action==='finish'){encrypt(opts.dest,exe,encryption);await verifyArchive(opts.dest,exe,encryption);result=await restoreArchive(opts.dest,exe,{repo:opts.repo,dep:opts.dep,encryptedDestination:encryption.encryptedDestination});}
  else fail('Unknown action');
  console.log(JSON.stringify(result));
}
if(process.argv[1]&&eq(process.argv[1],fileURLToPath(import.meta.url)))main().catch(e=>{console.error('BACKUP BLOCKED: '+e.message);process.exitCode=1;});
