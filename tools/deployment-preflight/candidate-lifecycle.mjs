import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { lstat, mkdir, open, readFile, readdir, realpath, link, rmdir, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
const readAcceptedSelection=async (...args)=>(await import('./owner-attested-baseline.mjs')).readAcceptedSelection(...args);
const inspectOwnerBaseline=async (...args)=>(await import('./owner-attested-baseline.mjs')).inspectOwnerBaseline(...args);
const scanCandidate=async (...args)=>(await import('./guarded-deployment-runner.mjs')).scanCandidate(...args);

export const PREPARATION_IDENTITY_SCHEMA = 'pcm-candidate-preparation-identity/v1';
export const CANDIDATE_IDENTITY_SCHEMA = 'pcm-release-candidate-identity/v1';
export const PHASE6_ROOT = 'runs/phase6';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = message => { throw new Error(message); };
const json = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);

export function canonicalize(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') { if (!Number.isFinite(value)) fail('Identity contains a non-finite number'); return value; }
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) fail('Identity contains an unsupported value');
  const out = {};
  for (const key of Object.keys(value).sort()) {
    if (value[key] === undefined) fail(`Identity field ${key} is undefined`);
    out[key] = canonicalize(value[key]);
  }
  return out;
}
export const canonicalBytes = value => Buffer.from(`${JSON.stringify(canonicalize(value))}\n`);
export const identityHash = value => sha(canonicalBytes(value));

function git(root, args, { allowFailure = false, encoding = 'utf8' } = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  env.GIT_NO_REPLACE_OBJECTS = '1';
  const result = spawnSync('git', ['-c','core.fsmonitor=false','-C', root, ...args], { encoding, env, windowsHide: true, timeout: 20000, maxBuffer: 16 * 1024 * 1024 });
  if (result.error || (!allowFailure && result.status !== 0)) fail(`Git identity check failed (${args[0]})`);
  return result;
}
const isOperationalWindowsPath = value => typeof value === 'string' && (/^[A-Za-z]:[\\/]/.test(value) || /^\\\\/.test(value));
const samePath = (a, b) => process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);
function normalizeOperationalPaths(value) {
  if (typeof value === 'string') return isOperationalWindowsPath(value) ? '<operational-path>' : value;
  if (Array.isArray(value)) return value.map(normalizeOperationalPaths);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key, item]) => item !== undefined && !/^(?:createdAtUtc|created_at|verified_at_utc|approved_at|review_by|updatedAtUtc)$/i.test(key))
    .map(([key, item]) => [key, normalizeOperationalPaths(item)]));
  return value;
}
function pathInside(path, root) {
  const rel = relative(resolve(root), resolve(path));
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}
async function ordinaryFile(path) {
  const st = await lstat(path);
  if (!st.isFile() || st.isSymbolicLink() || st.isReparsePoint?.()) fail(`Expected an ordinary input file: ${path}`);
  if (!samePath(path, await realpath(path))) fail(`Input path is not canonical: ${path}`);
}
async function canonicalRequest(requestPath, repoRoot) {
  const requestBytes = await readFile(requestPath);
  const request = JSON.parse(requestBytes.toString('utf8'));
  const allowedTop = new Set(['schema', 'changes', 'features', 'routes', 'localTests', 'releaseType', 'preparationKey']);
  if (request.schema !== 'pcm-website-change-request/v1' || !Array.isArray(request.changes) || !request.changes.length
      || Object.keys(request).some(key => !allowedTop.has(key))) fail('Phase 6 request schema or fields are unsupported');
  const changes = [];
  const seen = new Set();
  for (const row of request.changes) {
    if (!row || typeof row.path !== 'string' || row.path.includes('\\') || row.path.startsWith('/')
        || row.path.split('/').some(part => !part || part === '.' || part === '..') || seen.has(row.path.toLowerCase())
        || typeof row.reason !== 'string' || !row.reason.trim() || !Object.hasOwn(row, 'before') || !Object.hasOwn(row, 'after')
        || !Object.hasOwn(row, 'replacement') || Object.keys(row).some(key => !['path','reason','before','after','replacement'].includes(key))) fail('Phase 6 request change is invalid or contains unsupported fields');
    seen.add(row.path.toLowerCase());
    let replacement = null;
    if (row.replacement !== null) {
      if (typeof row.replacement !== 'string' || !isAbsolute(row.replacement)) fail(`Replacement must be an explicit absolute path: ${row.path}`);
      await ordinaryFile(row.replacement);
      const bytes = await readFile(row.replacement);
      replacement = { bytes: bytes.length, sha256: sha(bytes) };
      if (row.after !== `${bytes.length}:${replacement.sha256}`) fail(`Replacement fingerprint does not match request: ${row.path}`);
    } else if (row.after !== null) fail(`Removal request must have a null after fingerprint: ${row.path}`);
    changes.push({ path: row.path, before: row.before, after: row.after, reason: row.reason, replacement });
  }
  const normalizeList = (items, label) => {
    if (items === undefined) return [];
    if (!Array.isArray(items) || items.some(item => typeof item !== 'string' || !item)) fail(`Request ${label} must be a string array`);
    return [...items];
  };
  const localTests = [];
  for (const test of request.localTests ?? []) {
    if (!test || typeof test.path !== 'string' || !/^[a-f0-9]{64}$/i.test(test.sha256 ?? '')
        || Object.keys(test).some(key => !['path','sha256','covers'].includes(key))) fail('Request local test identity is invalid');
    const abs = resolve(test.path);
    if (!pathInside(abs, repoRoot) || !pathInside(abs, join(repoRoot, 'tools')) || !/\.test\.(?:mjs|cjs)$/i.test(abs)) fail('Request local test must be a repository tools test');
    localTests.push({ path: relative(repoRoot, abs).replaceAll('\\', '/'), sha256: test.sha256.toLowerCase(), covers: normalizeList(test.covers, 'test coverage') });
  }
  const identity = {
    schema: request.schema,
    changes,
    features: normalizeList(request.features, 'features'),
    routes: normalizeList(request.routes, 'routes'),
    localTests,
    ...(request.releaseType === undefined ? {} : { releaseType: request.releaseType }),
    ...(request.preparationKey === undefined ? {} : { preparationKey: request.preparationKey }),
  };
  if (request.preparationKey !== undefined && (typeof request.preparationKey !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/.test(request.preparationKey))) fail('preparationKey must be a unique printable request identifier');
  return { request, requestBytes, identity: canonicalize(identity), requestSha256: sha(requestBytes), requestPath: resolve(requestPath) };
}


