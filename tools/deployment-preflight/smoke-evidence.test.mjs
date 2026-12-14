import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { routeOwnershipByUrl } from './route-ownership.mjs';
import { APPROVED_HOMEPAGE_BROWSER_TITLE, BROWSER_CHECKS, CLOUDFLARE_INSIGHTS_BEACON, browserCheckAssignments, deriveSmokePolicy, expectedPageTitle, inferChangeFeatures, isBoundHeroBundleInferenceExemption, isValidNavigationDestination, probeProductionBytes, smokePolicy, validateApprovedChangeSet, validateCheckpointReleaseStateBinding, validateEstimateValidationEvidence, validateEstimateCtaNavigationEvidence, verifyProductionHtml } from './smoke-evidence.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const route = '/calgary-to-edmonton-movers/';
const path = 'site-copy/calgary-to-edmonton-movers/index.html';

test('smoke checkpoints can bind successor release state separately from the immutable manifest directory', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pcm-checkpoint-release-roots-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const originalRelease = join(root, 'original', 'release');
  const successorRelease = join(root, 'successor', 'release');
  const statePath = join(successorRelease, 'release-state-post-promotion.json');
  await mkdir(originalRelease, { recursive: true });
  await mkdir(successorRelease, { recursive: true });
  await writeFile(join(originalRelease, 'candidate-manifest.json'), '{}');
  await writeFile(statePath, '{}');
  const plan = { candidateManifestPath: join(originalRelease, 'candidate-manifest.json') };
  const context = { releaseStatePath: statePath };

  assert.deepEqual(validateCheckpointReleaseStateBinding(context, plan, successorRelease), {
    releaseDir: successorRelease,
    releaseStatePath: statePath,
  });
  assert.deepEqual(validateCheckpointReleaseStateBinding({ releaseStatePath: join(originalRelease, 'release-state.json') }, plan), {
    releaseDir: originalRelease,
    releaseStatePath: join(originalRelease, 'release-state.json'),
  });
  assert.throws(() => validateCheckpointReleaseStateBinding(context, plan), /outside the guarded release directory/);
  assert.throws(() => validateCheckpointReleaseStateBinding({ releaseStatePath: join(root, 'external', 'release-state.json') }, plan, successorRelease), /outside the guarded release directory/);
  assert.throws(() => validateCheckpointReleaseStateBinding(context, plan, 'relative/release'), /absolute path/);
});
const ownerRecord = routeOwnershipByUrl.get(route);
const owner = { path, route, owner: ownerRecord.owner, sourcePath: path, kind: ownerRecord.ownerType };

test('preview gate uses the approved rendered homepage title while preserving candidate titles on other routes', () => {
  assert.equal(APPROVED_HOMEPAGE_BROWSER_TITLE, 'Professional Movers Vancouver BC | Purely Canadian Movers');
  assert.equal(expectedPageTitle('/', 'Vancouver Movers | Local & Long-Distance Moving'), APPROVED_HOMEPAGE_BROWSER_TITLE);
  assert.equal(expectedPageTitle('/', 'candidate title', 'Explicit approved title'), 'Explicit approved title');
  assert.equal(expectedPageTitle('/local/', 'Local Movers Vancouver'), 'Local Movers Vancouver');
});

test('CTA-only GCVL smoke assignment is available only when its exact limitation is inherited or the route itself changes',()=>{
  const route='/great-canadian-vanlines-agent/',checks=[...BROWSER_CHECKS],base={approvedChanges:[],smokeRequirements:{browserChecks:checks,routes:[route]}};
  const ordinary=browserCheckAssignments(base,base.smokeRequirements,[]);
  assert.ok(ordinary.byRoute[route].includes('estimate-form'));
  assert.ok(!ordinary.byRoute[route].includes('estimate-cta-navigation'));
  const limited={...base,baselineLimitations:{behavioralVerification:'INCOMPLETE',items:[{id:'gcvl-agent-estimate-cta-production-verification-incomplete',status:'INCOMPLETE'}]}};
  const accepted=browserCheckAssignments(limited,limited.smokeRequirements,[]);
  assert.ok(accepted.byRoute[route].includes('estimate-cta-navigation'));
  assert.ok(!accepted.byRoute[route].includes('estimate-form'));
  const resolved={...base,baselineLimitations:{behavioralVerification:'NOT LIMITED',items:[]}};
  assert.ok(browserCheckAssignments(resolved,resolved.smokeRequirements,[]).byRoute[route].includes('estimate-form'));
});

