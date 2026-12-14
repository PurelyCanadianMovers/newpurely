import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  MANUS_RETIREMENT_REDIRECT_PATHS,
  deriveManusRetirementRoutePolicy,
  inspectRedirectObservation,
  validateExactHttpProbeCoverage,
  validateRedirectProbeRecord,
} from './manus-retirement-route-policy.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'pcm-manus-redirect-policy-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const baselineRoot = join(root, 'baseline'), candidateRoot = join(root, 'candidate');
  await mkdir(baselineRoot, { recursive: true });
  await mkdir(candidateRoot, { recursive: true });
  const mappings = new Map([
    ['/abbotsford/', '/moving-in-abbotsford-bc/'],
    ['/admin/blog/', 'https://manus.im/app-auth?token=private&return=%2Fadmin%2Fblog%2F'],
    ['/admin/login/', 'https://manus.im/app-auth?token=private&return=%2Fadmin%2Flogin%2F'],
    ['/distance/', '/long-distance/'],
    ['/local-movers-new-westminster-bc/', '/new-westminster/'],
    ['/long-distance-movers-calgary/', '/calgary-long-distance-movers/'],
    ['/long-distance-movers-edmonton/', '/edmonton-long-distance-movers/'],
    ['/long-distance-movers-halifax/', '/halifax-long-distance-movers/'],
    ['/long-distance-movers-montreal/', '/montreal-long-distance-movers/'],
    ['/long-distance-movers-ottawa/', '/ottawa-long-distance-movers/'],
    ['/long-distance-movers-toronto/', '/toronto-long-distance-movers/'],
    ['/long-distance-movers-victoria/', '/victoria-long-distance-movers/'],
    ['/office-movers-coquitlam-bc/', '/office-movers-coquitlam/'],
    ['/x-country/', '/long-distance/'],
  ]);
  const entries = [...mappings].map(([source, target]) => `[${JSON.stringify(source)}, ${JSON.stringify(target)}]`).join(',\n');
  const canonical = [
    ['/long-distance-movers-edmonton/', '/edmonton-long-distance-movers/', 'edmontonRedirectLocation'],
    ['/long-distance-movers-halifax/', '/halifax-long-distance-movers/', 'halifaxRedirectLocation'],
    ['/long-distance-movers-montreal/', '/montreal-long-distance-movers/', 'montrealRedirectLocation'],
    ['/long-distance-movers-ottawa/', '/ottawa-long-distance-movers/', 'ottawaRedirectLocation'],
    ['/long-distance-movers-toronto/', '/toronto-long-distance-movers/', 'torontoRedirectLocation'],
    ['/long-distance-movers-victoria/', '/victoria-long-distance-movers/', 'victoriaRedirectLocation'],
  ];
  const fnSource = canonical.map(([, destination, name]) => `function ${name}(requestUrl) { const source = new URL(requestUrl); const target = new URL("https://purelycanadianmovers.com${destination}"); target.search = source.search; return target.toString(); }`).join('\n');
  const branches = canonical.map(([source, , name]) => `if (destination && (pathname === "${source.slice(0, -1)}" || pathname === "${source}")) { return redirectWithSecurityHeaders(${name}(request.url), 301); }`).join('\n');
  const worker = `const REDIRECTS = new Map([\n${entries}\n]);\n${fnSource}\nfunction redirectLocation(requestUrl, destination) { const url = new URL(requestUrl); const target = new URL(destination, url.origin); const oppref = url.searchParams.get("oppref"); if (!destination.startsWith("https://")) { target.protocol = url.protocol; target.hostname = url.hostname; } if (oppref) target.searchParams.set("oppref", oppref); return target.toString(); }\nfunction fetchStaticAsset(request, env, path) { return env.ASSETS.fetch(new Request(new URL(path, request.url), request)); }\nfunction handle(request, env) { const url = new URL(request.url); const { pathname } = url; const destination = REDIRECTS.get(pathname);\n${branches}\nif (destination && (url.protocol === "http:" || url.hostname === "www.purelycanadianmovers.com")) { return redirectWithSecurityHeaders(canonicalRedirectLocation(request.url, destination), 301); }\nif (destination) { return redirectWithSecurityHeaders(redirectLocation(request.url, destination), 301); }\nif (pathname.endsWith("/")) { return fetchStaticAsset(request, env, \`${'${pathname}'}index.html\`); } return env.ASSETS.fetch(request); }`;
  const wrangler = 'run_worker_first = true\n';
  const staticRedirects = '# intentionally shadowed by worker-first routing\n/admin/blog/ https://manus.im/app-auth?legacy=1 302\n/coquitlam-bc/ /coquitlam/ 301\n/packing-services-coquitlam-bc/ /packing-service-in-coquitlam-bc/ 301\n';
  const config = new Map([
    ['worker/index.mjs', Buffer.from(worker)],
    ['wrangler.toml', Buffer.from(wrangler)],
    ['site-copy/_redirects', Buffer.from(staticRedirects)],
  ]);
  const routes = new Set([...MANUS_RETIREMENT_REDIRECT_PATHS, '/404/']);
  for (const [source, destination] of mappings) if (destination.startsWith('/') && source !== '/office-movers-coquitlam-bc/') routes.add(destination);
  for (let i = 0; routes.size < 101; i++) routes.add(`/planned-${i}/`);
  const targetPaths = new Set([...routes, '/office-movers-coquitlam/']);
  const files = [];
  for (const [path, bytes] of config) {
    for (const base of [baselineRoot, candidateRoot]) {
      const target = resolve(base, ...path.split('/'));
      await mkdir(join(target, '..'), { recursive: true });
      await writeFile(target, bytes);
    }
    files.push({ path, bytes: bytes.length, sha256: hash(bytes) });
  }
  for (const route of targetPaths) {
    const path = `site-copy${route}index.html`, bytes = Buffer.from(`<!doctype html><title>${route}</title>`);
    const target = resolve(candidateRoot, ...path.split('/'));
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, bytes);
    files.push({ path, bytes: bytes.length, sha256: hash(bytes) });
  }
  const baseline = { package: { root: baselineRoot }, file_hashes: [] };
  for (const path of config.keys()) {
    const bytes = await readFile(resolve(baselineRoot, ...path.split('/')));
    baseline.file_hashes.push({ path, bytes: bytes.length, sha256: hash(bytes) });
  }
  const baselinePath = join(root, 'baseline.json'), baselineBytes = Buffer.from(JSON.stringify(baseline));
  await writeFile(baselinePath, baselineBytes);
  const candidateManifestPath = join(root, 'manifest.json'), manifest = { files };
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  await writeFile(candidateManifestPath, manifestBytes);
  const plan = {
    workflow: { releaseType: 'manus-analytics-retirement' },
    smokeRequirements: { routes: [...routes] },
    baselinePath, baselineSha256: hash(baselineBytes), candidatePackage: candidateRoot,
    candidateManifestPath, candidateManifestSha256: hash(manifestBytes),
  };
  return { plan, manifest, root, candidateRoot, mappings };
}