const CHECKOUT_POLICY = 'pcm-git-checkout-bytes/v1';
// Trees derived from lockfile SHA-512-verified npm tarballs.
const PINNED_NPM_TREES = {
  entities: { integrity:'sha512-kxL7msIffSuh9aaFAMD7rxAIuTRMAHMeBtgHW2yUdWw732ZNh4MehkF2gdjvtdmikkaIP9bFDDJOPlsvm7avrA==', count:53, tree:'d8b392388c0b29acd35e7af33c09f4448854e2a197c14614ae75c0edb08fed3a' },
  parse5: { integrity:'sha512-z1e/HMG90obSGeidlli3hj7cbocou0/wa5HacvI3ASx34PecNjNQeaHNo5WIZpWofN9kgkqV1q5YvXe3F0FoPw==', count:33, tree:'7d0c7e159a0988ef1024ec0c58c1784fe8fe88471cf4c5169da97e04d342d6e7' }
};
const blobOid = bytes => createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
async function npmTree(root) {
  const rows=[];
  async function walk(dir,prefix='') {
    const st=await lstat(dir);
    if(!st.isDirectory()||st.isSymbolicLink()||st.isReparsePoint?.()||!samePath(await realpath(dir),dir))fail('Unsafe installed dependency directory');
    for(const entry of await readdir(dir,{withFileTypes:true})) {
      const path=prefix?prefix+'/'+entry.name:entry.name, abs=join(dir,entry.name);
      if(entry.isDirectory())await walk(abs,path);
      else {await ordinaryFile(abs);const bytes=await readFile(abs);rows.push({path,bytes:bytes.length,sha256:sha(bytes)});}
    }
  }
  await walk(root);
  return rows.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
}
async function verifyNpmDependencies(root,{requireInstalled=false}={}) {
  const base=join(root,'tools','deployment-preflight'), lockPath=join(base,'package-lock.json'), modules=join(base,'node_modules');
  const lockStat=await lstat(lockPath).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
  if(!lockStat)return [];
  const lock=JSON.parse(await readFile(lockPath,'utf8'));
  const installed=await lstat(modules).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
  const entries=Object.entries(lock.packages??{}).filter(([key])=>key);
  if(entries.length!==Object.keys(PINNED_NPM_TREES).length)fail('Unreviewed npm dependency inventory');
  for(const [key,item] of entries) {
    const name=key.replace(/^node_modules\//,'');
    if(key!=='node_modules/'+name||!PINNED_NPM_TREES[name]||item.integrity!==PINNED_NPM_TREES[name].integrity)fail('Unreviewed npm dependency integrity');
  }
  if(!installed){if(requireInstalled)fail('Required installed npm dependencies are missing');return [];}
  if(!installed.isDirectory()||installed.isSymbolicLink()||installed.isReparsePoint?.()||!samePath(await realpath(modules),modules))fail('Unsafe npm dependency root');
  const names=(await readdir(modules)).filter(n=>n!=='.package-lock.json');
  if(names.length!==2||names.some(n=>!Object.hasOwn(PINNED_NPM_TREES,n)))fail('Unexpected installed npm dependency');
  for(const name of names) {
    const rows=await npmTree(join(modules,name)), pin=PINNED_NPM_TREES[name];
    if(rows.length!==pin.count||sha(Buffer.from(JSON.stringify(rows)+'\n'))!==pin.tree)fail('Installed npm dependency bytes changed: '+name);
  }
  return entries.map(([path,item])=>({path,integrity:item.integrity,tree:PINNED_NPM_TREES[path.slice(13)].tree})).sort((a,b)=>a.path.localeCompare(b.path,'en'));
}
// All tracked files are protected, including delegated verifiers and generators.
export async function verifyTrackedCheckout(repoRoot,{requireDependencies=false}={}) {
  if(process.env.NODE_OPTIONS||process.env.NODE_PATH)fail('NODE_OPTIONS and NODE_PATH must be unset for guarded execution');
  const commit=git(repoRoot,['rev-parse','HEAD']).stdout.trim();
  const flags=git(repoRoot,['ls-files','-v','-z'],{encoding:'buffer'}).stdout.toString('utf8').split('\0').filter(Boolean);
  if(flags.some(row=>row[0]!=='H'))fail('Protected Git index contains unsafe flags or unmerged entries');
  if(git(repoRoot,['diff-index','--cached','--quiet','HEAD','--'],{allowFailure:true}).status!==0||git(repoRoot,['ls-files','--others','--exclude-standard','-z'],{encoding:'buffer'}).stdout.length)fail('Protected checkout must be clean');
  const tree=git(repoRoot,['ls-tree','-rz','HEAD'],{encoding:'buffer'}).stdout.toString('utf8').split('\0').filter(Boolean);
  if(!tree.length)fail('Protected Git tree is empty');
  const entries=tree.map(row=>{
    const m=/^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/.exec(row);
    if(!m||m[3].split('/').some(p=>!p||p==='.'||p==='..')||m[3].includes('\\'))fail('Unsafe protected Git tree entry');
    return {path:m[3],gitBlob:m[2]};
  }).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  const ignored=git(repoRoot,['ls-files','--others','--ignored','--exclude-standard','-z'],{encoding:'buffer'}).stdout.toString('utf8').split('\0').filter(Boolean);
  if(ignored.some(path=>!path.startsWith('tools/deployment-preflight/node_modules/')))fail('Unexpected ignored files in protected checkout');
  const autocrlf=git(repoRoot,['config','--get','core.autocrlf'],{allowFailure:true}).stdout.trim().toLowerCase();
  const eolConfig=git(repoRoot,['config','--get','core.eol'],{allowFailure:true}).stdout.trim().toLowerCase();
  const attrs=new Map();
  for(let i=0;i<entries.length;i+=60) {
    const paths=entries.slice(i,i+60).map(e=>e.path);
    const parts=git(repoRoot,['check-attr','-z','text','eol','filter','ident','working-tree-encoding','--',...paths],{encoding:'buffer'}).stdout.toString('utf8').split('\0');
    for(let j=0;j+2<parts.length;j+=3) {
      const [path,key,value]=parts.slice(j,j+3);
      if(!attrs.has(path))attrs.set(path,{});attrs.get(path)[key]=value;
    }
  }
  const files=[];
  for(const entry of entries) {
    const attr=attrs.get(entry.path);
    if(!attr||['filter','ident','working-tree-encoding'].some(k=>!['unspecified','unset'].includes(attr[k])))fail('Unsupported checkout transformation: '+entry.path);
    const path=join(repoRoot,...entry.path.split('/'));await ordinaryFile(path);
    const bytes=await readFile(path);
    let canonical=bytes;
    if(blobOid(bytes)!==entry.gitBlob) {
      const allowCRLF=attr.text!=='unset'&&attr.eol!=='lf'&&(attr.eol==='crlf'||(attr.eol==='unspecified'&&(autocrlf==='true'||(autocrlf!=='input'&&eolConfig==='crlf'&&attr.text==='set'))));
      if(!allowCRLF||bytes.includes(0))fail('Protected working bytes differ: '+entry.path);
      const text=bytes.toString('latin1');
      if(/(^|[^\r])\n|\r(?!\n)/.test(text))fail('Noncanonical checkout line endings: '+entry.path);
      canonical=Buffer.from(text.replace(/\r\n/g,'\n'),'latin1');
      if(blobOid(canonical)!==entry.gitBlob)fail('Protected working bytes differ: '+entry.path);
    }
    files.push({...entry,sha256:sha(canonical)});
  }
  const dependencies=await verifyNpmDependencies(repoRoot,{requireInstalled:requireDependencies});
  return {commit,checkoutPolicy:CHECKOUT_POLICY,files,filesSha256:identityHash(files),dependencies};
}
async function toolingFingerprint(repoRoot) {
  return verifyTrackedCheckout(repoRoot,{requireDependencies:true});
}
async function verifiedBaselineIdentity(baselinePath,acceptancePath,workerVersion) {
  const baselineBytes=await readFile(baselinePath), acceptanceBytes=await readFile(acceptancePath);
  const baseline=JSON.parse(baselineBytes.toString('utf8')), acceptance=JSON.parse(acceptanceBytes.toString('utf8'));
  await inspectOwnerBaseline({baselinePath,workerVersion});
  const baselinePackage=await scanCandidate(baseline.package.root);
  const baselineManifestSha256=identityHash({schema:'pcm-release-candidate-manifest/v1',files:baselinePackage.files});
  const stableBaseline=normalizeOperationalPaths({...baseline,baselineManifestSha256});delete stableBaseline.package.root;
  const baselineIdentitySha256=identityHash(stableBaseline);
  const acceptanceIdentitySha256=identityHash(normalizeOperationalPaths({...acceptance,baseline_sha256:baselineIdentitySha256}));
  return {schema:'pcm-baseline-selection/v1',workerVersion,baselineIdentitySha256,acceptanceIdentitySha256};
}

export async function createPreparationIdentity({ selectionPath, changesPath, repoRoot, sourceRevision = null }) {
  if (![selectionPath, changesPath, repoRoot].every(isAbsolute)) fail('Preparation inputs must use absolute operational paths');
  await ordinaryFile(selectionPath); await ordinaryFile(changesPath);
  const selected = await readAcceptedSelection(selectionPath);
  await ordinaryFile(selected.baselinePath); await ordinaryFile(selected.acceptancePath);
  const baselineBytes = await readFile(selected.baselinePath), acceptanceBytes = await readFile(selected.acceptancePath);
  const selectionIdentity=await verifiedBaselineIdentity(selected.baselinePath,selected.acceptancePath,selected.workerVersion);
  const req = await canonicalRequest(changesPath, repoRoot);
  const tooling = await toolingFingerprint(repoRoot);
  if (sourceRevision !== null && (!/^[a-f0-9]{40}$/i.test(sourceRevision.commit ?? '') || typeof sourceRevision.ref !== 'string' || !sourceRevision.ref)) fail('Source revision identity is invalid');
  const inputs = canonicalize({ schema: 'pcm-candidate-preparation-inputs/v1', selection: selectionIdentity, request: req.identity, sourceRevision, tooling });
  const preparationId = `prep-${identityHash(inputs)}`;
  return {
    schema: PREPARATION_IDENTITY_SCHEMA,
    preparationId,
    inputs,
    provenance: {
      createdAtUtc: new Date().toISOString(),
      paths: { selection: resolve(selectionPath), baseline: selected.baselinePath, acceptance: selected.acceptancePath, request: req.requestPath, repository: resolve(repoRoot) },
      observedHashes: { selection: sha(await readFile(selectionPath)), baseline: sha(baselineBytes), acceptance: sha(acceptanceBytes), request: req.requestSha256 },
    },
    requestIdentity: req.identity,
    requestPath: req.requestPath,
    selectionPath: resolve(selectionPath),
    selected,
  };
}

export function createCandidateIdentity({ preparationId, preparationIdentitySha256, approvedChangesBytes, candidateManifestBytes, operationalPaths = {} }) {
  if (!/^prep-[a-f0-9]{64}$/.test(preparationId ?? '') || preparationIdentitySha256 !== preparationId.slice(5)) fail('Preparation identity binding is invalid');
  const inputs = canonicalize({
    schema: 'pcm-release-candidate-inputs/v1',
    preparationId,
    preparationIdentitySha256,
    approvedChangesSha256: sha(approvedChangesBytes),
    candidateManifestSha256: sha(candidateManifestBytes),
  });
  const candidateId = `cand-${identityHash(inputs)}`;
  return { schema: CANDIDATE_IDENTITY_SCHEMA, candidateId, inputs, provenance: { createdAtUtc: new Date().toISOString(), paths: operationalPaths } };
}

export function validatePreparationIdentity(record) {
  if (!record || record.schema !== PREPARATION_IDENTITY_SCHEMA || !record.inputs || !/^prep-[a-f0-9]{64}$/.test(record.preparationId ?? '')
      || `prep-${identityHash(record.inputs)}` !== record.preparationId || record.inputs.schema !== 'pcm-candidate-preparation-inputs/v1') fail('Preparation identity is invalid');
  return true;
}

export async function validatePreparationInputs(record, repoRoot, { allowSelectionChange = false, allowToolingSuccessor = false, historical = false } = {}) {
  validatePreparationIdentity(record);
  const paths = record.provenance?.paths, observed = record.provenance?.observedHashes;
  if (!paths || !observed || !samePath(paths.repository, repoRoot)) fail('Preparation operational provenance does not match this repository');
  for (const key of ['selection', 'baseline', 'acceptance', 'request']) {
    if (key === 'selection' && (allowSelectionChange || historical)) continue;
    await ordinaryFile(paths[key]);
    if (sha(await readFile(paths[key])) !== observed[key]) fail(`Preparation ${key} changed after reservation`);
  }
  const selectionIdentity=await verifiedBaselineIdentity(paths.baseline,paths.acceptance,record.inputs.selection.workerVersion);
  if(identityHash(selectionIdentity)!==identityHash(record.inputs.selection))fail('Accepted baseline payload identity changed');
  const request = await canonicalRequest(paths.request, repoRoot);
  if (identityHash(request.identity) !== identityHash(record.inputs.request)) fail('Preparation request or replacement bytes changed');
  if (!historical) {
    const currentTooling=await toolingFingerprint(repoRoot);
    if (!allowToolingSuccessor && identityHash(currentTooling) !== identityHash(record.inputs.tooling))
      fail('Deployment tooling identity changed without an approved successor');
  }
  return true;
}
export function validateCandidateIdentity(record) {
  if (!record || record.schema !== CANDIDATE_IDENTITY_SCHEMA || !record.inputs || !/^cand-[a-f0-9]{64}$/.test(record.candidateId ?? '')
      || `cand-${identityHash(record.inputs)}` !== record.candidateId || record.inputs.schema !== 'pcm-release-candidate-inputs/v1') fail('Candidate identity is invalid');
  return true;
}

export function deriveLifecycleState({ summary, releaseState, promotedState, previewState, rollbackState, failedState, operationMarkers = {}, productionConfirmed, closeout, preparationStatus }) {
  const blocked = 'BLOCKED_INVALID_STATE';
  if (preparationStatus === 'PREPARING') return 'PREPARING';
  if (!['NO_CHANGES','AWAITING_UPLOAD_APPROVAL'].includes(summary?.status)) return blocked;
  if (failedState || (summary?.status === 'NO_CHANGES' && (releaseState || promotedState || previewState || rollbackState || productionConfirmed || closeout))) return blocked;
  if ((operationMarkers.upload && !releaseState) || (operationMarkers.promotion && !promotedState)
      || (operationMarkers.rollback && !rollbackState)) return 'BLOCKED_OPERATION_INCOMPLETE';
  if (releaseState && (releaseState.schema !== 'pcm-guarded-release-state/v1'
      || !['UPLOADED_VERIFIED_NOT_PROMOTED','UPLOADED_INCOMPLETE_NOT_PROMOTED','UPLOADED_MISMATCH_NOT_PROMOTED'].includes(releaseState.stage))) return blocked;
  if ((previewState || promotedState || rollbackState || productionConfirmed || closeout) && !releaseState) return blocked;
  if (previewState && (!previewState.previewSmokeSha256 || previewState.versionId !== releaseState?.versionId)) return blocked;
  if (promotedState && (promotedState.stage !== 'PROMOTED_VERIFIED' || promotedState.versionId !== releaseState?.versionId)) return blocked;
  if (rollbackState) {
    if (rollbackState.versionId !== releaseState?.versionId || rollbackState.rollbackVersion !== releaseState?.productionVersionBeforeUpload
        || !['ROLLED_BACK_VERIFIED','ROLLED_BACK_VERIFICATION_INCOMPLETE'].includes(rollbackState.stage)) return blocked;
    return rollbackState.stage;
  }
  if ((productionConfirmed || closeout) && !promotedState) return blocked;
  if (productionConfirmed && productionConfirmed.status !== 'PRODUCTION_CONFIRMED_BASELINE_PENDING') return blocked;
  if (closeout?.status === 'FULLY_VERIFIED_AND_CLOSED') return productionConfirmed ? 'CLOSED' : blocked;
  if (closeout?.status === 'ADMINISTRATIVELY_CLOSED_WITH_VERIFICATION_EXCEPTION') return closeout.status;
  if (closeout) return blocked;
  if (productionConfirmed) return 'PRODUCTION_CONFIRMED_BASELINE_PENDING';
  if (promotedState) return 'PROMOTED_VERIFIED';
  if (releaseState && releaseState.stage !== 'UPLOADED_VERIFIED_NOT_PROMOTED') return releaseState.stage;
  if (previewState) return 'PREVIEW_VERIFIED_NOT_PROMOTED';
  if (releaseState) return releaseState.stage;
  if (summary?.status === 'NO_CHANGES') return 'NO_CHANGES';
  if (summary?.status === 'AWAITING_UPLOAD_APPROVAL') return 'PREPARED_FOR_REVIEW';
  return preparationStatus === 'PREPARING' ? 'PREPARING' : 'PREPARATION_INCOMPLETE';
}

export function resolveUniqueIdentity(prefix, rows) {
  if (typeof prefix !== 'string' || prefix.length < 12) fail('Identity selector must contain at least 12 characters');
  const matches = rows.filter(row => row.candidateId?.startsWith(prefix) || row.preparationId?.startsWith(prefix));
  if (matches.length !== 1) fail(matches.length ? 'Identity selector is ambiguous' : 'Identity was not found');
  return matches[0];
}

export async function listPreparationRoots(phase6Root) {
  const st = await lstat(phase6Root).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (!st) return [];
  if (!st.isDirectory() || st.isSymbolicLink() || st.isReparsePoint?.() || !samePath(await realpath(phase6Root), phase6Root)) fail('Phase 6 candidate root must be an ordinary canonical directory');
  const rows = [];
  for (const name of await readdir(phase6Root)) {
    if (name.startsWith('.')) continue;
    if (!/^prep-[a-f0-9]{64}$/.test(name)) fail('Unexpected entry in the Phase 6 candidate root');
    const root = join(phase6Root, name), rst = await lstat(root);
    if (!rst.isDirectory() || rst.isSymbolicLink() || rst.isReparsePoint?.() || !samePath(await realpath(root), root)) fail('Candidate entry is not an ordinary directory');
    const readRecord = async path => { await ordinaryFile(path); return JSON.parse(await readFile(path, 'utf8')); };
    let preparation = null, candidate = null, summary = null, workflow = null, originalState = null, revalidatedState = null, promotedState = null, previewState = null, rollbackState = null, failedState = null, productionConfirmed = null, closeout = null;
    try { preparation = await readRecord(join(root, 'preparation-identity.json')); validatePreparationIdentity(preparation); if(preparation.preparationId!==name) fail('Preparation directory identity differs'); } catch (error) { if (error.code !== 'ENOENT') fail(`Candidate preparation record is invalid: ${name}`); }
    const runDir = join(root, 'run');
    try { candidate = await readRecord(join(runDir, 'candidate-identity.json')); validateCandidateIdentity(candidate); } catch (error) { if (error.code !== 'ENOENT') fail(`Candidate identity is invalid: ${name}`); }
    for (const [file, assign] of [
      ['summary.json', value => summary = value], ['workflow.json', value => workflow = value],
      ['release/release-state-post-promotion-recovered.json', value => promotedState = value], ['release/release-state-post-promotion.json', value => promotedState = promotedState ?? value],
      ['release/release-state.json', value => originalState = value], ['release/release-state-revalidated.json', value => revalidatedState = value],
      ['release/release-state-preview.json', value => previewState = value],
      ['release/release-state-post-rollback.json', value => rollbackState = value],
      ['release/release-state-upload-failed.json', value => failedState = value],
      ['production-confirmed.json', value => productionConfirmed = value], ['release-closeout.json', value => closeout = value],
    ]) try { assign(await readRecord(join(runDir, file))); } catch (error) { if (error.code !== 'ENOENT') fail(`Candidate state record is invalid: ${name}/${file}`); }
    const releaseState = revalidatedState ?? originalState;
    if (previewState && releaseState) {
      const selectedPath = join(runDir, 'release', revalidatedState ? 'release-state-revalidated.json' : 'release-state.json');
      if (previewState.previewBaseReleaseStateSha256 !== sha(await readFile(selectedPath))) previewState = null;
    }
    const lock = await readRecord(join(root, 'preparation.lock.json')).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
    // Include interrupted operations whose authorization or final state was lost.
    // A release plan and the prepared package are ordinary preparation outputs.
    const operationMarkers = {};
    const releaseNames = await readdir(join(runDir,'release')).catch(error => error.code === 'ENOENT' ? [] : Promise.reject(error));
    for (const file of releaseNames) {
      if (/^(?:upload-authorization.*|upload-source|wrangler-upload-output\.json|asset-(?:upload-(?:guard|verification)|request-verification).*|uploaded-version-verification.*|uploaded-version-revalidation.*|release-state(?:-revalidated|-upload-failed)?\.json|upload-(?:recovery|receipt).*|owner-authorization-upload.*)/i.test(file)) operationMarkers.upload=true;
      if (/^(?:promotion-authorization.*|owner-authorization-promote.*|wrangler-promotion-output\.json|post-promotion-.*|release-state-post-promotion.*|promotion-(?:recovery|receipt).*)/i.test(file)) operationMarkers.promotion=true;
      if (/^(?:rollback-authorization.*|wrangler-rollback-output\.json|(?:pre|post)-rollback-.*|release-state-post-rollback.*)/i.test(file)) operationMarkers.rollback=true;
    }
    const runNames=await readdir(runDir).catch(error=>error.code==='ENOENT'?[]:Promise.reject(error));
    if(runNames.some(file=>/^(?:production-confirmed|production-confirmation|release-closeout|baseline-acceptance|(?:new-)?baseline-draft|post-promotion-verification|post-rollback-verification)(?:[.-]|$)/i.test(file)))
      operationMarkers.promotion=true;
    const lifecycle = deriveLifecycleState({ summary, releaseState, promotedState, previewState, rollbackState, failedState, operationMarkers, productionConfirmed, closeout, preparationStatus: lock ? 'PREPARING' : null });
    const changes = workflow?.changes ?? preparation?.inputs?.request?.changes ?? [];
    rows.push({ preparationId: preparation?.preparationId ?? name, candidateId: candidate?.candidateId ?? null, createdAtUtc: candidate?.provenance?.createdAtUtc ?? preparation?.provenance?.createdAtUtc ?? null, status: lifecycle, requestedChanges: changes.map(change => change.path), changeSummary: changes.slice(0,3).map(change => ({path:change.path,reason:change.reason})), nextAction: candidate ? nextAction(lifecycle) : 'inspect incomplete preparation; preserve records; use explicit recovery or a distinct request', root, runDir, lock });
  }
  return rows.sort((a, b) => (a.createdAtUtc ?? '').localeCompare(b.createdAtUtc ?? ''));
}

export function nextAction(status) {
  return ({
    PREPARED_FOR_REVIEW: 'refresh read-only verification, then consider the separate inactive-upload approval',
    UPLOADED_VERIFIED_NOT_PROMOTED: 'complete protected preview; production promotion still needs separate owner approval',
    PREVIEW_VERIFIED_NOT_PROMOTED: 'review protected preview evidence; production promotion still needs separate owner approval',
    PROMOTED_VERIFIED: 'collect production confirmation evidence and proceed through separately approved baseline acceptance',
    PRODUCTION_CONFIRMED_BASELINE_PENDING: 'complete guarded baseline acceptance and fresh closeout verification',
    CLOSED: 'no further release action',
    NO_CHANGES: 'no upload or promotion is permitted',
  })[status] ?? 'review report and retained recovery evidence; no consequential action is inferred';
}

export async function atomicWriteNew(path, bytes) {
  // Directory creation serializes publishers on Windows without requiring hard links.
  // A crash leaves the lock for explicit inspection; it is never reclaimed automatically.
  const lock = path + '.publish-lock';
  await mkdir(lock);
  const tmp = join(lock, randomUUID() + '.tmp');
  try {
    const existing = await lstat(path).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
    if (existing) fail('Refusing to replace an existing immutable identity record');
    const handle = await open(tmp, 'wx');
    try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    // Atomic no-replacement publication. Fail closed if hard links are unsupported.
    await link(tmp, path);
  } finally {
    await unlink(tmp).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(lock);
  }
}

export async function validateLifecycleArtifacts(preparationRoot) {
  const rootStat = await lstat(preparationRoot);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || rootStat.isReparsePoint?.() || !samePath(await realpath(preparationRoot), preparationRoot)) fail('Preparation directory is unsafe');
  await ordinaryFile(join(preparationRoot, 'preparation-identity.json'));
  const preparationBytes = await readFile(join(preparationRoot, 'preparation-identity.json'));
  const preparation = JSON.parse(preparationBytes.toString('utf8'));
  validatePreparationIdentity(preparation);
  if (!samePath(preparationRoot, preparation.provenance?.paths?.preparationRoot ?? preparationRoot)
      || !preparationRoot.endsWith(preparation.preparationId)) fail('Preparation directory does not match its identity');
  const runDir = join(preparationRoot, 'run');
  const runStat = await lstat(runDir);
  if (!runStat.isDirectory() || runStat.isSymbolicLink() || runStat.isReparsePoint?.() || !samePath(await realpath(runDir), runDir)) fail('Candidate run directory is unsafe');
  const candidatePath = join(runDir, 'candidate-identity.json');
  for (const name of ['candidate-identity.json','approved-changes.json','candidate-manifest.json','workflow.json','summary.json']) await ordinaryFile(join(runDir, name));
  const candidateBytes = await readFile(candidatePath);
  const candidate = JSON.parse(candidateBytes.toString('utf8'));
  validateCandidateIdentity(candidate);
  if (candidate.inputs.preparationId !== preparation.preparationId
      || candidate.inputs.preparationIdentitySha256 !== preparation.preparationId.slice(5)
      || !samePath(candidate.provenance?.paths?.runDir ?? '', runDir)
      || !samePath(candidate.provenance?.paths?.preparationRoot ?? '', preparationRoot)) fail('Candidate is not bound to its preparation directory');
  const allowlistBytes = await readFile(join(runDir, 'approved-changes.json'));
  const manifestBytes = await readFile(join(runDir, 'candidate-manifest.json'));
  if (sha(allowlistBytes) !== candidate.inputs.approvedChangesSha256 || sha(manifestBytes) !== candidate.inputs.candidateManifestSha256)
    fail('Candidate allowlist or manifest identity changed');
  const allowlist = JSON.parse(allowlistBytes.toString('utf8'));
  const project = ({path,before,after,reason}) => ({path,before,after,reason});
  const requested = preparation.inputs.request.changes.map(project);
  if (allowlist.schema !== 'pcm-approved-changes/v1' || !Array.isArray(allowlist.changes)
      || JSON.stringify(allowlist.changes.map(project)) !== JSON.stringify(requested.filter(change => change.before !== change.after)))
    fail('Candidate allowlist differs from the prepared request');
  const workflow = JSON.parse(await readFile(join(runDir, 'workflow.json'), 'utf8'));
  if (!Array.isArray(workflow.changes) || JSON.stringify(workflow.changes.map(project)) !== JSON.stringify(requested)
      || workflow.noChanges !== (allowlist.changes.length === 0)) fail('Workflow change scope differs from the prepared request');
  const summary = JSON.parse(await readFile(join(runDir, 'summary.json'), 'utf8'));
  if (summary.status !== (workflow.noChanges ? 'NO_CHANGES' : 'AWAITING_UPLOAD_APPROVAL')
      || summary.preparationId !== preparation.preparationId || summary.candidateId !== candidate.candidateId)
    fail('Candidate summary does not bind its preparation and final identity');
  if (!samePath(workflow.packagePath ?? '', join(runDir, 'package'))) fail('Candidate package is outside its preparation run');
  const scanned = await scanCandidate(workflow.packagePath);
  const currentManifest = json({ schema: 'pcm-release-candidate-manifest/v1', files: scanned.files });
  if (!currentManifest.equals(manifestBytes) || workflow.candidateManifestSha256 !== sha(manifestBytes)) fail('Candidate payload differs from its immutable manifest');
  const binding = workflow.candidateLifecycle;
  if (!binding || binding.schema !== 'pcm-candidate-lifecycle-binding/v1' || binding.preparationId !== preparation.preparationId || binding.candidateId !== candidate.candidateId
      || binding.preparationIdentitySha256 !== preparation.preparationId.slice(5)
      || binding.preparationIdentityRecordSha256 !== sha(preparationBytes)
      || binding.candidateIdentityRecordSha256 !== sha(candidateBytes)
      || !samePath(binding.preparationIdentityPath, join(preparationRoot, 'preparation-identity.json'))
      || (binding.sourceWorktree?.path ?? null) !== (candidate.provenance.paths.sourceWorktree ?? null))
    fail('Workflow candidate lifecycle binding is inconsistent');
  return { preparation, candidate, workflow, runDir };
}