test('navigation evidence accepts collector destination objects only for the exact same-origin path', () => {
  const origin = 'https://2e67b367-newpurely.edwardkita.workers.dev';
  assert.equal(isValidNavigationDestination({ origin, path: '/', hasQuery: false, hasFragment: false }, origin), true);
  assert.equal(isValidNavigationDestination({ origin, path: '/storage/', hasQuery: true, hasFragment: false }, origin), true);
  assert.equal(isValidNavigationDestination(`${origin}/storage/`, origin), true);
  for (const invalid of [
    { origin: 'https://other.example', path: '/', hasQuery: false, hasFragment: false },
    { origin, path: '//other.example/path', hasQuery: false, hasFragment: false },
    { origin, path: '/storage/?next=https://other.example', hasQuery: false, hasFragment: false },
    { origin, path: '/storage/', hasQuery: false, hasFragment: true },
    { origin, path: '/storage/', hasQuery: 'false', hasFragment: false },
    'https://other.example/path',
    { origin, path: '/', hasQuery: false },
    null,
  ]) assert.equal(isValidNavigationDestination(invalid, origin), false);
});

test('GCVL agent estimate CTA evidence requires a real same-origin contact navigation and route restoration',()=>{
  const origin='https://991e6763-newpurely.edwardkita.workers.dev';
  const valid={accessibleName:'Get a Free Estimate',visible:true,actionable:true,interactionPerformed:true,navigationSucceeded:true,
    href:origin+'/contact/',requestUrl:origin+'/contact/',destinationUrl:origin+'/contact/',requestMethod:'GET',responseStatus:200,restoredToRoute:true,
    estimateSubmitted:false,customerDataTransmitted:false};
  assert.equal(validateEstimateCtaNavigationEvidence('/great-canadian-vanlines-agent/',valid,{origin}),true);
  for(const invalid of [
    {...valid,visible:false}, {...valid,actionable:false}, {...valid,interactionPerformed:false},
    {...valid,navigationSucceeded:false}, {...valid,accessibleName:'Contact'}, {...valid,href:origin+'/wrong/'}, {...valid,requestUrl:origin+'/contact/?from=customer'},
    {...valid,destinationUrl:'https://other.example/contact/'}, {...valid,destinationUrl:origin+'/wrong/'},
    {...valid,responseStatus:302}, {...valid,responseStatus:500}, {...valid,requestMethod:'POST'},
    {...valid,restoredToRoute:false}, {...valid,estimateSubmitted:true}, {...valid,customerDataTransmitted:true},
    {...valid,requestUrl:undefined}, {...valid,restoredToRoute:undefined}, {...valid,accessibleName:undefined},
  ]) assert.throws(()=>validateEstimateCtaNavigationEvidence('/great-canadian-vanlines-agent/',invalid,{origin}),/CTA navigation evidence/);
  assert.throws(()=>validateEstimateCtaNavigationEvidence('/local/',valid,{origin}),/CTA navigation evidence/);
});

test('Toronto primary title expectation follows its exact verified runtime title while retaining exact comparisons', () => {
  assert.equal(expectedPageTitle('/toronto-long-distance-movers/', 'Toronto Long-Distance Movers'), 'Toronto Long-Distance Movers | Purely Canadian Movers');
  assert.equal(expectedPageTitle('/toronto-long-distance-movers/', 'Toronto Long-Distance Movers | Unexpected'), 'Toronto Long-Distance Movers | Unexpected');
  assert.equal(expectedPageTitle('/toronto-to-calgary-movers/', 'Toronto Long-Distance Movers'), 'Toronto Long-Distance Movers');
});

test('Halifax primary title expectation follows its exact verified runtime title while retaining exact comparisons', () => {
  assert.equal(expectedPageTitle('/halifax-long-distance-movers/', 'Halifax Long-Distance Movers | Cross-Canada Moving'), 'Long-Distance Movers Halifax NS | Coast-to-Coast Moving Services | Purely Canadian Movers');
  assert.equal(expectedPageTitle('/halifax-long-distance-movers/', 'Halifax Long-Distance Movers | Unexpected'), 'Halifax Long-Distance Movers | Unexpected');
  assert.equal(expectedPageTitle('/halifax-to-toronto-movers/', 'Halifax Long-Distance Movers | Cross-Canada Moving'), 'Halifax Long-Distance Movers | Cross-Canada Moving');
});

test('Ottawa primary title expectation is exact to its route and verified static title', () => {
  assert.equal(expectedPageTitle('/ottawa-long-distance-movers/', 'Ottawa Long-Distance Movers | Cross-Canada Moving'), 'Long Distance Movers To & From Ottawa | Purely Canadian Movers');
  assert.equal(expectedPageTitle('/ottawa-long-distance-movers/', 'Ottawa Long-Distance Movers | Unexpected'), 'Ottawa Long-Distance Movers | Unexpected');
  assert.equal(expectedPageTitle('/ottawa-to-victoria-movers/', 'Ottawa Long-Distance Movers | Cross-Canada Moving'), 'Ottawa Long-Distance Movers | Cross-Canada Moving');
});

