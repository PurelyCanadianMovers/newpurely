import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assertManusRetirementSmokeScope, isManusRetirementReleaseType, resolveManusRetirementOwners } from './manus-retirement-workflow.mjs';
import { BROWSER_CHECKS } from './smoke-evidence.mjs';

const load=async url=>JSON.parse(await readFile(new URL(url,import.meta.url),'utf8'));

test('only the specifically named Manus retirement release type is supported',()=>{
  assert.equal(isManusRetirementReleaseType(undefined),false);
  assert.equal(isManusRetirementReleaseType('manus-analytics-retirement'),true);
  assert.throws(()=>isManusRetirementReleaseType('runtime-dependency-removal'),/unapproved release type/);
});

test('Manus smoke scope includes every affected route and mandatory GCVL CTA route with full browser and HTTP checks',()=>{
  const owners=[{route:'/one/'},{route:'/two/'}];
  const plan={smokeRequirements:{routes:['/one/','/two/','/great-canadian-vanlines-agent/'],checks:['browser','http'],browserChecks:BROWSER_CHECKS}};
  assert.equal(assertManusRetirementSmokeScope(plan,owners,BROWSER_CHECKS),true);
  assert.throws(()=>assertManusRetirementSmokeScope({...plan,smokeRequirements:{...plan.smokeRequirements,routes:['/one/','/two/']}},owners,BROWSER_CHECKS),/mandatory GCVL CTA/);
  assert.throws(()=>assertManusRetirementSmokeScope({...plan,smokeRequirements:{...plan.smokeRequirements,checks:['browser']}},owners,BROWSER_CHECKS),/browser and HTTP/);
  assert.throws(()=>assertManusRetirementSmokeScope({...plan,smokeRequirements:{...plan.smokeRequirements,browserChecks:BROWSER_CHECKS.filter(c=>c!=='estimate-cta-navigation')}},owners,BROWSER_CHECKS),/complete browser/);
});

test('dedicated Manus ownership resolves verified static owners including /404/ only for the exact Stage 2 inventory',async()=>{
  const ownership=await load('./manus-retirement-source-ownership.json');
  const stage2=await load('./manus-retirement-stage2-source-evidence.json');
  const paths=stage2.payloadComparison.exactChangedPaths;
  const owners=resolveManusRetirementOwners(ownership,stage2,paths,stage2.acceptedPredecessor.selectedBaselineSha256);
  assert.equal(owners.length,100);
  assert.deepEqual(owners.map(o=>o.path).sort(),[...paths].sort());
  assert.deepEqual(owners.find(o=>o.path==='site-copy/404/index.html'),{
    path:'site-copy/404/index.html',route:'/404/',owner:'checked-in-production-static-html',ownerId:'checked-in-production-static-html',
    sourcePath:'site-copy/404/index.html',kind:'authoritative_static_html',manusRetirementOwner:true,
  });
  assert.throws(()=>resolveManusRetirementOwners(ownership,stage2,paths,`f${'0'.repeat(63)}`),/different accepted predecessor/);
  assert.throws(()=>resolveManusRetirementOwners(ownership,stage2,paths.slice(1),stage2.acceptedPredecessor.selectedBaselineSha256),/requested 100 changed paths/);
  assert.throws(()=>resolveManusRetirementOwners(ownership,stage2,[...paths,'site-copy/unauthorized/index.html'],stage2.acceptedPredecessor.selectedBaselineSha256),/requested 100 changed paths/);
});

test('dedicated Manus ownership rejects missing, conflicting, or unverified inventory entries',async()=>{
  const ownership=await load('./manus-retirement-source-ownership.json');
  const stage2=await load('./manus-retirement-stage2-source-evidence.json');
  const paths=stage2.payloadComparison.exactChangedPaths,baseline=stage2.acceptedPredecessor.selectedBaselineSha256;
  assert.throws(()=>resolveManusRetirementOwners({...ownership,pages:ownership.pages.slice(1)},stage2,paths,baseline),/exactly the approved 100 pages/);
  const unverified=structuredClone(ownership);unverified.pages[0].ownershipStatus='UNRESOLVED';
  assert.throws(()=>resolveManusRetirementOwners(unverified,stage2,paths,baseline),/unverified owner entry/);
  const conflicting=structuredClone(ownership);conflicting.pages[1].route=conflicting.pages[0].route;
  assert.throws(()=>resolveManusRetirementOwners(conflicting,stage2,paths,baseline),/conflicting page\/route mapping/);
  const extra=structuredClone(ownership);extra.pages.push({...extra.pages[0],path:'site-copy/unauthorized/index.html',route:'/unauthorized/'});
  assert.throws(()=>resolveManusRetirementOwners(extra,stage2,paths,baseline),/exactly the approved 100 pages/);
});