async function validateObjectStore(repoRoot) {
  const reported = git(repoRoot, ['rev-parse', '--git-path', 'objects/info/alternates']).stdout.trim();
  const path = isAbsolute(reported) ? reported : resolve(repoRoot, reported);
  const stat = await lstat(path).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (stat && (!stat.isFile() || stat.isSymbolicLink() || stat.isReparsePoint?.() || (await readFile(path, 'utf8')).trim()))
    fail('Managed source worktree has external Git object alternates');
}

export async function createManagedSourceWorktree({ repoRoot, deploymentRoot, preparationId, sourceCommit, sourceRef }) {
  if (!/^prep-[a-f0-9]{64}$/.test(preparationId ?? '') || !/^[a-f0-9]{40}$/i.test(sourceCommit ?? '') || typeof sourceRef !== 'string' || !sourceRef) fail('Managed source worktree identity is invalid');
  await validateObjectStore(repoRoot);
  const branchRef = `refs/heads/${sourceRef}`;
  if (git(repoRoot, ['check-ref-format', '--branch', sourceRef], { allowFailure: true }).status !== 0) fail('Approved source ref is not a local branch name');
  if (git(repoRoot, ['rev-parse', '--verify', branchRef]).stdout.trim() !== sourceCommit.toLowerCase()) fail('Approved source commit is not the exact tip of the approved local branch');
  const main = git(repoRoot, ['rev-parse', '--verify', 'refs/heads/main'], { allowFailure: true });
  if (main.status !== 0 || git(repoRoot, ['merge-base', '--is-ancestor', main.stdout.trim(), sourceCommit], { allowFailure: true }).status !== 0) fail('Approved source commit is not descended from local main');
  const sourceRoot = join(deploymentRoot, 'source-worktrees', preparationId);
  const branch = `codex/pcm-source-${preparationId.slice(-16)}`;
  const parent = dirname(sourceRoot); await mkdir(parent).catch(error => { if (error.code !== 'EEXIST') throw error; });
  const parentStat = await lstat(parent);
  if (!parentStat.isDirectory() || parentStat.isSymbolicLink() || parentStat.isReparsePoint?.() || !samePath(await realpath(parent), parent)) fail('Managed source worktree parent is unsafe');
  const existing = await lstat(sourceRoot).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (existing) fail('Managed source worktree already exists; preserve it and inspect the interrupted preparation');
  {
    if (git(repoRoot, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { allowFailure: true }).status === 0) fail('Managed source branch already exists without its candidate worktree; stop for recovery');
    const sourcePaths=git(repoRoot,['ls-tree','-rz',sourceCommit],{encoding:'buffer'}).stdout.toString('utf8').split('\0').filter(Boolean).map(row=>{const m=/^(100644|100755) blob [a-f0-9]{40}\t(.+)$/.exec(row);if(!m)fail('Unsafe source Git tree');return m[2];});
    for(let i=0;i<sourcePaths.length;i+=60){
      const attr=git(repoRoot,['check-attr','--source='+sourceCommit,'-z','filter','ident','working-tree-encoding','--',...sourcePaths.slice(i,i+60)],{encoding:'buffer'}).stdout.toString('utf8').split('\0');
      for(let j=2;j<attr.length;j+=3)if(!['unspecified','unset'].includes(attr[j]))fail('Unsupported source checkout transformation');
    }
    const added = git(repoRoot, ['-c', 'core.autocrlf=false', '-c', 'core.eol=lf','-c','core.hooksPath='+(process.platform==='win32'?'NUL':'/dev/null'), 'worktree', 'add', '-b', branch, sourceRoot, sourceCommit], { allowFailure: true });
    if (added.status !== 0) fail('Git could not create the clean managed source worktree: ' + String(added.stderr ?? '').trim().slice(0, 400));
  }
  return validateManagedSourceWorktree({ repoRoot, deploymentRoot, preparationId, sourceCommit, sourceRef, beforeDependencyInitialization:true });
}

