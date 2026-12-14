import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  assertCandidateBinding, assertPromotedProductionBinding, productionOrigin, checkHttpResponse, ensureOutsideCandidate,
  isAccessLogin, isAccessLoginLocation, sanitizeConsoleMessage, validateCandidateInventory,
  assertPreviewPageCapabilities, connectToAuthorizedCdp, disconnectCdp, responseBody, beginResponseBodyCapture, resolveCapturedResponseBody, isBrowserExtensionDiagnostic, abortCollectorBlockedRequest, checkPreviewStylesheetResponse, checkProductionStylesheetResponse, captureScreenshot,
  selectCdpPreviewTarget, selectCdpTarget, validateCdpEndpoint, assertNoUnsafeEstimateActivity, blockedRequestDiagnostic,
  classifyBlockedMutationRequest, expectedManusPageviewContext, isStrictManusPageview, isStrictManusPreviewAbsolutePageview, isStrictManusContactCtaPageview, isAttributedAbortedBackgroundAnalyticsNetworkError, validateEstimateInteraction, validateEstimateHandoff, parseCollectorArgs, expectedBrowserTitle, findStylesheetRoute, ESTIMATE_FORM_ACTION_NAME, safeManusInitiatorEvidence, safeManusPayloadEvidence, writeBlockedRequestFailureEvidence,
  verifyNavigationActivation, loadBrowserRouteAtDesktop, classifyBrowserUrl, retainedPreviewRouteUrl, waitForCdpTarget, findEstimateCta,
  collectHttpRouteExpectationFailures,
} from './collect-preview-evidence.mjs';
import { CLOUDFLARE_INSIGHTS_BEACON, validateSmoke } from './smoke-evidence.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');

test('changed stylesheet route is selected from candidate HTML that actually loads the asset', () => {
  const stylesheetPath = '/assets/step46-toronto-winnipeg.css';
  const route = findStylesheetRoute([
    { route: '/', html: '<html><head><link rel="stylesheet" href="/assets/site.css"></head></html>' },
    { route: '/local/', html: '<html><head></head></html>' },
    { route: '/toronto-to-winnipeg-movers/', html: `<html><head><link rel="preload stylesheet" href="${stylesheetPath}"></head></html>` },
  ], stylesheetPath);
  assert.equal(route, '/toronto-to-winnipeg-movers/');
  assert.equal(findStylesheetRoute([{ route: '/', html: '<html><head><link rel="stylesheet" href="/assets/site.css"></head></html>' }], stylesheetPath), null);
  assert.equal(findStylesheetRoute([{ route: '/', html: `<html><head><link rel="preload" href="${stylesheetPath}"></head></html>` }], stylesheetPath), null);
});

test('estimate form lookup accepts the actual route-page CTA and the existing homepage CTA', () => {
  const routePage = '<form action="/contact/" method="get"><input name="from"><input name="to"><select name="homeSize"></select><input name="moveDate" type="date"><button type="submit">Get Written Estimate</button></form>';
  const homepage = '<form><button type="submit">Continue Estimate</button></form>';
  const labels = [...routePage.matchAll(/<button\b[^>]*>(.*?)<\/button>/gi), ...homepage.matchAll(/<button\b[^>]*>(.*?)<\/button>/gi)].map(match => match[1]);
  assert.deepEqual(labels, ['Get Written Estimate', 'Continue Estimate']);
  assert.ok(labels.every(label => ESTIMATE_FORM_ACTION_NAME.test(label)));
  assert.equal(ESTIMATE_FORM_ACTION_NAME.test('Submit customer estimate'), false);
});

test('GCVL CTA selection requires visible enabled estimate link to exact same-origin contact path',async()=>{
  const origin='https://991e6763-newpurely.workers.dev',routeUrl=origin+'/great-canadian-vanlines-agent/';
  const make=(label,href,{visible=true,enabled=true,ariaDisabled=null,outsideForm=true}={})=>({
    getAttribute:async name=>name==='aria-label'?null:name==='href'?href:name==='aria-disabled'?ariaDisabled:null,
    innerText:async()=>label,isVisible:async()=>visible,isEnabled:async()=>enabled,evaluate:async()=>outsideForm,
  });
  const pageFor=items=>({locator:()=>({count:async()=>items.length,nth:index=>items[index]})});
  const selected=await findEstimateCta(pageFor([
    make('Request an estimate','/contact/',{visible:false}),
    make('Get estimate','https://elsewhere.example/contact/'),
    make('Get estimate','/contact/?from=customer'),
    make('Get an Estimate','/contact/',{enabled:false}),
    make('Get a Free Estimate','/contact/'),
  ]),routeUrl,origin);
  assert.equal(selected.accessibleName,'Get a Free Estimate');
  assert.equal(selected.href,'/contact/');
  for(const invalid of [
    [make('Contact us','/contact/')],
    [make('Request estimate','/contact/',{visible:false})],
    [make('Get estimate','/contact/',{enabled:false})],
    [make('Get estimate','/contact/',{ariaDisabled:'true'})],
    [make('Get estimate','/different/')],
    [make('Get estimate','/contact/',{outsideForm:false})],
  ]) assert.equal(await findEstimateCta(pageFor(invalid),routeUrl,origin),null);
});

test('browser console attribution filters extension failures but retains page failures', () => {
  assert.equal(isBrowserExtensionDiagnostic({ url: 'chrome-extension://abc123/injected.js' }), true);
  assert.equal(isBrowserExtensionDiagnostic({ stack: 'TypeError\n at chrome-extension://abc123/share-modal.js:1:2' }), true);
  assert.equal(isBrowserExtensionDiagnostic({ url: 'https://preview.example/assets/app.js' }), false);
  assert.equal(isBrowserExtensionDiagnostic({ message: 'Failed to load resource: net::ERR_FAILED' }), false);
});

function fixture() {
  const manifestBytes = Buffer.from('{"schema":"pcm-release-candidate-manifest/v1","files":[{"path":"site-copy/example/index.html","bytes":1,"sha256":"' + 'a'.repeat(64) + '"}]}\n');
  const manifest = JSON.parse(manifestBytes);
  const plan = {
    schema: 'pcm-guarded-release-plan/v1', status: 'READY_FOR_OWNER_REVIEW', worker: 'newpurely',
    candidatePackage: 'C:/candidate', candidateManifestPath: 'C:/release/candidate-manifest.json',
    productionVersion: 'production-version', rollbackVersion: 'rollback-version',
    candidateManifestSha256: sha(manifestBytes), approvedChanges: [{ path: 'site-copy/example/index.html' }],
  };
  plan.releasePlanSha256 = sha(Buffer.from(JSON.stringify(plan, null, 2) + '\n'));
  const state = {
    worker: 'newpurely', versionId: '8ece0f98-ba72-46a7-8ee8-a4bc09a1c667',
    stage: 'UPLOADED_INCOMPLETE_NOT_PROMOTED', previewUrl: 'https://8ece0f98-newpurely.example.workers.dev',
    candidatePackage: plan.candidatePackage, candidateManifestPath: plan.candidateManifestPath,
    productionVersionBeforeUpload: plan.productionVersion, rollbackVersion: plan.rollbackVersion,
    candidateManifestSha256: plan.candidateManifestSha256, releasePlanSha256: plan.releasePlanSha256,
  };
  return { manifestBytes, manifest, plan, state };
}

test('candidate binding accepts only the exact inactive version and manifest', () => {
  const f = fixture();
  const result = assertCandidateBinding({ ...f, expectedVersionId: f.state.versionId, expectedManifestSha256: f.plan.candidateManifestSha256 });
  assert.equal(result.versionId, f.state.versionId);
  assert.equal(result.origin, 'https://8ece0f98-newpurely.example.workers.dev');
});
test('candidate binding accepts a freshly revalidated PASS version while preserving its inactive stage',()=>{
  const f=fixture(),state={...f.state,stage:'UPLOADED_VERIFIED_NOT_PROMOTED',compatibilityFlagsStatus:'PASS'};
  assert.equal(assertCandidateBinding({...f,state,expectedVersionId:state.versionId,expectedManifestSha256:f.plan.candidateManifestSha256}).versionId,state.versionId);
});

test('candidate binding rejects wrong version, manifest bytes, release plan, or active stage', () => {
  const f = fixture();
  assert.throws(() => assertCandidateBinding({ ...f, expectedVersionId: 'different', expectedManifestSha256: f.plan.candidateManifestSha256 }), /explicitly selected version/);
  assert.throws(() => assertCandidateBinding({ ...f, expectedVersionId: f.state.versionId, expectedManifestSha256: '0'.repeat(64) }), /explicitly selected candidate/);
  assert.throws(() => assertCandidateBinding({ ...f, manifestBytes: Buffer.from('tampered'), expectedVersionId: f.state.versionId, expectedManifestSha256: f.plan.candidateManifestSha256 }), /manifest hash mismatch/);
  assert.throws(() => assertCandidateBinding({ ...f, state: { ...f.state, stage: 'PROMOTED' }, expectedVersionId: f.state.versionId, expectedManifestSha256: f.plan.candidateManifestSha256 }), /inactive uploaded candidate/);
});

test('production binding requires the exact successfully promoted version and approved manifest', () => {
  const f = fixture();
  const uploadedState = { ...f.state, schema: 'pcm-guarded-release-state/v1', stage: 'UPLOADED_INCOMPLETE_NOT_PROMOTED' };
  const promotedState = {
    ...uploadedState, stage: 'PROMOTED_VERIFIED', productionVersionAfterPromotion: f.state.versionId,
    postPromotionTrafficVerified: true, deploymentAuthorization: 'CONSUMED_FOR_THIS_PROMOTION_ONLY',
    promotionAuthorizationSha256: 'b'.repeat(64),
  };
  assert.equal(productionOrigin(), 'https://purelycanadianmovers.com');
  assert.equal(assertPromotedProductionBinding({ plan: f.plan, uploadedState, promotedState, expectedVersionId: f.state.versionId, expectedManifestSha256: f.plan.candidateManifestSha256 }), productionOrigin());
  assert.throws(() => assertPromotedProductionBinding({ plan: f.plan, uploadedState, promotedState, expectedVersionId: 'different', expectedManifestSha256: f.plan.candidateManifestSha256 }), /uploaded candidate state/);
  assert.throws(() => assertPromotedProductionBinding({ plan: f.plan, uploadedState, promotedState: { ...promotedState, versionId: 'different' }, expectedVersionId: f.state.versionId, expectedManifestSha256: f.plan.candidateManifestSha256 }), /exact verified promotion record/);
  assert.throws(() => assertPromotedProductionBinding({ plan: f.plan, uploadedState, promotedState: { ...promotedState, candidateManifestSha256: '0'.repeat(64) }, expectedVersionId: f.state.versionId, expectedManifestSha256: f.plan.candidateManifestSha256 }), /exact verified promotion record/);
  assert.throws(() => assertPromotedProductionBinding({ plan: f.plan, uploadedState, promotedState: { ...promotedState, postPromotionTrafficVerified: false }, expectedVersionId: f.state.versionId, expectedManifestSha256: f.plan.candidateManifestSha256 }), /exact verified promotion record/);
});

test('collector CLI keeps preview as the default and accepts production explicitly', () => {
  const base = ['--run-dir', 'C:/run', '--output-dir', 'C:/evidence', '--version-id', 'version', '--manifest-sha256', 'a'.repeat(64)];
  assert.equal(parseCollectorArgs(base).phase, 'preview');
  assert.equal(parseCollectorArgs([...base, '--phase', 'preview']).phase, 'preview');
  assert.equal(parseCollectorArgs([...base, '--phase', 'production']).phase, 'production');
  assert.throws(() => parseCollectorArgs([...base, '--phase', 'candidate']), /preview or production/);
});