test('Manus redirect policy models Worker-first precedence, 14 effective redirects, and 88 direct browser routes', async t => {
  const f = await fixture(t);
  const policy = await deriveManusRetirementRoutePolicy(f.plan, { manifest: f.manifest, origin: 'https://candidate.example' });
  assert.equal(policy.enabled, true);
  assert.equal(policy.redirects.length, 14);
  assert.equal(policy.directRoutes.length, 87);
  assert.equal(policy.browserRoutes.length, 88);
  assert.equal(policy.httpRoutes.length, 102);
  assert.equal(policy.browserRoutes.includes('/abbotsford/'), false);
  assert.equal(policy.browserRoutes.includes('/coquitlam-bc/'), true);
  assert.equal(policy.browserRoutes.includes('/packing-services-coquitlam-bc/'), true);
  assert.equal(policy.browserRoutes.includes('/office-movers-coquitlam/'), true);
  assert.equal(policy.browserRoutes.includes('/long-distance-movers-edmonton/'), false);
  assert.equal(policy.browserRoutes.includes('/edmonton-long-distance-movers/'), true);
  for (const [sourcePath, destinationPath] of [
    ['/long-distance-movers-edmonton/', '/edmonton-long-distance-movers/'],
    ['/long-distance-movers-halifax/', '/halifax-long-distance-movers/'],
    ['/long-distance-movers-montreal/', '/montreal-long-distance-movers/'],
    ['/long-distance-movers-ottawa/', '/ottawa-long-distance-movers/'],
    ['/long-distance-movers-toronto/', '/toronto-long-distance-movers/'],
    ['/long-distance-movers-victoria/', '/victoria-long-distance-movers/'],
  ]) {
    const special = policy.redirects.find(row => row.sourcePath === sourcePath);
    assert.equal(special.destinationOrigin, 'https://purelycanadianmovers.com');
    assert.equal(special.destinationPath, destinationPath);
    assert.equal(special.external, true);
  }
  assert.equal(policy.redirects.filter(row => row.destinationOrigin === 'https://candidate.example').length, 6);
  assert.equal(policy.redirects.filter(row => row.destinationOrigin === 'https://manus.im').length, 2);
  assert.deepEqual(policy.redirects.find(row => row.sourcePath === '/admin/blog/'), {
    sourcePath: '/admin/blog/', status: 301, external: true, destinationOrigin: 'https://manus.im',
    destinationPath: '/app-auth', destinationHasQuery: true,
    locationSha256: hash(Buffer.from('https://manus.im/app-auth?token=private&return=%2Fadmin%2Fblog%2F')),
  });
  assert.equal(JSON.stringify(policy).includes('token=private'), false);
  assert.equal(JSON.stringify(policy).includes('return='), false);
});

