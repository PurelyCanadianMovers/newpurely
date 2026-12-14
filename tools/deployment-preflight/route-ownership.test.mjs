import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { routeOwnershipByUrl, routeOwnershipSnapshotPath } from './route-ownership.mjs';

test('deployment ownership snapshot is pinned to its committed registry and binds explicit static-route evidence', async () => {
  const snapshot = JSON.parse(await readFile(routeOwnershipSnapshotPath, 'utf8'));
  const snapshotBytes = await readFile(routeOwnershipSnapshotPath);
  assert.equal(createHash('sha256').update(snapshotBytes).digest('hex'), '6200672d3da4df66771415dd7de45e1388e69d120b49f5badb3b9f869ed12fc6');
  assert.equal(snapshot.schema, 'pcm-deployment-route-ownership-snapshot/v1');
  assert.equal(snapshot.source.commit, '5ef5ecf77b758a3dbcae4817a350c0717cf4ef0a');
  assert.equal(snapshot.source.registryBlobObjectId, '82dc62a7013b53ee05ce35e7c65cf9bf67998d04');
  assert.equal(snapshot.source.registryPath, 'tools/route-page-ownership.mjs');
  assert.match(snapshot.source.registryBlobObjectId, /^[a-f0-9]{40}$/);
  assert.equal(snapshot.routes.length, 64);
  assert.deepEqual(Object.keys(snapshot.routes[0]).sort(), ['owner', 'ownerType', 'route']);
  assert.equal(routeOwnershipByUrl.size, 64);
  assert.equal(routeOwnershipByUrl.get('/calgary-to-montreal-movers/').owner, 'build-calgary-montreal-pages.mjs');
  assert.equal(routeOwnershipByUrl.get('/montreal-to-calgary-movers/').owner, 'rebuild-montreal-calgary-static-routes.mjs');
  assert.equal(routeOwnershipByUrl.get('/calgary-to-edmonton-movers/').ownerType, 'checked-in-static-source');
  const edmontonMontreal = routeOwnershipByUrl.get('/edmonton-to-montreal-movers/');
  assert.equal(edmontonMontreal.owner, 'build-edmonton-to-montreal-route.mjs');
  assert.equal(edmontonMontreal.ownerType, 'full-page-generator');
  assert.equal(edmontonMontreal.independentStaticEvidence.rendering, 'static');
  assert.ok(edmontonMontreal.independentStaticEvidence.sourcePaths.includes('tools/build-edmonton-to-montreal-route.mjs'));
  assert.ok(edmontonMontreal.independentStaticEvidence.reproducibilityTests.includes('tools/edmonton-to-montreal-route.test.mjs'));
  const montrealEdmonton = routeOwnershipByUrl.get('/montreal-to-edmonton-movers/');
  assert.equal(montrealEdmonton.owner, 'build-montreal-to-edmonton-route.mjs');
  assert.equal(montrealEdmonton.ownerType, 'full-page-generator');
  assert.equal(montrealEdmonton.independentStaticEvidence.rendering, 'static');
  assert.ok(montrealEdmonton.independentStaticEvidence.sourcePaths.includes('tools/montreal-to-edmonton-route-data.mjs'));
  assert.ok(montrealEdmonton.independentStaticEvidence.reproducibilityTests.includes('tools/montreal-to-edmonton-route.test.mjs'));
  for (const [route, owner, source, testPath] of [
    ['/calgary-to-halifax-movers/', 'build-calgary-to-halifax-route.mjs', 'tools/calgary-to-halifax-route-data.mjs', 'tools/calgary-to-halifax-route.test.mjs'],
    ['/winnipeg-to-calgary-movers/', 'build-winnipeg-to-calgary-movers-route.mjs', 'tools/winnipeg-to-calgary-movers-route-data.mjs', 'tools/winnipeg-to-calgary-movers-route.test.mjs'],
    ['/toronto-to-ottawa-movers/', 'build-toronto-to-ottawa-movers-route.mjs', 'tools/toronto-to-ottawa-movers-route-data.mjs', 'tools/toronto-to-ottawa-movers-route.test.mjs'],
    ['/ottawa-to-toronto-movers/', 'build-ottawa-to-toronto-movers-route.mjs', 'tools/ottawa-to-toronto-movers-route-data.mjs', 'tools/ottawa-to-toronto-movers-route.test.mjs'],
  ]) {
    const entry = routeOwnershipByUrl.get(route);
    assert.equal(entry.owner, owner);
    assert.equal(entry.ownerType, 'full-page-generator');
    assert.equal(entry.independentStaticEvidence.rendering, 'static');
    assert.ok(entry.independentStaticEvidence.sourcePaths.includes(source));
    assert.ok(entry.independentStaticEvidence.reproducibilityTests.includes(testPath));
    assert.ok(entry.independentStaticEvidence.reviewedRuntimeDependencies.length > 0);
    if (route === '/calgary-to-halifax-movers/') assert.ok(entry.independentStaticEvidence.reviewedRuntimeDependencies.includes('https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600;700;900&amp;family=Source+Sans+3:wght@300;400;500;600;700&amp;display=swap'));
    assert.deepEqual(entry.independentStaticEvidence.reviewedInlineScriptTransitions, []);
  }
  assert.equal(routeOwnershipByUrl.get('/edmonton-long-distance-movers/').owner, 'checked-in-static-route-source');
  const calgaryWinnipeg = routeOwnershipByUrl.get('/calgary-to-winnipeg-movers/');
  assert.equal(calgaryWinnipeg.owner, 'build-calgary-to-winnipeg-movers-route.mjs');
  assert.equal(calgaryWinnipeg.ownerType, 'full-page-generator');
  assert.ok(calgaryWinnipeg.independentStaticEvidence.sourcePaths.includes('tools/calgary-to-winnipeg-movers-route-data.mjs'));
  assert.ok(calgaryWinnipeg.independentStaticEvidence.reproducibilityTests.includes('tools/calgary-to-winnipeg-movers-route.test.mjs'));
  for (const [route, owner, source, data, template] of [
    ['/winnipeg-to-ottawa-movers/', 'build-winnipeg-to-ottawa-route.mjs', 'tools/build-winnipeg-to-ottawa-route.mjs', 'tools/winnipeg-to-ottawa-route-data.mjs', 'tools/templates/winnipeg-to-ottawa-route.html'],
    ['/ottawa-to-winnipeg-movers/', 'build-ottawa-to-winnipeg-route.mjs', 'tools/build-ottawa-to-winnipeg-route.mjs', 'tools/ottawa-to-winnipeg-route-data.mjs', 'tools/templates/ottawa-to-winnipeg-route.html'],
  ]) {
    const entry = routeOwnershipByUrl.get(route);
    assert.equal(entry.owner, owner);
    assert.equal(entry.ownerType, 'full-page-generator');
    assert.equal(entry.independentStaticEvidence.rendering, 'static');
    assert.ok(entry.independentStaticEvidence.sourcePaths.includes(source));
    assert.ok(entry.independentStaticEvidence.sourcePaths.includes(data));
    assert.ok(entry.independentStaticEvidence.sourcePaths.includes(template));
    assert.ok(entry.independentStaticEvidence.reproducibilityTests.includes('tools/winnipeg-ottawa-route-build.test.mjs'));
    assert.ok(entry.independentStaticEvidence.reviewedRuntimeDependencies.includes('/assets/static-nav.js'));
    assert.ok(entry.independentStaticEvidence.reviewedRuntimeDependencies.includes('/assets/static-chat.js'));
    assert.deepEqual(entry.independentStaticEvidence.reviewedFormContract, {
      action: '/contact/', method: 'get', controls: ['from:text', 'to:text', 'homeSize:select', 'moveDate:date', ':submit'],
    });
    assert.deepEqual(entry.independentStaticEvidence.reviewedInlineScriptTransitions, []);
  }
  assert.equal(routeOwnershipByUrl.get('/edmonton-long-distance-movers/').ownerType, 'checked-in-static-source');
  assert.deepEqual(routeOwnershipByUrl.get('/great-canadian-vanlines-agent/'), {
    owner: 'checked-in-static-route-source', ownerType: 'checked-in-static-source',
  });
});