test('approved production homepage title expectation applies only to the root page-title check', () => {
  const baselineTitle = 'Vancouver Movers | Local & Long-Distance Moving';
  const productionTitle = 'Professional Movers Vancouver BC | Purely Canadian Movers';
  assert.equal(expectedBrowserTitle({ routePath: '/', baselineTitle, expectedHomepageTitle: productionTitle }), productionTitle);
  assert.equal(expectedBrowserTitle({ routePath: '/', baselineTitle, expectedHomepageTitle: 'A different exact title' }), 'A different exact title');
  assert.equal(expectedBrowserTitle({ routePath: '/local/', baselineTitle, expectedHomepageTitle: productionTitle }), baselineTitle);
  assert.equal(expectedBrowserTitle({ routePath: '/', baselineTitle, expectedHomepageTitle: '  ' }), productionTitle);
  const parsed = parseCollectorArgs(['--run-dir', 'C:/run', '--output-dir', 'C:/evidence', '--version-id', 'version', '--manifest-sha256', 'a'.repeat(64), '--expected-homepage-title', productionTitle]);
  assert.equal(parsed.expectedHomepageTitle, productionTitle);
});

test('collector and downstream smoke validation share the exact Toronto rendered-title expectation', async () => {
  const html = '<!doctype html><html><head><title>Toronto Long-Distance Movers</title></head><body><h1>Long Distance Movers To &amp; From Toronto</h1></body></html>';
  const { pageIdentity, expectedPageTitle } = await import('./smoke-evidence.mjs');
  const identity = pageIdentity(html);
  const expected = expectedBrowserTitle({ routePath: '/toronto-long-distance-movers/', baselineTitle: identity.title });
  assert.equal(expected, 'Toronto Long-Distance Movers | Purely Canadian Movers');
  assert.equal(expectedPageTitle('/toronto-long-distance-movers/', identity.title), expected);
  assert.notEqual('Toronto Long-Distance Movers', expected, 'the static title alone is not accepted as the rendered browser title');
});

test('collector and downstream smoke validation share the exact Halifax rendered-title expectation', async () => {
  const html = '<!doctype html><html><head><title>Halifax Long-Distance Movers | Cross-Canada Moving</title></head><body><h1>Long-Distance Movers To &amp; From Halifax, NS</h1></body></html>';
  const { pageIdentity, expectedPageTitle } = await import('./smoke-evidence.mjs');
  const identity = pageIdentity(html);
  const expected = expectedBrowserTitle({ routePath: '/halifax-long-distance-movers/', baselineTitle: identity.title });
  assert.equal(expected, 'Long-Distance Movers Halifax NS | Coast-to-Coast Moving Services | Purely Canadian Movers');
  assert.equal(expectedPageTitle('/halifax-long-distance-movers/', identity.title), expected);
  assert.notEqual(identity.title, expected, 'the static title alone is not accepted as the rendered browser title');
});

test('collector and downstream smoke validation share the exact Ottawa rendered-title expectation', async () => {
  const html = '<!doctype html><html><head><title>Ottawa Long-Distance Movers | Cross-Canada Moving</title></head><body><h1>Long Distance Movers To &amp; From Ottawa</h1></body></html>';
  const { pageIdentity, expectedPageTitle } = await import('./smoke-evidence.mjs');
  const identity = pageIdentity(html);
  const expected = expectedBrowserTitle({ routePath: '/ottawa-long-distance-movers/', baselineTitle: identity.title });
  assert.equal(expected, 'Long Distance Movers To & From Ottawa | Purely Canadian Movers');
  assert.equal(expectedPageTitle('/ottawa-long-distance-movers/', identity.title), expected);
  assert.notEqual(identity.title, expected, 'the static title alone is not accepted as the rendered browser title');
  assert.equal(expectedBrowserTitle({ routePath: '/ottawa-to-victoria-movers/', baselineTitle: identity.title }), identity.title);
});

test('collector and downstream smoke validation share the exact Montreal rendered-title expectation', async () => {
  const html = '<!doctype html><html><head><title>Long Distance Movers To &amp; From Montreal | Purely Canadian Movers | Purely Canadian Movers</title></head><body><h1>Long Distance Movers To &amp; From Montreal</h1></body></html>';
  const { pageIdentity, expectedPageTitle } = await import('./smoke-evidence.mjs');
  const identity = pageIdentity(html);
  const expected = expectedBrowserTitle({ routePath: '/montreal-long-distance-movers/', baselineTitle: identity.title });
  assert.equal(identity.title, 'Long Distance Movers To & From Montreal | Purely Canadian Movers | Purely Canadian Movers');
  assert.equal(expected, 'Long Distance Movers To & From Montreal | Purely Canadian Movers');
  assert.equal(expectedPageTitle('/montreal-long-distance-movers/', identity.title), expected);
  assert.notEqual(identity.title, expected, 'the duplicated static suffix is not accepted as the rendered browser title');
  assert.equal(expectedBrowserTitle({ routePath: '/montreal-to-toronto-movers/', baselineTitle: identity.title }), identity.title);
});

test('collector and downstream smoke validation share the exact Edmonton rendered-title expectation', async () => {
  const html = '<!doctype html><html><head><title>Long-Distance Movers Edmonton AB | Cross-Canada Moving Services | Purely Canadian Movers</title></head><body><h1>Long-Distance Movers To &amp; From Edmonton</h1></body></html>';
  const { pageIdentity, expectedPageTitle } = await import('./smoke-evidence.mjs');
  const identity = pageIdentity(html);
  const expected = expectedBrowserTitle({ routePath: '/edmonton-long-distance-movers/', baselineTitle: identity.title });
  assert.equal(identity.title, 'Long-Distance Movers Edmonton AB | Cross-Canada Moving Services | Purely Canadian Movers');
  assert.equal(expected, 'Edmonton Long-Distance Movers | Cross-Canada Moving');
  assert.equal(expectedPageTitle('/edmonton-long-distance-movers/', identity.title), expected);
  assert.notEqual(identity.title, expected, 'the static title alone is not accepted as the rendered browser title');
  assert.equal(expectedBrowserTitle({ routePath: '/edmonton-to-toronto-movers/', baselineTitle: identity.title }), identity.title);
});