test('Montreal primary title expectation is exact to its route and verified static title', () => {
  const staticTitle = 'Long Distance Movers To & From Montreal | Purely Canadian Movers | Purely Canadian Movers';
  const runtimeTitle = 'Long Distance Movers To & From Montreal | Purely Canadian Movers';
  assert.equal(expectedPageTitle('/montreal-long-distance-movers/', staticTitle), runtimeTitle);
  assert.equal(expectedPageTitle('/montreal-long-distance-movers/', 'Long Distance Movers To & From Montreal | Unexpected'), 'Long Distance Movers To & From Montreal | Unexpected');
  assert.equal(expectedPageTitle('/montreal-to-toronto-movers/', staticTitle), staticTitle);
});

test('Edmonton primary title expectation is exact to its route and verified static title', () => {
  const staticTitle = 'Long-Distance Movers Edmonton AB | Cross-Canada Moving Services | Purely Canadian Movers';
  const runtimeTitle = 'Edmonton Long-Distance Movers | Cross-Canada Moving';
  assert.equal(expectedPageTitle('/edmonton-long-distance-movers/', staticTitle), runtimeTitle);
  assert.equal(expectedPageTitle('/edmonton-long-distance-movers/', 'Long-Distance Movers Edmonton AB | Cross-Canada Moving Services'), 'Long-Distance Movers Edmonton AB | Cross-Canada Moving Services');
  assert.equal(expectedPageTitle('/edmonton-to-toronto-movers/', staticTitle), staticTitle);
});

test('native estimate validation requires an actual consistent checkValidity observation on every route',()=>{
  const optional={validationObserved:true,validationMethod:'HTMLFormElement.checkValidity',validationResult:true,requiredControlCount:0,
    nativeValidityObserved:[{name:'home-size',valid:true,required:false,valueMissing:false,willValidate:true}],
    validationControlEvidence:[{name:'home-size',valid:true,required:false,valueMissing:false,willValidate:true}]};
  for(const route of ['/','/local/','/surrey/']) assert.equal(validateEstimateValidationEvidence(route,optional),true);
  const requiredControl={name:'from',valid:false,required:true,valueMissing:true,willValidate:true};
  const modern={...optional,validationResult:false,requiredControlCount:1,nativeValidityObserved:[requiredControl],validationControlEvidence:[{...requiredControl}]};
  assert.equal(validateEstimateValidationEvidence('/calgary-to-montreal-movers/',modern),true);
  for(const invalid of [
    {...optional,validationMethod:undefined},
    {...optional,validationResult:false},
    {...optional,requiredControlCount:1},
    {...optional,validationControlEvidence:[]},
    {...optional,validationControlEvidence:[{...optional.nativeValidityObserved[0],valid:false}]},
    {...optional,validationControlEvidence:undefined},
  ]) assert.throws(()=>validateEstimateValidationEvidence('/local/',invalid),/native validation evidence/);
  assert.throws(()=>validateEstimateValidationEvidence('/calgary-to-montreal-movers/',optional),/native validation evidence/);
  assert.throws(()=>validateEstimateValidationEvidence('/',modern),/native validation evidence/);
});

