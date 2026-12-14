import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const hash = value => createHash('sha256').update(value).digest('hex');
const fail = message => { throw new Error(message); };
const ROUTE_PATH = /^\/(?:[A-Za-z0-9._~-]+\/?)*$/;
export const MANUS_RETIREMENT_REDIRECT_PATHS = Object.freeze([
  '/abbotsford/','/admin/blog/','/admin/login/','/coquitlam-bc/','/distance/',
  '/local-movers-new-westminster-bc/','/long-distance-movers-calgary/',
  '/long-distance-movers-edmonton/','/long-distance-movers-halifax/',
  '/long-distance-movers-montreal/','/long-distance-movers-ottawa/',
  '/long-distance-movers-toronto/','/long-distance-movers-victoria/',
  '/office-movers-coquitlam-bc/','/packing-services-coquitlam-bc/','/x-country/',
]);
const WORKER_FIRST_STATIC_PAGES = Object.freeze({
 '/coquitlam-bc/': '/coquitlam/',
 '/packing-services-coquitlam-bc/': '/packing-service-in-coquitlam-bc/',
});
const CANONICAL_HOST_REDIRECTS = Object.freeze({
 '/long-distance-movers-edmonton/': { destinationPath: '/edmonton-long-distance-movers/', functionName: 'edmontonRedirectLocation' },
 '/long-distance-movers-halifax/': { destinationPath: '/halifax-long-distance-movers/', functionName: 'halifaxRedirectLocation' },
 '/long-distance-movers-montreal/': { destinationPath: '/montreal-long-distance-movers/', functionName: 'montrealRedirectLocation' },
 '/long-distance-movers-ottawa/': { destinationPath: '/ottawa-long-distance-movers/', functionName: 'ottawaRedirectLocation' },
 '/long-distance-movers-toronto/': { destinationPath: '/toronto-long-distance-movers/', functionName: 'torontoRedirectLocation' },
 '/long-distance-movers-victoria/': { destinationPath: '/victoria-long-distance-movers/', functionName: 'victoriaRedirectLocation' },
});
function uniqueRecord(rows,path,label){const found=rows.filter(row=>row?.path===path);if(found.length!==1)fail(label+' must contain exactly one hash record for '+path);return found[0];}
async function readVerified(root,rows,path,label){const record=uniqueRecord(rows,path,label);if(!Number.isSafeInteger(record.bytes)||record.bytes<0||!/^[a-f0-9]{64}$/i.test(record.sha256??''))fail(label+' hash record is invalid for '+path);const bytes=await readFile(resolve(root,path));if(bytes.length!==record.bytes||hash(bytes)!==record.sha256.toLowerCase())fail(label+' file differs from its hash-bound record: '+path);return bytes;}
function parseWorkerRedirects(source){
 const tables=[...source.matchAll(/\b(?:var|let|const)\s+REDIRECTS\s*=\s*(?:\/\*[\s\S]*?\*\/\s*)?new Map\(\[([\s\S]*?)\]\);/g)];
 if(tables.length!==1)fail('Accepted Worker redirect table is missing or ambiguous');
 const constants=new Map();for(const m of source.matchAll(/\b(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*("(?:\\.|[^"\\])*")\s*;/g)){try{constants.set(m[1],JSON.parse(m[2]));}catch{}}
 const entries=new Map(),row=/^\s*\[\s*"([^"\r\n]+)"\s*,\s*("(?:\\.|[^"\\])*"|[A-Za-z_$][\w$]*)\s*\]\s*,?\s*$/gm;
 for(const m of tables[0][1].matchAll(row)){let destination;if(m[2].startsWith('"')){try{destination=JSON.parse(m[2]);}catch{fail('Accepted Worker redirect destination is invalid');}}else destination=constants.get(m[2]);if(typeof destination!=='string'||entries.has(m[1]))fail('Accepted Worker redirect table has an unresolved or duplicate entry');entries.set(m[1],destination);}
 return entries;
}
function parseStaticRedirects(source){const entries=new Map();for(const raw of source.split(/\r?\n/)){const line=raw.trim();if(!line||line.startsWith('#'))continue;const parts=line.split(/\s+/);if(parts.length!==3||!/^\d{3}$/.test(parts[2]))continue;const [sourcePath,destination,statusText]=parts;if(!sourcePath.startsWith('/')||sourcePath.startsWith('//'))continue;const rows=entries.get(sourcePath)??[];rows.push({destination,status:Number(statusText)});entries.set(sourcePath,rows);}return entries;}
function assertCanonicalHostRedirect(worker,sourcePath,{destinationPath,functionName}){
 const alias=sourcePath.slice(0,-1);
 const branch=new RegExp(`if\\s*\\(destination\\s*&&\\s*\\(pathname\\s*===\\s*"${alias}"\\s*\\|\\|\\s*pathname\\s*===\\s*"${sourcePath}"\\)\\)\\s*\\{\\s*return\\s+redirectWithSecurityHeaders\\(\\s*${functionName}\\(request\\.url\\)\\s*,\\s*301\\s*\\)\\s*;\\s*\\}`);
 const branchMatch=branch.exec(worker);
 const destination=`https://purelycanadianmovers.com${destinationPath}`;
 const fn=new RegExp(`function\\s+${functionName}\\s*\\(requestUrl\\)\\s*\\{[\\s\\S]*?new URL\\(\\s*"${destination.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}"\\s*\\)[\\s\\S]*?target\\.search\\s*=\\s*source\\.search\\s*;[\\s\\S]*?return\\s+target\\.toString\\(\\)\\s*;\\s*\\}`);
 if(!branchMatch||!fn.test(worker))fail('Accepted Worker no longer establishes the approved canonical-host redirect for '+sourcePath);
 const lookup=worker.indexOf('const destination = REDIRECTS.get(pathname);'),hostCanonical=worker.indexOf('if (destination && (url.protocol === "http:"'),generic=worker.indexOf('if (destination) {');
 if(lookup<0||lookup>branchMatch.index||generic<0||branchMatch.index>generic||hostCanonical<0||branchMatch.index>hostCanonical)fail('Accepted Worker redirect branch order is ambiguous for '+sourcePath);
}
function safeLocation(target,origin,sourcePath){let parsed;try{parsed=new URL(target,origin);}catch{fail('Accepted redirect destination is invalid for '+sourcePath);}if(parsed.username||parsed.password||parsed.hash)fail('Accepted redirect destination has unsafe URL components for '+sourcePath);const external=parsed.origin!==origin;if((parsed.protocol!=='https:')||(!external&&(!ROUTE_PATH.test(parsed.pathname)||parsed.search)))fail('Accepted redirect destination is not a safe HTTPS route for '+sourcePath);return{external,destinationOrigin:parsed.origin,destinationPath:parsed.pathname,destinationHasQuery:Boolean(parsed.search),locationSha256:hash(Buffer.from(parsed.href))};}
/** Derive effective redirect expectations from the hash-verified predecessor Worker execution order. */
export async function deriveManusRetirementRoutePolicy(plan,{manifest,origin}={}){
 const routes=plan?.smokeRequirements?.routes;if(!Array.isArray(routes)||!routes.length)fail('Release plan route scope is missing');
 if(plan.workflow?.releaseType!=='manus-analytics-retirement')return{enabled:false,redirects:[],browserRoutes:[...routes],additionalDirectRoutes:[],httpRoutes:[...routes]};
 if(!origin||!manifest||!Array.isArray(manifest.files)||!plan.baselinePath||!plan.baselineSha256||!plan.candidatePackage)fail('Manus redirect verification lacks hash-bound package inputs');
 const baselineBytes=await readFile(plan.baselinePath);if(hash(baselineBytes)!==plan.baselineSha256)fail('Accepted baseline bytes do not match immutable release plan');
 const baseline=JSON.parse(baselineBytes.toString('utf8')),baselineRoot=baseline?.package?.root;if(typeof baselineRoot!=='string'||!Array.isArray(baseline.file_hashes))fail('Accepted baseline package inventory is unavailable');
 const manifestBytes=await readFile(plan.candidateManifestPath);if(hash(manifestBytes)!==plan.candidateManifestSha256)fail('Candidate manifest bytes do not match immutable release plan');
 const configPaths=['worker/index.mjs','wrangler.toml','site-copy/_redirects'],accepted=new Map();
 for(const path of configPaths){const before=await readVerified(baselineRoot,baseline.file_hashes,path,'Accepted baseline inventory'),after=await readVerified(plan.candidatePackage,manifest.files,path,'Candidate manifest');if(!before.equals(after))fail('Manus redirect-aware verification requires unchanged routing configuration: '+path);accepted.set(path,before);}
 if(!/^\s*run_worker_first\s*=\s*true\s*$/m.test(accepted.get('wrangler.toml').toString('utf8')))fail('Accepted route handling does not establish Worker-first precedence');
 const worker=accepted.get('worker/index.mjs').toString('utf8');
 if(!/if\s*\(destination\)\s*\{\s*return\s+redirectWithSecurityHeaders\(\s*redirectLocation\(request\.url,\s*destination\),\s*301\s*\)\s*;\s*\}/s.test(worker))fail('Accepted Worker does not establish expected HTTP 301 behavior');
 if(!/function\s+redirectLocation\(requestUrl,\s*destination\)\s*\{\s*const url = new URL\(requestUrl\);\s*const target = new URL\(destination,\s*url\.origin\);\s*const oppref = url\.searchParams\.get\("oppref"\);\s*if\s*\(!destination\.startsWith\("https:\/\/"\)\)\s*\{\s*target\.protocol = url\.protocol;\s*target\.hostname = url\.hostname;\s*\}\s*if\s*\(oppref\) target\.searchParams\.set\("oppref",\s*oppref\);\s*return target\.toString\(\);\s*\}/s.test(worker))fail('Accepted Worker relative redirect host or query behavior is not recognized');
 const workerRows=parseWorkerRedirects(worker),staticRows=parseStaticRedirects(accepted.get('site-copy/_redirects').toString('utf8')),sources=new Set(MANUS_RETIREMENT_REDIRECT_PATHS);
 if(routes.length!==101||sources.size!==16||sources.size!==routes.filter(path=>sources.has(path)).length)fail('Approved Manus route or redirect source set is not present exactly once in the plan');
 const fallback=worker.match(/if\s*\(pathname\.endsWith\("\/"\)\)\s*\{\s*return\s+fetchStaticAsset\(request,\s*env,\s*`\$\{pathname\}index\.html`\)\s*;\s*\}/);
 if(!fallback)fail('Accepted Worker does not establish the hash-bound trailing-slash static fallback');
 const genericIndex=worker.indexOf('if (destination) {');
 if(genericIndex<0||fallback.index<genericIndex)fail('Accepted Worker redirect and static fallback order is ambiguous');
 const redirects=[],additional=new Set(),excludedStatic=new Set(Object.keys(WORKER_FIRST_STATIC_PAGES));
 for(const sourcePath of MANUS_RETIREMENT_REDIRECT_PATHS){
  if(excludedStatic.has(sourcePath)){
   if(workerRows.has(sourcePath))fail('Worker-first static page unexpectedly has a Worker redirect entry: '+sourcePath);
   const rows=staticRows.get(sourcePath)??[],expectedDestination=WORKER_FIRST_STATIC_PAGES[sourcePath];
   if(rows.length!==1||rows[0].destination!==expectedDestination||rows[0].status!==301)fail('Approved worker-first static page declaration differs from its retained routing record: '+sourcePath);
   if(!routes.includes(sourcePath))fail('Worker-first static direct page is missing from the planned route set: '+sourcePath);
   await readVerified(plan.candidatePackage,manifest.files,'site-copy'+sourcePath+'index.html','Candidate manifest');
   continue;
  }
  let destination;
  if(CANONICAL_HOST_REDIRECTS[sourcePath]){
   const canonical=CANONICAL_HOST_REDIRECTS[sourcePath];
   assertCanonicalHostRedirect(worker,sourcePath,canonical);
   if(!workerRows.has(sourcePath)||workerRows.get(sourcePath)!==canonical.destinationPath)fail('Canonical Worker alias does not match its redirect-map route: '+sourcePath);
   if(!routes.includes(canonical.destinationPath))fail('Canonical destination is not directly covered by the planned candidate routes: '+canonical.destinationPath);
   destination=`https://purelycanadianmovers.com${canonical.destinationPath}`;
  }else{
   if(!workerRows.has(sourcePath))fail('Accepted Worker has no effective redirect entry for '+sourcePath);
   destination=workerRows.get(sourcePath);
  }
  const item={sourcePath,status:301,...safeLocation(destination,origin,sourcePath)};
  if(!item.external){await readVerified(plan.candidatePackage,manifest.files,'site-copy'+item.destinationPath+'index.html','Candidate manifest');if(!routes.includes(item.destinationPath))additional.add(item.destinationPath);}
  redirects.push(item);
 }
 if(redirects.length!==14)fail('Effective Worker routing did not resolve to the approved 14 redirects');
 const redirectSources=new Set(redirects.map(item=>item.sourcePath)),additionalDirectRoutes=[...additional],directRoutes=routes.filter(path=>!redirectSources.has(path));
 for(const route of directRoutes){const pagePath=route==='/'?'site-copy/index.html':'site-copy'+route+'index.html';await readVerified(plan.candidatePackage,manifest.files,pagePath,'Candidate manifest');}
 const browserRoutes=[...new Set([...directRoutes,...additionalDirectRoutes])];
 if(directRoutes.length!==87||browserRoutes.length!==88||additionalDirectRoutes.length!==1||additionalDirectRoutes[0]!=='/office-movers-coquitlam/')fail('Effective route policy does not match the approved 87 direct pages and 88 browser routes');
 return{enabled:true,redirects,directRoutes,browserRoutes,additionalDirectRoutes,httpRoutes:[...new Set([...routes,...additionalDirectRoutes])]};
}
/** Return sanitized Location metadata only; never return or persist raw header values. */
export function inspectRedirectObservation({status,location,origin,expected}){
 let actual=null;if(typeof location==='string'&&location.length<=8192){try{const u=new URL(location,origin);if(!u.username&&!u.password)actual={origin:u.origin,path:u.pathname,hasQuery:Boolean(u.search),hasFragment:Boolean(u.hash),locationSha256:hash(Buffer.from(u.href))};}catch{}}
 const passed=Boolean(expected&&status===expected.status&&actual&&actual.origin===expected.destinationOrigin&&actual.path===expected.destinationPath&&!actual.hasFragment&&actual.hasQuery===expected.destinationHasQuery&&actual.locationSha256===expected.locationSha256);
 const reason=passed?null:status!==expected?.status?'expected HTTP '+(expected?.status??'redirect')+', received HTTP '+status:!actual?'redirect Location is missing or invalid':actual.origin!==expected.destinationOrigin?'redirect Location origin differs from accepted routing configuration':actual.path!==expected.destinationPath?'redirect Location path differs from accepted routing configuration':actual.hasFragment?'redirect Location contains an unexpected fragment':actual.hasQuery!==expected.destinationHasQuery?'redirect query presence differs from accepted routing configuration':'redirect Location does not exactly match accepted routing configuration';
 return{passed,actual,reason};
}
/** Validate persisted, sanitized redirect evidence without ever reconstructing raw Location data. */
export function validateRedirectProbeRecord(probe,expected,{origin,versionId,candidateManifestSha256,releasePlanSha256}={}){
 const keys=(value,expectedKeys)=>value&&typeof value==='object'&&!Array.isArray(value)&&JSON.stringify(Object.keys(value).sort())===JSON.stringify([...expectedKeys].sort());
 const expectedKeys=['status','destinationOrigin','destinationPath','external','destinationHasQuery','locationSha256'];
 const actualKeys=['origin','path','hasQuery','hasFragment','locationSha256'];
 if(!expected||!probe||probe.path!==expected.sourcePath||probe.url!==origin+expected.sourcePath||probe.status!==expected.status
   ||probe.responseType!=='redirect'||probe.redirected!==true||probe.redirectFollowed!==false||probe.finalUrl!==null||probe.cloudflareAccessLogin!==false
   ||probe.versionId!==versionId||probe.candidateManifestSha256!==candidateManifestSha256||probe.releasePlanSha256!==releasePlanSha256
   ||!keys(probe.expectedRedirect,expectedKeys)||probe.expectedRedirect.status!==expected.status||probe.expectedRedirect.destinationOrigin!==expected.destinationOrigin
   ||probe.expectedRedirect.destinationPath!==expected.destinationPath||probe.expectedRedirect.external!==expected.external
   ||probe.expectedRedirect.destinationHasQuery!==expected.destinationHasQuery||probe.expectedRedirect.locationSha256!==expected.locationSha256
   ||!keys(probe.actualRedirect,actualKeys)||probe.actualRedirect.origin!==expected.destinationOrigin||probe.actualRedirect.path!==expected.destinationPath
   ||probe.actualRedirect.hasQuery!==expected.destinationHasQuery||probe.actualRedirect.hasFragment!==false||probe.actualRedirect.locationSha256!==expected.locationSha256){
   return{passed:false,reason:'sanitized redirect probe differs from hash-bound accepted routing configuration'};
 }
 return{passed:true,reason:null};
}
export function validateExactHttpProbeCoverage(probes,requiredPaths){
 if(!Array.isArray(probes)||!Array.isArray(requiredPaths)||probes.length!==requiredPaths.length)return false;
 const actual=probes.map(probe=>probe?.path);
 return actual.every(path=>typeof path==='string')&&new Set(actual).size===actual.length
  &&new Set(requiredPaths).size===requiredPaths.length&&requiredPaths.every(path=>actual.includes(path));
}