test('Worker-first static redirect declarations are retained but do not override verified direct page assets', async t => {
  const f = await fixture(t);
  const policy = await deriveManusRetirementRoutePolicy(f.plan, { manifest: f.manifest, origin: 'https://candidate.example' });
  for (const path of ['/coquitlam-bc/', '/packing-services-coquitlam-bc/']) {
    assert.equal(policy.redirects.some(row => row.sourcePath === path), false);
    assert.equal(policy.directRoutes.includes(path), true);
    assert.equal(policy.browserRoutes.includes(path), true);
    assert.equal(policy.httpRoutes.includes(path), true);
  }
});

test('Worker-first policy rejects changed static declarations and missing precedence evidence', async t => {
  const f = await fixture(t);
  const staticPath = resolve(f.candidateRoot, 'site-copy/_redirects');
  const originalStatic = await readFile(staticPath, 'utf8');
  await writeFile(staticPath, originalStatic.replace('/coquitlam/ 301', '/wrong/ 301'));
  await assert.rejects(deriveManusRetirementRoutePolicy(f.plan, { manifest: f.manifest, origin: 'https://candidate.example' }), /differs from its hash-bound record/);
  await writeFile(staticPath, originalStatic);
  const wranglerPath = resolve(f.candidateRoot, 'wrangler.toml');
  await writeFile(wranglerPath, 'run_worker_first = false\n');
  await assert.rejects(deriveManusRetirementRoutePolicy(f.plan, { manifest: f.manifest, origin: 'https://candidate.example' }), /differs from its hash-bound record/);
});

test('canonical-host redirect derivation fails closed if a Worker branch or its ordering changes', async t => {
  const f = await fixture(t);
  const workerPath = resolve(f.candidateRoot, 'worker/index.mjs');
  const original = await readFile(workerPath, 'utf8');
  await writeFile(workerPath, original.replace('https://purelycanadianmovers.com/edmonton-long-distance-movers/', 'https://wrong.example/edmonton-long-distance-movers/'));
  await assert.rejects(deriveManusRetirementRoutePolicy(f.plan, { manifest: f.manifest, origin: 'https://candidate.example' }), /differs from its hash-bound record/);
});

test('redirect observation requires exact accepted status, destination, query representation, and hash', async t => {
  const f = await fixture(t), policy = await deriveManusRetirementRoutePolicy(f.plan, { manifest: f.manifest, origin: 'https://candidate.example' });
  const expected = policy.redirects.find(row => row.sourcePath === '/admin/blog/');
  const location = 'https://manus.im/app-auth?token=private&return=%2Fadmin%2Fblog%2F';
  const observed = inspectRedirectObservation({ status: 301, location, origin: 'https://candidate.example', expected });
  assert.equal(observed.passed, true);
  assert.equal(JSON.stringify(observed).includes('token=private'), false);
  assert.equal(inspectRedirectObservation({ status: 302, location, origin: 'https://candidate.example', expected }).passed, false);
  assert.equal(inspectRedirectObservation({ status: 301, location: 'https://manus.im/app-auth?token=other', origin: 'https://candidate.example', expected }).passed, false);
});

