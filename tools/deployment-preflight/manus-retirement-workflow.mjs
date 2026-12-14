import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessManusRetirementEligibility } from './manus-retirement-eligibility.mjs';
import { canonicalManifest } from './guarded-deployment-runner.mjs';

const HERE=dirname(fileURLToPath(import.meta.url)), REPO=resolve(HERE,'../..');
const sha=b=>createHash('sha256').update(b).digest('hex');
const OWNERSHIP=resolve(HERE,'manus-retirement-source-ownership.json');
const STAGE2=resolve(HERE,'manus-retirement-stage2-source-evidence.json');
const STAGE2_COMMIT='24a014ed1a4fac01da1dca5b4c98c31399775351';
const fail=s=>{throw Error(`Manus retirement workflow blocked: ${s}`);};
const load=async p=>JSON.parse(await readFile(p,'utf8'));

export function isManusRetirementReleaseType(releaseType){
  if(releaseType===undefined)return false;
  if(releaseType!=='manus-analytics-retirement')fail('unapproved release type');
  return true;
}
export function assertManusRetirementSmokeScope(plan,owners,browserChecks){
  const routes=new Set(plan.smokeRequirements?.routes??[]);
  const required=[...owners.map(owner=>owner.route).filter(Boolean),'/great-canadian-vanlines-agent/'];
  if(required.some(route=>!routes.has(route)))fail('verification scope omits an affected route or mandatory GCVL CTA route');
  if(!plan.smokeRequirements?.checks?.includes('browser')||!plan.smokeRequirements?.checks?.includes('http')||browserChecks.some(check=>!plan.smokeRequirements?.browserChecks?.includes(check)))fail('must retain the complete browser and HTTP verification set');
  return true;
}

export function resolveManusRetirementOwners(ownership,stage2,changePaths,selectedBaselineSha256){
  const failClosed=message=>fail(`ownership inventory ${message}`);
  if(ownership?.schema!=='pcm-manus-retirement-source-ownership/v1'||stage2?.schema!=='pcm-manus-analytics-retirement-stage2-source-evidence/v1')failClosed('is missing or has an unsupported schema');
  const pages=ownership.pages,authorized=stage2.payloadComparison?.exactChangedPaths;
  if(ownership.acceptedPredecessor?.baselineSha256!==selectedBaselineSha256||stage2.acceptedPredecessor?.selectedBaselineSha256!==selectedBaselineSha256||stage2.acceptedPredecessor?.baselineSha256!==selectedBaselineSha256)failClosed('is bound to a different accepted predecessor');
  if(!Array.isArray(pages)||pages.length!==100||!Array.isArray(authorized)||authorized.length!==100)failClosed('must contain exactly the approved 100 pages');
  const pageByPath=new Map();
  const expectedRoutes=new Set();
  const architectures=new Set(['independent_route','shared_template','application_generated','authoritative_static_html','legacy_generated']);
  for(const page of pages){
    if(!page||typeof page.path!=='string'||pageByPath.has(page.path)||page.ownershipStatus!=='VERIFIED'||!architectures.has(page.architecture)||typeof page.ownerId!=='string'||!page.ownerId.trim()||!Array.isArray(page.sourcePaths)||!page.sourcePaths.length||!Array.isArray(page.testPaths)||!page.testPaths.length)failClosed('contains a missing, duplicate, conflicting or unverified owner entry');
    const expectedRoute=page.path==='site-copy/index.html'?'/':`/${page.path.slice('site-copy/'.length).replace(/(?:index)?\.html$/,'').replace(/\/$/,'')}/`;
    if(!page.path.startsWith('site-copy/')||!page.path.endsWith('.html')||page.path.includes('\\')||page.path.split('/').some(part=>!part||part==='.'||part==='..')||page.route!==expectedRoute||expectedRoutes.has(page.route))failClosed(`contains a conflicting page/route mapping for ${page.path}`);
    expectedRoutes.add(page.route);pageByPath.set(page.path,page);
  }
  const expected=[...new Set(authorized)].sort();
  if(expected.length!==100||expected.some(path=>!pageByPath.has(path))||pageByPath.size!==100)failClosed('does not exactly match the Stage 2 changed-path inventory');
  const requested=changePaths;
  if(!Array.isArray(requested)||requested.length!==100||new Set(requested).size!==100||JSON.stringify([...requested].sort())!==JSON.stringify(expected))failClosed('does not exactly match the requested 100 changed paths');
  return expected.map(path=>{
    const page=pageByPath.get(path);
    return {path,route:page.route,owner:page.ownerId,ownerId:page.ownerId,sourcePath:page.sourcePaths[0],kind:page.architecture,manusRetirementOwner:true};
  });
}

function canonicalManifestHash(files){return sha(canonicalManifest(files));}