export async function validateManagedSourceWorktree({ repoRoot, deploymentRoot, preparationId, sourceCommit, sourceRef, beforeDependencyInitialization=false }) {
  if (!/^prep-[a-f0-9]{64}$/.test(preparationId ?? '') || !/^[a-f0-9]{40}$/i.test(sourceCommit ?? '') || typeof sourceRef !== 'string' || !sourceRef) fail('Managed source worktree identity is invalid');
  await validateObjectStore(repoRoot);
  if (git(repoRoot, ['check-ref-format', '--branch', sourceRef], { allowFailure: true }).status !== 0
      || git(repoRoot, ['rev-parse', '--verify', `refs/heads/${sourceRef}`]).stdout.trim() !== sourceCommit.toLowerCase()) fail('Approved source branch no longer identifies the exact source commit');
  const main = git(repoRoot, ['rev-parse', '--verify', 'refs/heads/main'], { allowFailure: true });
  if (main.status !== 0 || git(repoRoot, ['merge-base', '--is-ancestor', main.stdout.trim(), sourceCommit], { allowFailure: true }).status !== 0) fail('Approved source commit is not descended from local main');
  const sourceRoot = join(deploymentRoot, 'source-worktrees', preparationId);
  const branch = `codex/pcm-source-${preparationId.slice(-16)}`;
  const st = await lstat(sourceRoot);
  if (!st.isDirectory() || st.isSymbolicLink() || st.isReparsePoint?.() || !samePath(await realpath(sourceRoot), sourceRoot)) fail('Managed source worktree path is unsafe');
  if (!samePath(git(sourceRoot, ['rev-parse', '--show-toplevel']).stdout.trim(), sourceRoot)) fail('Managed source path is not the Git worktree root');
  const head = git(sourceRoot, ['rev-parse', 'HEAD']).stdout.trim();
  const actualBranch = git(sourceRoot, ['branch', '--show-current']).stdout.trim();
  if (head !== sourceCommit.toLowerCase() || actualBranch !== branch) fail('Managed source worktree is dirty or does not match its approved source revision');
  if (!samePath(resolve(sourceRoot, git(sourceRoot, ['rev-parse', '--git-common-dir']).stdout.trim()), resolve(repoRoot, git(repoRoot, ['rev-parse', '--git-common-dir']).stdout.trim()))) fail('Managed source worktree does not share the permanent repository Git metadata');
  await validateObjectStore(sourceRoot);
  await verifyTrackedCheckout(sourceRoot,{requireDependencies:!beforeDependencyInitialization});
  return { path: sourceRoot, commit: head, branch: actualBranch, approvedRef: sourceRef };
}