test('approved route-prefilled GET estimate forms must match the accepted native form contract',()=>{
  const origin='https://936b4964-newpurely.edwardkita.workers.dev';
  const controls=(from,to)=>[
    {name:'from',type:'text',required:false,ariaRequired:null,value:from,visible:true,accessibleName:'Moving from'},
    {name:'to',type:'text',required:false,ariaRequired:null,value:to,visible:true,accessibleName:'Moving to'},
    {name:'homeSize',type:'select-one',required:false,ariaRequired:null,value:'',visible:true,accessibleName:'Home size'},
    {name:'moveDate',type:'date',required:false,ariaRequired:null,value:'',visible:true,accessibleName:'Move date'},
  ];
  const native=values=>values.map(({name,required})=>({name,required,valid:true,valueMissing:false,willValidate:true,customError:false}));
  const profile=(from,to)=>({action:'/contact/',method:'GET',controls:controls(from,to).map(({name,type,required,ariaRequired,value})=>({name,type,required,ariaRequired,value}))});
  for(const [route,from,to] of [
    ['/toronto-to-winnipeg-movers/','Toronto, ON','Winnipeg, MB'],
    ['/winnipeg-to-toronto-movers/','Winnipeg, MB','Toronto, ON'],
    ['/calgary-to-winnipeg-movers/','Calgary, AB','Winnipeg, MB'],
    ['/winnipeg-to-calgary-movers/','Winnipeg, MB','Calgary, AB'],
    ['/montreal-to-winnipeg-movers/','Montreal, QC','Winnipeg, MB'],
    ['/winnipeg-to-montreal-movers/','Winnipeg, MB','Montreal, QC'],
  ]){
    const formControls=controls(from,to),validity=native(formControls);
    const evidence={validationObserved:true,validationMethod:'HTMLFormElement.checkValidity',validationResult:true,
      validationControlEvidence:validity,nativeValidityObserved:validity,requiredControlCount:0,
      formActionUrl:origin+'/contact/',formMethod:'GET',formControls,valuesPreserved:true,
      submitActivated:false,submitAttempts:0};
    const baselineFormProfile=profile(from,to);
    assert.equal(validateEstimateValidationEvidence(route,evidence,{baselineFormProfile,origin}),true);
    for(const invalid of [
      {...evidence,formActionUrl:origin+'/wrong/'},
      {...evidence,formMethod:'POST'},
      {...evidence,formControls:controls(to,from)},
      {...evidence,formControls:formControls.map((item,index)=>index===2?{...item,type:'text'}:item)},
      {...evidence,formControls:formControls.map((item,index)=>index===1?{...item,accessibleName:''}:item)},
      {...evidence,formControls:formControls.map((item,index)=>index===0?{...item,visible:false}:item)},
      {...evidence,validationControlEvidence:validity.map((item,index)=>index===0?{...item,required:true}:item)},
      {...evidence,validationControlEvidence:validity.map((item,index)=>index===0?{...item,customError:true}:item)},
      {...evidence,submitAttempts:1},
    ]) assert.throws(()=>validateEstimateValidationEvidence(route,invalid,{baselineFormProfile,origin}),/native validation evidence/);
    assert.throws(()=>validateEstimateValidationEvidence(route,evidence,{origin}),/native validation evidence/);
    assert.throws(()=>validateEstimateValidationEvidence(route,evidence,{baselineFormProfile:profile(to,from),origin}),/native validation evidence/);
  }
});

test('progressive GET estimate forms match the accepted baseline contract instead of a route whitelist',()=>{
  const origin='https://2e67b367-newpurely.edwardkita.workers.dev';
  const baselineFormProfile={action:'/contact/',method:'GET',controls:[
    {name:'from',type:'text',required:false,ariaRequired:null,value:'Toronto, ON'},
    {name:'to',type:'text',required:false,ariaRequired:null,value:''},
    {name:'homeSize',type:'select-one',required:false,ariaRequired:null,value:'Select size'},
    {name:'moveDate',type:'date',required:false,ariaRequired:null,value:''},
  ]};
  const formControls=[
    {name:'from',type:'text',required:false,ariaRequired:null,value:'Toronto, ON',visible:true,accessibleName:'Moving from'},
    {name:'to',type:'text',required:false,ariaRequired:null,value:'',visible:true,accessibleName:'Moving to'},
    {name:'homeSize',type:'select-one',required:false,ariaRequired:null,value:'',visible:true,accessibleName:'Home size'},
    {name:'moveDate',type:'date',required:false,ariaRequired:null,value:'',visible:true,accessibleName:'Move date'},
  ];
  const validity=formControls.map(({name,required})=>({name,valid:true,required,valueMissing:false,willValidate:true,customError:false}));
  const evidence={interactionPerformed:true,validationObserved:true,validationMethod:'HTMLFormElement.checkValidity',validationResult:true,
    requiredControlCount:0,nativeValidityObserved:validity,validationControlEvidence:validity,
    formActionUrl:origin+'/contact/',formMethod:'GET',formControls,valuesPreserved:true,submitActivated:false,submitAttempts:0};
  assert.equal(validateEstimateValidationEvidence('/toronto-long-distance-movers/',evidence,{baselineFormProfile,origin}),true);
  for(const invalid of [
    {...evidence,formActionUrl:origin+'/other/'},
    {...evidence,formMethod:'POST'},
    {...evidence,formControls:formControls.slice(0,3)},
    {...evidence,formControls:formControls.map((item,index)=>index===1?{...item,required:true}:item)},
    {...evidence,formControls:formControls.map((item,index)=>index===2?{...item,type:'text'}:item)},
    {...evidence,validationControlEvidence:validity.slice(0,3),nativeValidityObserved:validity.slice(0,3)},
    {...evidence,submitAttempts:1},
    {...evidence,valuesPreserved:false},
  ]) assert.throws(()=>validateEstimateValidationEvidence('/toronto-long-distance-movers/',invalid,{baselineFormProfile,origin}),/native validation evidence/);
  assert.throws(()=>validateEstimateValidationEvidence('/calgary-to-montreal-movers/',evidence,{origin}),/native validation evidence/);
  const requiredProfile={...baselineFormProfile,controls:baselineFormProfile.controls.map((item,index)=>index===0?{...item,required:true}:item)};
  assert.throws(()=>validateEstimateValidationEvidence('/toronto-long-distance-movers/',evidence,{baselineFormProfile:requiredProfile,origin}),/native validation evidence/);
});

