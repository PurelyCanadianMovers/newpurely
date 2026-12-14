import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { addedWorkerRedirects, inferChangeFeatures, validWorkerRedirectLocation } from './smoke-evidence.mjs';
import { verifyWorkerRedirectObservation } from './collect-preview-evidence.mjs';

test('Worker diff is limited to new literal root-relative redirects', () => {
  const before = Buffer.from('const before = 1;\nvar REDIRECTS = new Map([\n  ["/old/", "/primary/"],\n]);\nconst after = 2;\n');
  const after = Buffer.from('const before = 1;\nvar REDIRECTS = new Map([\n  ["/new", "/primary/"],\n  ["/old/", "/primary/"],\n]);\nconst after = 2;\n');
  assert.deepEqual(addedWorkerRedirects(before, after), [{ sourcePath: '/new', destinationPath: '/primary/' }]);
  assert.equal(addedWorkerRedirects(before, Buffer.from(after.toString().replace('const after = 2;', 'const after = 3;'))), null);
  assert.equal(addedWorkerRedirects(before, Buffer.from(after.toString().replace('["/new", "/primary/"]', '["/old/", "/different/"]'))), null);
});

test('redirect observation allows only the preview origin or the canonical public origin with exact path and query', () => {
  const input = { origin: 'https://purelycanadianmovers.com', sourcePath: '/old/', destinationPath: '/primary/', status: 301, location: '/primary/?a=1&a=2', expectedSearch: '?a=1&a=2' };
  assert.equal(verifyWorkerRedirectObservation(input), true);
  assert.equal(verifyWorkerRedirectObservation({ ...input, origin: 'https://uploaded-newpurely.workers.dev', location: 'https://purelycanadianmovers.com/primary/?a=1&a=2' }), true);
  assert.equal(verifyWorkerRedirectObservation({ ...input, status: 302 }), false);
  assert.equal(verifyWorkerRedirectObservation({ ...input, location: '/middle/?a=1&a=2' }), false);
  assert.equal(verifyWorkerRedirectObservation({ ...input, location: 'https://other.example/primary/?a=1&a=2' }), false);
  assert.equal(verifyWorkerRedirectObservation({ ...input, location: '/primary/?a=1' }), false);
  assert.equal(validWorkerRedirectLocation({previewOrigin:'https://uploaded-newpurely.workers.dev',location:'https://other.example/primary/?a=1&a=2',destinationPath:'/primary/',expectedSearch:'?a=1&a=2'}),false);
});

test('candidate Worker serves each approved redirect variant directly and preserves repeated query parameters', async () => {
  const packageRoot = process.env.PCM_QA_PACKAGE_ROOT;
  const checks = JSON.parse(process.env.PCM_QA_REDIRECT_CHECKS ?? '[]');
  if (!packageRoot || !checks.length) {
    assert.deepEqual(addedWorkerRedirects(
      Buffer.from('var REDIRECTS = new Map([\n  ["/old", "/primary/"],\n]);'),
      Buffer.from('var REDIRECTS = new Map([\n  ["/new", "/primary/"],\n  ["/old", "/primary/"],\n]);'),
    ), [{ sourcePath: '/new', destinationPath: '/primary/' }]);
    return;
  }
  const workerPath = resolve(packageRoot, 'worker/index.mjs');
  const module = await import(pathToFileURL(workerPath).href + `?qa=${Date.now()}`);
  for (const redirect of checks) {
    const sourcePath = redirect.sourcePath;
    const search = '?probe=1&repeat=a&repeat=b&encoded=%2F';
    const result = await module.default.fetch(new Request('https://preview.invalid' + sourcePath + search), {}, {});
    assert.equal(result.status, 301, `${sourcePath} must return HTTP 301`);
    const location = new URL(result.headers.get('location'), 'https://preview.invalid');
    assert.equal(location.pathname, redirect.destinationPath);
    assert.equal(location.search, search);
  }
});