test('SPA and unregistered route ownership remain explicit fail-closed cases', async () => {
  const { identifyOwner } = await import('./deployment-workflow.mjs');
  assert.deepEqual(identifyOwner('site-copy/edmonton-to-montreal-movers/index.html'), {
    path: 'site-copy/edmonton-to-montreal-movers/index.html', route: '/edmonton-to-montreal-movers/',
    owner: 'build-edmonton-to-montreal-route.mjs', sourcePath: 'tools/build-edmonton-to-montreal-route.mjs', kind: 'full-page-generator',
    independentStaticEvidence: routeOwnershipByUrl.get('/edmonton-to-montreal-movers/').independentStaticEvidence,
  });
  assert.deepEqual(identifyOwner('site-copy/montreal-to-edmonton-movers/index.html'), {
    path: 'site-copy/montreal-to-edmonton-movers/index.html', route: '/montreal-to-edmonton-movers/',
    owner: 'build-montreal-to-edmonton-route.mjs', sourcePath: 'tools/build-montreal-to-edmonton-route.mjs', kind: 'full-page-generator',
    independentStaticEvidence: routeOwnershipByUrl.get('/montreal-to-edmonton-movers/').independentStaticEvidence,
  });
  assert.throws(() => identifyOwner('site-copy/local/index.html'), /not registered/);
  assert.throws(() => identifyOwner('site-copy/community/surrey-christmas-bureau/index.html'), /not registered/);
  const edmontonOwner = identifyOwner('site-copy/edmonton-long-distance-movers/index.html');
  assert.deepEqual(edmontonOwner, {path:'site-copy/edmonton-long-distance-movers/index.html',route:'/edmonton-long-distance-movers/',owner:'checked-in-static-route-source',sourcePath:'site-copy/edmonton-long-distance-movers/index.html',kind:'checked-in-static-source'});
  assert.equal(identifyOwner('site-copy/assets/conversion-boost.css').kind, 'asset');
  assert.deepEqual(identifyOwner('site-copy/great-canadian-vanlines-agent/index.html'), {
    path: 'site-copy/great-canadian-vanlines-agent/index.html', route: '/great-canadian-vanlines-agent/',
    owner: 'checked-in-static-route-source', sourcePath: 'site-copy/great-canadian-vanlines-agent/index.html',
    kind: 'checked-in-static-source',
  });
});