test('production HTML accepts only the exact single Insights insertion before body and preserves auditable hashes', () => {
  const candidate = Buffer.from('<!doctype html><html><head><title>PCM</title></head><body><h1>Route</h1></body></html>');
  const candidateSha = sha(candidate);
  const bodyClose = Buffer.from('</body>');
  const index = candidate.indexOf(bodyClose);
  const live = Buffer.concat([candidate.subarray(0, index), CLOUDFLARE_INSIGHTS_BEACON, candidate.subarray(index)]);
  assert.equal(CLOUDFLARE_INSIGHTS_BEACON.length, 367);
  const valid = verifyProductionHtml(live, candidateSha);
  assert.equal(valid.rawResponseSha256, sha(live));
  assert.equal(valid.comparisonSha256, candidateSha);
  assert.equal(valid.cloudflareInsightsBeaconApplied, true);
  assert.equal(valid.beaconInsertionCount, 1);
  assert.deepEqual(valid.normalizedBytes, candidate);

  const absent = verifyProductionHtml(candidate, candidateSha);
  assert.equal(absent.rawResponseSha256, candidateSha);
  assert.equal(absent.comparisonSha256, candidateSha);
  assert.equal(absent.cloudflareInsightsBeaconApplied, false);
  assert.equal(absent.beaconInsertionCount, 0);
  assert.deepEqual(absent.normalizedBytes, candidate);

  const malformed = Buffer.from(live);
  const integrity = malformed.indexOf(Buffer.from('sha512-')) + Buffer.byteLength('sha512-');
  malformed[integrity] = malformed[integrity] === 0x55 ? 0x56 : 0x55;
  assert.throws(() => verifyProductionHtml(malformed, candidateSha), /do not match the approved asset/);

  const duplicated = Buffer.concat([candidate.subarray(0, index), CLOUDFLARE_INSIGHTS_BEACON, CLOUDFLARE_INSIGHTS_BEACON, candidate.subarray(index)]);
  assert.throws(() => verifyProductionHtml(duplicated, candidateSha), /multiple Cloudflare Insights/);

  const misplaced = Buffer.concat([candidate.subarray(0, candidate.length - Buffer.byteLength('</html>')), CLOUDFLARE_INSIGHTS_BEACON, Buffer.from('</html>')]);
  assert.throws(() => verifyProductionHtml(misplaced, candidateSha), /approved position/);

  const modifiedPage = Buffer.from(candidate.toString().replace('<h1>Route</h1>', '<h1>Changed</h1>'));
  const pageWithBeacon = Buffer.concat([modifiedPage.subarray(0, modifiedPage.indexOf(bodyClose)), CLOUDFLARE_INSIGHTS_BEACON, modifiedPage.subarray(modifiedPage.indexOf(bodyClose))]);
  assert.throws(() => verifyProductionHtml(pageWithBeacon, candidateSha), /do not match the approved asset/);

  const additionalInjection = Buffer.concat([live.subarray(0, live.indexOf(bodyClose)), Buffer.from('<script src="https://other.example/changed.js"></script>\n'), live.subarray(live.indexOf(bodyClose))]);
  assert.throws(() => verifyProductionHtml(additionalInjection, candidateSha), /approved position|do not match the approved asset/);
});

test('independent production byte probe records raw and normalized hashes and rejects unrelated HTML changes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pcm-production-html-probe-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const candidate = Buffer.from('<!doctype html><html><head><title>PCM</title></head><body><h1>Route</h1></body></html>');
  const index = candidate.indexOf(Buffer.from('</body>'));
  const live = Buffer.concat([candidate.subarray(0, index), CLOUDFLARE_INSIGHTS_BEACON, candidate.subarray(index)]);
  const manifestPath = join(root, 'manifest.json');
  await writeFile(manifestPath, JSON.stringify({ files: [{ path: 'site-copy/foo/index.html', bytes: candidate.length, sha256: sha(candidate) }] }));
  const plan = { candidateManifestPath: manifestPath, smokeRequirements: { routes: ['/foo/'] }, approvedChanges: [] };
  const fetcher = async () => new Response(live, { status: 200, headers: { 'content-type': 'text/html' } });
  const result = await probeProductionBytes(plan, fetcher);
  assert.equal(result.probes[0].rawResponseSha256, sha(live));
  assert.equal(result.probes[0].comparisonSha256, sha(candidate));
  assert.equal(result.probes[0].cloudflareInsightsBeaconApplied, true);
  assert.equal(result.probes[0].matchesRecordedBytes, true);
  const changed = Buffer.from(live.toString().replace('<h1>Route</h1>', '<h1>Changed</h1>'));
  await assert.rejects(probeProductionBytes(plan, async () => new Response(changed, { status: 200, headers: { 'content-type': 'text/html' } })), /do not match the approved asset/);
});