test('persisted redirect evidence is bound to candidate, plan, exact route and sanitized fields', () => {
  const expected = { sourcePath: '/legacy/', status: 301, external: false, destinationOrigin: 'https://candidate.example', destinationPath: '/contact/', destinationHasQuery: false, locationSha256: 'a'.repeat(64) };
  const probe = {
    path: '/legacy/', url: 'https://candidate.example/legacy/', status: 301, responseType: 'redirect', redirected: true,
    redirectFollowed: false, finalUrl: null, cloudflareAccessLogin: false, versionId: 'candidate-version',
    candidateManifestSha256: 'b'.repeat(64), releasePlanSha256: 'c'.repeat(64),
    expectedRedirect: { status: 301, destinationOrigin: expected.destinationOrigin, destinationPath: expected.destinationPath, external: false, destinationHasQuery: false, locationSha256: expected.locationSha256 },
    actualRedirect: { origin: expected.destinationOrigin, path: expected.destinationPath, hasQuery: false, hasFragment: false, locationSha256: expected.locationSha256 },
  };
  const bindings = { origin: 'https://candidate.example', versionId: 'candidate-version', candidateManifestSha256: 'b'.repeat(64), releasePlanSha256: 'c'.repeat(64) };
  assert.equal(validateRedirectProbeRecord(probe, expected, bindings).passed, true);
  assert.equal(validateRedirectProbeRecord({ ...probe, redirectFollowed: true }, expected, bindings).passed, false);
  assert.equal(validateRedirectProbeRecord({ ...probe, versionId: 'other' }, expected, bindings).passed, false);
  assert.equal(validateRedirectProbeRecord({ ...probe, actualRedirect: { ...probe.actualRedirect, rawLocation: '/contact/' } }, expected, bindings).passed, false);
});

test('HTTP probe evidence must cover each required route exactly once', () => {
  const expected = ['/legacy-a/', '/legacy-b/', '/404/', '/office-movers-coquitlam/'];
  const probes = expected.map(path => ({ path }));
  assert.equal(validateExactHttpProbeCoverage(probes, expected), true);
  assert.equal(validateExactHttpProbeCoverage(probes.slice(1), expected), false);
  assert.equal(validateExactHttpProbeCoverage([...probes, probes[0]], expected), false);
  assert.equal(validateExactHttpProbeCoverage([...probes.slice(0, -1), { path: '/unexpected/' }], expected), false);
});

test('ordinary release types retain the existing direct-route policy', async t => {
  const f = await fixture(t);
  f.plan.workflow.releaseType = 'ordinary-release';
  const policy = await deriveManusRetirementRoutePolicy(f.plan, { manifest: f.manifest, origin: 'https://candidate.example' });
  assert.equal(policy.enabled, false);
  assert.deepEqual(policy.httpRoutes, f.plan.smokeRequirements.routes);
  assert.deepEqual(policy.browserRoutes, f.plan.smokeRequirements.routes);
});

test('Manus redirect policy rejects changed candidate routing configuration and missing internal targets', async t => {
  const f = await fixture(t);
  const missingTarget = { ...f.manifest, files: f.manifest.files.filter(file => file.path !== 'site-copy/office-movers-coquitlam/index.html') };
  await assert.rejects(deriveManusRetirementRoutePolicy(f.plan, { manifest: missingTarget, origin: 'https://candidate.example' }), /exactly one hash record/);
  const target = resolve(f.candidateRoot, 'worker/index.mjs');
  await writeFile(target, Buffer.from((await readFile(target, 'utf8')) + '\n// altered'));
  await assert.rejects(deriveManusRetirementRoutePolicy(f.plan, { manifest: f.manifest, origin: 'https://candidate.example' }), /differs from its hash-bound record/);
});