export async function validateManusRetirementEvidence({baseline,baselineBytes,selectedBaselineSha256,baselineManifestFiles,candidateManifestFiles,candidateManifestSha256,baselinePackageRoot,candidatePackageRoot,localTestPaths=[]}){
  const [ownership,stage2]=await Promise.all([load(OWNERSHIP),load(STAGE2)]);
  if(ownership.schema!=='pcm-manus-retirement-source-ownership/v1'||stage2.schema!=='pcm-manus-analytics-retirement-stage2-source-evidence/v1')fail('approved ownership or Stage 2 evidence is missing');
  if(ownership.sourceBaseCommit!=='477bdf4d618ce86cf5cad29ed89a712294709b48')fail('ownership inventory is not bound to the approved checker lineage');
  if(stage2.acceptedPredecessor.selectedBaselineSha256!==selectedBaselineSha256||stage2.acceptedPredecessor.baselineSha256!==selectedBaselineSha256||selectedBaselineSha256!==ownership.acceptedPredecessor.baselineSha256)fail('Stage 2 source evidence is bound to a different predecessor');
  if(stage2.payloadComparison.manifestFileCount!==364||stage2.payloadComparison.changedFileCount!==100||stage2.payloadComparison.unchangedFileCount!==264||stage2.payloadComparison.candidatePrepared!==false)fail('Stage 2 payload evidence is incomplete or represents a prepared candidate');
  if(stage2.activeSourceReferenceCheck.matches.length||stage2.activeSourceReferenceCheck.affectedPageMatches.length)fail('Stage 2 active source scan found a Manus reference');
  const retired=stage2.retiredTemplateAndWriterFiles??[],retirement=stage2.retiredSourceHandling;
  if(retired.length!==6||retired.some(f=>!f.unchanged||f.beforeSha256!==f.afterSha256)||retirement?.allRetiredFilesUnchanged!==true||retirement?.affectedPageSourcePathIntersection?.length!==0||retirement?.allRetiredFilesAreOutsideAffectedPageSources!==true)fail('retired writers/templates lack complete non-execution evidence');
  const retiredPaths=new Set(retired.map(f=>f.path));
  if(retired.some(f=>ownership.sourceInventory?.[f.path]?.consumers?.length||!String(ownership.sourceInventory?.[f.path]?.status??'').startsWith('retired')))fail('a retired source has consumers or lacks retired status');
  const expectedPaths=[...new Set(stage2.payloadComparison.exactChangedPaths)].sort();
  const actualManifest=candidateManifestFiles.map(f=>f.path).filter(path=>{
    const before=baselineManifestFiles.find(x=>x.path===path),after=candidateManifestFiles.find(x=>x.path===path);return !before||!after||before.bytes!==after.bytes||before.sha256!==after.sha256;
  }).sort();
  if(JSON.stringify(actualManifest)!==JSON.stringify(expectedPaths))fail('candidate changed paths differ from the exact Stage 2 deletion inventory');
  const activePaths=new Set();
  const writerPaths=new Set();
  for(const page of ownership.pages??[]){for(const p of [...(page.sourcePaths??[]),...(page.writerPaths??[])])activePaths.add(p);for(const t of page.testPaths??[])activePaths.add(t);}
  for(const regression of stage2.regressionTests??[]){
    const bytes=await readFile(resolve(REPO,regression.path));
    if(sha(bytes)!==regression.afterSha256)fail(`Stage 2 regression source hash mismatch: ${regression.path}`);
    activePaths.add(regression.path);
  }
  for(const [path,record] of Object.entries(ownership.sourceInventory??{}))if(!String(record.status).startsWith('retired')){activePaths.add(path);if(/writer/i.test(record.status))writerPaths.add(path);}
  for(const page of ownership.pages??[])for(const path of page.writerPaths??[])writerPaths.add(path);
  const sourceFiles=[];
  for(const path of [...activePaths].sort()){
    if(retiredPaths.has(path))fail(`retired source was declared active: ${path}`);
    const current=await readFile(resolve(REPO,path));
    const role=path.endsWith('.test.mjs')?'test':path.startsWith('tools/templates/')?'template':path.startsWith('site-copy/')&&path.endsWith('.html')?'static_html':writerPaths.has(path)?'writer':'application_source';
    const source=spawnSync('git',['show',`${STAGE2_COMMIT}:${path}`],{cwd:REPO,encoding:null,windowsHide:true,maxBuffer:16*1024*1024});
    if(source.status!==0||!Buffer.isBuffer(source.stdout))fail(`approved Stage 2 source predecessor lacks ${path}`);
    const before=source.stdout;
    sourceFiles.push({path,role,beforeSha256:sha(before),afterSha256:sha(current)});
  }
  const pages=(ownership.pages??[]).map(p=>({...p}));
  if(pages.length!==100)fail('the complete 100-page ownership inventory is required');
  const inventory={schema:'pcm-manus-retirement-inventory/v1',dependency:ownership.dependency,predecessor:{baselineSha256:selectedBaselineSha256,manifestSha256:canonicalManifestHash(baselineManifestFiles)},candidateManifestSha256,sourceBaseCommit:STAGE2_COMMIT,pages,sourceFiles};
  const result=await assessManusRetirementEligibility({baseline,baselineBytes,selectedBaselineSha256,baselinePackageRoot,candidatePackageRoot,baselineManifestFiles,candidateManifestFiles,candidateManifestSha256,ownershipInventory:inventory,repositoryRoot:REPO,localTestPaths});
  return {schema:'pcm-manus-retirement-workflow-evidence/v1',status:'PASS',ownershipInventorySha256:sha(await readFile(OWNERSHIP)),stage2EvidenceSha256:sha(await readFile(STAGE2)),retiredSourcePaths:[...retiredPaths].sort(),eligibility:result};
}

export const MANUS_RETIREMENT_EVIDENCE_PATHS=Object.freeze([OWNERSHIP,STAGE2]);