test('shared smoke validator rejects wrong candidate bindings and incomplete legacy plan inputs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pcm-production-smoke-'));
  try {
    const candidate = join(root, 'candidate'), evidencePath = join(root, 'production.json');
    await mkdir(candidate);
    const state = { versionId: '8ece0f98-ba72-46a7-8ee8-a4bc09a1c667', previewUrl: 'https://8ece0f98-newpurely.example.workers.dev' };
    const plan = { candidatePackage: candidate, candidateManifestSha256: 'a'.repeat(64), smokeRequirements: { maxAgeMinutes: 120 } };
    const doc = { schema: 'pcm-release-smoke/v1', phase: 'production', worker: 'newpurely', versionId: state.versionId, candidateManifestSha256: plan.candidateManifestSha256, origin: productionOrigin(), verifiedAtUtc: new Date().toISOString(), probes: [], checks: [] };
    await writeFile(evidencePath, JSON.stringify(doc));
    await assert.rejects(validateSmoke({ evidencePath, plan, state, phase: 'preview' }), /exact candidate and phase/);
    await assert.rejects(validateSmoke({ evidencePath, plan, state: { ...state, versionId: 'different' }, phase: 'production' }), /exact candidate and phase/);
    await assert.rejects(validateSmoke({ evidencePath, plan, state, phase: 'production' }));
    await writeFile(evidencePath, JSON.stringify({ ...doc, origin: 'https://wrong.example' }));
    await assert.rejects(validateSmoke({ evidencePath, plan, state, phase: 'production' }), /exact candidate and phase/);
    await writeFile(evidencePath, JSON.stringify({ ...doc, candidateManifestSha256: 'c'.repeat(64) }));
    await assert.rejects(validateSmoke({ evidencePath, plan, state, phase: 'production' }), /exact candidate and phase/);
    await writeFile(evidencePath, JSON.stringify({ ...doc, verifiedAtUtc: '2000-01-01T00:00:00.000Z' }));
    await assert.rejects(validateSmoke({ evidencePath, plan, state, phase: 'production' }), /path/i);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('HTTP evidence binds a direct 200 body to the exact preview URL and candidate hash', () => {
  const body = Buffer.from('<!doctype html><title>Candidate</title>');
  const result = checkHttpResponse({
    path: '/example/index.html', origin: 'https://8ece0f98-newpurely.example.workers.dev',
    responseUrl: 'https://8ece0f98-newpurely.example.workers.dev/example/index.html', status: 200,
    redirected: false, redirectedFrom: false, body, expectedSha256: sha(body),
  });
  assert.equal(result.bodySha256, sha(body));
  assert.deepEqual(Buffer.from(result.bodyBase64, 'base64'), body);
});

test('changed CSS verification binds exact bytes to the actual rendered stylesheet response', () => {
  const body = Buffer.from('/* UTF-8 entity */ .hero { content: "824–825px"; }', 'utf8');
  const base = {
    path: '/assets/conversion-boost.css', origin: 'https://candidate.example.workers.dev',
    responseUrl: 'https://candidate.example.workers.dev/assets/conversion-boost.css', status: 200,
    redirected: false, redirectedFrom: false, body, expectedSha256: sha(body),
  };
  const result = checkPreviewStylesheetResponse({ ...base, resourceType: 'stylesheet' });
  assert.equal(result.resourceType, 'stylesheet');
  assert.equal(result.captureMethod, 'rendered-stylesheet-response');
  assert.equal(result.bodySha256, sha(body));
  assert.deepEqual(Buffer.from(result.bodyBase64, 'base64'), body);
  assert.throws(() => checkPreviewStylesheetResponse({ ...base, resourceType: 'document' }), /actual stylesheet response/);
  assert.throws(() => checkPreviewStylesheetResponse({ ...base, resourceType: 'stylesheet', expectedSha256: '0'.repeat(64) }), /do not match the candidate/);
  const production = checkProductionStylesheetResponse({ ...base, origin: 'https://purelycanadianmovers.com', responseUrl: 'https://purelycanadianmovers.com/assets/conversion-boost.css', phase: 'production', resourceType: 'stylesheet' });
  assert.equal(production.resourceType, 'stylesheet');
  assert.equal(production.captureMethod, 'rendered-stylesheet-response');
  assert.equal(production.bodySha256, sha(body));
  assert.deepEqual(Buffer.from(production.bodyBase64, 'base64'), body);
  assert.throws(() => checkProductionStylesheetResponse({ ...base, phase: 'production', resourceType: 'document' }), /actual stylesheet response/);
  assert.throws(() => checkProductionStylesheetResponse({ ...base, origin: 'https://purelycanadianmovers.com', responseUrl: 'https://purelycanadianmovers.com/assets/conversion-boost.css', phase: 'production', resourceType: 'stylesheet', expectedSha256: '0'.repeat(64) }), /do not match the approved asset/);
});

test('rendered stylesheet response bytes are captured before a later navigation invalidates the response handle', async () => {
  const bytes = Buffer.from('body{color:#123456}', 'utf8');
  let navigatedAway = false;
  const capture = beginResponseBodyCapture({
    body: () => {
      assert.equal(navigatedAway, false, 'response body read must start during the response event');
      return Promise.resolve(bytes);
    },
  });
  navigatedAway = true;
  assert.deepEqual(await resolveCapturedResponseBody(capture, '/assets/example.css'), bytes);

  const failed = beginResponseBodyCapture({ body: async () => { throw new Error('response body expired'); } });
  await assert.rejects(resolveCapturedResponseBody(failed, '/assets/example.css'), /HTTP response body capture failed/);
});

test('production collector records raw and normalized hashes while preview remains byte exact', () => {
  const candidate = Buffer.from('<!doctype html><html><body><h1>Route</h1></body></html>');
  const close = candidate.indexOf(Buffer.from('</body>'));
  const live = Buffer.concat([candidate.subarray(0, close), CLOUDFLARE_INSIGHTS_BEACON, candidate.subarray(close)]);
  const args = { path: '/route/', origin: 'https://purelycanadianmovers.com', responseUrl: 'https://purelycanadianmovers.com/route/', status: 200, redirected: false, redirectedFrom: false, body: live, expectedSha256: sha(candidate) };
  const production = checkHttpResponse({ ...args, phase: 'production' });
  assert.equal(production.bodySha256, sha(live));
  assert.equal(production.rawResponseSha256, sha(live));
  assert.equal(production.comparisonBodySha256, sha(candidate));
  assert.equal(production.cloudflareInsightsBeaconApplied, true);
  assert.deepEqual(Buffer.from(production.bodyBase64, 'base64'), live);
  assert.throws(() => checkHttpResponse(args), /Preview response bytes do not match/);
});

test('HTTP evidence rejects login, redirect, missing body, wrong URL, and asset hash mismatch', () => {
  const body = Buffer.from('<!doctype html><title>Candidate</title>');
  const base = { path: '/example/index.html', origin: 'https://8ece0f98-newpurely.example.workers.dev', responseUrl: 'https://8ece0f98-newpurely.example.workers.dev/example/index.html', status: 200, redirected: false, redirectedFrom: false, body };
  assert.throws(() => checkHttpResponse({ ...base, responseUrl: 'https://account.cloudflareaccess.com/cdn-cgi/access/login/app' }), /Access login/);
  assert.throws(() => checkHttpResponse({ ...base, body: Buffer.from('<title>Sign in</title>') }), /Access login/);
  assert.throws(() => checkHttpResponse({ ...base, body: null }), /body is missing/);
  assert.throws(() => checkHttpResponse({ ...base, redirected: true }), /direct HTTP 200/);
  assert.throws(() => checkHttpResponse({ ...base, responseUrl: 'https://other.example/page' }), /direct HTTP 200/);
  assert.throws(() => checkHttpResponse({ ...base, expectedSha256: '0'.repeat(64) }), /do not match the candidate/);
  assert.throws(() => checkHttpResponse({ ...base, path: '/../secret' }), /path is invalid/);
});

test('console evidence redacts URL queries, bearer tokens, JWTs, sensitive headers, and terminal controls', () => {
  const safe = sanitizeConsoleMessage('failed https://example.test/path?token=abc&state=xyz Bearer abc eyJabcdefgh.abcdef.abcdef\nCookie: session-cookie-secret; pcm=second-secret\nset-cookie: auth-cookie-secret\nAUTHORIZATION: Bearer header-secret\nProxy-Authorization: proxy-secret\n{"cookie":"json-cookie-secret","Authorization":"json-auth-secret"}\u001B[22m done');
  assert.match(safe, /https:\/\/example\.test\/path/);
  assert.doesNotMatch(safe, /token=abc|state=xyz|Bearer abc|eyJabcdefgh|session-cookie-secret|second-secret|auth-cookie-secret|header-secret|proxy-secret|json-cookie-secret|json-auth-secret|\u001B|22m/);
  assert.match(safe, /Cookie: \[REDACTED\]/);
  assert.match(safe, /Authorization.*\[REDACTED\]/i);
});

test('evidence output must stay outside the candidate package', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pcm-preview-evidence-'));
  try {
    const candidate = join(root, 'candidate'); const evidence = join(root, 'evidence');
    await mkdir(candidate); await mkdir(evidence);
    ensureOutsideCandidate(evidence, candidate);
    assert.throws(() => ensureOutsideCandidate(join(candidate, 'evidence'), candidate), /outside the immutable candidate package/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('complete candidate inventory rejects missing, added, or modified package files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pcm-inventory-'));
  try {
    const file = join(root, 'site-copy', 'example', 'index.html');
    await mkdir(join(root, 'site-copy', 'example'), { recursive: true });
    const bytes = Buffer.from('x');
    await writeFile(file, bytes);
    const record = { path: 'site-copy/example/index.html', bytes: bytes.length, sha256: sha(bytes) };
    const manifest = { schema: 'pcm-release-candidate-manifest/v1', files: [record] };
    assert.deepEqual(await validateCandidateInventory(root, manifest), { filesVerified: 1 });
    await writeFile(join(root, 'unexpected.txt'), 'no');
    await assert.rejects(validateCandidateInventory(root, manifest), /unmanifested file/);
    await rm(join(root, 'unexpected.txt'));
    await writeFile(file, 'modified');
    await assert.rejects(validateCandidateInventory(root, manifest), /differs from its manifest/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('Cloudflare Access sign-in is distinguished from a candidate page', () => {
  assert.equal(isAccessLogin('https://8ece0f98-newpurely.example.workers.dev/example/'), false);
  assert.equal(isAccessLogin('https://foo.cloudflareaccess.com/cdn-cgi/access/login/example'), true);
  assert.equal(isAccessLoginLocation('/ordinary-route/', 'https://candidate.example'), false);
  assert.equal(isAccessLoginLocation('/cdn-cgi/access/login/', 'https://candidate.example'), true);
});

test('collector does not export browser storage or inspect authentication cookies', async () => {
  const source = await readFile(new URL('./collect-preview-evidence.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /storageState\s*\(|context\.cookies\s*\(|page\.context\(\)\.cookies\s*\(/);
});

test('CDP accepts only an explicit loopback HTTP endpoint', () => {
  assert.equal(validateCdpEndpoint('http://127.0.0.1:9222'), 'http://127.0.0.1:9222');
  for (const endpoint of ['https://127.0.0.1:9222', 'http://localhost:9222', 'http://192.168.1.4:9222', 'http://user:pass@127.0.0.1:9222', 'http://127.0.0.1:9222/json']) {
    assert.throws(() => validateCdpEndpoint(endpoint), /explicit http:\/\/127\.0\.0\.1/);
  }
});

test('CDP connects only to the validated endpoint', async () => {
  const seen = [];
  const chromium = { connectOverCDP: async endpoint => { seen.push(endpoint); return { attached: true }; } };
  assert.deepEqual(await connectToAuthorizedCdp(chromium, 'http://127.0.0.1:9333'), { attached: true });
  assert.deepEqual(seen, ['http://127.0.0.1:9333']);
  await assert.rejects(connectToAuthorizedCdp(chromium, 'http://192.168.1.4:9333'), /explicit http:\/\/127\.0\.0\.1/);
});

test('CDP selects only the exact preview tab and rejects ambiguity or missing context', () => {
  const expected = 'https://8ece0f98-newpurely.edwardkita.workers.dev/calgary-to-toronto-movers/';
  const page = url => ({ url: () => url });
  const context = pages => ({ pages: () => pages });
  assert.equal(selectCdpPreviewTarget({ contexts: () => [context([page(expected)])] }, expected).page.url(), expected);
  assert.throws(() => selectCdpPreviewTarget({ contexts: () => [] }, expected), /exactly one browser context/);
  assert.throws(() => selectCdpPreviewTarget({ contexts: () => [context([])] }, expected), /exactly one tab/);
  assert.throws(() => selectCdpPreviewTarget({ contexts: () => [context([page(expected), page(expected)])] }, expected), /exactly one tab/);
  assert.throws(() => selectCdpPreviewTarget({ contexts: () => [context([page('https://example.com/')])] }, expected), /exact selected preview route/);
});

test('production CDP selection requires the exact public route and reports actual versus expected URLs', () => {
  const expected = 'https://purelycanadianmovers.com/calgary-to-montreal-movers/';
  const page = url => ({ url: () => url });
  const browser = url => ({ contexts: () => [{ pages: () => [page(url)] }] });
  assert.equal(selectCdpTarget(browser(expected), expected, 'production').page.url(), expected);
  assert.throws(
    () => selectCdpTarget(browser('https://86d23937-newpurely.edwardkita.workers.dev/montreal-to-calgary-movers/'), expected, 'production'),
    error => error.message.includes(expected) && error.message.includes('https://86d23937-newpurely.edwardkita.workers.dev/montreal-to-calgary-movers/') && error.message.includes('production route'),
  );
  assert.throws(() => selectCdpTarget(browser(expected), expected, 'invalid'), /preview or production/);
});

test('browser URL diagnostics distinguish empty, missing, invalid, typed and valid page URLs', () => {
  assert.deepEqual(classifyBrowserUrl(''), { state: 'empty-string', type: 'string' });
  assert.deepEqual(classifyBrowserUrl(undefined), { state: 'missing', type: 'undefined' });
  assert.deepEqual(classifyBrowserUrl(null), { state: 'missing', type: 'null' });
  assert.deepEqual(classifyBrowserUrl(42), { state: 'invalid-type', type: 'number' });
  assert.deepEqual(classifyBrowserUrl('not a URL'), { state: 'invalid-url', type: 'string' });
  assert.deepEqual(classifyBrowserUrl('https://example.test/private?token=do-not-report'), {
    state: 'valid', type: 'string', origin: 'https://example.test', path: '/private',
  });
});

test('preview starting route is derived from the retained release-state URL', () => {
  const state = { versionId: '01234567-89ab-4cde-8f01-234567890abc', previewUrl: 'https://01234567-newpurely.edwardkita.workers.dev/' };
  assert.equal(retainedPreviewRouteUrl(state, '/ottawa-long-distance-movers/'), 'https://01234567-newpurely.edwardkita.workers.dev/ottawa-long-distance-movers/');
  assert.throws(() => retainedPreviewRouteUrl({ ...state, previewUrl: undefined }, '/ottawa-long-distance-movers/'), /preview URL/);
  assert.throws(() => retainedPreviewRouteUrl(state, '/../other/'), /route path/);
});

test('CDP startup waits for exact Playwright URL and runtime title; frame values are diagnostic only', async () => {
  const expectedUrl = 'https://01234567-newpurely.edwardkita.workers.dev/ottawa-long-distance-movers/';
  const expectedTitle = 'Long Distance Movers To & From Ottawa | Purely Canadian Movers';
  let poll = 0, tick = 0;
  const page = {
    url: () => (++poll >= 3 ? expectedUrl : ''),
    mainFrame: () => ({ url: () => expectedUrl }),
    evaluate: async fn => String(fn).includes('location.href') ? expectedUrl : expectedTitle,
    title: async () => poll >= 4 ? expectedTitle : '',
    goto() {}, on() {}, setViewportSize() {}, screenshot() {}, locator() {},
  };
  const browser = { contexts: () => [{ pages: () => [page] }] };
  const selected = await waitForCdpTarget(browser, expectedUrl, 'preview', {
    expectedTitle, timeoutMs: 500, intervalMs: 100, now: () => tick, sleep: async ms => { tick += ms; },
  });
  assert.equal(selected.page, page);
  assert.ok(poll >= 4);
  assert.equal(tick >= 100, true);
});

test('CDP startup timeout exposes empty Playwright URL and supporting metadata without accepting it', async () => {
  const expectedUrl = 'https://01234567-newpurely.edwardkita.workers.dev/ottawa-long-distance-movers/';
  let tick = 0;
  const page = {
    url: () => '',
    mainFrame: () => ({ url: () => expectedUrl }),
    evaluate: async fn => String(fn).includes('location.href') ? expectedUrl : 'Ottawa runtime title',
    title: async () => 'Ottawa runtime title',
    goto() {}, on() {}, setViewportSize() {}, screenshot() {}, locator() {},
  };
  const browser = { contexts: () => [{ pages: () => [page] }] };
  await assert.rejects(waitForCdpTarget(browser, expectedUrl, 'preview', {
    expectedTitle: 'Ottawa runtime title', timeoutMs: 200, intervalMs: 100,
    now: () => tick, sleep: async ms => { tick += ms; },
  }), error => error.message.includes('empty-string') && error.message.includes('mainFrameUrl') && error.message.includes('page.url() must match exactly'));
});

test('CDP startup reports the underlying Playwright URL exception distinctly', async () => {
  const expectedUrl = 'https://01234567-newpurely.edwardkita.workers.dev/ottawa-long-distance-movers/';
  let tick = 0;
  const page = {
    url: () => { throw new Error('frame not initialized'); },
    mainFrame: () => ({ url: () => '' }),
    evaluate: async () => '',
    title: async () => '',
    goto() {}, on() {}, setViewportSize() {}, screenshot() {}, locator() {},
  };
  const browser = { contexts: () => [{ pages: () => [page] }] };
  await assert.rejects(waitForCdpTarget(browser, expectedUrl, 'production', {
    timeoutMs: 100, intervalMs: 100, now: () => tick, sleep: async ms => { tick += ms; },
  }), error => error.message.includes('"state":"exception"') && error.message.includes('frame not initialized'));
});

test('CDP preview tab must support console event and viewport evidence', () => {
  const supported = { url() {}, goto() {}, on() {}, setViewportSize() {}, screenshot() {}, locator() {} };
  assert.equal(assertPreviewPageCapabilities(supported), undefined);
  assert.throws(() => assertPreviewPageCapabilities({ ...supported, on: undefined }), /required browser evidence \(on\)/);
  assert.throws(() => assertPreviewPageCapabilities({ ...supported, setViewportSize: undefined }), /required browser evidence \(setViewportSize\)/);
});

test('each browser route starts at the defined desktop viewport even after a mobile review', async () => {
  let viewport = { width: 390, height: 844 };
  const observed = [];
  const page = {
    setViewportSize: async value => { viewport = value; },
    goto: async url => { observed.push({ url, viewport: { ...viewport } }); return { status: () => 200, url: () => url, request: () => ({ redirectedFrom: () => null }) }; },
  };
  await loadBrowserRouteAtDesktop(page, '/surrey/', 'https://preview.example/surrey/');
  viewport = { width: 390, height: 844 };
  await loadBrowserRouteAtDesktop(page, '/toronto-long-distance-movers/', 'https://preview.example/toronto-long-distance-movers/');
  assert.deepEqual(observed.map(item => item.viewport), [{ width: 1440, height: 900 }, { width: 1440, height: 900 }]);
});

function navigationFixture({ hitTarget = true, navigate = true, scrollError = null, settledInViewport = true, stateInViewport = true } = {}) {
  let current = 'https://preview.example/toronto-long-distance-movers/';
  let clicks = 0;
  const page = {
    url: () => current,
    waitForFunction: async (_predicate, expected) => { if (navigate) current = expected; else throw new Error('page.waitForFunction: Timeout 15000ms exceeded.'); },
  };
  const link = {
    getAttribute: async name => name === 'href' ? '/' : null,
    isVisible: async () => true,
    isEnabled: async () => true,
    scrollIntoViewIfNeeded: async () => { if (scrollError) throw new Error(scrollError); },
    boundingBox: async () => ({ x: 12, y: 28, width: 64, height: 42 }),
    evaluate: async fn => {
      const source = String(fn);
      if (source.includes('setTimeout(inspect, 50)')) return settledInViewport;
      if (source.includes('window.scrollX')) return { scrollX: 0, scrollY: 0, viewport: { width: 1440, height: 900 }, rect: { x: 12, y: 28, width: 64, height: 42 }, inViewport: stateInViewport };
      return { receivesPointer: hitTarget, pointerEvents: 'auto', ariaDisabled: 'false', tagName: 'A', text: 'Home' };
    },
    click: async () => { clicks++; if (navigate) current = 'https://preview.example/'; },
  };
  return { page, link, clicks: () => clicks };
}

test('navigation verification requires a visible, enabled link that receives the pointer', async () => {
  const blocked = navigationFixture({ hitTarget: false });
  await assert.rejects(verifyNavigationActivation({ page: blocked.page, navigation: { link: blocked.link, href: 'https://preview.example/' }, routePath: '/toronto-long-distance-movers/' }), error => {
    assert.match(error.message, /not visible and interactive/);
    assert.match(error.message, /selectedLink/);
    assert.match(error.message, /expectedDestination/);
    assert.match(error.message, /actualBrowserUrl/);
    return true;
  });
  assert.equal(blocked.clicks(), 0);
});

test('navigation scroll failure is retained safely and never clicks the link', async () => {
  const fixture = navigationFixture({ scrollError: 'scroll failed\nCookie: hidden-cookie-secret\nAuthorization: hidden-auth-secret\u001B[22m' });
  await assert.rejects(verifyNavigationActivation({ page: fixture.page, navigation: { link: fixture.link, href: 'https://preview.example/' }, routePath: '/toronto-long-distance-movers/' }), error => {
    assert.match(error.message, /scroll failed/);
    assert.match(error.message, /"scroll":\{"attempted":true/);
    assert.doesNotMatch(error.message, /hidden-cookie-secret|hidden-auth-secret|\u001B|22m/);
    return true;
  });
  assert.equal(fixture.clicks(), 0);
});

test('navigation re-resolves the exact link once after a detached-element scroll error and records it', async () => {
  const fixture = navigationFixture();
  const staleLink = { ...fixture.link, scrollIntoViewIfNeeded: async () => { throw new Error('Element is not attached to the DOM while scrolling'); } };
  const result = await verifyNavigationActivation({
    page: fixture.page,
    navigation: { link: staleLink, href: 'https://preview.example/', resolveLink: async () => fixture.link },
    routePath: '/toronto-long-distance-movers/',
  });
  assert.equal(result.navigationSucceeded, true);
  assert.match(result.scrollRecovery.initialError, /Element is not attached to the DOM/);
  assert.equal(result.scrollRecovery.reselected, true);
  assert.equal(fixture.clicks(), 1);
});

test('navigation refuses a detached-element retry that resolves to a different href', async () => {
  const fixture = navigationFixture();
  const staleLink = { ...fixture.link, scrollIntoViewIfNeeded: async () => { throw new Error('Element is not attached to the DOM while scrolling'); } };
  const wrongLink = { ...fixture.link, getAttribute: async name => name === 'href' ? '/different/' : null };
  await assert.rejects(verifyNavigationActivation({
    page: fixture.page,
    navigation: { link: staleLink, href: 'https://preview.example/', resolveLink: async () => wrongLink },
    routePath: '/toronto-long-distance-movers/',
  }), error => {
    assert.match(error.message, /reselected link identity or visibility did not match/);
    assert.match(error.message, /Element is not attached to the DOM/);
    return true;
  });
  assert.equal(fixture.clicks(), 0);
});

test('navigation fails closed when scrolling completes and refreshed geometry stays outside the viewport', async () => {
  const fixture = navigationFixture({ settledInViewport: false, stateInViewport: false });
  await assert.rejects(verifyNavigationActivation({ page: fixture.page, navigation: { link: fixture.link, href: 'https://preview.example/' }, routePath: '/toronto-long-distance-movers/' }), /remained outside the viewport/);
  assert.equal(fixture.clicks(), 0);
});

test('navigation re-resolves the exact link when settling observation contradicts fresh in-viewport geometry', async () => {
  const fixture = navigationFixture({ settledInViewport: false, stateInViewport: true });
  const result = await verifyNavigationActivation({
    page: fixture.page,
    navigation: { link: fixture.link, href: 'https://preview.example/', resolveLink: async () => fixture.link },
    routePath: '/toronto-long-distance-movers/',
  });
  assert.equal(result.navigationSucceeded, true);
  assert.match(result.scrollRecovery.initialError, /refreshed link geometry was in the viewport/);
  assert.equal(result.scrollRecovery.reselected, true);
  assert.equal(fixture.clicks(), 1);
});

test('navigation does not require extra geometric stability after scrolling puts the link in view', async () => {
  const fixture = navigationFixture();
  const result = await verifyNavigationActivation({ page: fixture.page, navigation: { link: fixture.link, href: 'https://preview.example/' }, routePath: '/toronto-long-distance-movers/' });
  assert.equal(result.navigationSucceeded, true);
  assert.equal(fixture.clicks(), 1);
});

test('navigation timeout reports selected link, expected destination, and actual URL', async () => {
  const fixture = navigationFixture({ navigate: false });
  await assert.rejects(verifyNavigationActivation({ page: fixture.page, navigation: { link: fixture.link, href: 'https://preview.example/' }, routePath: '/toronto-long-distance-movers/' }), error => {
    assert.match(error.message, /Navigation activation failed/);
    assert.match(error.message, /"route":"\/toronto-long-distance-movers\/"/);
    assert.match(error.message, /"expectedDestination":\{"origin":"https:\/\/preview\.example","path":"\/"/);
    assert.match(error.message, /"actualBrowserUrl":\{"origin":"https:\/\/preview\.example","path":"\/toronto-long-distance-movers\/"/);
    return true;
  });
});

test('collector persists route checks before moving on and gates final smoke evidence on complete passing checkpoints', async () => {
  const source = await readFile(new URL('./collect-preview-evidence.mjs', import.meta.url), 'utf8');
  assert.match(source, /resumeOrRunPreviewCheck\(\{ store: checkpointStore, id, scope, run: producer \}\)/);
  assert.match(source, /checkpointed\(`browser:\$\{routePath\}:desktop-layout`, routePath, '1440x900'/);
  assert.match(source, /checkpointed\(`browser:\$\{routePath\}:mobile-layout`, routePath, '390x844'/);
  const require = source.indexOf('await checkpointStore.require(requiredCheckpointIds)');
  const browser = source.indexOf("join(outputDir, 'browser-artifact.json')");
  const smoke = source.indexOf('const requestedSmokePath = join(outputDir');
  assert.ok(require >= 0 && browser > require && smoke > browser, 'final browser and smoke artifacts follow the passing checkpoint gate');
  assert.match(source, /if \(testRows\.some\(test => test\.status !== 'PASS'/);
});

test('HTTP route expectation mismatches are collected across the full route list while fatal errors stop the pass', async () => {
  const seen = [];
  const failures = await collectHttpRouteExpectationFailures(['/a/', '/b/', '/c/', '/d/'], async path => {
    seen.push(path);
    return ['/b/', '/d/'].includes(path) ? { failure: { path, reason: 'status mismatch' } } : null;
  });
  assert.deepEqual(seen, ['/a/', '/b/', '/c/', '/d/']);
  assert.deepEqual(failures, [
    { path: '/b/', reason: 'status mismatch' },
    { path: '/d/', reason: 'status mismatch' },
  ]);
  const beforeFatal = [];
  await assert.rejects(collectHttpRouteExpectationFailures(['/a/', '/b/', '/c/'], async path => {
    beforeFatal.push(path);
    if (path === '/b/') throw new Error('fatal authentication/evidence failure');
    return null;
  }), /fatal authentication\/evidence failure/);
  assert.deepEqual(beforeFatal, ['/a/', '/b/']);
});

test('HTTP body capture fails closed when CDP response bytes are unavailable', async () => {
  assert.deepEqual(await responseBody({ body: async () => Buffer.from('bytes') }, '/route/'), Buffer.from('bytes'));
  await assert.rejects(responseBody({}, '/route/'), /body capture is unavailable/);
  await assert.rejects(responseBody({ body: async () => { throw new Error('opaque transport failure'); } }, '/route/'), /body capture failed/);
  await assert.rejects(responseBody({ body: async () => Buffer.alloc(0) }, '/route/'), /body is missing/);
});

test('screenshot capture retries one CDP capture protocol failure only', async () => {
  let calls = 0;
  const page = { screenshot: async () => { calls++; if (calls === 1) throw new Error('Protocol error (Page.captureScreenshot): transient'); return Buffer.from('png'); } };
  assert.deepEqual(await captureScreenshot(page, { fullPage: true }), Buffer.from('png'));
  assert.equal(calls, 2);
  calls = 0;
  const broken = { screenshot: async () => { calls++; throw new Error('Screenshot option rejected'); } };
  await assert.rejects(captureScreenshot(broken, {}), /Screenshot option rejected/);
  assert.equal(calls, 1);
});

test('screenshot capture retries font-wait timeout only after browser confirms fonts are loaded', async () => {
  let calls = 0;
  const readyPage = {
    screenshot: async () => { calls++; if (calls === 1) throw new Error('Timeout 30000ms exceeded. Call log: waiting for fonts to load'); return Buffer.from('png'); },
    evaluate: async () => 'loaded',
  };
  assert.deepEqual(await captureScreenshot(readyPage, {}), Buffer.from('png'));
  assert.equal(calls, 2);
  calls = 0;
  const pendingPage = { ...readyPage, evaluate: async () => 'loading' };
  await assert.rejects(captureScreenshot(pendingPage, {}), /waiting for fonts to load/);
  assert.equal(calls, 1);
});

test('CDP Access redirects are rejected and disconnect closes only the client connection', async () => {
  assert.equal(isAccessLogin('https://login.cloudflareaccess.com/cdn-cgi/access/login'), true);
  let disconnected = false;
  await disconnectCdp({ close: async () => { disconnected = true; } });
  assert.equal(disconnected, true);
  const source = await readFile(new URL('./collect-preview-evidence.mjs', import.meta.url), 'utf8');
  assert.match(source, /if \(cdpEndpoint\) await disconnectCdp\(browser\)/);
  assert.match(source, /Playwright defines close\(\) on a CDP-connected Browser as disconnecting the client/);
  assert.match(source, /connectToAuthorizedCdp\(chromium, cdpEndpoint\)/);
  assert.doesNotMatch(source, /storageState\s*\(|context\.cookies\s*\(/);
});

test('browser launch mode remains the default when no CDP endpoint is supplied', async () => {
  const source = await readFile(new URL('./collect-preview-evidence.mjs', import.meta.url), 'utf8');
  assert.match(source, /: await chromium\.launch\(\{ headless: false, executablePath \}\)/);
  assert.match(source, /--cdp-endpoint/);
});

test('collector assigns route-specific checks and retains risk-bound evidence validation', async () => {
  const source = await readFile(new URL('./collect-preview-evidence.mjs', import.meta.url), 'utf8');
  assert.match(source, /deriveSmokePolicy\(plan, workflow\.owners\)/);
  assert.match(source, /browserCheckAssignments\(run\.plan, browserPolicy, run\.workflow\.owners\)/);
  assert.match(source, /run\.routePolicy\.enabled \? run\.routePolicy\.httpRoutes : assignments\.routes/);
  assert.match(source, /collectHttpRouteExpectationFailures\(paths, async path =>/);
  assert.match(source, /maxRedirects: 0/);
  assert.match(source, /inspectRedirectObservation/);
  assert.match(source, /routeChecks\.includes\('estimate-form'\)/);
  assert.match(source, /routeChecks\.includes\('estimate-cta-navigation'\)/);
  assert.match(source, /findEstimateCta\(page,routeUrl,run\.origin\)/);
  assert.match(source, /if\(!selected\)fail\(`Visible actionable estimate CTA to \/contact\//);
  assert.match(source, /page\.waitForNavigation\(\{waitUntil:'domcontentloaded',timeout:20000\}\)/);
  assert.match(source, /page\.goto\(routeUrl,\{waitUntil:'domcontentloaded'\}\)/);
  assert.match(source, /blockedMutationRequests!==blockedMutationsBefore/);
  assert.match(source, /validateEstimateCtaNavigationEvidence\(routePath,observed,\{origin:run\.origin\}\)/);
  assert.match(source, /routeChecks\.includes\('chatbot-input'\)/);
  assert.match(source, /routeChecks\.includes\('changed-content'\)/);
  assert.match(source, /riskClassification: run\.smokePolicy\.classification/);
  assert.match(source, /policyOverride: run\.smokePolicy, sourceOwners: run\.workflow\.owners/);
  const httpPass = source.indexOf('const httpFailures = await collectHttpRouteExpectationFailures');
  const httpGate = source.indexOf('if (httpFailures.length)', httpPass);
  const browserChecks = source.indexOf('for (const routePath of routePaths)', httpGate);
  assert.ok(httpPass >= 0 && httpGate > httpPass && browserChecks > httpGate, 'every HTTP route is checked before browser verification begins');
  assert.match(source.slice(httpPass, httpGate), /fatal: false/);
  assert.match(source.slice(httpGate, browserChecks), /browser verification was not started/);
});

test('chatbot collector scrolls past estimate and waits for an interactive launcher before opening and testing input', async () => {
  const source = await readFile(new URL('./collect-preview-evidence.mjs', import.meta.url), 'utf8');
  const start = source.indexOf("if (routeChecks.includes('chatbot-input')) {");
  const end = source.indexOf("if (routeChecks.includes('desktop-layout')) {", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const interaction = source.slice(start, end);
  const scroll = interaction.indexOf('window.scrollTo');
  const visible = interaction.indexOf("chatButton.waitFor({ state: 'visible'");
  const interactive = interaction.indexOf('await page.waitForFunction');
  const open = interaction.indexOf('await chatButton.click()');
  const input = interaction.indexOf("await chatInput.fill('preview smoke test')");
  assert.ok(scroll >= 0 && visible > scroll && interactive > visible && open > interactive && input > open);
  assert.match(interaction, /button\.disabled/);
  assert.match(interaction, /style\.pointerEvents !== 'none'/);
  assert.match(interaction, /if \(!chatInput\) fail\(/);
  assert.match(interaction, /textInputAccepted: Boolean\(accepted\)/);
});

function estimateState(values, nativeValidity) {
  const validity=nativeValidity.map(item=>({name:item.name??'field',valid:item.valid,required:item.required??false,valueMissing:item.valueMissing??false,willValidate:item.willValidate??true}));
  return {
    controls: values.map(([name, value]) => ({ name, accessibleName: name, visible: true, value, checked: null, selectedIndex: null })),
    nativeValidity:validity,
  };
}

function validationObservation(state) { return { method:'HTMLFormElement.checkValidity', result:state.nativeValidity.filter(item=>item.willValidate).every(item=>item.valid), controls:structuredClone(state.nativeValidity) }; }

test('safe estimate observation accepts empty, partially completed, and already-valid forms without submit', () => {
  const cases = [
    { name: 'empty', before: estimateState([['home-size', ''], ['move-date', '']], [{ valid: false }, { valid: false }]) },
    { name: 'partial', before: estimateState([['home-size', '2-bedroom'], ['move-date', '']], [{ valid: true }, { valid: false }]) },
    { name: 'already valid', before: estimateState([['home-size', '2-bedroom'], ['move-date', '2026-10-20']], [{ valid: true }, { valid: true }]) },
  ];
  for (const item of cases) {
    const result = validateEstimateInteraction({
      before: item.before, after: structuredClone(item.before),
      interactions: [{ name: 'home-size-selection', performed: true, valueObserved: true, restored: true }],
      validationObservation:validationObservation(item.before), urlBefore: 'https://preview.example/route/', urlAfter: 'https://preview.example/route/',
    });
    assert.equal(result.status, 'PASS', item.name);
    assert.equal(result.valuesPreserved, true, item.name);
    assert.equal(result.submitActivated, false, item.name);
  }
});

test('candidate estimate GET handoff binds values, route direction, same-origin contact path and observed response',()=>{
  const args={origin:'https://candidate-newpurely.example.workers.dev',routePath:'/calgary-to-montreal-movers/',formAction:'/contact/',formMethod:'get',from:'Calgary, AB',to:'Montreal, QC',homeSize:'2 bedroom',requestMethod:'GET',requestUrl:'https://candidate-newpurely.example.workers.dev/contact/?from=Calgary%2C+AB&to=Montreal%2C+QC&homeSize=2+bedroom',responseUrl:'https://candidate-newpurely.example.workers.dev/contact/?from=Calgary%2C+AB&to=Montreal%2C+QC&homeSize=2+bedroom',responseStatus:200};
  assert.equal(validateEstimateHandoff(args).status,'PASS');
  assert.throws(()=>validateEstimateHandoff({...args,routePath:'/montreal-to-calgary-movers/'}),/route and expected contact request/);
  assert.throws(()=>validateEstimateHandoff({...args,requestMethod:'POST'}),/route and expected contact request/);
  assert.throws(()=>validateEstimateHandoff({...args,responseStatus:500}),/route and expected contact request/);
});

test('safe estimate interaction requires an observed selection and restores every field value', () => {
  const before = estimateState([['home-size', ''], ['move-date', '']], [{ valid: true }, { valid: true }]);
  assert.equal(validateEstimateInteraction({
    before, after: structuredClone(before),
    interactions: [
      { name: 'home-size-selection', performed: true, valueObserved: true, restored: true },
      { name: 'move-date-selection', performed: true, valueObserved: true, restored: true },
    ],
    validationObservation:validationObservation(before), urlBefore: 'https://preview.example/route/', urlAfter: 'https://preview.example/route/',
  }).safeInteractions.length, 2);
  const changed = structuredClone(before); changed.controls[0].value = '3-bedroom';
  assert.throws(() => validateEstimateInteraction({ before, after: changed, validationObservation:validationObservation(changed), interactions: [{ performed: true, valueObserved: true, restored: true }], urlBefore: 'a', urlAfter: 'a' }), /did not return to their original state/);
  assert.throws(() => validateEstimateInteraction({ before, after: structuredClone(before), validationObservation:validationObservation(before), interactions: [], urlBefore: 'a', urlAfter: 'a' }), /did not complete a reversible/);
  assert.throws(() => validateEstimateInteraction({ before, after: structuredClone(before), interactions: [{ performed: true, valueObserved: true, restored: true }], urlBefore: 'a', urlAfter: 'a' }), /validation method evidence/);
  assert.throws(() => validateEstimateInteraction({ before, after: structuredClone(before), validationObservation:{...validationObservation(before),result:!validationObservation(before).result}, interactions: [{ performed: true, valueObserved: true, restored: true }], urlBefore: 'a', urlAfter: 'a' }), /validation method evidence/);
});

test('unsafe estimate submission and mutating requests are rejected before a pass', () => {
  assert.equal(assertNoUnsafeEstimateActivity(), true);
  assert.throws(() => assertNoUnsafeEstimateActivity({ submitAttempts: 1 }), /observed a form submit event/);
  assert.throws(() => assertNoUnsafeEstimateActivity({ blockedMutationRequests: 1 }), /blocked mutating network request/);
  assert.equal(assertNoUnsafeEstimateActivity({ blockedMutationRequests: 1, blockedMutationRequestsBefore: 1 }), true);
  assert.throws(() => assertNoUnsafeEstimateActivity({ blockedMutationRequests: 2, blockedMutationRequestsBefore: 1 }), /blocked mutating network request/);
  assert.throws(() => assertNoUnsafeEstimateActivity({ blockedMutationRequests: 0, blockedMutationRequestsBefore: 1 }), /counters are invalid/);
  const state = estimateState([['home-size', '']], [{ valid: true }]);
  assert.throws(() => validateEstimateInteraction({ before: state, after: structuredClone(state), validationObservation:validationObservation(state), interactions: [{ performed: true, valueObserved: true, restored: true }], urlBefore: 'a', urlAfter: 'a', submitAttempts: 1 }), /observed a form submit event/);
});

test('blocked request diagnostics retain safe request context and redact query values', () => {
  const request = {
    method: () => 'POST',
    url: () => 'https://analytics.example/collect?token=secret&email=person%40example.com',
    resourceType: () => 'fetch',
  };
  const diagnostic = blockedRequestDiagnostic(request, {
    collectorAction: 'estimate-home-size-select',
    initiatorContext: 'https://purelycanadianmovers.com/edmonton-to-ottawa-movers/?customer=private',
    formSubmitEventObserved: false,
  });
  assert.deepEqual(diagnostic, {
    method: 'POST', origin: 'https://analytics.example', path: '/collect', resourceType: 'fetch',
    collectorAction: 'estimate-home-size-select',
    initiatorContext: { origin: 'https://purelycanadianmovers.com', path: '/edmonton-to-ottawa-movers/' },
    requestInitiator: { type: 'unavailable', scriptUrls: [], scriptUrlInputsWereClean: false },
    payloadEvidence: { bodyPresent: false, bodyBytes: null, jsonParsed: false, rootShapeRecognized: false, payloadShapeRecognized: false,
      pageContextMatches: false, candidatePageContextMatches: false, candidatePathMatchesAfterSlashNormalization: false, candidateAbsoluteUrlContextMatches: false,
      pageContextFieldsMatch: { websiteId: false, hostname: false, routePath: false, title: false },
      eventNameMatchesCollectorAction: false, dataObjectPresent: false, dataObjectEmpty: null,
      potentialCustomerDataOrUnknownValues: true },
    formSubmitEventObserved: false,
  });
  assert.doesNotMatch(JSON.stringify(diagnostic), /secret|person%40example|private|token=|email=|person@example/i);
  const pathWithPersonalData = blockedRequestDiagnostic({
    method: () => 'POST', url: () => 'https://api.example/contact/alex%40example.com/6045551234', resourceType: () => 'fetch',
  });
  assert.equal(pathWithPersonalData.path, '/contact/[REDACTED]/[REDACTED]');
  assert.doesNotMatch(JSON.stringify(pathWithPersonalData), /alex|example\.com|6045551234/i);
  assert.throws(() => assertNoUnsafeEstimateActivity({ blockedMutationRequests: 1 }), /blocked mutating network request/);
});

test('Manus blocked-request diagnostics retain sanitized initiator and payload shape only', () => {
  const expectedPage = { origin: 'https://candidate.example.workers.dev', hostname: 'candidate.example.workers.dev', routePath: '/calgary-to-halifax-movers/',
    websiteId: 'e7d03f00-687c-47ad-81e6-f4c3e54f6bce', titles: ['Calgary to Halifax Movers'] };
  const safeBody = JSON.stringify({ type: 'event', payload: { website: expectedPage.websiteId, hostname: expectedPage.hostname,
    url: expectedPage.routePath, title: expectedPage.titles[0], name: 'estimate-home-size-select' } });
  const profile = safeManusPayloadEvidence(safeBody, { expectedPage, collectorAction: 'estimate-home-size-select' });
  assert.equal(profile.jsonParsed, true);
  assert.equal(profile.rootShapeRecognized, true);
  assert.equal(profile.payloadShapeRecognized, true);
  assert.equal(profile.pageContextMatches, true);
  assert.equal(profile.eventNameMatchesCollectorAction, true);
  assert.equal(profile.potentialCustomerDataOrUnknownValues, false);
  const absoluteUrlBody = JSON.stringify({ type: 'event', payload: { website: expectedPage.websiteId, hostname: expectedPage.hostname,
    url: `${expectedPage.origin}${expectedPage.routePath}`, title: expectedPage.titles[0] } });
  const absoluteProfile = safeManusPayloadEvidence(absoluteUrlBody, { expectedPage });
  assert.equal(absoluteProfile.candidateAbsoluteUrlContextMatches, true);
  assert.equal(absoluteProfile.candidatePageContextMatches, true);
  assert.equal(absoluteProfile.potentialCustomerDataOrUnknownValues, false);
  const queryUrlBody = absoluteUrlBody.replace(expectedPage.routePath, `${expectedPage.routePath}?email=private@example.com`);
  assert.equal(safeManusPayloadEvidence(queryUrlBody, { expectedPage }).candidatePageContextMatches, false);
  const sensitiveOrAmbiguous = JSON.stringify({ type: 'event', payload: { website: expectedPage.websiteId, hostname: expectedPage.hostname,
    url: expectedPage.routePath, title: expectedPage.titles[0], name: 'estimate-home-size-select', data: { email: 'secret@example.com', value: 'customer-choice' } } });
  const unsafeProfile = safeManusPayloadEvidence(sensitiveOrAmbiguous, { expectedPage, collectorAction: 'estimate-home-size-select' });
  assert.equal(unsafeProfile.potentialCustomerDataOrUnknownValues, true);
  assert.doesNotMatch(JSON.stringify(unsafeProfile), /secret|customer-choice|email/i);
  const initiator = safeManusInitiatorEvidence({ type: 'script', stack: { callFrames: [
    { url: 'https://manus-analytics.com/umami?token=private', lineNumber: 90, columnNumber: 2 },
    { url: 'https://purelycanadianmovers.com/calgary-to-halifax-movers/?email=private@example.com', lineNumber: 4, columnNumber: 3 },
  ] } });
  assert.deepEqual(initiator, { type: 'script', scriptUrls: [
    { origin: 'https://manus-analytics.com', path: '/umami' },
    { origin: 'https://purelycanadianmovers.com', path: '/calgary-to-halifax-movers/' },
  ], scriptUrlInputsWereClean: false });
  const diagnostic = blockedRequestDiagnostic({ method: () => 'POST', url: () => 'https://manus-analytics.com/api/send', resourceType: () => 'fetch' }, {
    collectorAction: 'estimate-home-size-select', requestInitiator: { type: 'script', stack: { callFrames: [{ url: 'https://manus-analytics.com/umami?token=private' }] } },
    postData: sensitiveOrAmbiguous, expectedPage, formSubmitEventObserved: false,
  });
  assert.doesNotMatch(JSON.stringify(diagnostic), /secret|customer-choice|token=private|email=private|postData|columnNumber|lineNumber/i);
});

test('blocked-request failure evidence is hash-bound and never persists request bodies', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pcm-blocked-request-failure-'));
  try {
    const secretBody = JSON.stringify({ email: 'owner@example.com', phone: '6045551234' });
    const requestDiagnostic = blockedRequestDiagnostic({ method: () => 'POST', url: () => 'https://manus-analytics.com/api/send?email=private@example.com', resourceType: () => 'fetch' }, {
      collectorAction: 'estimate-cta-navigation', initiatorContext: 'https://candidate.example.workers.dev/contact/?token=private',
      postData: secretBody, requestInitiator: { type: 'script', stack: { callFrames: [{ url: 'https://manus-analytics.com/umami?token=private' }] } },
    });
    const evidence = await writeBlockedRequestFailureEvidence({ outputDir: root, run: {
      versionId: '4993fa73-bec5-4f34-8198-4c48304526ad', candidateManifestSha256: 'a'.repeat(64), releaseStateSha256: 'b'.repeat(64),
      plan: { productionVersion: '4b581ce6-b9f8-4ec1-8084-ab3de9d4e597', releasePlanSha256: 'c'.repeat(64) },
    }, routePath: '/great-canadian-vanlines-agent/', failureKind: 'estimate-cta-navigation', formSubmitEventObserved: false,
    blockedRequests: [requestDiagnostic], interaction: { navigationObserved: true, responseStatus: 200 } });
    const record = JSON.parse(await readFile(evidence.path, 'utf8'));
    assert.equal(record.candidateVersionId, '4993fa73-bec5-4f34-8198-4c48304526ad');
    assert.equal(record.candidateManifestSha256, 'a'.repeat(64));
    assert.equal(record.productionVersionId, '4b581ce6-b9f8-4ec1-8084-ab3de9d4e597');
    assert.equal(record.formSubmitEventObserved, false);
    assert.equal(record.blockedRequests[0].requestInitiator.scriptUrls[0].path, '/umami');
    assert.equal(record.blockedRequests[0].path, '/api/send');
    assert.doesNotMatch(JSON.stringify(record), /owner@example\.com|6045551234|private@example|token=private|secretBody|postData/i);
    assert.equal((await import('node:crypto')).createHash('sha256').update(await readFile(evidence.path)).digest('hex'), evidence.sha256);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('only the existing exact production and preview analytics POST classes are non-blocking', () => {
  const rum = classifyBlockedMutationRequest({
    phase: 'production', origin: 'https://purelycanadianmovers.com', method: 'POST',
    url: 'https://purelycanadianmovers.com/cdn-cgi/rum',
  });
  assert.deepEqual(rum, { classification: 'background-analytics', countsAsEstimateBlock: false });
  for (const url of ['https://analytics.google.com/g/collect?v=2', 'https://www.google.com/g/collect?v=2']) {
    assert.deepEqual(classifyBlockedMutationRequest({ phase: 'production', origin: 'https://purelycanadianmovers.com', method: 'POST', url }), { classification: 'background-analytics', countsAsEstimateBlock: false });
  }
  assert.deepEqual(classifyBlockedMutationRequest({ phase: 'production', origin: 'https://purelycanadianmovers.com', method: 'POST', url: 'https://bzr.openai.com/v1/sdk/events' }), { classification: 'background-analytics', countsAsEstimateBlock: false });
  for (const url of [
    'https://analytics.google.com/g/collect?v=2', 'https://www.google.com/g/collect?v=2',
    'https://bzr.openai.com/v1/sdk/events',
  ]) {
    assert.deepEqual(classifyBlockedMutationRequest({ phase: 'preview', origin: 'https://candidate.example.workers.dev', method: 'POST', url }), { classification: 'background-analytics', countsAsEstimateBlock: false });
  }
  assert.equal(assertNoUnsafeEstimateActivity({ submitAttempts: 0, blockedMutationRequests: 0 }), true);
  for (const request of [
    { phase: 'preview', origin: 'https://purelycanadianmovers.com', method: 'POST', url: 'https://purelycanadianmovers.com/cdn-cgi/rum' },
    { phase: 'production', origin: 'https://purelycanadianmovers.com', method: 'POST', url: 'https://evil.example/cdn-cgi/rum' },
    { phase: 'production', origin: 'https://purelycanadianmovers.com', method: 'POST', url: 'https://purelycanadianmovers.com/cdn-cgi/rum/extra' },
    { phase: 'production', origin: 'https://purelycanadianmovers.com', method: 'POST', url: 'https://purelycanadianmovers.com/cdn-cgi/rum-lookalike' },
    { phase: 'production', origin: 'https://purelycanadianmovers.com', method: 'POST', url: 'https://purelycanadianmovers.com/other?path=/cdn-cgi/rum' },
    { phase: 'production', origin: 'https://purelycanadianmovers.com', method: 'PATCH', url: 'https://purelycanadianmovers.com/cdn-cgi/rum' },
    { phase: 'preview', origin: 'https://candidate.example.workers.dev', method: 'POST', url: 'https://analytics.google.com/g/collect/extra' },
    { phase: 'preview', origin: 'https://candidate.example.workers.dev', method: 'POST', url: 'https://evil.example/g/collect' },
    { phase: 'preview', origin: 'https://candidate.example.workers.dev', method: 'PATCH', url: 'https://analytics.google.com/g/collect' },
    { phase: 'production', origin: 'https://purelycanadianmovers.com', method: 'POST', url: 'https://analytics.google.com/g/collect/extra' },
    { phase: 'production', origin: 'https://purelycanadianmovers.com', method: 'POST', url: 'https://evil.example/g/collect' },
    { phase: 'production', origin: 'https://purelycanadianmovers.com', method: 'POST', url: 'https://bzr.openai.com/v1/sdk/events-extra' },
    { phase: 'production', origin: 'https://purelycanadianmovers.com', method: 'POST', url: 'https://bzr.openai.com/v1/sdk/other' },
    { phase: 'production', origin: 'https://purelycanadianmovers.com', method: 'PUT', url: 'https://bzr.openai.com/v1/sdk/events' },
    { phase: 'preview', origin: 'https://candidate.example.workers.dev', method: 'POST', url: 'https://manus-analytics.com/api/send/extra' },
    { phase: 'preview', origin: 'https://candidate.example.workers.dev', method: 'POST', url: 'https://manus-analytics.com/api/send' },
    { phase: 'preview', origin: 'https://candidate.example.workers.dev', method: 'POST', url: 'https://bzr.openai.com/v1/sdk/events-extra' },
    { phase: 'preview', origin: 'https://candidate.example.workers.dev', method: 'GET', url: 'https://manus-analytics.com/api/send' },
  ]) assert.deepEqual(classifyBlockedMutationRequest(request), { classification: 'prohibited-mutating-request', countsAsEstimateBlock: true });
  assert.throws(() => assertNoUnsafeEstimateActivity({ submitAttempts: 1, blockedMutationRequests: 0 }), /form submit event/);
});

test('Manus is non-failing only for an exact candidate-bound pageview payload in both phases', () => {
  const websiteId = 'e7d03f00-687c-47ad-81e6-f4c3e54f6bce';
  const routePath = '/calgary-to-halifax-movers/';
  const html = `<html><head><title>Calgary to Halifax Movers</title><script defer src="https://manus-analytics.com/umami" data-website-id="${websiteId}"></script></head><body></body></html>`;
  const origin = 'https://purelycanadianmovers.com';
  const expectedPage = expectedManusPageviewContext(html, { origin, routePath, runtimeTitle: 'Long Distance Movers To & From Calgary | Purely Canadian Movers' });
  assert.deepEqual(expectedPage, {
    origin, hostname: 'purelycanadianmovers.com', routePath, websiteId,
    titles: ['Calgary to Halifax Movers', 'Long Distance Movers To & From Calgary | Purely Canadian Movers'],
  });
  const pageview = {
    type: 'event',
    payload: { website: websiteId, hostname: 'purelycanadianmovers.com', url: routePath, title: 'Calgary to Halifax Movers', language: 'en-CA', screen: '1440x900', referrer: '' },
  };
  const makeRequest = overrides => ({
    origin, method: 'POST', url: 'https://manus-analytics.com/api/send', resourceType: 'fetch',
    initiatorContext: `${origin}${routePath}`, postData: JSON.stringify(pageview), expectedPage, ...overrides,
  });
  for (const phase of ['preview', 'production']) {
    const phaseOrigin = phase === 'production' ? origin : 'https://4b581ce6-newpurely.edwardkita.workers.dev';
    const phaseExpectedPage = expectedManusPageviewContext(html, { origin: phaseOrigin, routePath, runtimeTitle: 'Long Distance Movers To & From Calgary | Purely Canadian Movers' });
    const phasePayload = { ...pageview.payload, hostname: new URL(phaseOrigin).hostname };
    const request = makeRequest({ phase, origin: phaseOrigin, initiatorContext: `${phaseOrigin}${routePath}`, expectedPage: phaseExpectedPage, postData: JSON.stringify({ type: 'event', payload: phasePayload }) });
    assert.equal(isStrictManusPageview(request), true);
    assert.deepEqual(classifyBlockedMutationRequest(request), { classification: 'background-analytics', countsAsEstimateBlock: false });
    assert.equal(assertNoUnsafeEstimateActivity({ submitAttempts: 0, blockedMutationRequests: 0 }), true);
  }
  assert.throws(() => assertNoUnsafeEstimateActivity({ submitAttempts: 1, blockedMutationRequests: 0 }), /form submit event/);
  const customOrAmbiguous = [
    { method: 'GET' },
    { url: 'https://manus-analytics.com/api/send?email=owner@example.com' },
    { url: 'https://manus-analytics.com/api/other' },
    { resourceType: 'xhr' },
    { initiatorContext: null },
    { initiatorContext: 'https://other.example/calgary-to-halifax-movers/' },
    { initiatorContext: `${origin}${routePath}?email=owner@example.com` },
    { postData: undefined },
    { postData: '{invalid json' },
    { postData: 'x'.repeat(4097) },
    { postData: `{"type":"event","type":"event","payload":${JSON.stringify(pageview.payload)}}` },
    { postData: JSON.stringify({ ...pageview, extra: true }) },
    { postData: JSON.stringify({ ...pageview, type: 'identify' }) },
    { postData: JSON.stringify({ type: 'event', payload: { ...pageview.payload, name: 'estimate-move-date-fill' } }) },
    { postData: JSON.stringify({ type: 'event', payload: { ...pageview.payload, data: { email: 'owner@example.com' } } }) },
    { postData: JSON.stringify({ type: 'event', payload: { ...pageview.payload, id: 'visitor-id' } }) },
    { postData: JSON.stringify({ type: 'event', payload: { ...pageview.payload, website: 'other-site-id' } }) },
    { postData: JSON.stringify({ type: 'event', payload: { ...pageview.payload, hostname: 'other.example' } }) },
    { postData: JSON.stringify({ type: 'event', payload: { ...pageview.payload, title: 'owner@example.com' } }) },
    { postData: JSON.stringify({ type: 'event', payload: { ...pageview.payload, url: `${routePath}?email=owner@example.com` } }) },
    { postData: JSON.stringify({ type: 'event', payload: { ...pageview.payload, referrer: 'https://search.example/?q=private' } }) },
    { postData: JSON.stringify({ type: 'event', payload: { ...pageview.payload, referrer: 'https://purelycanadianmovers.com/contact/6045551234' } }) },
    { expectedPage: null },
  ];
  for (const overrides of customOrAmbiguous) {
    const request = makeRequest({ phase: 'production', ...overrides });
    assert.deepEqual(classifyBlockedMutationRequest(request), { classification: 'prohibited-mutating-request', countsAsEstimateBlock: true });
  }
  assert.equal(expectedManusPageviewContext(html.replace(`data-website-id="${websiteId}"`, ''), { origin, routePath }), null);
  assert.equal(expectedManusPageviewContext(html.replace('</head>', `<script src="https://manus-analytics.com/umami" data-website-id="${websiteId}"></script></head>`), { origin, routePath }), null);
  const diagnostic = blockedRequestDiagnostic({ method: () => 'POST', url: () => 'https://manus-analytics.com/api/send', resourceType: () => 'fetch', postData: () => JSON.stringify({ email: 'owner@example.com' }) });
  assert.doesNotMatch(JSON.stringify(diagnostic), /owner@example\.com|postData|email/i);
});

test('Contact CTA Manus pageview exception is strict in preview and production and remains blocked', async () => {
  const origins = [
    ['preview', 'https://4993fa73-newpurely.edwardkita.workers.dev'],
    ['production', 'https://purelycanadianmovers.com'],
  ];
  for (const [phase, origin] of origins) {
    const contact = { origin, hostname: new URL(origin).hostname, routePath: '/contact/',
      websiteId: 'e7d03f00-687c-47ad-81e6-f4c3e54f6bce', titles: ['Free Moving Estimate | Metro Vancouver Movers'] };
    const route = { origin, hostname: contact.hostname, routePath: '/great-canadian-vanlines-agent/', websiteId: contact.websiteId,
      titles: ['Great Canadian Van Lines Agent | Purely Canadian Movers'] };
    const initiator = safeManusInitiatorEvidence({ type: 'script', stack: { callFrames: [
      { url: `${origin}/assets/conversion-boost.js` }, { url: 'https://manus-analytics.com/umami' },
    ] } });
    const body = { type: 'event', payload: { website: contact.websiteId, hostname: contact.hostname,
      url: `${origin}/contact/`, title: contact.titles[0], language: 'en-CA', screen: '1440x900', referrer: '' } };
    const request = { phase, origin, method: 'POST', url: 'https://manus-analytics.com/api/send', resourceType: 'fetch',
      initiatorContext: `${origin}/contact/`, requestInitiator: initiator, postData: JSON.stringify(body), expectedPage: contact,
      candidatePages: [contact, route], collectorAction: 'estimate-cta-navigation' };
    assert.equal(isStrictManusContactCtaPageview(request), true);
    assert.deepEqual(classifyBlockedMutationRequest(request), { classification: 'background-analytics', countsAsEstimateBlock: false });

    let aborted = false;
    await abortCollectorBlockedRequest({ request: () => ({ method: () => request.method, url: () => request.url,
      resourceType: () => request.resourceType, frame: () => ({ url: () => request.initiatorContext }), postData: () => request.postData }),
      abort: async () => { aborted = true; } });
    assert.equal(aborted, true, 'classified analytics must still be blocked from reaching its external endpoint');

    const invalidRequests = [
      { method: 'GET' },
      { url: 'https://manus-analytics.com/api/send?email=private@example.com' },
      { url: 'https://manus-analytics.com/api/other' },
      { origin: 'https://evil.example' },
      { resourceType: 'xhr' },
      { collectorAction: 'estimate-home-size-select' },
      { initiatorContext: `${origin}/contact/?email=private@example.com` },
      { initiatorContext: `${origin}/great-canadian-vanlines-agent/` },
      { requestInitiator: { type: 'script', scriptUrls: [], scriptUrlInputsWereClean: true } },
      { requestInitiator: { ...initiator, scriptUrlInputsWereClean: false } },
      { requestInitiator: { ...initiator, scriptUrls: [{ origin: 'https://manus-analytics.com', path: '/other.js' }] } },
      { postData: JSON.stringify({ ...body, payload: { ...body.payload, data: { email: 'private@example.com' } } }) },
      { postData: JSON.stringify({ ...body, payload: { ...body.payload, name: 'estimate-submitted' } }) },
      { postData: JSON.stringify({ ...body, payload: { ...body.payload, url: `${origin}/contact/?email=private@example.com` } }) },
      { postData: JSON.stringify({ ...body, payload: { ...body.payload, title: 'Different page' } }) },
      { postData: JSON.stringify({ ...body, extra: true }) },
    ];
    for (const changed of invalidRequests) {
      assert.equal(isStrictManusContactCtaPageview({ ...request, ...changed }), false);
      assert.deepEqual(classifyBlockedMutationRequest({ ...request, ...changed }), { classification: 'prohibited-mutating-request', countsAsEstimateBlock: true });
    }
    const submission = { ...request, postData: JSON.stringify({ ...body, payload: { ...body.payload, data: { email: 'customer@example.test' } } }) };
    assert.deepEqual(classifyBlockedMutationRequest(submission), { classification: 'prohibited-mutating-request', countsAsEstimateBlock: true });
    const unknownPost = { ...request, url: 'https://example.test/api/submit' };
    assert.deepEqual(classifyBlockedMutationRequest(unknownPost), { classification: 'prohibited-mutating-request', countsAsEstimateBlock: true });
  }
  assert.throws(() => assertNoUnsafeEstimateActivity({ submitAttempts: 1, blockedMutationRequests: 0 }), /form submit event/);
});

test('absolute-URL Manus pageviews are non-failing only for validated preview analytics context and remain blocked', () => {
  const origin = 'https://4993fa73-newpurely.edwardkita.workers.dev';
  const page = { origin, hostname: new URL(origin).hostname, routePath: '/montreal-to-toronto-movers/',
    websiteId: 'e7d03f00-687c-47ad-81e6-f4c3e54f6bce', titles: ['Montreal to Toronto Movers'] };
  const contact = { ...page, routePath: '/contact/', titles: ['Free Moving Estimate | Metro Vancouver Movers'] };
  const initiator = safeManusInitiatorEvidence({ type: 'script', stack: { callFrames: [
    { url: `${origin}/assets/conversion-boost.js` }, { url: 'https://manus-analytics.com/umami' },
  ] } });
  const payload = { website: page.websiteId, hostname: page.hostname, url: `${origin}${page.routePath}`,
    title: page.titles[0], language: 'en-CA', screen: '390x844', referrer: '' };
  const request = { phase: 'preview', origin, method: 'POST', url: 'https://manus-analytics.com/api/send', resourceType: 'fetch',
    initiatorContext: `${origin}${page.routePath}`, requestInitiator: initiator, postData: JSON.stringify({ type: 'event', payload }),
    expectedPage: page, candidatePages: [page, contact], collectorAction: 'estimate-form-interaction' };
  assert.equal(isStrictManusPreviewAbsolutePageview(request), true);
  assert.deepEqual(classifyBlockedMutationRequest(request), { classification: 'background-analytics', countsAsEstimateBlock: false });
  let aborted = false;
  const route = { request: () => ({ method: () => request.method, url: () => request.url, resourceType: () => request.resourceType,
    frame: () => ({ url: () => request.initiatorContext }), postData: () => request.postData }), abort: async () => { aborted = true; } };
  return abortCollectorBlockedRequest(route).then(() => assert.equal(aborted, true));
});

test('absolute-URL Manus preview pageview rejects mutations, ambiguous origin, and unbound context', () => {
  const origin = 'https://4993fa73-newpurely.edwardkita.workers.dev';
  const page = { origin, hostname: new URL(origin).hostname, routePath: '/montreal-to-toronto-movers/',
    websiteId: 'e7d03f00-687c-47ad-81e6-f4c3e54f6bce', titles: ['Montreal to Toronto Movers'] };
  const initiator = safeManusInitiatorEvidence({ type: 'script', stack: { callFrames: [{ url: 'https://manus-analytics.com/umami' }] } });
  const body = { type: 'event', payload: { website: page.websiteId, hostname: page.hostname, url: `${origin}${page.routePath}`, title: page.titles[0] } };
  const request = { phase: 'preview', origin, method: 'POST', url: 'https://manus-analytics.com/api/send', resourceType: 'fetch',
    initiatorContext: `${origin}${page.routePath}`, requestInitiator: initiator, postData: JSON.stringify(body), expectedPage: page, candidatePages: [page] };
  const invalid = [
    { phase: 'production' }, { method: 'PUT' }, { url: 'https://evil.example/api/send' }, { collectorAction: 'estimate-move-date-fill' },
    { url: 'https://manus-analytics.com/api/send?secret=redacted' }, { resourceType: 'xhr' },
    { requestInitiator: { ...initiator, scriptUrls: [] } },
    { requestInitiator: { ...initiator, scriptUrlInputsWereClean: false } },
    { initiatorContext: `${origin}${page.routePath}?email=private@example.com` },
    { postData: JSON.stringify({ type: 'event', payload: { ...body.payload, name: 'estimate-submitted' } }) },
    { postData: JSON.stringify({ type: 'event', payload: { ...body.payload, data: { email: 'private@example.com' } } }) },
    { postData: JSON.stringify({ type: 'event', payload: { ...body.payload, unknown: true } }) },
    { postData: JSON.stringify({ type: 'event', payload: { ...body.payload, url: `${origin}${page.routePath}?email=private@example.com` } }) },
    { postData: JSON.stringify({ type: 'event', payload: { ...body.payload, title: 'Other candidate page' } }) },
  ];
  for (const changed of invalid) {
    const candidate = { ...request, ...changed };
    assert.equal(isStrictManusPreviewAbsolutePageview(candidate), false);
    assert.deepEqual(classifyBlockedMutationRequest(candidate), { classification: 'prohibited-mutating-request', countsAsEstimateBlock: true });
  }
});

test('only a network console error tied to an aborted exact background analytics request is attributed as expected', () => {
  const context = { phase: 'production', origin: 'https://purelycanadianmovers.com', abortedNetworkRequestIds: new Set(['rum-1']) };
  const entry = { source: 'network', level: 'error', text: 'Failed to load resource: net::ERR_FAILED', url: 'https://purelycanadianmovers.com/cdn-cgi/rum', networkRequestId: 'rum-1' };
  assert.equal(isAttributedAbortedBackgroundAnalyticsNetworkError(entry, context), true);
  for (const changed of [
    { ...entry, networkRequestId: 'unknown' },
    { ...entry, source: 'javascript' },
    { ...entry, level: 'warning' },
    { ...entry, text: 'Unrelated page error' },
    { ...entry, url: 'https://purelycanadianmovers.com/cdn-cgi/rum-lookalike' },
    { ...entry, url: 'https://other.example/cdn-cgi/rum' },
  ]) assert.equal(isAttributedAbortedBackgroundAnalyticsNetworkError(changed, context), false);
  const googleContext = { phase: 'preview', origin: 'https://candidate.example.workers.dev', abortedNetworkRequestIds: new Set(['ga-1']) };
  const googleEntry = { source: 'network', level: 'error', text: 'Failed to load resource: net::ERR_FAILED', url: 'https://analytics.google.com/g/collect?v=2', networkRequestId: 'ga-1' };
  assert.equal(isAttributedAbortedBackgroundAnalyticsNetworkError(googleEntry, googleContext), true);
  assert.equal(isAttributedAbortedBackgroundAnalyticsNetworkError({ ...googleEntry, networkRequestId: 'unknown' }, googleContext), false);
  assert.equal(isAttributedAbortedBackgroundAnalyticsNetworkError({ ...googleEntry, url: 'https://analytics.google.com/g/collect/extra' }, googleContext), false);
  const productionGoogleContext = { ...googleContext, phase: 'production', origin: 'https://purelycanadianmovers.com' };
  assert.equal(isAttributedAbortedBackgroundAnalyticsNetworkError(googleEntry, productionGoogleContext), true);
  assert.equal(isAttributedAbortedBackgroundAnalyticsNetworkError({ ...googleEntry, url: 'https://analytics.google.com/g/collect/extra' }, productionGoogleContext), false);
  const productionOpenAiEntry = { ...googleEntry, url: 'https://bzr.openai.com/v1/sdk/events', networkRequestId: 'oai-production-1' };
  const productionOpenAiContext = { ...productionGoogleContext, abortedNetworkRequestIds: new Set(['oai-production-1']) };
  assert.equal(isAttributedAbortedBackgroundAnalyticsNetworkError(productionOpenAiEntry, productionOpenAiContext), true);
  assert.equal(isAttributedAbortedBackgroundAnalyticsNetworkError({ ...productionOpenAiEntry, networkRequestId: 'unknown' }, productionOpenAiContext), false);
  assert.equal(isAttributedAbortedBackgroundAnalyticsNetworkError({ ...productionOpenAiEntry, url: 'https://bzr.openai.com/v1/sdk/events-extra' }, productionOpenAiContext), false);
  assert.equal(isAttributedAbortedBackgroundAnalyticsNetworkError({ ...productionOpenAiEntry, url: 'https://bzr.openai.com/v1/sdk/events', text: 'Failed to load resource: net::ERR_ABORTED' }, productionOpenAiContext), false);
  for (const [url, requestId] of [
    ['https://manus-analytics.com/api/send', 'umami-1'],
    ['https://bzr.openai.com/v1/sdk/events', 'oai-1'],
  ]) {
    assert.equal(isAttributedAbortedBackgroundAnalyticsNetworkError({ ...googleEntry, url, networkRequestId: requestId }, { ...googleContext, abortedNetworkRequestIds: new Set([requestId]) }), true);
  }
  const productionManus = { ...googleEntry, url: 'https://manus-analytics.com/api/send', networkRequestId: 'umami-production-1' };
  assert.equal(isAttributedAbortedBackgroundAnalyticsNetworkError(productionManus, { ...productionGoogleContext, abortedNetworkRequestIds: new Set(['umami-production-1']) }), true);
  assert.equal(isAttributedAbortedBackgroundAnalyticsNetworkError({ ...productionManus, url: 'https://manus-analytics.com/api/send?email=private' }, { ...productionGoogleContext, abortedNetworkRequestIds: new Set(['umami-production-1']) }), false);
});

test('estimate safety ignores earlier blocked page requests but rejects requests blocked during the interaction', () => {
  const before = estimateState([['home-size', '']], [{ valid: true }]);
  const safeArgs = {
    before, after: structuredClone(before),
    validationObservation:validationObservation(before),
    interactions: [{ name: 'home-size-selection', performed: true, valueObserved: true, restored: true }],
    urlBefore: 'https://preview.example/', urlAfter: 'https://preview.example/',
    blockedMutationRequests: 4, blockedMutationRequestsBefore: 4,
  };
  assert.equal(validateEstimateInteraction(safeArgs).status, 'PASS');
  assert.throws(() => validateEstimateInteraction({ ...safeArgs, blockedMutationRequests: 5 }), /blocked mutating network request/);
});

test('estimate collector permits only its explicitly gated same-origin GET and blocks mutating methods', async () => {
  const source = await readFile(new URL('./collect-preview-evidence.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /formButton\.click\(/);
  assert.match(source, /event\.stopImmediatePropagation\(\)/);
  assert.match(source, /__pcmAllowPreviewGetSubmit === true/);
  assert.match(source, /element\.requestSubmit\(\)/);
  assert.match(source, /validateEstimateHandoff\(/);
  assert.match(source, /blockedMutationRequests\+\+/);
  assert.match(source, /export function abortCollectorBlockedRequest\(route\)\s*\{\s*return route\.abort\('aborted'\);/);
  assert.equal((source.match(/abortCollectorBlockedRequest\(route\)/g) ?? []).length, 3, 'both deliberate block paths use CDP Abort behavior');
  assert.doesNotMatch(source, /route\.abort\(\)/, 'no deliberate block falls back to generic Failed');
  assert.match(source, /backgroundAnalyticsRequests\.push\(diagnostic\)/);
  assert.match(source, /diagnosticSession\.on\('Log\.entryAdded'/);
  assert.match(source, /isAttributedAbortedBackgroundAnalyticsNetworkError\(/);
  assert.match(source, /await select\.selectOption\(target\.value\)/);
  assert.match(source, /await dateInput\.fill\(targetValue\)/);
  assert.match(source, /try \{ postData = request\.postData\(\); \} catch/);
  assert.match(source, /expectedPage: diagnosticExpectedPage/);
});

test('deliberately blocked analytics and prohibited mutations retain evidence and use explicit aborts', async () => {
  const source = await readFile(new URL('./collect-preview-evidence.mjs', import.meta.url), 'utf8');
  const analyticsBranch = source.slice(source.indexOf('if (!classification.countsAsEstimateBlock)'), source.indexOf('blockedMutationRequests++'));
  const mutationBranch = source.slice(source.indexOf('blockedMutationRequests++'), source.indexOf('const blockFormSubmit'));
  assert.match(analyticsBranch, /diagnostic\.networkRequestId\s*=\s*requestId/);
  assert.match(analyticsBranch, /abortedRumNetworkRequestIds\.add\(requestId\)/);
  assert.match(analyticsBranch, /backgroundAnalyticsRequests\.push\(diagnostic\)/);
  assert.match(analyticsBranch, /return abortCollectorBlockedRequest\(route\)/);
  assert.match(mutationBranch, /blockedRequestDiagnostics\.push\(diagnostic\)/);
  assert.match(mutationBranch, /return abortCollectorBlockedRequest\(route\)/);
  assert.match(source, /if \(\['GET', 'HEAD'\]\.includes\(request\.method\(\)\)\) return route\.continue\(\)/);
  assert.match(source, /classifyBlockedMutationRequest\(\{ phase, origin: run\.origin, method: request\.method\(\), url: request\.url\(\),[\s\S]*?postData, expectedPage: diagnosticExpectedPage,[\s\S]*?candidatePages: candidateManusPages, collectorAction/);
  assert.match(source, /if \(isManusSend\) \{[\s\S]*?pendingManusNetworkRequestIds/);
  assert.match(source, /if \(isManusSend\) \{[\s\S]*?rejectedManusAwaitingNetworkId/);
});

test('collector abort sends no prohibited POST and Chromium reports ERR_ABORTED', async (t) => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><title>Local abort test</title>');
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise(done => server.close(done)));
  let receivedPost = false;
  server.on('request', request => { if (request.method === 'POST') receivedPost = true; });
  const playwrightPath = process.env.PLAYWRIGHT_PATH ?? 'C:/Users/HP/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
  const { chromium } = await import(pathToFileURL(playwrightPath).href);
  const browser = await chromium.launch({ executablePath: process.env.PCM_BROWSER_EXECUTABLE ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const origin = `http://127.0.0.1:${server.address().port}`;
  await page.route('**/analytics-block-test', abortCollectorBlockedRequest);
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const failed = page.waitForEvent('requestfailed');
  await page.evaluate(() => fetch('/analytics-block-test', { method: 'POST', body: 'must-not-reach-server' }).catch(() => undefined));
  const request = await failed;
  assert.equal(request.method(), 'POST');
  assert.equal(request.url(), `${origin}/analytics-block-test`);
  assert.match(request.failure()?.errorText ?? '', /ERR_ABORTED/);
  assert.equal(receivedPost, false, 'blocked POST never reaches the local endpoint');
});

test('isolated production navigation installs request and form guards before first route load', async () => {
  const source = await readFile(new URL('./collect-preview-evidence.mjs', import.meta.url), 'utf8');
  const productionBranch = source.indexOf("if (!cdpEndpoint && phase === 'production')");
  const productionNavigation = source.indexOf('await page.goto(firstRouteUrl, { waitUntil: \'domcontentloaded\' });', productionBranch);
  assert.notEqual(productionBranch, -1);
  assert.notEqual(productionNavigation, -1);
  assert.ok(source.indexOf("await context.route('**/*'") < productionNavigation, 'network request guard must precede production navigation');
  assert.ok(source.indexOf('await page.addInitScript(blockFormSubmit)') < productionNavigation, 'form submit guard must precede production navigation');
  assert.ok(source.indexOf('if (phase === \'preview\')') < source.indexOf("await page.goto(firstRouteUrl, { waitUntil: 'domcontentloaded' });"), 'preview authentication navigation remains supported');
});