async function setup(t, { isNew = true, missingBaselineRecord = false, unexpected = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'pcm-preview-policy-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const baselineRoot = join(root, 'baseline'), candidateRoot = join(root, 'candidate');
  const home = Buffer.from('<!doctype html><html><head><title>Home</title></head><body><h1>Home</h1></body></html>');
  const page = Buffer.from('<!doctype html><html><head><title>Charity</title></head><body><h1>Charity</h1><svg role="img" aria-labelledby="title desc"><title id="title">T</title><desc id="desc">D</desc></svg><a href="https://christmasbureau.com/" target="_blank" rel="noopener noreferrer">Visit</a></body></html>');
  const existing = Buffer.from('<!doctype html><html><head><title>Old</title></head><body><h1>Old</h1></body></html>');
  const replacement = Buffer.from('<!doctype html><html><head><title>New</title></head><body><h1>New</h1></body></html>');
  const baselineFiles = [{ path: 'site-copy/index.html', bytes: home.length, sha256: sha(home) }];
  if (!isNew && !missingBaselineRecord) baselineFiles.push({ path, bytes: existing.length, sha256: sha(existing) });
  const candidateFiles = [...baselineFiles.filter(file => file.path !== path)];
  candidateFiles.push({ path, bytes: isNew ? page.length : replacement.length, sha256: sha(isNew ? page : replacement) });
  if (unexpected) {
    const extra = Buffer.from('unexpected');
    candidateFiles.push({ path: 'site-copy/unexpected.html', bytes: extra.length, sha256: sha(extra) });
  }
  for (const file of baselineFiles) {
    const bytes = file.path === path ? existing : home;
    const dest = join(baselineRoot, ...file.path.split('/'));
    await mkdir(dirname(dest), { recursive: true }); await writeFile(dest, bytes);
  }
  for (const file of candidateFiles) {
    let bytes = file.path === 'site-copy/index.html' ? home : file.path === path ? (isNew ? page : replacement) : Buffer.from('unexpected');
    const dest = join(candidateRoot, ...file.path.split('/'));
    await mkdir(dirname(dest), { recursive: true }); await writeFile(dest, bytes);
  }
  const baseline = { file_hashes: baselineFiles, package: { root: baselineRoot } };
  const manifest = { files: candidateFiles };
  const baselinePath = join(root, 'baseline.json'), manifestPath = join(root, 'manifest.json');
  await writeFile(baselinePath, JSON.stringify(baseline)); await writeFile(manifestPath, JSON.stringify(manifest));
  const before = isNew ? null : `${existing.length}:${sha(existing)}`;
  const afterBytes = isNew ? page : replacement;
  const approvedChanges = [{ path, before, after: `${afterBytes.length}:${sha(afterBytes)}` }];
  const plan = { baselinePath, candidateManifestPath: manifestPath, candidatePackage: candidateRoot, approvedChanges, smokeRequirements: { checks: ['http', 'browser'], browserChecks: [...BROWSER_CHECKS], routes: [route], classification: 'HIGH-RISK FUNCTIONAL' } };
  return { root, baseline, manifest, plan, owners: [owner] };
}

test('verified isolated static page addition keeps the full policy but skips unrelated homepage interactions', async t => {
  const f = await setup(t);
  const policy = await deriveSmokePolicy(f.plan, f.owners);
  assert.equal(policy.classification, 'HIGH-RISK FUNCTIONAL');
  assert.equal(policy.riskAssessment, undefined);
  const assignments = browserCheckAssignments(f.plan, policy, f.owners);
  assert.deepEqual(policy.browserChecks, BROWSER_CHECKS);
  assert.equal(policy.independentStaticAdditionRoute, route);
  assert.deepEqual(assignments.routes, [route]);
  assert.deepEqual(assignments.byRoute[route], ['page-title', 'page-h1', 'navigation', 'desktop-layout', 'mobile-layout', 'console-errors']);
  assert.deepEqual(assignments.pageChecks, ['candidate-content', 'illustration-rendered', 'charity-link']);
});

test('new static page with another approved asset difference retains homepage interaction checks', async t => {
  const f = await setup(t);
  const sharedPath = 'site-copy/assets/shared.js';
  const beforeBytes = Buffer.from('window.sharedFeature = false;');
  const afterBytes = Buffer.from('window.sharedFeature = true;');
  const baselineFile = { path: sharedPath, bytes: beforeBytes.length, sha256: sha(beforeBytes) };
  const candidateFile = { path: sharedPath, bytes: afterBytes.length, sha256: sha(afterBytes) };
  const baselineAssetPath = join(f.baseline.package.root, ...sharedPath.split('/'));
  const candidateAssetPath = join(f.plan.candidatePackage, ...sharedPath.split('/'));
  await mkdir(dirname(baselineAssetPath), { recursive: true }); await writeFile(baselineAssetPath, beforeBytes);
  await mkdir(dirname(candidateAssetPath), { recursive: true }); await writeFile(candidateAssetPath, afterBytes);
  f.baseline.file_hashes.push(baselineFile); f.manifest.files.push(candidateFile);
  f.plan.approvedChanges.push({ path: sharedPath, before: `${beforeBytes.length}:${sha(beforeBytes)}`, after: `${afterBytes.length}:${sha(afterBytes)}` });
  await writeFile(join(f.root, 'baseline.json'), JSON.stringify(f.baseline));
  await writeFile(join(f.root, 'manifest.json'), JSON.stringify(f.manifest));

  const policy = await deriveSmokePolicy(f.plan, f.owners);
  assert.equal(policy.independentStaticAdditionRoute, null);
  const assignments = browserCheckAssignments(f.plan, policy, f.owners);
  assert.deepEqual(assignments.routes, [route, '/']);
  assert.deepEqual(assignments.byRoute['/'], ['navigation', 'estimate-form', 'chatbot-input', 'console-errors']);
});

test('static page containing interactive form or script markup does not qualify to skip homepage checks', async t => {
  const f = await setup(t);
  const pagePath = join(f.plan.candidatePackage, ...path.split('/'));
  const interactive = Buffer.from('<!doctype html><html><head><title>Charity</title></head><body><h1>Charity</h1><form><input name="email"></form></body></html>');
  await writeFile(pagePath, interactive);
  f.manifest.files.find(file => file.path === path).bytes = interactive.length;
  f.manifest.files.find(file => file.path === path).sha256 = sha(interactive);
  f.plan.approvedChanges[0].after = `${interactive.length}:${sha(interactive)}`;
  await writeFile(join(f.root, 'manifest.json'), JSON.stringify(f.manifest));

  const policy = await deriveSmokePolicy(f.plan, f.owners);
  assert.equal(policy.independentStaticAdditionRoute, null);
  assert.deepEqual(browserCheckAssignments(f.plan, policy, f.owners).routes, [route, '/']);
});

test('unexpected new static asset is rejected by complete candidate inventory comparison', async t => {
  const f = await setup(t, { unexpected: true });
  await assert.rejects(deriveSmokePolicy(f.plan, f.owners), /unapproved added, modified, or deleted assets/);
  await assert.rejects(validateApprovedChangeSet(f.plan, f.baseline, f.manifest), /unapproved added/);
});

test('modified existing page remains a supported high-risk change', async t => {
  const f = await setup(t, { isNew: false });
  const policy = await deriveSmokePolicy(f.plan, f.owners);
  assert.equal(policy.classification, 'HIGH-RISK FUNCTIONAL');
});

test('registered GCVL agent route replaces only its inline estimate-form check with CTA navigation',()=>{
  const gcvlRoute='/great-canadian-vanlines-agent/',gcvlPath='site-copy/great-canadian-vanlines-agent/index.html';
  const record=routeOwnershipByUrl.get(gcvlRoute);
  const gcvlOwner={path:gcvlPath,route:gcvlRoute,owner:record.owner,sourcePath:gcvlPath,kind:record.ownerType};
  const routes=['/','/local/','/surrey/',gcvlRoute];
  const plan={approvedChanges:[{path:gcvlPath,before:'1:before',after:'1:after'}],workflow:{owners:[gcvlOwner]},smokeRequirements:{browserChecks:[...BROWSER_CHECKS],routes}};
  const assignments=browserCheckAssignments(plan,plan.smokeRequirements,[gcvlOwner]);
  assert.ok(assignments.byRoute[gcvlRoute].includes('estimate-cta-navigation'));
  assert.ok(!assignments.byRoute[gcvlRoute].includes('estimate-form'));
  for(const route of ['/', '/local/', '/surrey/']){
    assert.ok(assignments.byRoute[route].includes('estimate-form'));
    assert.ok(!assignments.byRoute[route].includes('estimate-cta-navigation'));
  }
});

test('missing baseline record for an existing modified page is rejected', async t => {
  const f = await setup(t, { isNew: false, missingBaselineRecord: true });
  await assert.rejects(deriveSmokePolicy(f.plan, f.owners), /lacks a baseline asset record for an existing change/);
});

test('changed route estimate forms require candidate browser, HTTP and GET submission evidence without delivery receipts',()=>{
  const before=Buffer.from('<form action="/contact/" method="get"><input name="from"></form>');
  const after=Buffer.from('<form action="/contact/" method="get"><input name="from" required><input name="to"></form>');
  const features=inferChangeFeatures({path:'site-copy/calgary-to-montreal-movers/index.html',beforeBytes:before,afterBytes:after});
  assert.deepEqual(features,['estimate','submission']);
  const policy=smokePolicy([{path:'site-copy/calgary-to-montreal-movers/index.html'}],features,['/calgary-to-montreal-movers/']);
  assert.equal(policy.classification,'HIGH-RISK FUNCTIONAL');
  assert.deepEqual(policy.checks,['browser','http','submission']);
  assert.deepEqual(policy.browserChecks,BROWSER_CHECKS);
});

test('unchanged page form does not inherit callback or email requirements from reachable shared services',()=>{
  const form='<form action="/contact/" method="get"><input name="from"></form>';
  const features=inferChangeFeatures({path:'site-copy/calgary-to-montreal-movers/index.html',beforeBytes:Buffer.from(`<html><body>${form}<p>Old copy</p></body></html>`),afterBytes:Buffer.from(`<html><body>${form}<p>Updated copy</p></body></html>`)});
  assert.deepEqual(features,[]);
  assert.deepEqual(smokePolicy([{path:'site-copy/calgary-to-montreal-movers/index.html'}],features,['/calgary-to-montreal-movers/']).checks,['browser','http']);
});

test('changed callback and email delivery code retains actual delivery requirements',()=>{
  const features=inferChangeFeatures({path:'src/index.js',beforeBytes:Buffer.from('const notify = false;'),afterBytes:Buffer.from('const callback = true; fetch("https://api.resend.com/emails");')});
  assert.deepEqual(features,['callback','email']);
  assert.deepEqual(smokePolicy([{path:'src/index.js'}],features).checks,['browser','callback','email','http','submission']);
});

test('delivery configuration changes retain callback and email verification',()=>{
  const features=inferChangeFeatures({path:'wrangler.toml',beforeBytes:Buffer.from('RESEND_API_KEY = "old"'),afterBytes:Buffer.from('RESEND_API_KEY = "new"\nESTIMATE_NOTIFY_TO = "ops@example.test"')});
  assert.deepEqual(features,['email']);
  assert.deepEqual(smokePolicy([{path:'wrangler.toml'}],features).checks,['browser','email','http','submission']);
});

test('only the hash-bound exact hero bundle eligibility can exempt its minified bundle from text feature inference',()=>{
  const eligibility={schema:'pcm-limited-baseline-image-reference-repair/v1',status:'PASS',releaseType:'approved-hero-image-reference-repair',
    acceptedBaselineSha256:'69a8dad13d70d20cd13a9605e9e0fbd8ba7203bb6339e6c8d56faafa44174413',
    changedBundlePath:'site-copy/assets/index-CNBNs70h.js',
    changedBundleBeforeSha256:'abe192f98f4777d71344eb875dbcedbeef547c5d9dfff6cb863f6de0d94e0a88',
    changedBundleAfterSha256:'155665873f9897eb7cae569e49a2fbe2b9e755cab8f88a484adc1f9630ecceb8'};
  const change={path:'site-copy/assets/index-CNBNs70h.js'};
  assert.equal(isBoundHeroBundleInferenceExemption({releaseType:eligibility.releaseType,change,eligibility,computedEligibility:{...eligibility}}),true);
  assert.equal(isBoundHeroBundleInferenceExemption({releaseType:'ordinary-release',change,eligibility,computedEligibility:eligibility}),false);
  assert.equal(isBoundHeroBundleInferenceExemption({releaseType:eligibility.releaseType,change:{path:'site-copy/assets/other.js'},eligibility,computedEligibility:eligibility}),false);
  assert.equal(isBoundHeroBundleInferenceExemption({releaseType:eligibility.releaseType,change,eligibility:{...eligibility,status:'BLOCKED'},computedEligibility:eligibility}),false);
  assert.equal(isBoundHeroBundleInferenceExemption({releaseType:eligibility.releaseType,change,eligibility,computedEligibility:{...eligibility,changedBundleAfterSha256:'altered'}}),false);
});

test('ordinary JavaScript changes still infer callback email submission and redirect verification',()=>{
  const features=inferChangeFeatures({path:'src/index.js',beforeBytes:Buffer.from('const oldFeature = false;'),afterBytes:Buffer.from("function callbackSubmit(){const estimate={email:true}; callback(); submitForm(); return redirect('/contact/');}")});
  assert.deepEqual(features,['estimate','callback','email','submission','redirect']);
  assert.deepEqual(smokePolicy([{path:'src/index.js'}],features).checks,['browser','callback','email','http','submission','worker-redirect']);
});