function inferWorker(before, after) {
  return inferChangeFeatures({ path: 'worker/index.mjs', beforeBytes: Buffer.from(before), afterBytes: Buffer.from(after) });
}

test('redirect-only Worker helper and dispatch additions classify only redirects and bind every source', () => {
  const before = 'var REDIRECTS = new Map([\n  ["/legacy/", "/legacy-primary/"],\n]);\nexport default {};';
  const after = 'var REDIRECTS = new Map([\n  ["/new-route", "/primary/"],\n  ["/new-route/", "/primary/"],\n  ["/legacy/", "/legacy-primary/"],\n]);\nfunction siteRedirectLocation(requestUrl) {\n  const source = new URL(requestUrl);\n  const target = new URL("https://purelycanadianmovers.com/primary/");\n  target.search = source.search;\n  return target.toString();\n}\nif (destination && (pathname === "/new-route" || pathname === "/new-route/")) {\n  return redirectWithSecurityHeaders(siteRedirectLocation(request.url), 301);\n}\nexport default {};';
  assert.deepEqual(inferWorker(before, after), ['redirect']);
  assert.deepEqual(addedWorkerRedirects(before, after), [
    { sourcePath: '/new-route', destinationPath: '/primary/' },
    { sourcePath: '/new-route/', destinationPath: '/primary/' },
  ]);
});

test('Worker callback, email, estimate, submission, and chatbot deltas are attributed to changed lines', () => {
  assert.deepEqual(inferWorker('function callbackHandler(){return false;}', 'function callbackHandler(){return sendCallback();}'), ['callback']);
  assert.deepEqual(inferWorker('function deliver(){return false;}', 'function deliverEmail(){return true;}'), ['email']);
  assert.deepEqual(inferWorker('function estimateQuote(){return false;}', 'function estimateQuote(){return calculateEstimate();}'), ['estimate','submission']);
  assert.deepEqual(inferWorker('function submitLead(){return false;}', 'function submitLead(){return true;}'), ['submission']);
  assert.deepEqual(inferWorker('function chatbotHandler(){return false;}', 'function chatbotHandler(){return true;}'), ['chatbot']);
});

test('multiple feature changes and deleted functionality remain classified', () => {
  assert.deepEqual(inferWorker('function notify(){return false;}', 'function notifyCallback(){return sendEmail();}'), ['callback','email']);
  assert.deepEqual(inferWorker('function emailDelivery(){return sendEmail();}', ''), ['email']);
});

test('changed shared Worker dependency inherits every feature that calls it', () => {
  const before = 'function callbackHandler(){return sharedTransport();}\nfunction emailHandler(){return sharedTransport();}\nfunction sharedTransport(){return oldSend();}';
  const after = before.replace('oldSend()', 'newSend()');
  assert.deepEqual(inferWorker(before, after), ['callback','email']);
});

test('ambiguous Worker change conservatively requires all existing functionality checks', () => {
  const features = inferWorker('function mystery(){return oldValue;}', 'function mystery(){return newValue;}');
  assert.deepEqual(features, ['estimate','chatbot','callback','email','submission']);
});

test('redirect table deletions are identified as redirects but are not safe additions', () => {
  const before = 'var REDIRECTS = new Map([\n  ["/remove/", "/primary/"],\n  ["/keep/", "/keep-primary/"],\n]);';
  const after = 'var REDIRECTS = new Map([\n  ["/keep/", "/keep-primary/"],\n]);';
  assert.deepEqual(inferWorker(before, after), ['redirect']);
  assert.equal(addedWorkerRedirects(before, after), null);
});

test('redirect additions accompanied by unrelated Worker edits are rejected as unauthorized redirect-only changes', () => {
  const before = 'var REDIRECTS = new Map([\n  ["/legacy/", "/primary/"],\n]);\nexport default {};';
  const after = 'var REDIRECTS = new Map([\n  ["/new/", "/primary/"],\n  ["/legacy/", "/primary/"],\n]);\nfunction unexpected(){return doSomethingElse();}\nexport default {};';
  assert.equal(addedWorkerRedirects(before, after), null);
});
