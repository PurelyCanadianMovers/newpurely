import { createHash, randomUUID } from 'node:crypto';
import { parse } from 'parse5';
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { type as platformName, release as platformRelease } from 'node:os';
import { pageIdentity, deriveSmokePolicy, validateSmoke, versionOrigin, browserCheckAssignments, verifyProductionHtml, expectedPageTitle, validWorkerRedirectLocation, validateEstimateCtaNavigationEvidence, evidenceAssertionPolicySha256 } from './smoke-evidence.mjs';
import { deriveManusRetirementRoutePolicy, inspectRedirectObservation } from './manus-retirement-route-policy.mjs';
import { readAcceptedSelection } from './owner-attested-baseline.mjs';
import { readGuardedUploadedState } from './guarded-deployment-runner.mjs';
import { validatePreparedWorkflowEvidence } from './workflow-evidence-reconciliation.mjs';
import { openPreviewCheckpointStore, resumeOrRunPreviewCheck } from './preview-checkpoints.mjs';
import { readVerifiedPostPromotionState } from './post-promotion-recovery.mjs';
import { reassessOwnerApprovedOverlayFindings } from './approved-mobile-overlay-criteria.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = message => { throw new Error(message); };
function sanitizeHttpLocation(value, origin) {
  if (typeof value !== 'string' || value.length > 8192) return null;
  try {
    const u = new URL(value, origin);
    if (u.username || u.password) return null;
    return { origin: u.origin, path: u.pathname, hasQuery: Boolean(u.search), hasFragment: Boolean(u.hash), locationSha256: sha256(Buffer.from(u.href)) };
  } catch { return null; }
}
const SAFE_PATH = /^\/(?:[A-Za-z0-9._~-]+\/?)*$/;
export const ESTIMATE_FORM_ACTION_NAME = /continue estimate|get written estimate/i;

function safePath(path) {
  return SAFE_PATH.test(path) && !path.split('/').some(part => part === '.' || part === '..');
}

export function isAccessLogin(url, bodyText = '') {
  let parsed;
  try { parsed = new URL(url); } catch { return true; }
  return parsed.hostname.endsWith('.cloudflareaccess.com')
    || parsed.pathname.includes('/cdn-cgi/access/login')
    || /<title>[^<]*(?:Access|Sign in|Login)/i.test(bodyText)
    || bodyText.includes('Sign in to PCM');
}

export function isAccessLoginLocation(location, origin) {
  if (typeof location !== 'string') return false;
  try { return isAccessLogin(new URL(location, origin).href); } catch { return false; }
}

export function validateCdpEndpoint(value) {
  let endpoint;
  try { endpoint = new URL(value); } catch { fail('CDP endpoint must be an explicit localhost URL'); }
  if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1'
      || !endpoint.port || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
      || !['', '/'].includes(endpoint.pathname)) {
    fail('CDP endpoint must be an explicit http://127.0.0.1:<port> endpoint without credentials or extra path');
  }
  const port = Number(endpoint.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail('CDP endpoint port is invalid');
  return `http://127.0.0.1:${port}`;
}
export function verifyWorkerRedirectObservation({ origin, sourcePath, destinationPath, status, location, expectedSearch }) {
  if (status !== 301 || typeof location !== 'string') return false;
  return validWorkerRedirectLocation({previewOrigin:origin,location,destinationPath,expectedSearch});
}

export function expectedBrowserTitle({ routePath, baselineTitle, expectedHomepageTitle }) {
  return expectedPageTitle(routePath, baselineTitle, expectedHomepageTitle);
}

function candidateHtmlPath(routePath) {
  if (!safePath(routePath)) fail('Preview route path is invalid');
  return routePath === '/' ? 'site-copy/index.html' : `site-copy${routePath}${routePath.endsWith('/') ? 'index.html' : ''}`;
}

async function expectedTitleForRoute(run, routePath, expectedHomepageTitle) {
  const bytes = await readFile(join(run.plan.candidatePackage, ...candidateHtmlPath(routePath).split('/')));
  const identity = pageIdentity(bytes.toString('utf8'));
  return expectedBrowserTitle({ routePath, baselineTitle: identity.title, expectedHomepageTitle });
}

function routeUrlForRun(run, routePath, phase) {
  if (phase === 'preview') return retainedPreviewRouteUrl(run.state, routePath);
  return new URL(routePath, `${run.origin}/`).href;
}

export function findStylesheetRoute(routeHtmlEntries, stylesheetPath) {
  if (!Array.isArray(routeHtmlEntries) || !safePath(stylesheetPath)) fail('Stylesheet route evidence is invalid');
  for (const entry of routeHtmlEntries) {
    if (!entry || !safePath(entry.route) || typeof entry.html !== 'string') continue;
    const document = parse(entry.html);
    const links = [];
    const visit = node => {
      if (node.tagName === 'link') links.push(node);
      for (const child of node.childNodes ?? []) visit(child);
    };
    visit(document);
    for (const link of links) {
      const attrs = new Map((link.attrs ?? []).map(attr => [attr.name.toLowerCase(), attr.value]));
      const rel = (attrs.get('rel') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      if (!rel.includes('stylesheet') || !attrs.has('href')) continue;
      let href;
      try { href = new URL(attrs.get('href'), 'https://candidate.invalid').pathname; } catch { continue; }
      if (href === stylesheetPath) return entry.route;
    }
  }
  return null;
}

export function selectCdpTarget(browser, expectedUrl, phase = 'preview') {
  if (!['preview', 'production'].includes(phase)) fail('Evidence phase must be preview or production');
  if (!browser || typeof browser.contexts !== 'function') fail('CDP browser connection is unavailable');
  const contexts = browser.contexts();
  if (contexts.length !== 1) fail('Dedicated CDP browser must have exactly one browser context');
  const pages = contexts[0].pages();
  if (pages.length !== 1) fail('Dedicated CDP context must have exactly one tab; close unrelated tabs before testing');
  const observed = readPageUrl(() => pages[0].url());
  if (observed.value !== expectedUrl) {
    fail(`The only CDP tab is not the exact selected ${phase} route (expected ${safeOriginPath(expectedUrl)}; found ${safeOriginPath(observed.value)}; Playwright page.url state=${observed.diagnostic.state}; observed=${JSON.stringify(observed.diagnostic)})`);
  }
  return { context: contexts[0], page: pages[0] };
}

export const selectCdpPreviewTarget = (browser, expectedUrl) => selectCdpTarget(browser, expectedUrl, 'preview');

export async function connectToAuthorizedCdp(chromium, endpoint) {
  if (typeof chromium?.connectOverCDP !== 'function') fail('Playwright CDP connection is unavailable');
  return chromium.connectOverCDP(validateCdpEndpoint(endpoint));
}

export async function disconnectCdp(browser) {
  if (typeof browser?.close !== 'function') fail('CDP browser connection cannot be disconnected safely');
  // Playwright defines close() on a CDP-connected Browser as disconnecting the client.
  return browser.close();
}

export function assertPreviewPageCapabilities(page) {
  for (const method of ['url', 'goto', 'on', 'setViewportSize', 'screenshot', 'locator']) {
    if (typeof page?.[method] !== 'function') fail(`CDP tab cannot provide required browser evidence (${method})`);
  }
}

export function assertNoUnsafeEstimateActivity({ submitAttempts = 0, blockedMutationRequests = 0, blockedMutationRequestsBefore = 0 } = {}) {
  if (!Number.isSafeInteger(submitAttempts) || submitAttempts < 0
      || !Number.isSafeInteger(blockedMutationRequests) || blockedMutationRequests < 0
      || !Number.isSafeInteger(blockedMutationRequestsBefore) || blockedMutationRequestsBefore < 0
      || blockedMutationRequestsBefore > blockedMutationRequests) {
    fail('Estimate safety counters are invalid');
  }
  if (submitAttempts) fail('Estimate interaction observed a form submit event; refusing to pass the smoke check');
  if (blockedMutationRequests > blockedMutationRequestsBefore) fail('Estimate interaction generated a blocked mutating network request; refusing to pass the smoke check');
  return true;
}

function safeDiagnosticUrl(value) {
  try {
    const url = new URL(value);
    const path = url.pathname.split('/').map(segment => {
      let decoded = segment;
      try { decoded = decodeURIComponent(segment); } catch { /* keep the encoded segment for classification */ }
      if (/@|%40|\b(?:email|phone|mobile|customer|token|secret|auth|session|code)\b/i.test(decoded)
          || /\d{7,}/.test(decoded)
          || /^[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/.test(decoded)) return '[REDACTED]';
      return segment;
    }).join('/');
    return { origin: url.origin, path };
  } catch {
    return { origin: null, path: null };
  }
}

export function retainedPreviewRouteUrl(state, routePath) {
  if (!safePath(routePath)) fail('Preview route path from the guarded release plan is invalid');
  const origin = versionOrigin(state?.previewUrl, state?.versionId);
  return new URL(routePath, `${origin}/`).href;
}

export function classifyBrowserUrl(value) {
  if (value === undefined || value === null) return { state: 'missing', type: value === null ? 'null' : 'undefined' };
  if (typeof value !== 'string') return { state: 'invalid-type', type: typeof value };
  if (value.length === 0) return { state: 'empty-string', type: 'string' };
  let parsed;
  try { parsed = new URL(value); } catch { return { state: 'invalid-url', type: 'string' }; }
  const safe = safeDiagnosticUrl(parsed.href);
  return { state: 'valid', type: 'string', origin: safe.origin, path: safe.path };
}

function readPageUrl(read) {
  try {
    const value = read();
    return { value, diagnostic: classifyBrowserUrl(value) };
  } catch (error) {
    return { value: undefined, diagnostic: { state: 'exception', type: 'exception', message: sanitizeConsoleMessage(error?.message ?? error).slice(0, 300) } };
  }
}

async function startupMetadata(page) {
  const url = readPageUrl(() => page.url());
  const frameUrl = typeof page?.mainFrame === 'function'
    ? readPageUrl(() => page.mainFrame()?.url?.())
    : { diagnostic: { state: 'missing-method', type: 'undefined' } };
  let evaluatedUrl;
  try {
    const value = await page.evaluate(() => location.href);
    evaluatedUrl = { value, diagnostic: classifyBrowserUrl(value) };
  } catch (error) {
    evaluatedUrl = { diagnostic: { state: 'exception', type: 'exception', message: sanitizeConsoleMessage(error?.message ?? error).slice(0, 300) } };
  }
  let title;
  try {
    const value = await page.title();
    title = { value, diagnostic: { state: typeof value === 'string' ? (value.length ? 'available' : 'empty-string') : 'invalid-type', type: typeof value, length: typeof value === 'string' ? value.length : null } };
  } catch (error) {
    title = { value: undefined, diagnostic: { state: 'exception', type: 'exception', message: sanitizeConsoleMessage(error?.message ?? error).slice(0, 300) } };
  }
  let evaluatedTitle;
  try {
    const value = await page.evaluate(() => document.title);
    evaluatedTitle = { state: typeof value === 'string' ? (value.length ? 'available' : 'empty-string') : 'invalid-type', type: typeof value, length: typeof value === 'string' ? value.length : null };
  } catch (error) { evaluatedTitle = { state: 'exception', type: 'exception', message: sanitizeConsoleMessage(error?.message ?? error).slice(0, 300) }; }
  return { url, frameUrl, evaluatedUrl, title, evaluatedTitle };
}

function startupDiagnostic(snapshot, expectedTitle) {
  return {
    playwrightPageUrl: snapshot?.url?.diagnostic,
    mainFrameUrl: snapshot?.frameUrl?.diagnostic,
    evaluatedLocation: snapshot?.evaluatedUrl?.diagnostic,
    pageTitle: snapshot?.title?.diagnostic,
    evaluatedDocumentTitle: snapshot?.evaluatedTitle,
    expectedTitleMatched: expectedTitle === null ? null : snapshot?.title?.value === expectedTitle,
  };
}

export async function waitForPageStartupMetadata(page, expectedUrl, {
  expectedTitle = null, timeoutMs = 15000, intervalMs = 100, now = Date.now,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0 || !Number.isFinite(intervalMs) || intervalMs < 0) fail('Browser startup wait interval is invalid');
  let expected;
  try { expected = new URL(expectedUrl); } catch { fail('Expected browser startup URL is invalid'); }
  if (expected.username || expected.password || expected.hash) fail('Expected browser startup URL contains unsupported credentials or fragment');
  if (expectedTitle !== null && (typeof expectedTitle !== 'string' || !expectedTitle.trim())) fail('Expected browser startup title is invalid');
  const deadline = now() + timeoutMs;
  let last;
  while (true) {
    last = await startupMetadata(page);
    const exactUrl = last.url.value === expected.href && last.url.diagnostic.state === 'valid';
    const titleAvailable = last.title.diagnostic.state === 'available';
    const exactTitle = expectedTitle === null || last.title.value === expectedTitle;
    if (exactUrl && titleAvailable && exactTitle) return { url: expected.href, title: last.title.value };
    const remaining = deadline - now();
    if (remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining));
  }
  const diagnostic = startupDiagnostic(last, expectedTitle);
  const location = safeDiagnosticUrl(expected.href);
  fail(`Browser startup did not expose the exact Playwright URL and required title within ${timeoutMs}ms (expected ${location.origin}${location.path}; title ${expectedTitle === null ? 'nonempty' : 'exact candidate runtime title'}). Diagnostics=${JSON.stringify(diagnostic)}. Frame/evaluate metadata is diagnostic only; Playwright page.url() must match exactly. If page.url remains empty, use the controlled dedicated Chrome restart procedure; the incident cause is not established.`);
}

export async function waitForCdpTarget(browser, expectedUrl, phase = 'preview', options = {}) {
  if (!['preview', 'production'].includes(phase)) fail('Evidence phase must be preview or production');
  if (!browser || typeof browser.contexts !== 'function') fail('CDP browser connection is unavailable');
  const timeoutMs = options.timeoutMs ?? 15000;
  const intervalMs = options.intervalMs ?? 100;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const deadline = now() + timeoutMs;
  let contextCount = null;
  let pageCount = null;
  let lastError = null;
  while (true) {
    try {
      const contexts = browser.contexts();
      contextCount = contexts.length;
      if (contexts.length > 1) fail('Dedicated CDP browser must have exactly one browser context');
      if (contexts.length === 1) {
        const pages = contexts[0].pages();
        pageCount = pages.length;
        if (pages.length > 1) fail('Dedicated CDP context must have exactly one tab; close unrelated tabs before testing');
        if (pages.length === 1) {
          assertPreviewPageCapabilities(pages[0]);
          try {
            await waitForPageStartupMetadata(pages[0], expectedUrl, {
              expectedTitle: options.expectedTitle ?? null,
              timeoutMs: Math.max(0, deadline - now()), intervalMs, now, sleep,
            });
            return selectCdpTarget(browser, expectedUrl, phase);
          } catch (error) { lastError = error; }
        }
      }
    } catch (error) {
      if (/exactly one browser context|exactly one tab/.test(error?.message ?? '')) throw error;
      lastError = error;
    }
    const remaining = deadline - now();
    if (remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining));
  }
  const cause = String(lastError?.message ?? lastError ?? 'no page metadata was observed').slice(0, 900);
  fail(`Timed out waiting for the only ${phase} CDP page to expose its exact URL and title (contexts=${contextCount}; pages=${pageCount}). ${cause}`);
}

export function safeManusInitiatorEvidence(initiator) {
  if (!initiator || typeof initiator !== 'object') return { type: 'unavailable', scriptUrls: [], scriptUrlInputsWereClean: false };
  const urls = [];
  let scriptUrlInputsWereClean = true;
  const visit = (stack, depth = 0) => {
    if (!stack || depth > 8 || typeof stack !== 'object') return;
    for (const frame of Array.isArray(stack.callFrames) ? stack.callFrames.slice(0, 8) : []) {
      if (typeof frame?.url === 'string') {
        try { const parsed = new URL(frame.url); if (parsed.username || parsed.password || parsed.search || parsed.hash) scriptUrlInputsWereClean = false; }
        catch { scriptUrlInputsWereClean = false; }
        const safe = safeDiagnosticUrl(frame.url);
        if (safe.origin && safe.path && !(safe.origin === 'null')) urls.push({ origin: safe.origin, path: safe.path });
      }
    }
    visit(stack.parent, depth + 1);
  };
  visit(initiator.stack);
  const scriptUrls = [...new Map(urls.map(item => [`${item.origin}${item.path}`, item])).values()].slice(0, 8);
  return { type: ['parser', 'script', 'preload', 'other'].includes(initiator.type) ? initiator.type : 'unknown', scriptUrls, scriptUrlInputsWereClean };
}

export function safeManusPayloadEvidence(postData, { expectedPage, candidatePages = [], collectorAction } = {}) {
  const result = { bodyPresent: typeof postData === 'string', bodyBytes: typeof postData === 'string' ? Buffer.byteLength(postData, 'utf8') : null,
    jsonParsed: false, rootShapeRecognized: false, payloadShapeRecognized: false, pageContextMatches: false,
    candidatePageContextMatches: false, candidatePathMatchesAfterSlashNormalization: false, candidateAbsoluteUrlContextMatches: false,
    pageContextFieldsMatch: { websiteId: false, hostname: false, routePath: false, title: false },
    eventNameMatchesCollectorAction: false, dataObjectPresent: false, dataObjectEmpty: null,
    potentialCustomerDataOrUnknownValues: true };
  if (typeof postData !== 'string' || Buffer.byteLength(postData, 'utf8') > 4096) return result;
  let body;
  try { body = JSON.parse(postData); } catch { return result; }
  result.jsonParsed = true;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return result;
  result.rootShapeRecognized = Object.keys(body).sort().join(',') === 'payload,type' && body.type === 'event';
  const payload = body.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return result;
  const keys = Object.keys(payload);
  const allowed = new Set(['website', 'hostname', 'url', 'title', 'language', 'referrer', 'screen', 'name', 'data']);
  result.payloadShapeRecognized = result.rootShapeRecognized && keys.every(key => allowed.has(key))
    && ['website', 'hostname', 'url', 'title'].every(key => Object.hasOwn(payload, key));
  result.pageContextFieldsMatch = {
    websiteId: Boolean(expectedPage && payload.website === expectedPage.websiteId),
    hostname: Boolean(expectedPage && payload.hostname === expectedPage.hostname),
    routePath: Boolean(expectedPage && payload.url === expectedPage.routePath),
    title: Boolean(expectedPage && expectedPage.titles?.includes(payload.title)),
  };
  result.pageContextMatches = Object.values(result.pageContextFieldsMatch).every(Boolean);
  const candidateUrlMatches = candidate => {
    if (payload.url === candidate.routePath) return true;
    try {
      const url = new URL(payload.url);
      const matches = url.origin === candidate.origin && !url.username && !url.password && !url.search && !url.hash && url.pathname === candidate.routePath;
      if (matches) result.candidateAbsoluteUrlContextMatches = true;
      return matches;
    } catch { return false; }
  };
  const matchingCandidatePage = [expectedPage, ...candidatePages].filter(Boolean).find(candidate => candidate.origin === expectedPage?.origin
    && payload.website === candidate.websiteId && payload.hostname === candidate.hostname
    && candidateUrlMatches(candidate) && candidate.titles?.includes(payload.title));
  result.candidatePageContextMatches = Boolean(matchingCandidatePage);
  const normalizedPath = value => typeof value === 'string' && SAFE_PATH.test(value) ? (value.endsWith('/') ? value : `${value}/`) : null;
  result.candidatePathMatchesAfterSlashNormalization = Boolean(!matchingCandidatePage && [expectedPage, ...candidatePages].filter(Boolean).some(candidate =>
    candidate.origin === expectedPage?.origin && payload.website === candidate.websiteId && payload.hostname === candidate.hostname
      && normalizedPath(payload.url) === normalizedPath(candidate.routePath) && candidate.titles?.includes(payload.title)));
  result.eventNameMatchesCollectorAction = typeof collectorAction === 'string' && payload.name === collectorAction;
  result.dataObjectPresent = Object.hasOwn(payload, 'data');
  if (result.dataObjectPresent) result.dataObjectEmpty = Boolean(payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data) && Object.keys(payload.data).length === 0);
  const contextKeys = new Set(['website', 'hostname', 'url', 'title', 'language', 'referrer', 'screen', 'name']);
  const contextPage = matchingCandidatePage ?? (result.pageContextMatches ? expectedPage : null);
  const contextOnly = Boolean(contextPage) && keys.every(key => contextKeys.has(key))
    && payload.website === contextPage.websiteId && payload.hostname === contextPage.hostname
    && candidateUrlMatches(contextPage) && contextPage.titles?.includes(payload.title)
    && (!Object.hasOwn(payload, 'language') || (typeof payload.language === 'string' && /^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(payload.language)))
    && (!Object.hasOwn(payload, 'screen') || (typeof payload.screen === 'string' && /^\d{1,5}x\d{1,5}$/.test(payload.screen)))
    && (!Object.hasOwn(payload, 'referrer') || payload.referrer === '' || (() => { try { const referrer = new URL(payload.referrer); return referrer.origin === contextPage?.origin && !referrer.search && !referrer.hash && ['/', contextPage?.routePath].includes(referrer.pathname); } catch { return false; } })())
    && (!Object.hasOwn(payload, 'name') || result.eventNameMatchesCollectorAction);
  result.potentialCustomerDataOrUnknownValues = !contextOnly;
  return result;
}

export function blockedRequestDiagnostic(request, { collectorAction = 'unspecified', initiatorContext = null, requestInitiator = null, postData = null, expectedPage = null, candidatePages = [], formSubmitEventObserved = null } = {}) {
  const target = safeDiagnosticUrl(request?.url?.());
  const initiator = initiatorContext ? safeDiagnosticUrl(initiatorContext) : null;
  return {
    method: String(request?.method?.() ?? 'UNKNOWN').toUpperCase(),
    origin: target.origin,
    path: target.path,
    resourceType: String(request?.resourceType?.() ?? 'unknown'),
    collectorAction: String(collectorAction),
    initiatorContext: initiator,
    requestInitiator: safeManusInitiatorEvidence(requestInitiator),
    payloadEvidence: safeManusPayloadEvidence(postData, { expectedPage, candidatePages, collectorAction }),
    formSubmitEventObserved: formSubmitEventObserved === true ? true : formSubmitEventObserved === false ? false : null,
  };
}

export function expectedManusPageviewContext(html, { origin, routePath, runtimeTitle = null } = {}) {
  let pageOrigin;
  try { pageOrigin = new URL(origin); } catch { return null; }
  if (pageOrigin.protocol !== 'https:' || pageOrigin.username || pageOrigin.password || pageOrigin.pathname !== '/' || pageOrigin.search || pageOrigin.hash
      || typeof routePath !== 'string' || !SAFE_PATH.test(routePath) || !routePath.startsWith('/')) return null;
  const document = parse(html), websiteIds = [];
  const visit = node => {
    if (node.tagName === 'script') {
      const attrs = new Map((node.attrs ?? []).map(attr => [attr.name.toLowerCase(), attr.value]));
      if (attrs.get('src') === 'https://manus-analytics.com/umami') websiteIds.push(attrs.get('data-website-id') ?? '');
    }
    for (const child of node.childNodes ?? []) visit(child);
  };
  visit(document);
  if (websiteIds.length !== 1 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(websiteIds[0])) return null;
  const staticTitle = pageIdentity(html).title;
  const titles = [...new Set([staticTitle, runtimeTitle].filter(value => typeof value === 'string' && value.trim()).map(value => value.trim()))];
  if (!titles.length) return null;
  return { origin: pageOrigin.origin, hostname: pageOrigin.hostname, routePath, websiteId: websiteIds[0], titles };
}

function isExactManusSend(method, url) {
  let target;
  try { target = new URL(url); } catch { return false; }
  return String(method).toUpperCase() === 'POST' && target.protocol === 'https:' && !target.username && !target.password
    && target.origin === 'https://manus-analytics.com' && target.pathname === '/api/send' && !target.search && !target.hash;
}

export function isStrictManusPageview({ origin, method, url, resourceType, initiatorContext, postData, expectedPage } = {}) {
  if (!isExactManusSend(method, url) || resourceType !== 'fetch' || !expectedPage
      || expectedPage.origin !== origin || typeof expectedPage.routePath !== 'string'
      || !Array.isArray(expectedPage.titles) || !expectedPage.titles.length) return false;
  let initiator, target;
  try { initiator = new URL(initiatorContext); target = new URL(url); } catch { return false; }
  if (initiator.origin !== expectedPage.origin || initiator.pathname !== expectedPage.routePath || initiator.username || initiator.password || initiator.search || initiator.hash) return false;
  if (typeof postData !== 'string' || Buffer.byteLength(postData, 'utf8') > 4096) return false;
  let body;
  try { body = JSON.parse(postData); } catch { return false; }
  if (JSON.stringify(body) !== postData) return false;
  if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).sort().join(',') !== 'payload,type' || body.type !== 'event') return false;
  const payload = body.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const keys = Object.keys(payload);
  const required = ['hostname', 'title', 'url', 'website'];
  const allowed = new Set([...required, 'language', 'referrer', 'screen']);
  if (required.some(key => !Object.hasOwn(payload, key)) || keys.some(key => !allowed.has(key))) return false;
  if (payload.website !== expectedPage.websiteId || payload.hostname !== expectedPage.hostname
      || payload.url !== expectedPage.routePath || !expectedPage.titles.includes(payload.title)) return false;
  if (Object.hasOwn(payload, 'language') && (typeof payload.language !== 'string' || !/^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(payload.language))) return false;
  if (Object.hasOwn(payload, 'screen') && (typeof payload.screen !== 'string' || !/^\d{1,5}x\d{1,5}$/.test(payload.screen))) return false;
  if (Object.hasOwn(payload, 'referrer') && payload.referrer !== '') {
    let referrer;
    try { referrer = new URL(payload.referrer); } catch { return false; }
    if (referrer.origin !== expectedPage.origin || referrer.username || referrer.password || referrer.search || referrer.hash
        || !['/', expectedPage.routePath].includes(referrer.pathname)) return false;
  }
  return target.pathname === '/api/send';
}

export function isStrictManusPreviewAbsolutePageview({ phase, origin, method, url, resourceType, initiatorContext, requestInitiator, postData, expectedPage, candidatePages = [], collectorAction } = {}) {
  if (phase !== 'preview' || collectorAction !== 'estimate-form-interaction'
      || !isExactManusSend(method, url) || resourceType !== 'fetch' || !expectedPage
      || expectedPage.origin !== origin || !Array.isArray(expectedPage.titles) || !expectedPage.titles.length
      || requestInitiator?.type !== 'script' || requestInitiator.scriptUrlInputsWereClean !== true
      || !requestInitiator.scriptUrls?.some(item => item.origin === 'https://manus-analytics.com' && item.path === '/umami')) return false;
  let initiator, target;
  try { initiator = new URL(initiatorContext); target = new URL(url); } catch { return false; }
  if (initiator.origin !== expectedPage.origin || initiator.pathname !== expectedPage.routePath || initiator.username || initiator.password || initiator.search || initiator.hash
      || target.origin !== 'https://manus-analytics.com' || target.pathname !== '/api/send' || target.search || target.hash) return false;
  if (typeof postData !== 'string' || Buffer.byteLength(postData, 'utf8') > 4096) return false;
  let body;
  try { body = JSON.parse(postData); } catch { return false; }
  if (JSON.stringify(body) !== postData || !body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).sort().join(',') !== 'payload,type' || body.type !== 'event') return false;
  const payload = body.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const required = ['website', 'hostname', 'url', 'title'];
  const allowed = new Set([...required, 'language', 'referrer', 'screen']);
  if (required.some(key => !Object.hasOwn(payload, key)) || Object.keys(payload).some(key => !allowed.has(key))) return false;
  if (payload.website !== expectedPage.websiteId || payload.hostname !== expectedPage.hostname || !expectedPage.titles.includes(payload.title)) return false;
  let pageUrl;
  try { pageUrl = new URL(payload.url); } catch { return false; }
  if (pageUrl.origin !== expectedPage.origin || pageUrl.username || pageUrl.password || pageUrl.search || pageUrl.hash
      || pageUrl.pathname !== expectedPage.routePath) return false;
  if (Object.hasOwn(payload, 'language') && (typeof payload.language !== 'string' || !/^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(payload.language))) return false;
  if (Object.hasOwn(payload, 'screen') && (typeof payload.screen !== 'string' || !/^\d{1,5}x\d{1,5}$/.test(payload.screen))) return false;
  if (Object.hasOwn(payload, 'referrer') && payload.referrer !== '') {
    let referrer;
    try { referrer = new URL(payload.referrer); } catch { return false; }
    if (referrer.origin !== origin || referrer.username || referrer.password || referrer.search || referrer.hash
        || !candidatePages.some(page => page.origin === origin && page.routePath === referrer.pathname)) return false;
  }
  return true;
}

export function isStrictManusContactCtaPageview({ phase, origin, method, url, resourceType, initiatorContext, requestInitiator, postData, expectedPage, candidatePages = [], collectorAction } = {}) {
  if (!['preview', 'production'].includes(phase) || collectorAction !== 'estimate-cta-navigation'
      || !isExactManusSend(method, url) || resourceType !== 'fetch'
      || !expectedPage || expectedPage.origin !== origin || expectedPage.routePath !== '/contact/'
      || !Array.isArray(expectedPage.titles) || !expectedPage.titles.length
      || requestInitiator?.type !== 'script' || requestInitiator.scriptUrlInputsWereClean !== true
      || !requestInitiator.scriptUrls?.some(item => item.origin === 'https://manus-analytics.com' && item.path === '/umami')) return false;
  let initiator, target;
  try { initiator = new URL(initiatorContext); target = new URL(url); } catch { return false; }
  if (initiator.origin !== origin || initiator.pathname !== '/contact/' || initiator.username || initiator.password || initiator.search || initiator.hash
      || target.origin !== 'https://manus-analytics.com' || target.pathname !== '/api/send' || target.search || target.hash) return false;
  if (typeof postData !== 'string' || Buffer.byteLength(postData, 'utf8') > 4096) return false;
  let body;
  try { body = JSON.parse(postData); } catch { return false; }
  if (JSON.stringify(body) !== postData || !body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).sort().join(',') !== 'payload,type' || body.type !== 'event') return false;
  const payload = body.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const required = ['website', 'hostname', 'url', 'title'];
  const allowed = new Set([...required, 'language', 'referrer', 'screen']);
  if (required.some(key => !Object.hasOwn(payload, key)) || Object.keys(payload).some(key => !allowed.has(key))) return false;
  if (payload.website !== expectedPage.websiteId || payload.hostname !== expectedPage.hostname
      || payload.title !== expectedPage.titles?.[0] || !expectedPage.titles.includes(payload.title)) return false;
  let pageUrl;
  try { pageUrl = new URL(payload.url); } catch { return false; }
  if (pageUrl.origin !== expectedPage.origin || pageUrl.username || pageUrl.password || pageUrl.search || pageUrl.hash
      || pageUrl.pathname !== expectedPage.routePath) return false;
  if (Object.hasOwn(payload, 'language') && (typeof payload.language !== 'string' || !/^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(payload.language))) return false;
  if (Object.hasOwn(payload, 'screen') && (typeof payload.screen !== 'string' || !/^\d{1,5}x\d{1,5}$/.test(payload.screen))) return false;
  if (Object.hasOwn(payload, 'referrer') && payload.referrer !== '') {
    let referrer;
    try { referrer = new URL(payload.referrer); } catch { return false; }
    if (referrer.origin !== origin || referrer.username || referrer.password || referrer.search || referrer.hash
        || !candidatePages.some(page => page.origin === origin && page.routePath === referrer.pathname)) return false;
  }
  return true;
}

export function classifyBlockedMutationRequest({ phase, origin, method, url, resourceType, initiatorContext, requestInitiator, postData, expectedPage, candidatePages, collectorAction }) {
  let parsed;
  try { parsed = new URL(url); } catch { parsed = null; }
  const isCloudflareRum = phase === 'production'
    && String(method).toUpperCase() === 'POST'
    && parsed?.origin === origin
    && parsed?.pathname === '/cdn-cgi/rum'
    && !parsed.search && !parsed.hash;
  const isProductionGoogleAnalytics = phase === 'production'
    && String(method).toUpperCase() === 'POST'
    && ['https://analytics.google.com', 'https://www.google.com'].includes(parsed?.origin)
    && parsed?.pathname === '/g/collect'
    && !parsed.hash;
  const isProductionOpenAiAdsPixel = phase === 'production'
    && String(method).toUpperCase() === 'POST'
    && parsed?.origin === 'https://bzr.openai.com'
    && parsed?.pathname === '/v1/sdk/events'
    && !parsed.hash;
  const isPreviewBackgroundAnalytics = phase === 'preview'
    && String(method).toUpperCase() === 'POST'
    && (
      (['https://analytics.google.com', 'https://www.google.com'].includes(parsed?.origin) && parsed?.pathname === '/g/collect')
      || (parsed?.origin === 'https://bzr.openai.com' && parsed?.pathname === '/v1/sdk/events')
    )
    && !parsed.hash;
  const isManusBackgroundPageview = ['preview', 'production'].includes(phase)
    && isStrictManusPageview({ origin, method, url, resourceType, initiatorContext, postData, expectedPage });
  const isManusPreviewAbsolutePageview = isStrictManusPreviewAbsolutePageview({ phase, origin, method, url, resourceType,
    initiatorContext, requestInitiator, postData, expectedPage, candidatePages, collectorAction });
  const isManusContactCtaPageview = isStrictManusContactCtaPageview({ phase, origin, method, url, resourceType, initiatorContext,
    requestInitiator, postData, expectedPage, candidatePages, collectorAction });
  return isCloudflareRum || isProductionGoogleAnalytics || isProductionOpenAiAdsPixel || isPreviewBackgroundAnalytics || isManusBackgroundPageview || isManusPreviewAbsolutePageview || isManusContactCtaPageview
    ? { classification: 'background-analytics', countsAsEstimateBlock: false }
    : { classification: 'prohibited-mutating-request', countsAsEstimateBlock: true };
}

export function isAttributedAbortedBackgroundAnalyticsNetworkError(entry, { phase, origin, abortedNetworkRequestIds }) {
  if (entry?.source !== 'network' || entry?.level !== 'error'
      || !/net::ERR_FAILED\b/i.test(entry?.text ?? '') || !entry?.networkRequestId
      || !abortedNetworkRequestIds?.has(String(entry.networkRequestId))) return false;
  let parsed;
  try { parsed = new URL(entry.url); } catch { return false; }
  const isCloudflareRum = phase === 'production' && parsed.origin === origin
    && parsed.pathname === '/cdn-cgi/rum' && !parsed.search && !parsed.hash;
  const isProductionGoogleAnalytics = phase === 'production'
    && ['https://analytics.google.com', 'https://www.google.com'].includes(parsed.origin)
    && parsed.pathname === '/g/collect' && !parsed.hash;
  const isProductionOpenAiAdsPixel = phase === 'production'
    && parsed.origin === 'https://bzr.openai.com'
    && parsed.pathname === '/v1/sdk/events' && !parsed.hash;
  const isPreviewBackgroundAnalytics = phase === 'preview' && !parsed.hash && (
    (['https://analytics.google.com', 'https://www.google.com'].includes(parsed.origin) && parsed.pathname === '/g/collect')
    || (parsed.origin === 'https://bzr.openai.com' && parsed.pathname === '/v1/sdk/events')
  );
  const isManusPageview = ['preview', 'production'].includes(phase)
    && parsed.origin === 'https://manus-analytics.com' && parsed.pathname === '/api/send' && !parsed.search && !parsed.hash;
  return isCloudflareRum || isProductionGoogleAnalytics || isProductionOpenAiAdsPixel || isPreviewBackgroundAnalytics || isManusPageview;
}

export function validateEstimateInteraction({ before, after, interactions, validationObservation, urlBefore, urlAfter, submitAttempts = 0, blockedMutationRequests = 0, blockedMutationRequestsBefore = 0 }) {
  assertNoUnsafeEstimateActivity({ submitAttempts, blockedMutationRequests, blockedMutationRequestsBefore });
  if (!before || !after || !Array.isArray(before.controls) || !before.controls.length
      || !Array.isArray(after.controls) || before.controls.length !== after.controls.length) {
    fail('Estimate form fields are missing or changed during safe interaction testing');
  }
  if (before.controls.some(control => !control.visible || !control.accessibleName)) fail('Estimate form contains a hidden or inaccessible field');
  if (JSON.stringify(before.controls) !== JSON.stringify(after.controls)) fail('Estimate form values or controls did not return to their original state');
  if (urlBefore !== urlAfter) fail('Estimate interaction navigated away from the preview route');
  if (!Array.isArray(interactions) || !interactions.some(item => item?.performed && item?.valueObserved && item?.restored)) {
    fail('Estimate form did not complete a reversible, observed field interaction');
  }
  const validity = after.nativeValidity;
  if (!Array.isArray(validity) || !validity.length || validity.some(item => typeof item.valid !== 'boolean' || typeof item.required !== 'boolean' || typeof item.valueMissing !== 'boolean' || typeof item.willValidate !== 'boolean')) fail('Estimate native validity evidence is incomplete');
  if (validationObservation?.method !== 'HTMLFormElement.checkValidity' || typeof validationObservation.result !== 'boolean'
      || !Array.isArray(validationObservation.controls) || JSON.stringify(validationObservation.controls) !== JSON.stringify(validity)
      || validationObservation.result !== validity.filter(item => item.willValidate).every(item => item.valid)) fail('Estimate native validation method evidence is missing or inconsistent');
  return {
    status: 'PASS',
    interactionPerformed: interactions.some(item => item?.performed && item?.valueObserved && item?.restored),
    validationObserved: true,
    validationMethod: validationObservation.method,
    validationResult: validationObservation.result,
    formActionUrl: before.formActionUrl,
    formMethod: before.formMethod,
    formControls: after.controls,
    requiredControlCount: validity.filter(item => item.required).length,
    validationControlEvidence: validationObservation.controls,
    visibleAccessibleFieldCount: before.controls.length,
    safeInteractions: interactions.map(({ name, performed, valueObserved, restored }) => ({ name, performed, valueObserved, restored })),
    valuesPreserved: true,
    nativeValidityObserved: before.nativeValidity,
    submitActivated: false,
    submitAttempts: 0,
    blockedMutationRequests: 0,
  };
}

export function validateEstimateHandoff({origin,routePath,formAction,formMethod,from,to,homeSize,requestMethod,requestUrl,responseUrl,responseStatus}){
  const failHandoff=()=>fail('Estimate GET handoff did not preserve the candidate route and expected contact request');
  let action,request,response;try{action=new URL(formAction,origin);request=new URL(requestUrl);response=new URL(responseUrl);}catch{return failHandoff();}
  const routeMatch=/\/([a-z-]+)-to-([a-z-]+)-movers\/$/i.exec(routePath);
  if(!routeMatch||action.origin!==origin||action.pathname!=='/contact/'||String(formMethod).toUpperCase()!=='GET'
    ||requestMethod!=='GET'||request.origin!==origin||response.href!==request.href||responseStatus!==200
    ||request.pathname!=='/contact/'||request.searchParams.get('from')!==from||request.searchParams.get('to')!==to
    ||request.searchParams.get('homeSize')!==homeSize
    ||!String(from).toLowerCase().startsWith(routeMatch[1].replaceAll('-',' '))
    ||!String(to).toLowerCase().startsWith(routeMatch[2].replaceAll('-',' ')))return failHandoff();
  return {status:'PASS',routeDirection:`${routeMatch[1]}-to-${routeMatch[2]}`,method:'GET',actionUrl:action.href,requestUrl:request.href,responseUrl:response.href,responseStatus};
}

export async function findEstimateCta(page,routeUrl,expectedOrigin){
  const links=page.locator('a[href]');
  for(let index=0;index<await links.count();index++){
    const candidate=links.nth(index);
    const label=(await candidate.getAttribute('aria-label')||await candidate.innerText()).replace(/\s+/g,' ').trim();
    if(!/estimate/i.test(label)||!(await candidate.isVisible().catch(()=>false)))continue;
    const href=await candidate.getAttribute('href');let target;
    try{target=new URL(href,routeUrl);}catch{continue;}
    if(target.origin!==expectedOrigin||target.pathname!=='/contact/'||target.search||target.hash)continue;
    if(await candidate.isEnabled().catch(()=>false)!==true||await candidate.getAttribute('aria-disabled')==='true')continue;
    if(await candidate.evaluate(node=>node.closest('form')===null).catch(()=>false)!==true)continue;
    return {locator:candidate,accessibleName:label,href};
  }
  return null;
}

async function inspectEstimateForm(form) {
  return form.evaluate(element => {
    const visible = node => {
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    const controls = [...element.querySelectorAll('input, select, textarea')].filter(node => !['hidden', 'submit', 'button'].includes((node.type || '').toLowerCase()));
    return {
      formActionUrl: element.action,
      formMethod: (element.method || 'get').toUpperCase(),
      controls: controls.map(node => ({
        name: node.name || node.id || node.type || node.tagName.toLowerCase(),
        type: node instanceof HTMLSelectElement ? 'select-one' : ((node.type || 'text').toLowerCase()),
        accessibleName: (node.labels ? [...node.labels].map(label => label.textContent).join(' ').trim() : '')
          || node.getAttribute('aria-label') || node.getAttribute('aria-labelledby') || node.placeholder || '',
        visible: visible(node),
        value: node.value,
        required: node.required,
        ariaRequired: node.getAttribute('aria-required'),
        checked: 'checked' in node ? node.checked : null,
        selectedIndex: node instanceof HTMLSelectElement ? node.selectedIndex : null,
      })),
    nativeValidity: controls.map(node => ({ name: node.name || node.id || node.type || node.tagName.toLowerCase(), valid: node.validity.valid, required: node.required, valueMissing: node.validity.valueMissing, willValidate: node.willValidate, customError: node.validity.customError })),
    };
  });
}

async function exerciseEstimateFormSafely(form, page, expectedUrl, getBlockedMutationRequests, getBlockedRequestDiagnostics, setCollectorAction, persistFailureEvidence = null) {
  const blockedMutationRequestsBefore = getBlockedMutationRequests();
  const blockedRequestDiagnosticsBefore = getBlockedRequestDiagnostics().length;
  const before = await inspectEstimateForm(form);
  if (!before.controls.length || before.controls.some(control => !control.visible || !control.accessibleName)) fail('Estimate form has missing, hidden, or inaccessible fields');
  const interactions = [];
  const select = form.locator('select').first();
  if (await select.count() && await select.isVisible().catch(() => false) && await select.isEnabled().catch(() => false)) {
    const options = await select.locator('option').evaluateAll(nodes => nodes.map((node, index) => ({ value: node.value, disabled: node.disabled, index })));
    const originalIndex = await select.evaluate(node => node.selectedIndex);
    const target = options.find(option => !option.disabled && option.value && option.index !== originalIndex);
    if (target) {
      let valueObserved = false;
      let restored = false;
      try {
        setCollectorAction('estimate-home-size-select');
        await select.selectOption(target.value);
        valueObserved = (await select.inputValue()) === target.value;
      } finally {
        setCollectorAction('estimate-home-size-restore');
        await select.selectOption({ index: originalIndex });
        restored = (await select.evaluate(node => node.selectedIndex)) === originalIndex;
        setCollectorAction('estimate-form-interaction-idle');
      }
      interactions.push({ name: 'home-size-selection', performed: true, valueObserved, restored });
    }
  }

  const dateInput = form.locator('input[type="date"]').first();
  if (await dateInput.count() && await dateInput.isVisible().catch(() => false) && await dateInput.isEnabled().catch(() => false)) {
    const originalValue = await dateInput.inputValue();
    const future = new Date();
    future.setUTCDate(future.getUTCDate() + 1);
    const targetValue = `${future.getUTCFullYear()}-${String(future.getUTCMonth() + 1).padStart(2, '0')}-${String(future.getUTCDate()).padStart(2, '0')}`;
    let valueObserved = false;
    let restored = false;
    try {
      setCollectorAction('estimate-move-date-fill');
      await dateInput.fill(targetValue);
      valueObserved = (await dateInput.inputValue()) === targetValue;
    } finally {
      setCollectorAction('estimate-move-date-restore');
      await dateInput.fill(originalValue);
      restored = (await dateInput.inputValue()) === originalValue;
      setCollectorAction('estimate-form-interaction-idle');
    }
    interactions.push({ name: 'move-date-selection', performed: true, valueObserved, restored });
  }

  const validationObservation = await form.evaluate(element => ({
    method: 'HTMLFormElement.checkValidity',
    result: element.checkValidity(),
    controls: [...element.querySelectorAll('input, select, textarea')]
      .filter(node => !['hidden', 'submit', 'button'].includes((node.type || '').toLowerCase()))
      .map(node => ({ name: node.name || node.id || node.type || node.tagName.toLowerCase(), valid: node.validity.valid, required: node.required, valueMissing: node.validity.valueMissing, willValidate: node.willValidate, customError: node.validity.customError })),
  }));
  const after = await inspectEstimateForm(form);
  const submitAttempts = await page.evaluate(() => window.__pcmPreviewSubmitAttempts || 0);
  const blockedMutationRequests = getBlockedMutationRequests();
  try {
    return validateEstimateInteraction({
      before, after, interactions, validationObservation, urlBefore: expectedUrl, urlAfter: page.url(), submitAttempts,
      blockedMutationRequests, blockedMutationRequestsBefore,
    });
  } catch (error) {
    const observedSubmitEvent = submitAttempts > 0;
    const diagnostics = getBlockedRequestDiagnostics().slice(blockedRequestDiagnosticsBefore).map(item => ({ ...item, formSubmitEventObserved: observedSubmitEvent }));
    const evidenceRef = persistFailureEvidence ? await persistFailureEvidence({ routePath: new URL(expectedUrl).pathname,
      failureKind: 'estimate-form-interaction', formSubmitEventObserved: observedSubmitEvent, blockedRequests: diagnostics }) : null;
    const evidence = { formSubmitEventObserved: observedSubmitEvent, blockedRequestCount: diagnostics.length, blockedRequests: diagnostics };
    fail(`${error.message}; diagnostics=${JSON.stringify(evidence)}${evidenceRef ? `; sanitized failure evidence: ${evidenceRef.path} (sha256=${evidenceRef.sha256})` : ''}`);
  }
}

export function beginResponseBodyCapture(response) {
  if (typeof response?.body !== 'function') return Promise.resolve({ body: null, failed: true });
  try {
    // Start reading while the response is current. Chromium may discard the
    // response body after a later navigation when connected over CDP.
    return Promise.resolve(response.body()).then(
      body => ({ body, failed: false }),
      () => ({ body: null, failed: true }),
    );
  } catch {
    return Promise.resolve({ body: null, failed: true });
  }
}

export async function resolveCapturedResponseBody(capture, path) {
  const result = await capture;
  const body = result?.body;
  if (result?.failed) fail(`HTTP response body capture failed: ${path}`);
  if (!Buffer.isBuffer(body) || !body.length) fail(`HTTP response body is missing: ${path}`);
  return body;
}

export async function responseBody(response, path) {
  if (typeof response?.body !== 'function') fail(`HTTP response body capture is unavailable: ${path}`);
  const body = await resolveCapturedResponseBody(beginResponseBodyCapture(response), path);
  if (!Buffer.isBuffer(body) || !body.length) fail(`HTTP response body is missing: ${path}`);
  return body;
}

export async function captureScreenshot(page, options) {
  try { return await page.screenshot(options); }
  catch (error) {
    const message = error?.message ?? '';
    const protocolFailure = /Protocol error \(Page\.captureScreenshot\)/i.test(message);
    const completedFontWait = /Timeout \d+ms exceeded[\s\S]*waiting for fonts to load/i.test(message);
    if (!protocolFailure && !completedFontWait) throw error;
    if (completedFontWait) {
      const fontStatus = await page.evaluate(() => document.fonts.status).catch(() => 'unavailable');
      if (fontStatus !== 'loaded') throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 250));
    return page.screenshot(options);
  }
}

export function sanitizeConsoleMessage(value) {
  return String(value)
    .replace(/\u001B(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007]*(?:\u0007|\u001B\\)|[@-Z\\-_])/g, '')
    .replace(/\u009B[0-?]*[ -/]*[@-~]/g, '')
    .replace(/(^|[\r\n])([ \t]*(?:cookie|set-cookie|authorization|proxy-authorization)[ \t]*:)[^\r\n]*/gi, '$1$2 [REDACTED]')
    .replace(/(["']?(?:cookie|set-cookie|authorization|proxy-authorization)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}\]]+)/gi, '$1[REDACTED]')
    .replace(/https?:\/\/[^\s"'<>]+/gi, input => {
      try { const url = new URL(input); return `${url.origin}${url.pathname}`; } catch { return '[URL REDACTED]'; }
    })
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[TOKEN REDACTED]')
    .replace(/\b(password|passwd|token|secret|code|state)=([^&\s]+)/gi, '$1=[REDACTED]');
}

export function isBrowserExtensionDiagnostic(error) {
  const source = `${error?.url ?? ''}\n${error?.stack ?? ''}`;
  return /(?:chrome|edge|moz)-extension:\/\//i.test(source);
}

export function abortCollectorBlockedRequest(route) {
  return route.abort('aborted');
}

export function assertCandidateBinding({ plan, state, manifestBytes, manifest, expectedVersionId, expectedManifestSha256 }) {
  if (plan.schema !== 'pcm-guarded-release-plan/v1' || plan.status !== 'READY_FOR_OWNER_REVIEW') fail('Release plan is not a validated guarded plan');
  if (state.worker !== 'newpurely' || plan.worker !== 'newpurely') fail('Release does not identify Worker newpurely');
  if (state.versionId !== expectedVersionId) fail('Release state does not match the explicitly selected version');
  if (!['UPLOADED_INCOMPLETE_NOT_PROMOTED','UPLOADED_VERIFIED_NOT_PROMOTED'].includes(state.stage)) fail('Release is not an inactive uploaded candidate');
  if (state.candidatePackage !== plan.candidatePackage || state.candidateManifestPath !== plan.candidateManifestPath || state.productionVersionBeforeUpload !== plan.productionVersion || state.rollbackVersion !== plan.rollbackVersion) fail('Release state does not match the reviewed release plan');
  if (state.candidateManifestSha256 !== expectedManifestSha256 || plan.candidateManifestSha256 !== expectedManifestSha256) fail('Release manifest hash does not match the explicitly selected candidate');
  if (sha256(manifestBytes) !== expectedManifestSha256) fail('Retained candidate manifest hash mismatch');
  const { releasePlanSha256, ...unsignedPlan } = plan;
  if (sha256(Buffer.from(JSON.stringify(unsignedPlan, null, 2) + '\n')) !== releasePlanSha256 || state.releasePlanSha256 !== releasePlanSha256) fail('Release plan integrity check failed');
  const origin = versionOrigin(state.previewUrl, state.versionId);
  if (manifest.schema !== 'pcm-release-candidate-manifest/v1' || !Array.isArray(manifest.files) || !Array.isArray(plan.approvedChanges) || !plan.approvedChanges.length) fail('Candidate manifest or approved change list is incomplete');
  return { origin, versionId: state.versionId, candidateManifestSha256: expectedManifestSha256 };
}

export function productionOrigin() { return 'https://purelycanadianmovers.com'; }

export function assertPromotedProductionBinding({ plan, uploadedState, promotedState, expectedVersionId, expectedManifestSha256 }) {
  if (uploadedState.schema !== 'pcm-guarded-release-state/v1'
      || !['UPLOADED_VERIFIED_NOT_PROMOTED', 'UPLOADED_INCOMPLETE_NOT_PROMOTED'].includes(uploadedState.stage)
      || uploadedState.versionId !== expectedVersionId
      || uploadedState.candidateManifestSha256 !== expectedManifestSha256
      || uploadedState.candidateManifestSha256 !== plan.candidateManifestSha256) fail('Production collection does not match the uploaded candidate state');
  if (promotedState.schema !== 'pcm-guarded-release-state/v1'
      || promotedState.stage !== 'PROMOTED_VERIFIED'
      || promotedState.worker !== 'newpurely'
      || promotedState.versionId !== expectedVersionId
      || promotedState.productionVersionAfterPromotion !== expectedVersionId
      || promotedState.candidateManifestSha256 !== expectedManifestSha256
      || promotedState.candidateManifestSha256 !== plan.candidateManifestSha256
      || promotedState.postPromotionTrafficVerified !== true
      || promotedState.deploymentAuthorization !== 'CONSUMED_FOR_THIS_PROMOTION_ONLY'
      || !/^[a-f0-9]{64}$/i.test(promotedState.promotionAuthorizationSha256 ?? '')
      || promotedState.releasePlanSha256 !== plan.releasePlanSha256
      || resolve(promotedState.candidatePackage ?? '') !== resolve(plan.candidatePackage)
      || resolve(promotedState.candidateManifestPath ?? '') !== resolve(plan.candidateManifestPath)) {
    fail('Production collection requires the exact verified promotion record for this candidate');
  }
  return productionOrigin();
}

export function checkHttpResponse({ path, origin, responseUrl, status, redirected, redirectedFrom, body, expectedSha256, phase = 'preview' }) {
  if (!safePath(path)) fail('Preview probe path is invalid');
  if (!Buffer.isBuffer(body) || !body.length) fail(`HTTP response body is missing: ${path}`);
  const exactUrl = origin + path;
  const text = body.toString('utf8');
  if (isAccessLogin(responseUrl, text)) fail(`Cloudflare Access login was returned for ${path}`);
  if (status !== 200 || responseUrl !== exactUrl || redirected || redirectedFrom) fail(`Preview response was not a direct HTTP 200 for ${path}`);
  const bodySha256 = sha256(body);
  if (phase === 'preview' && expectedSha256 && bodySha256 !== expectedSha256) fail(`Preview response bytes do not match the candidate for ${path}`);
  if (!['preview', 'production'].includes(phase)) fail('Evidence phase must be preview or production');
  const result = { path, url: exactUrl, status, redirected: false, cloudflareAccessLogin: false, bodyBase64: body.toString('base64'), bodySha256 };
  if (phase === 'production') {
    const isHtml = path.endsWith('/') || /\.html?$/i.test(path);
    const compared = expectedSha256 ? verifyProductionHtml(body, expectedSha256, isHtml) : null;
    result.rawResponseSha256 = bodySha256;
    result.comparisonBodySha256 = compared?.comparisonSha256 ?? bodySha256;
    result.cloudflareInsightsBeaconApplied = compared?.cloudflareInsightsBeaconApplied ?? false;
    if (expectedSha256 && !compared) fail(`Production response bytes do not match the candidate for ${path}`);
  }
  return result;
}

/** Run every route-level HTTP expectation check, while allowing integrity/auth failures to throw immediately. */
export async function collectHttpRouteExpectationFailures(paths, verifyRoute) {
  if (!Array.isArray(paths) || typeof verifyRoute !== 'function') fail('HTTP route verification inputs are invalid');
  const failures = [];
  for (const path of paths) {
    const result = await verifyRoute(path);
    if (result?.failure) failures.push(result.failure);
  }
  return failures;
}

export function checkPreviewStylesheetResponse({ resourceType, ...args }) {
  if (resourceType !== 'stylesheet') fail(`Changed CSS was not captured from an actual stylesheet response: ${args.path}`);
  if (args.phase && args.phase !== 'preview') fail('Changed stylesheet response verification is preview-only');
  return { ...checkHttpResponse({ ...args, phase: 'preview' }), resourceType, captureMethod: 'rendered-stylesheet-response' };
}
export function checkProductionStylesheetResponse({ resourceType, ...args }) {
  if (resourceType !== 'stylesheet') fail(`Changed CSS was not captured from an actual stylesheet response: ${args.path}`);
  if (args.phase && args.phase !== 'production') fail('Production stylesheet response verification requires production phase');
  return { ...checkHttpResponse({ ...args, phase: 'production' }), resourceType, captureMethod: 'rendered-stylesheet-response' };
}

export function ensureOutsideCandidate(outputDir, candidatePackage) {
  const rel = relative(resolve(candidatePackage), resolve(outputDir));
  if (rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel))) fail('Evidence output must be outside the immutable candidate package');
}

export async function validateCandidateInventory(root, manifest) {
  if (manifest.schema !== 'pcm-release-candidate-manifest/v1' || !Array.isArray(manifest.files)) fail('Candidate manifest is incomplete or has an unknown schema');
  const expected = new Map();
  for (const record of manifest.files) {
    if (typeof record.path !== 'string' || record.path.includes('\\') || record.path.split('/').some(part => !part || part === '.' || part === '..') || !/^[a-f0-9]{64}$/i.test(record.sha256) || !Number.isSafeInteger(record.bytes) || record.bytes < 0 || expected.has(record.path)) fail('Candidate manifest contains an invalid or duplicate file record');
    expected.set(record.path, record);
  }
  const found = new Set();
  async function visit(directory, prefix = '') {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      const stats = await lstat(absolute);
      if (stats.isSymbolicLink()) fail(`Candidate package contains a symbolic link: ${relativePath}`);
      if (stats.isDirectory()) await visit(absolute, relativePath);
      else if (stats.isFile()) {
        const record = expected.get(relativePath);
        if (!record) fail(`Candidate package contains an unmanifested file: ${relativePath}`);
        const bytes = await readFile(absolute);
        if (bytes.length !== record.bytes || sha256(bytes) !== record.sha256) fail(`Candidate package file differs from its manifest: ${relativePath}`);
        found.add(relativePath);
      } else fail(`Candidate package contains an unsupported file type: ${relativePath}`);
    }
  }
  await visit(resolve(root));
  if (found.size !== expected.size) {
    const missing = [...expected.keys()].filter(path => !found.has(path));
    fail(`Candidate package is missing manifest files: ${missing.slice(0, 5).join(', ')}`);
  }
  return { filesVerified: found.size };
}

function requiredProbePaths(plan, assignments = null) {
  const paths = [...(assignments?.routes ?? plan.smokeRequirements?.routes ?? ['/'])];
  for (const change of plan.approvedChanges) {
    if (!change.path.startsWith('site-copy/') || change.path === 'site-copy/_redirects') continue;
    paths.push('/' + change.path.slice('site-copy/'.length));
  }
  const result = [...new Set(paths)];
  if (result.some(path => !safePath(path))) fail('A release route or changed asset path is unsafe');
  return result;
}

function manifestFile(manifest, path) { return manifest.files.find(file => file.path === path); }

async function loadRun(runDir, expectedVersionId, expectedManifestSha256, phase = 'preview') {
  const releaseDir = resolve(runDir, 'release');
  const plan = JSON.parse(await readFile(join(releaseDir, 'release-plan.json'), 'utf8'));
  const selectedState=await readGuardedUploadedState(releaseDir);
  const state=selectedState.baseState;
  const workflow = JSON.parse(await readFile(join(runDir, 'workflow.json'), 'utf8'));
  if (workflow.schema !== 'pcm-guarded-workflow/v1' || !Array.isArray(workflow.verificationFiles)) fail('Prepared source ownership evidence is missing');
  if (!workflow.selection?.path || !isAbsolute(workflow.selection.path) || sha256(await readFile(workflow.selection.path)) !== workflow.selection.sha256) fail('Accepted baseline selection evidence changed');
  const selected = await readAcceptedSelection(workflow.selection.path);
  if (selected.workerVersion !== plan.productionVersion || resolve(selected.baselinePath) !== resolve(plan.baselinePath) || resolve(selected.acceptancePath) !== resolve(plan.acceptancePath)
      || sha256(await readFile(plan.baselinePath)) !== plan.baselineSha256 || sha256(await readFile(plan.acceptancePath)) !== plan.acceptanceSha256) fail('Collector plan does not match the accepted production baseline');
  await validatePreparedWorkflowEvidence({runDir,workflow,plan});
  const manifestBytes = await readFile(plan.candidateManifestPath);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const binding = assertCandidateBinding({ plan, state, manifestBytes, manifest, expectedVersionId, expectedManifestSha256 });
  let origin = binding.origin;
  if (phase === 'production') {
    const promotedState = await readVerifiedPostPromotionState(releaseDir);
    origin = assertPromotedProductionBinding({ plan, uploadedState: state, promotedState, expectedVersionId, expectedManifestSha256 });
    const promotionAuthorization = await readFile(join(releaseDir, 'promotion-authorization.json'));
    if (sha256(promotionAuthorization) !== promotedState.promotionAuthorizationSha256) fail('Promotion authorization does not match the verified promotion record');
  } else if (phase !== 'preview') fail('Evidence phase must be preview or production');
  const inventory = await validateCandidateInventory(plan.candidatePackage, manifest);
  for (const change of plan.approvedChanges) {
    if (change.path === 'worker/index.mjs') {
      const record = manifestFile(manifest, change.path);
      if (!record) fail('Approved Worker source is absent from the candidate manifest');
      const workerBytes = await readFile(resolve(plan.candidatePackage, 'worker/index.mjs'));
      if (sha256(workerBytes) !== record.sha256) fail('Retained candidate Worker hash mismatch');
      continue;
    }
    if (!change.path.startsWith('site-copy/')) fail('Only approved site-copy assets and worker/index.mjs are supported');
    if (change.path.split('/').some(part => part === '.' || part === '..' || !part)) fail('Approved asset path is unsafe');
    const record = manifestFile(manifest, change.path);
    if (!record) fail(`Approved asset is absent from the candidate manifest: ${change.path}`);
    const candidateAsset = resolve(plan.candidatePackage, ...change.path.split('/'));
    const candidateRelative = relative(resolve(plan.candidatePackage), candidateAsset);
    if (candidateRelative.startsWith('..') || isAbsolute(candidateRelative)) fail('Approved asset escapes the candidate package');
    const bytes = await readFile(candidateAsset);
    if (sha256(bytes) !== record.sha256) fail(`Retained candidate asset hash mismatch: ${change.path}`);
  }
  const smokePolicy = await deriveSmokePolicy(plan, workflow.owners);
  const routePolicy = await deriveManusRetirementRoutePolicy(plan, { manifest, origin });
  return { releaseDir, plan, state, workflow, smokePolicy, routePolicy, manifest, ...binding, origin,
    releaseStatePath: selectedState.baseStatePath, releaseStateSha256: selectedState.baseStateSha256, ...inventory };
}

function safeOriginPath(value) {
  try { const u = new URL(value); return `${u.origin}${u.pathname}`; } catch { return '[URL unavailable]'; }
}

async function writeHashed(filePath, bytes) {
  await mkdir(dirname(filePath), { recursive: true });
  let target = filePath;
  try {
    await writeFile(target, bytes, { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const extension = target.match(/(\.[^.]+)$/)?.[1] ?? '';
    const stem = extension ? target.slice(0, -extension.length) : target;
    target = `${stem}-${cryptoRandomId()}${extension}`;
    await writeFile(target, bytes, { flag: 'wx' });
  }
  return { path: resolve(target), sha256: sha256(bytes) };
}

function cryptoRandomId() { return randomUUID().slice(0, 12); }

export async function writeBlockedRequestFailureEvidence({ outputDir, run, routePath, failureKind, formSubmitEventObserved, blockedRequests = [], interaction = null }) {
  if (!isAbsolute(outputDir) || !safePath(routePath) || !run?.versionId || !/^[a-f0-9]{64}$/i.test(run?.candidateManifestSha256 ?? '')
      || !['estimate-form-interaction', 'estimate-cta-navigation'].includes(failureKind)
      || ![true, false, null].includes(formSubmitEventObserved) || !Array.isArray(blockedRequests)) fail('Blocked-request failure evidence binding is invalid');
  const record = {
    schema: 'pcm-preview-blocked-request-failure/v1',
    candidateVersionId: run.versionId,
    candidateManifestSha256: run.candidateManifestSha256,
    productionVersionId: run.plan?.productionVersion ?? null,
    releasePlanSha256: run.plan?.releasePlanSha256 ?? null,
    releaseStateSha256: run.releaseStateSha256 ?? null,
    routePath,
    failureKind,
    formSubmitEventObserved,
    blockedRequestCount: blockedRequests.length,
    blockedRequests,
    interaction,
    observedAtUtc: new Date().toISOString(),
  };
  const path = join(outputDir, `blocked-request-failure-${sha256(Buffer.from(routePath)).slice(0, 12)}-${randomUUID()}.json`);
  return writeHashed(path, Buffer.from(JSON.stringify(record, null, 2) + '\n'));
}

export async function verifyNavigationActivation({ page, navigation, routePath, timeoutMs = 15000 }) {
  let link = navigation.link;
  const { href: expectedUrl } = navigation;
  let rawHref = await link.getAttribute('href').catch(() => null);
  let visible = await link.isVisible().catch(() => false);
  const scrollBefore = visible ? await link.boundingBox().catch(() => null) : null;
  const readScrollState = async () => visible ? await link.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return {
      scrollX: window.scrollX, scrollY: window.scrollY,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      inViewport: rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.top >= 0
        && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight,
    };
  }).catch(error => ({ error: sanitizeConsoleMessage(error?.message ?? error).slice(0, 300) })) : null;
  const scrollStateBefore = await readScrollState();
  let scrollError = null;
  let settledInViewport = false;
  let scrollStateAfter = null;
  let scrollRecovery = null;
  if (visible) {
    try {
      await link.scrollIntoViewIfNeeded({ timeout: timeoutMs });
      settledInViewport = await link.evaluate(element => new Promise(resolve => {
        const deadline = performance.now() + 8000;
        const inspect = () => {
          const rect = element.getBoundingClientRect();
          const inViewport = rect.width > 0 && rect.height > 0
            && rect.left >= 0 && rect.top >= 0
            && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight;
          if (inViewport) return resolve(true);
          if (performance.now() >= deadline) return resolve(false);
          setTimeout(inspect, 50);
        };
        requestAnimationFrame(inspect);
      }));
      scrollStateAfter = await readScrollState();
      if (!settledInViewport && scrollStateAfter?.inViewport === true && typeof navigation.resolveLink === 'function') {
        scrollRecovery = { initialError: 'viewport wait did not settle, but refreshed link geometry was in the viewport', reselected: false, retryError: null };
        try {
          const replacement = await navigation.resolveLink();
          const replacementHref = await replacement?.getAttribute('href').catch(() => null);
          const replacementVisible = await replacement?.isVisible().catch(() => false) ?? false;
          if (replacement && replacementHref === rawHref && replacementVisible) {
            link = replacement;
            visible = true;
            scrollRecovery.reselected = true;
            scrollStateAfter = await readScrollState();
            settledInViewport = scrollStateAfter?.inViewport === true;
            if (!settledInViewport) {
              scrollError = 'reselected link geometry was outside the viewport after the settling check';
              scrollRecovery.retryError = scrollError;
            }
          } else {
            scrollRecovery.retryError = replacement ? 'reselected link identity or visibility did not match' : 'matching link was not found after viewport-state mismatch';
            scrollError = scrollRecovery.retryError;
          }
        } catch (resolveError) {
          scrollRecovery.retryError = sanitizeConsoleMessage(resolveError?.message ?? resolveError).slice(0, 300);
          scrollError = `link re-resolution failed: ${scrollRecovery.retryError}`;
        }
      }
      if (!settledInViewport && !scrollError) scrollError = 'link remained outside the viewport after scrollIntoViewIfNeeded';
    } catch (error) {
      scrollError = sanitizeConsoleMessage(error?.message ?? error).slice(0, 500);
      scrollStateAfter = await readScrollState();
      if (/Element is not attached to the DOM/i.test(String(error?.message ?? error)) && typeof navigation.resolveLink === 'function') {
        scrollRecovery = { initialError: scrollError, reselected: false, retryError: null };
        try {
          const replacement = await navigation.resolveLink();
          const replacementHref = await replacement?.getAttribute('href').catch(() => null);
          const replacementVisible = await replacement?.isVisible().catch(() => false) ?? false;
          if (replacement && replacementHref === rawHref && replacementVisible) {
            link = replacement;
            visible = true;
            scrollRecovery.reselected = true;
            scrollError = null;
            scrollStateAfter = await readScrollState();
            settledInViewport = scrollStateAfter?.inViewport === true;
            if (!settledInViewport) {
              try {
                await link.scrollIntoViewIfNeeded({ timeout: timeoutMs });
                settledInViewport = await link.evaluate(element => new Promise(resolve => {
                  const deadline = performance.now() + 8000;
                  const inspect = () => {
                    const rect = element.getBoundingClientRect();
                    const inViewport = rect.width > 0 && rect.height > 0
                      && rect.left >= 0 && rect.top >= 0
                      && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight;
                    if (inViewport) return resolve(true);
                    if (performance.now() >= deadline) return resolve(false);
                    setTimeout(inspect, 50);
                  };
                  requestAnimationFrame(inspect);
                }));
                scrollStateAfter = await readScrollState();
                if (!settledInViewport) scrollError = 'reselected link remained outside the viewport after scrollIntoViewIfNeeded';
              } catch (retryError) {
                scrollError = sanitizeConsoleMessage(retryError?.message ?? retryError).slice(0, 500);
                scrollRecovery.retryError = scrollError;
                scrollStateAfter = await readScrollState();
              }
            }
          } else {
            scrollRecovery.retryError = replacement ? 'reselected link identity or visibility did not match' : 'matching link was not found after detachment';
            scrollError = `${scrollError}; ${scrollRecovery.retryError}`;
          }
        } catch (resolveError) {
          scrollRecovery.retryError = sanitizeConsoleMessage(resolveError?.message ?? resolveError).slice(0, 300);
          scrollError = `${scrollError}; link re-resolution failed: ${scrollRecovery.retryError}`;
        }
      }
    }
  }
  const enabled = await link.isEnabled().catch(() => false);
  const box = await link.boundingBox().catch(() => null);
  const scrollAfter = box;
  const activation = box ? await link.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    const style = getComputedStyle(element);
    return {
      receivesPointer: Boolean(hit && (hit === element || element.contains(hit))),
      pointerEvents: style.pointerEvents,
      ariaDisabled: element.getAttribute('aria-disabled'),
      tagName: element.tagName,
      text: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 100),
    };
  }).catch(() => null) : null;
  const navUrl = value => {
    const safe = safeDiagnosticUrl(value);
    try { const parsed = new URL(value); return { ...safe, hasQuery: Boolean(parsed.search), hasFragment: Boolean(parsed.hash) }; }
    catch { return safe; }
  };
  const diagnostics = () => JSON.stringify({
    route: routePath,
    selectedLink: { href: rawHref ? navUrl(new URL(rawHref, expectedUrl).href) : null, tagName: activation?.tagName ?? null, text: activation?.text ?? null, visible, enabled, boundingBox: box, pointerEvents: activation?.pointerEvents ?? null, ariaDisabled: activation?.ariaDisabled ?? null, receivesPointer: activation?.receivesPointer ?? false },
    scroll: { attempted: visible, before: scrollBefore, stateBefore: scrollStateBefore, after: scrollAfter, stateAfter: scrollStateAfter, settledInViewport, error: scrollError, recovery: scrollRecovery },
    expectedDestination: navUrl(expectedUrl),
    actualBrowserUrl: navUrl(page.url()),
  });
  if (scrollError || !visible || !enabled || !box || box.width <= 0 || box.height <= 0 || !settledInViewport || !activation?.receivesPointer || activation.pointerEvents === 'none' || activation.ariaDisabled === 'true') {
    fail(`Selected navigation link is not visible and interactive: ${diagnostics()}`);
  }
  try {
    await link.click();
    if (page.url() !== expectedUrl) {
      await page.waitForFunction(expected => location.href === expected, expectedUrl, { timeout: timeoutMs });
    }
  } catch (error) {
    fail(`Navigation activation failed: ${diagnostics()}; cause=${sanitizeConsoleMessage(error?.message ?? error).slice(0, 500)}`);
  }
  if (page.url() !== expectedUrl || new URL(page.url()).origin !== new URL(expectedUrl).origin) {
    fail(`Navigation destination mismatch: ${diagnostics()}`);
  }
  return { navigationSucceeded: true, destinationUrl: navUrl(expectedUrl), selectedLink: { href: rawHref ? navUrl(new URL(rawHref, expectedUrl).href) : null, tagName: activation.tagName, text: activation.text }, scrollRecovery };
}

export async function loadBrowserRouteAtDesktop(page, routePath, routeUrl) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const response = await page.goto(routeUrl, { waitUntil: 'domcontentloaded' });
  if (!response || response.status() !== 200 || response.url() !== routeUrl || response.request().redirectedFrom()) fail(`Browser route did not load directly: ${routePath}`);
  return response;
}

async function visibleOwnerReview(rl, label, screenshotPath) {
  const response = await rl.question(`${label}: inspect the visible page and saved screenshot (${screenshotPath}). Enter PASS if no blocking layout defect, or describe a defect: `);
  return response.trim().toUpperCase() === 'PASS' ? [] : [response.trim() || 'Owner did not confirm layout'];
}

async function importPlaywright() {
  const configured = process.env.PCM_PLAYWRIGHT_MODULE;
  const moduleUrl = configured
    ? (configured.startsWith('file:') ? configured : pathToFileURL(resolve(configured)).href)
    : 'file:///C:/Users/HP/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
  return import(moduleUrl);
}

export async function collectPreviewEvidence({ runDir, outputDir, expectedVersionId, expectedManifestSha256, expectedHomepageTitle, playwright, browserExecutable, cdpEndpoint, phase = 'preview', ask = visibleOwnerReview }) {
  if (!['preview', 'production'].includes(phase)) fail('Evidence phase must be preview or production');
  const run = await loadRun(resolve(runDir), expectedVersionId, expectedManifestSha256, phase);
  ensureOutsideCandidate(resolve(outputDir), run.plan.candidatePackage);
  const requiredChecks = run.smokePolicy?.checks;
  if (!Array.isArray(requiredChecks) || !requiredChecks.includes('browser') || !requiredChecks.includes('http') || requiredChecks.some(check => !['browser', 'http', 'submission', 'worker-redirect'].includes(check))) fail('Required backend delivery checks need their existing service evidence collector');
  const checkpointStore = await openPreviewCheckpointStore({
    outputDir: resolve(outputDir),
    context: {
      phase, worker: 'newpurely', versionId: run.versionId,
      candidateManifestSha256: run.candidateManifestSha256,
      releaseStatePath: run.releaseStatePath, releaseStateSha256: run.releaseStateSha256,
      releasePlanSha256: run.plan.releasePlanSha256, origin: run.origin,
    },
  });
  const browserPolicy = run.routePolicy.enabled ? { ...run.smokePolicy, routes: run.routePolicy.browserRoutes } : run.smokePolicy;
  const assignments = browserCheckAssignments(run.plan, browserPolicy, run.workflow.owners);
  const routePaths = assignments.routes;
  const firstRoutePath = routePaths[0];
  const firstRouteUrl = routeUrlForRun(run, firstRoutePath, phase);
  const firstExpectedTitle = await expectedTitleForRoute(run, firstRoutePath, expectedHomepageTitle);
  const manusPageviewContexts = new Map();
  for (const routePath of routePaths) {
    const relativeHtml = routePath === '/' ? 'site-copy/index.html' : `site-copy${routePath}index.html`;
    const html = await readFile(join(run.plan.candidatePackage, ...relativeHtml.split('/')), 'utf8');
    const runtimeTitle = routePath === firstRoutePath ? firstExpectedTitle : await expectedTitleForRoute(run, routePath, expectedHomepageTitle);
    manusPageviewContexts.set(routePath, expectedManusPageviewContext(html, { origin: run.origin, routePath, runtimeTitle }));
  }
  const manusDiagnosticContexts = new Map(manusPageviewContexts);
  const contactHtmlPath = join(run.plan.candidatePackage, 'site-copy', 'contact', 'index.html');
  try {
    const contactHtml = await readFile(contactHtmlPath, 'utf8');
    const contextsWithManus = [...manusPageviewContexts.values()].filter(Boolean);
    const websiteIds = new Set(contextsWithManus.map(item => item.websiteId));
    const sharedManusContext = websiteIds.size === 1 ? contextsWithManus[0] : null;
    const contactTitle = pageIdentity(contactHtml).title;
    if (sharedManusContext && contactTitle) manusDiagnosticContexts.set('/contact/', {
      origin: run.origin, hostname: new URL(run.origin).hostname, routePath: '/contact/',
      websiteId: sharedManusContext.websiteId, titles: [contactTitle],
    });
  } catch { /* an unavailable Contact source leaves the diagnostic context unresolved */ }
  const firstRouteRequiresTitle = (assignments.byRoute[firstRoutePath] ?? []).includes('page-title');
  if (firstRouteRequiresTitle && !firstExpectedTitle) fail(`The required runtime title expectation is missing for ${firstRoutePath}`);
  stdout.write(`Required exact ${phase} starting URL: ${firstRouteUrl}\n`);
  if (firstRouteRequiresTitle) stdout.write('Required starting title: exact candidate runtime title\n');
    const testRows = [];
    const submissionRows = [];
  const evidenceFiles = [];
  const probes = [];
  const browserErrors = [];
  const requiredCheckpointIds = [];
  const httpFailure = async ({ path, checkpointId, scope, expectedRedirect = null, status = null, location = null, responseUrl = null, redirectFollowed = false, cloudflareAccessLogin = false, reason, fatal = true }) => {
    const record = {
      schema: 'pcm-preview-http-failure/v1', status: 'FAIL', phase,
      versionId: run.versionId, candidateManifestSha256: run.candidateManifestSha256,
      releasePlanSha256: run.plan.releasePlanSha256, route: path,
      expected: expectedRedirect
        ? { kind: 'redirect', status: expectedRedirect.status, destinationOrigin: expectedRedirect.destinationOrigin, destinationPath: expectedRedirect.destinationPath, external: expectedRedirect.external, destinationHasQuery: expectedRedirect.destinationHasQuery, locationSha256: expectedRedirect.locationSha256 }
        : { kind: 'direct', status: 200, url: run.origin + path },
      actual: { initialStatus: status, location: sanitizeHttpLocation(location, run.origin), finalUrl: responseUrl ? safeOriginPath(responseUrl) : null, redirectObserved: Number.isInteger(status) && status >= 300 && status < 400, redirectFollowed, cloudflareAccessLogin },
      failureReason: reason, observedAtUtc: timestamp(),
    };
    const diagnostic = await writeHashed(join(outputDir, 'http-failure-' + sha256(Buffer.from(path)).slice(0, 12) + '-' + randomUUID() + '.json'), Buffer.from(JSON.stringify(record, null, 2) + '\n'));
    await checkpointStore.save(checkpointId, scope, 'FAIL', { diagnosticPath: diagnostic.path, diagnosticSha256: diagnostic.sha256 }, [diagnostic]);
    const failure = { path, reason, diagnosticPath: diagnostic.path };
    if (fatal) fail('HTTP verification failed for ' + path + ': ' + reason + '; sanitized failure evidence: ' + diagnostic.path);
    return failure;
  };
  async function checkpointed(id, route, viewport, producer) {
    requiredCheckpointIds.push(id);
    const scope = { route, viewport };
    if (viewport === '390x844' || viewport === '1440x900') await checkpointStore.reassessOwnerApprovedOverlayCheckpoint(id, scope);
    const saved = await resumeOrRunPreviewCheck({ store: checkpointStore, id, scope, run: producer });
    for (const row of saved.rows ?? []) testRows.push(row);
    evidenceFiles.push(...(saved.evidenceFiles ?? []));
    return saved;
  }
  const timestamp = () => new Date().toISOString();
  const { chromium } = playwright;
  if (!chromium?.launch || (cdpEndpoint && !chromium.connectOverCDP)) fail('Playwright Chromium launch or CDP support is unavailable');

  const executablePath = browserExecutable ?? process.env.PCM_BROWSER_EXECUTABLE ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser = cdpEndpoint
    ? await connectToAuthorizedCdp(chromium, cdpEndpoint)
    : await chromium.launch({ headless: false, executablePath });
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    let context, page;
    if (cdpEndpoint) {
      ({ context, page } = await waitForCdpTarget(browser, firstRouteUrl, phase, { expectedTitle: firstRouteRequiresTitle ? firstExpectedTitle : null }));
    } else {
      context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
      page = await context.newPage();
      // Preview requires Access authentication before guards are installed; production must
      // install the existing request/form guards before its first navigation.
      if (phase === 'preview') {
        await page.goto(firstRouteUrl, { waitUntil: 'domcontentloaded' });
        stdout.write('\nA visible browser is open at the protected preview. Complete Cloudflare Access sign-in in that browser only. Do not enter credentials in this terminal. Return here and press Enter after the exact preview route loads.\n');
        await rl.question('Press Enter after the preview page has loaded: ');
      }
    }

    // Block mutating requests and stop form submits before page handlers can advance the estimate flow.
    let blockedMutationRequests = 0;
    const blockedRequestDiagnostics = [];
    const backgroundAnalyticsRequests = [];
    const attributedBackgroundAnalyticsErrors = [];
    const pendingNetworkRumRequestIds = [];
    const rumDiagnosticsAwaitingNetworkId = [];
    const pendingManusNetworkRequestIds = [];
    const manusDiagnosticsAwaitingNetworkId = [];
    const rejectedManusAwaitingNetworkId = [];
    const abortedRumNetworkRequestIds = new Set();
    const rumDiagnosticByNetworkRequestId = new Map();
    let collectorAction = 'page-loaded';
    let activeRoutePath = routePaths[0];
    const diagnosticSession = await context.newCDPSession(page);
    await diagnosticSession.send('Network.enable');
    await diagnosticSession.send('Log.enable');
    diagnosticSession.on('Network.requestWillBeSent', event => {
      if (isExactManusSend(event.request.method, event.request.url)) {
        const url = event.request.url;
        const diagnosticIndex = manusDiagnosticsAwaitingNetworkId.findIndex(item => item.origin === 'https://manus-analytics.com' && item.path === '/api/send');
        if (diagnosticIndex >= 0) {
          const [diagnostic] = manusDiagnosticsAwaitingNetworkId.splice(diagnosticIndex, 1);
          diagnostic.networkRequestId = String(event.requestId);
          diagnostic.requestInitiator = safeManusInitiatorEvidence(event.initiator);
          abortedRumNetworkRequestIds.add(String(event.requestId));
          rumDiagnosticByNetworkRequestId.set(String(event.requestId), diagnostic);
        } else {
          const rejectedIndex = rejectedManusAwaitingNetworkId.findIndex(item => item.url === url);
          if (rejectedIndex >= 0) {
            const [rejected] = rejectedManusAwaitingNetworkId.splice(rejectedIndex, 1);
            rejected.diagnostic.requestInitiator = safeManusInitiatorEvidence(event.initiator);
            rejected.diagnostic.networkRequestId = String(event.requestId);
          } else pendingManusNetworkRequestIds.push({ url, requestId: String(event.requestId), initiator: safeManusInitiatorEvidence(event.initiator) });
        }
        return;
      }
      if (!classifyBlockedMutationRequest({ phase, origin: run.origin, method: event.request.method, url: event.request.url }).countsAsEstimateBlock) {
        const diagnostic = rumDiagnosticsAwaitingNetworkId.shift();
        const requestId = String(event.requestId);
        if (diagnostic) {
          diagnostic.networkRequestId = requestId;
          abortedRumNetworkRequestIds.add(requestId);
          rumDiagnosticByNetworkRequestId.set(requestId, diagnostic);
        } else pendingNetworkRumRequestIds.push(requestId);
      }
    });
    diagnosticSession.on('Log.entryAdded', ({ entry }) => {
      if (entry.level !== 'error') return;
      if (isAttributedAbortedBackgroundAnalyticsNetworkError(entry, { phase, origin: run.origin, abortedNetworkRequestIds: abortedRumNetworkRequestIds })) {
        const diagnostic = rumDiagnosticByNetworkRequestId.get(String(entry.networkRequestId));
        attributedBackgroundAnalyticsErrors.push({
          source: entry.source,
          message: sanitizeConsoleMessage(entry.text),
          request: { method: diagnostic?.method ?? 'POST', origin: diagnostic?.origin ?? run.origin, path: diagnostic?.path ?? '/cdn-cgi/rum' },
          networkRequestId: String(entry.networkRequestId),
          route: diagnostic?.route ?? activeRoutePath,
          classification: 'expected-aborted-background-analytics',
        });
        return;
      }
      const diagnostic = { type: 'console', message: sanitizeConsoleMessage(entry.text) };
      if (!isBrowserExtensionDiagnostic({ url: entry.url })) browserErrors.push(diagnostic);
    });
    await context.route('**/*', route => {
      const request = route.request();
      if (['GET', 'HEAD'].includes(request.method())) return route.continue();
      let initiatorContext = null;
      try { initiatorContext = request.frame().url(); } catch { /* service worker or detached frame */ }
      let postData = null;
      try { postData = request.postData(); } catch { /* unavailable body fails closed for Manus classification */ }
      const isManusSend = isExactManusSend(request.method(), request.url());
      const initiatorPath = safeDiagnosticUrl(initiatorContext).path;
      const expectedPage = manusPageviewContexts.get(activeRoutePath);
      const diagnosticExpectedPage = manusDiagnosticContexts.get(initiatorPath) ?? expectedPage;
      const candidateManusPages = [...manusDiagnosticContexts.values()].filter(Boolean);
      const pendingManusIndex = isManusSend ? pendingManusNetworkRequestIds.findIndex(item => item.url === request.url()) : -1;
      const requestInitiator = pendingManusIndex >= 0 ? pendingManusNetworkRequestIds[pendingManusIndex].initiator : null;
      const classification = classifyBlockedMutationRequest({ phase, origin: run.origin, method: request.method(), url: request.url(),
        resourceType: request.resourceType(), initiatorContext, requestInitiator, postData, expectedPage: diagnosticExpectedPage,
        candidatePages: candidateManusPages, collectorAction });
      const diagnostic = { ...blockedRequestDiagnostic(request, { collectorAction, initiatorContext, postData, expectedPage: diagnosticExpectedPage,
        requestInitiator, candidatePages: candidateManusPages }), ...classification, blocked: true };
      if (!classification.countsAsEstimateBlock) {
        let requestId = null;
        if (isManusSend) {
          const pendingIndex = pendingManusNetworkRequestIds.findIndex(item => item.url === request.url());
          if (pendingIndex >= 0) {
            const pending = pendingManusNetworkRequestIds.splice(pendingIndex, 1)[0];
            requestId = pending.requestId;
            diagnostic.requestInitiator = pending.initiator;
          }
          else manusDiagnosticsAwaitingNetworkId.push(diagnostic);
        } else requestId = pendingNetworkRumRequestIds.shift();
        if (requestId) {
          diagnostic.networkRequestId = requestId;
          abortedRumNetworkRequestIds.add(requestId);
          rumDiagnosticByNetworkRequestId.set(requestId, diagnostic);
        } else rumDiagnosticsAwaitingNetworkId.push(diagnostic);
        diagnostic.route = activeRoutePath;
        backgroundAnalyticsRequests.push(diagnostic);
        return abortCollectorBlockedRequest(route);
      }
      if (isManusSend) {
        const pendingIndex = pendingManusNetworkRequestIds.findIndex(item => item.url === request.url());
        if (pendingIndex >= 0) {
          const pending = pendingManusNetworkRequestIds.splice(pendingIndex, 1)[0];
          diagnostic.requestInitiator = pending.initiator;
          diagnostic.networkRequestId = pending.requestId;
        } else rejectedManusAwaitingNetworkId.push({ url: request.url(), diagnostic });
      }
      blockedMutationRequests++;
      blockedRequestDiagnostics.push(diagnostic);
      return abortCollectorBlockedRequest(route);
    });
    const blockFormSubmit = () => {
      window.__pcmPreviewSubmitAttempts = 0;
      document.addEventListener('submit', event => {
        if (window.__pcmAllowPreviewGetSubmit === true && String(event.target?.method ?? '').toUpperCase() === 'GET') {
          window.__pcmAllowPreviewGetSubmit = false;
          return;
        }
        window.__pcmPreviewSubmitAttempts++;
        event.preventDefault();
        event.stopImmediatePropagation();
      }, true);
    };
    await page.addInitScript(blockFormSubmit);
    await page.evaluate(blockFormSubmit);
    page.on('pageerror', error => {
      const diagnostic = { type: 'pageerror', message: sanitizeConsoleMessage(error.message), stack: sanitizeConsoleMessage(error.stack ?? '') };
      if (!isBrowserExtensionDiagnostic(diagnostic)) browserErrors.push({ type: 'pageerror', message: sanitizeConsoleMessage(error.message) });
    });

    const changedStylesheetPaths = new Set(run.plan.approvedChanges
      .map(change => change.path)
      .filter(path => path.startsWith('site-copy/') && /\.css$/i.test(path))
      .map(path => '/' + path.slice('site-copy/'.length)));
    const stylesheetResponses = new Map();
    if (changedStylesheetPaths.size) {
      page.on('response', response => {
        let path;
        try { path = new URL(response.url()).pathname; } catch { return; }
        if (changedStylesheetPaths.has(path) && response.request().resourceType() === 'stylesheet') {
          stylesheetResponses.set(path, { response, bodyCapture: beginResponseBodyCapture(response) });
        }
      });
      // Capture the approved CSS as the browser actually loads it from a route
      // whose retained candidate HTML references that stylesheet. Navigating to
      // the CSS URL as a document can change its bytes through text decoding.
      for (const path of changedStylesheetPaths) {
        const routeHtmlEntries = await Promise.all(routePaths.map(async route => {
          const candidatePath = route === '/' ? 'site-copy/index.html' : `site-copy${route}${route.endsWith('/') ? 'index.html' : ''}`;
          const htmlPath = resolve(run.plan.candidatePackage, ...candidatePath.split('/'));
          return { route, html: await readFile(htmlPath, 'utf8') };
        }));
        const sourceRoute = findStylesheetRoute(routeHtmlEntries, path);
        if (!sourceRoute) fail(`No required preview route references the changed stylesheet ${path}`);
        await page.goto(run.origin + sourceRoute, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(expected => [...document.styleSheets].some(sheet => sheet.href === expected), run.origin + path, { timeout: 15000 });
        if (!stylesheetResponses.has(path)) fail(`No actual stylesheet response was captured from the rendered route for ${path}`);
      }
      await page.goto(firstRouteUrl, { waitUntil: 'domcontentloaded' });
    }

    if (!cdpEndpoint && phase === 'production') {
      await page.goto(firstRouteUrl, { waitUntil: 'domcontentloaded' });
      stdout.write('\nA visible browser is open at the public production route. Do not enter credentials in this terminal. Return here and press Enter after the exact production route loads.\n');
      await rl.question('Press Enter after the production page has loaded: ');
    }
    await waitForPageStartupMetadata(page, firstRouteUrl, { expectedTitle: firstRouteRequiresTitle ? firstExpectedTitle : null });
    if (page.url() !== firstRouteUrl) fail(`Owner authentication did not return to the exact ${phase} route (${JSON.stringify(classifyBrowserUrl(page.url()))})`);
    const firstTitle = await page.title();
    if (/sign in|access/i.test(firstTitle)) fail('Cloudflare Access sign-in page is not route evidence');

    const httpAssignments = { routes: run.routePolicy.enabled ? run.routePolicy.httpRoutes : assignments.routes };
    const paths = requiredProbePaths(run.plan, httpAssignments);
    const httpFailures = await collectHttpRouteExpectationFailures(paths, async path => {
      const checkpointId = 'http:' + path;
      const scope = { route: path, viewport: 'network' };
      const resumed = await checkpointStore.get(checkpointId, scope);
      requiredCheckpointIds.push(checkpointId);
      if (resumed) {
        probes.push(resumed.probe);
        return null;
      }
      const stylesheetPath = changedStylesheetPaths.has(path);
      const requestUrl = run.origin + path;
      let response, body, location = null;
      if (stylesheetPath) {
        const captured = stylesheetResponses.get(path);
        if (!captured) fail('No actual stylesheet response was captured from the rendered route for ' + path);
        response = captured.response;
        body = await resolveCapturedResponseBody(captured.bodyCapture, path);
      } else {
        try {
          response = await context.request.get(requestUrl, { maxRedirects: 0, headers: { 'Cache-Control': 'no-cache' } });
        } catch (error) {
          await httpFailure({ path, checkpointId, scope, reason: 'Initial GET failed: ' + sanitizeConsoleMessage(error?.message ?? 'network error') });
        }
      }
      if (!response) await httpFailure({ path, checkpointId, scope, reason: 'No initial HTTP response was captured' });
      const status = response.status(), responseUrl = response.url();
      location = response.headers()?.location ?? null;
      const expectedRedirect = run.routePolicy.redirects.find(item => item.sourcePath === path);
      if (expectedRedirect) {
        const observed = inspectRedirectObservation({ status, location, origin: run.origin, expected: expectedRedirect });
        const redirectFollowed = responseUrl !== requestUrl;
        if (!observed.passed || redirectFollowed) {
          let failedBody;
          try { failedBody = await responseBody(response, path); }
          catch (error) { await httpFailure({ path, checkpointId, scope, expectedRedirect, status, location, responseUrl, redirectFollowed, reason: 'Mismatch response body could not be checked for authentication or integrity: ' + sanitizeConsoleMessage(error?.message ?? error) }); }
          if (status === 401 || status === 403 || isAccessLoginLocation(location, run.origin) || isAccessLogin(responseUrl, failedBody.toString('utf8'))) {
            await httpFailure({ path, checkpointId, scope, expectedRedirect, status, location, responseUrl, redirectFollowed, cloudflareAccessLogin: true, reason: 'Cloudflare Access or security response interrupted the required redirect probe' });
          }
          return { failure: await httpFailure({ path, checkpointId, scope, expectedRedirect, status, location, responseUrl, redirectFollowed, reason: observed.reason ?? 'The HTTP client followed an unexpected redirect', fatal: false }) };
        }
        const probe = {
          path, url: requestUrl, status, responseType: 'redirect', redirected: true, redirectFollowed: false, finalUrl: null,
          cloudflareAccessLogin: false,
          versionId: run.versionId, candidateManifestSha256: run.candidateManifestSha256, releasePlanSha256: run.plan.releasePlanSha256,
          expectedRedirect: { status: expectedRedirect.status, destinationOrigin: expectedRedirect.destinationOrigin, destinationPath: expectedRedirect.destinationPath, external: expectedRedirect.external, destinationHasQuery: expectedRedirect.destinationHasQuery, locationSha256: expectedRedirect.locationSha256 },
          actualRedirect: observed.actual,
        };
        await checkpointStore.save(checkpointId, scope, 'PASS', { probe, evidenceFiles: [] }, []);
        probes.push(probe);
        return null;
      }
      if (!body) {
        try { body = await responseBody(response, path); }
        catch (error) { await httpFailure({ path, checkpointId, scope, status, location, responseUrl, reason: 'Initial response body read failed: ' + sanitizeConsoleMessage(error?.message ?? 'body unavailable') }); }
      }
      const accessLogin = isAccessLogin(responseUrl, body);
      if (accessLogin || status === 401 || status === 403 || isAccessLoginLocation(location, run.origin)) {
        await httpFailure({ path, checkpointId, scope, status, location, responseUrl, redirectFollowed: responseUrl !== requestUrl, cloudflareAccessLogin: true, reason: 'Cloudflare Access or security response interrupted the required direct-page probe' });
      }
      if (status !== 200 || responseUrl !== requestUrl || location) {
        const reason = accessLogin ? 'Cloudflare Access login response was returned'
          : status !== 200 ? 'Expected direct HTTP 200, received HTTP ' + status
            : responseUrl !== requestUrl ? 'Initial response URL differs from the requested route'
              : 'Unexpected Location header on a direct page route';
        return { failure: await httpFailure({ path, checkpointId, scope, status, location, responseUrl, redirectFollowed: responseUrl !== requestUrl, reason, fatal: false }) };
      }
      const candidatePath = path.endsWith('/') ? 'site-copy' + path + 'index.html' : 'site-copy' + path;
      const record = manifestFile(run.manifest, candidatePath);
      const responseArgs = {
        path, origin: run.origin, responseUrl, status,
        redirected: false, redirectedFrom: false, body,
        expectedSha256: record?.sha256, phase,
      };
      let probe;
      try {
        probe = stylesheetPath
          ? phase === 'production'
            ? checkProductionStylesheetResponse({ ...responseArgs, resourceType: response.request().resourceType() })
            : checkPreviewStylesheetResponse({ ...responseArgs, resourceType: response.request().resourceType() })
          : checkHttpResponse(responseArgs);
      } catch (error) {
        await httpFailure({ path, checkpointId, scope, status, location, responseUrl, reason: 'HTTP response integrity check failed: ' + sanitizeConsoleMessage(error?.message ?? error) });
      }
      const bodyFile = await writeHashed(join(outputDir, 'http-' + sha256(Buffer.from(path)).slice(0, 12) + (stylesheetPath ? '.css' : '.html')), body);
      const checkpointProbe = { ...probe, bodyEvidencePath: bodyFile.path, bodyEvidenceSha256: bodyFile.sha256 };
      const checkpointEvidence = { path: bodyFile.path, sha256: bodyFile.sha256 };
      await checkpointStore.save(checkpointId, scope, 'PASS', { probe: checkpointProbe, evidenceFiles: [checkpointEvidence] }, [checkpointEvidence]);
      probes.push(checkpointProbe);
      return null;
    });
    if (httpFailures.length) {
      const details = httpFailures.map(item => `${item.path}: ${item.reason} (diagnostic ${item.diagnosticPath})`).join('\n');
      fail(`HTTP verification failed for ${httpFailures.length} route(s); browser verification was not started:\n${details}`);
    }

    for (const routePath of routePaths) {
      activeRoutePath = routePath;
      const routeUrl = routeUrlForRun(run, routePath, phase);
      const response = await loadBrowserRouteAtDesktop(page, routePath, routeUrl);
      const routeLoad = await checkpointed(`browser:${routePath}:route-load`, routePath, '1440x900', async () => {
        const identityPath = join(outputDir, `identity-${sha256(Buffer.from(routePath)).slice(0, 12)}.png`);
        const identityFile = await writeHashed(identityPath, await captureScreenshot(page, { fullPage: false }));
        return { value: { identityFile }, evidenceFiles: [identityFile] };
      });
      const identityFile = routeLoad.value.identityFile;
      const expectedPath = candidateHtmlPath(routePath);
      const expectedBytes = await readFile(join(run.plan.candidatePackage, ...expectedPath.split('/')));
      const expected = pageIdentity(expectedBytes.toString('utf8'));
      const env = { browser: 'Chromium', version: browser.version(), platform: `${platformName()} ${platformRelease()} (${process.arch})` };
      const evidenceRef = file => [{ path: file.path, sha256: file.sha256 }];
      const row = (name, extra, file = identityFile) => ({ name, route: routePath, url: routeUrl, status: 'PASS', versionId: run.versionId, candidateManifestSha256: run.candidateManifestSha256, verifiedAtUtc: timestamp(), browserEnvironment: env, evidenceFiles: evidenceRef(file), ...extra });
      const routeChecks = assignments.byRoute[routePath] ?? [];
      const isNewStaticPage = assignments.newStaticRoutes.includes(routePath);
      const expectedTitle = expectedBrowserTitle({ routePath, baselineTitle: expected.title, expectedHomepageTitle });
      if (routeChecks.includes('page-title') || routeChecks.includes('page-h1')) await checkpointed(`browser:${routePath}:page-title-h1`, routePath, '1440x900', async () => {
        if (routeChecks.includes('page-title')) await waitForPageStartupMetadata(page, routeUrl, { expectedTitle });
        const actualTitle = await page.title();
        const actualH1s = await page.locator('h1').allTextContents();
        const actualH1 = actualH1s.length === 1 ? actualH1s[0].replace(/\s+/g, ' ').trim() : '';
        const rows = [];
        if (routeChecks.includes('page-title')) rows.push(row('page-title', { status: actualTitle === expectedTitle && Boolean(expectedTitle) ? 'PASS' : 'FAIL', expected: expectedTitle, actual: actualTitle, passed: actualTitle === expectedTitle && Boolean(expectedTitle) }));
        if (routeChecks.includes('page-h1')) rows.push(row('page-h1', { status: actualH1 === expected.h1 && Boolean(expected.h1) ? 'PASS' : 'FAIL', actual: actualH1, passed: actualH1 === expected.h1 && Boolean(expected.h1) }));
        return { rows };
      });

      if (isNewStaticPage) {
        const candidatePath = `site-copy${routePath}index.html`;
        const candidateFile = manifestFile(run.manifest, candidatePath);
        const routeProbe = probes.find(probe => probe.path === routePath);
        const responseBytes = routeProbe?.bodyEvidencePath ? await readFile(routeProbe.bodyEvidencePath) : Buffer.alloc(0);
        const actualSha256 = sha256(responseBytes);
        await checkpointed(`browser:${routePath}:candidate-content`, routePath, '1440x900', async () => ({ rows: [row('candidate-content', { status: candidateFile && actualSha256 === candidateFile.sha256 ? 'PASS' : 'FAIL', actualSha256, expectedSha256: candidateFile?.sha256 ?? null })] }));

        await checkpointed(`browser:${routePath}:illustration-rendered`, routePath, '1440x900', async () => {
          const illustration = page.locator('svg[role="img"]');
          const illustrationCount = await illustration.count();
          let illustrationData = { visible: false, width: 0, height: 0, accessible: false };
          if (illustrationCount === 1) {
            illustrationData = await illustration.evaluate(element => {
              const rect = element.getBoundingClientRect();
              const labels = (element.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
              const accessible = labels.length > 0 && labels.every(id => document.getElementById(id)?.textContent?.trim());
              return { visible: rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility !== 'hidden', width: rect.width, height: rect.height, accessible };
            });
          }
          const illustrationShot = await writeHashed(join(outputDir, `illustration-${sha256(Buffer.from(routePath)).slice(0, 12)}.png`), await captureScreenshot(page, { fullPage: false }));
          return { rows: [row('illustration-rendered', { ...illustrationData, status: illustrationCount === 1 && illustrationData.visible && illustrationData.accessible ? 'PASS' : 'FAIL' }, illustrationShot)] };
        });

        await checkpointed(`browser:${routePath}:charity-link`, routePath, '1440x900', async () => {
          const charityLink = page.locator('a[href="https://christmasbureau.com/"]');
          const charityLinkCount = await charityLink.count();
          const linkVisible = charityLinkCount === 1 && await charityLink.isVisible().catch(() => false);
          const linkTarget = charityLinkCount === 1 ? await charityLink.getAttribute('target') : null;
          const linkRel = charityLinkCount === 1 ? (await charityLink.getAttribute('rel') ?? '').split(/\s+/) : [];
          return { rows: [row('charity-link', { status: linkVisible && linkTarget === '_blank' && linkRel.includes('noopener') && linkRel.includes('noreferrer') ? 'PASS' : 'FAIL', href: charityLinkCount === 1 ? await charityLink.getAttribute('href') : null, visible: linkVisible, target: linkTarget, rel: linkRel })] };
        });
      }

      if (routeChecks.includes('navigation')) {
        await checkpointed(`browser:${routePath}:navigation`, routePath, '1440x900', async () => {
          const links = await page.locator('a[href]').all();
          let navigation = null;
          for (const link of links) {
            const href = await link.getAttribute('href');
            if (!href) continue;
            if ((await link.getAttribute('target'))?.toLowerCase() === '_blank') continue;
            let destination; try { destination = new URL(href, routeUrl); } catch { continue; }
            if (destination.origin !== run.origin || destination.href === routeUrl || destination.hash) continue;
            if (!(await link.isVisible().catch(() => false))) continue;
            const selectedText = await link.evaluate(element => (element.textContent ?? '').replace(/\s+/g, ' ').trim()).catch(() => '');
            navigation = {
              link,
              href: destination.href,
              resolveLink: async () => {
                if (!selectedText) return null;
                const candidates = await page.locator('a[href]').all();
                for (const candidate of candidates) {
                  if (await candidate.getAttribute('href') !== href) continue;
                  const text = await candidate.evaluate(element => (element.textContent ?? '').replace(/\s+/g, ' ').trim()).catch(() => '');
                  if (text === selectedText && await candidate.isVisible().catch(() => false)) return candidate;
                }
                return null;
              },
            };
            break;
          }
          if (!navigation) fail(`No visible same-origin navigation link exists on ${routePath}`);
          let activation;
          try { activation = await verifyNavigationActivation({ page, navigation, routePath }); }
          catch (error) {
            const failureEvidence = {
              kind: 'navigation-failure', route: routePath, viewport: { width: 1440, height: 900 },
              versionId: run.versionId, candidateManifestSha256: run.candidateManifestSha256,
              releaseStateSha256: run.releaseStateSha256, diagnostic: sanitizeConsoleMessage(error.message), observedAtUtc: timestamp(),
            };
            const diagnosticFile = await writeHashed(join(outputDir, `navigation-failure-${sha256(Buffer.from(routePath)).slice(0, 12)}-${randomUUID()}.json`), Buffer.from(JSON.stringify(failureEvidence, null, 2) + '\n'));
            evidenceFiles.push(diagnosticFile);
            throw error;
          }
          const navScreenshot = await writeHashed(join(outputDir, `navigation-${sha256(Buffer.from(routePath)).slice(0, 12)}.png`), await captureScreenshot(page, { fullPage: false }));
          return { rows: [row('navigation', { status: 'PASS', ...activation }, navScreenshot)] };
        });
        await page.goto(routeUrl, { waitUntil: 'domcontentloaded' });
      }

      if (routeChecks.includes('changed-content')) {
        await checkpointed(`browser:${routePath}:changed-content`, routePath, '1440x900', async () => {
          const expectedChange = run.smokePolicy.riskAssessment?.content;
          let observed = {};
          if (expectedChange?.kind === 'footer-link-added') {
            const exact = page.locator(`footer a[href="${expectedChange.href}"]`);
            if (await exact.count() !== 1) fail(`Expected changed footer link is missing or duplicated on ${routePath}`);
            const actualLabel = (await exact.textContent())?.replace(/\s+/g, ' ').trim() ?? '';
            const target = await exact.getAttribute('target'), rel = (await exact.getAttribute('rel') ?? '').split(/\s+/);
            if (actualLabel !== expectedChange.label || target !== '_blank' || !rel.includes('noopener') || !rel.includes('noreferrer') || !(await exact.isVisible())) fail(`Changed content does not match the approved destination or accessibility requirements on ${routePath}`);
            await exact.scrollIntoViewIfNeeded();
            observed = { changedContentObserved: true, observedHref: await exact.getAttribute('href'), observedLabel: actualLabel };
          } else if (expectedChange?.kind === 'static-text-updated') {
            const exact = page.getByText(expectedChange.after, { exact: true });
            if (await exact.count() !== 1 || !(await exact.isVisible())) fail(`Expected changed text is missing or duplicated on ${routePath}`);
            await exact.scrollIntoViewIfNeeded();
            observed = { changedContentObserved: true, observedText: expectedChange.after };
          } else fail('Verified low-risk change has no supported content assertion');
          const contentShot = await writeHashed(join(outputDir, `changed-content-${sha256(Buffer.from(routePath)).slice(0, 12)}.png`), await captureScreenshot(page, { fullPage: false }));
          return { rows: [row('changed-content', observed, contentShot)] };
        });
      }

      if (routeChecks.includes('estimate-form')) {
        const estimateResult = await checkpointed(`browser:${routePath}:estimate-form`, routePath, '1440x900', async () => {
        const form = page.locator('form').filter({ has: page.getByRole('button', { name: ESTIMATE_FORM_ACTION_NAME }) }).first();
        try { await form.waitFor({ state: 'attached', timeout: 5000 }); }
        catch { fail(`Estimate form control is missing on ${routePath}`); }
        collectorAction = 'estimate-form-interaction';
        const safeResult = await exerciseEstimateFormSafely(form, page, routeUrl, () => blockedMutationRequests, () => blockedRequestDiagnostics, action => { collectorAction = action; }, async evidence =>
          writeBlockedRequestFailureEvidence({ outputDir, run, ...evidence }));
        collectorAction = 'estimate-form-interaction-complete';
        const formScreenshot = await writeHashed(join(outputDir, `estimate-form-${sha256(Buffer.from(routePath)).slice(0, 12)}.png`), await captureScreenshot(page, { fullPage: false }));
        let handoffDetails = {};
        let submissionEvidence = null;
        if (requiredChecks.includes('submission')) {
          const action = await form.getAttribute('action'), method = await form.getAttribute('method') ?? 'GET';
          const from = await form.locator('[name="from"]').inputValue(), to = await form.locator('[name="to"]').inputValue();
          const homeSizeControl = form.locator('[name="homeSize"]');
          if (!(await homeSizeControl.inputValue())) await homeSizeControl.selectOption({ index: 1 });
          const homeSize = await homeSizeControl.inputValue();
          await page.evaluate(() => { window.__pcmAllowPreviewGetSubmit = true; });
          const handoffResponse = await Promise.all([
            page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }),
            form.evaluate(element => element.requestSubmit()),
          ]).then(([response]) => response);
          if (!handoffResponse) fail(`Estimate form produced no GET response on ${routePath}`);
          const handoff = validateEstimateHandoff({ origin: run.origin, routePath, formAction: action, formMethod: method, from, to, homeSize, requestMethod: handoffResponse.request().method(), requestUrl: handoffResponse.request().url(), responseUrl: handoffResponse.url(), responseStatus: handoffResponse.status() });
          handoffDetails = { getHandoffObserved: true, formValues: { from, to, homeSize }, handoff };
          submissionEvidence = await writeHashed(join(outputDir, `submission-${sha256(Buffer.from(routePath)).slice(0, 12)}.png`), await captureScreenshot(page, { fullPage: false }));
        }
        const estimateRow = row('estimate-form', { ...safeResult, ...handoffDetails }, formScreenshot);
        const rows = [estimateRow];
        let submissionRow = null;
        if (requiredChecks.includes('submission')) {
          submissionRow = { ...estimateRow, name: 'estimate-get-handoff', method: handoffDetails.handoff.method, expectedResponseObserved: true, evidenceFiles: [{ path: submissionEvidence.path, sha256: submissionEvidence.sha256 }] };
        }
        return { rows, value: { submissionRow }, evidenceFiles: [formScreenshot, ...(submissionEvidence ? [submissionEvidence] : [])] };
        });
        if (estimateResult.value?.submissionRow) {
          submissionRows.push(estimateResult.value.submissionRow);
          await page.goto(routeUrl, { waitUntil: 'domcontentloaded' });
        }
      }

      if (routeChecks.includes('estimate-cta-navigation')) {
        await checkpointed(`browser:${routePath}:estimate-cta-navigation`, routePath, '1440x900', async () => {
          let evidenceRow;
          try {
            const selected=await findEstimateCta(page,routeUrl,run.origin);
            if(!selected)fail(`Visible actionable estimate CTA to /contact/ is missing on ${routePath}`);
            const {locator:cta,accessibleName,href:rawHref}=selected;
            if((await cta.getAttribute('target'))==='_blank')fail(`Estimate CTA must navigate within the protected browser on ${routePath}`);
            const blockedMutationsBefore=blockedMutationRequests;
            const blockedDiagnosticsBefore=blockedRequestDiagnostics.length;
            collectorAction='estimate-cta-navigation';
            const screenshot=await writeHashed(join(outputDir,`estimate-cta-${sha256(Buffer.from(routePath)).slice(0,12)}.png`),await captureScreenshot(page,{fullPage:false}));
            const response=await Promise.all([
              page.waitForNavigation({waitUntil:'domcontentloaded',timeout:20000}),
              cta.click({timeout:5000}),
            ]).then(([observed])=>observed);
            if(!response)fail(`Estimate CTA produced no document navigation on ${routePath}`);
            const destinationUrl=page.url();
            const formSubmitEventObserved=await page.evaluate(()=>Number(window.__pcmPreviewSubmitAttempts||0)>0).catch(()=>null);
            const ctaBlockedRequests=blockedRequestDiagnostics.slice(blockedDiagnosticsBefore).map(item=>({ ...item, formSubmitEventObserved }));
            let blockedFailureEvidence=null;
            if(blockedMutationRequests!==blockedMutationsBefore){
              blockedFailureEvidence=await writeBlockedRequestFailureEvidence({outputDir,run,routePath,failureKind:'estimate-cta-navigation',
                formSubmitEventObserved:formSubmitEventObserved===true?true:formSubmitEventObserved===false?false:null,
                blockedRequests:ctaBlockedRequests,
                interaction:{accessibleName,href:safeDiagnosticUrl(new URL(rawHref,routeUrl).href),navigationObserved:true,
                  requestMethod:response.request().method(),requestUrl:safeDiagnosticUrl(response.request().url()),
                  destinationUrl:safeDiagnosticUrl(destinationUrl),responseStatus:response.status(),returnedToOriginalPage:false}});
            }
            await page.goto(routeUrl,{waitUntil:'domcontentloaded'});
            const restoredToRoute=page.url()===routeUrl;
            if(blockedMutationRequests!==blockedMutationsBefore)fail(`Estimate CTA interaction caused a blocked mutating request on ${routePath}; sanitized failure evidence: ${blockedFailureEvidence.path} (sha256=${blockedFailureEvidence.sha256})`);
            const observed={accessibleName,visible:true,actionable:true,interactionPerformed:true,navigationSucceeded:true,href:new URL(rawHref,routeUrl).href,requestUrl:response.request().url(),destinationUrl,requestMethod:response.request().method(),responseStatus:response.status(),restoredToRoute,estimateSubmitted:false,customerDataTransmitted:false};
            validateEstimateCtaNavigationEvidence(routePath,observed,{origin:run.origin});
            evidenceRow=row('estimate-cta-navigation',observed,screenshot);
          } finally {
            if(page.url()!==routeUrl)await page.goto(routeUrl,{waitUntil:'domcontentloaded'});
          }
          return {rows:[evidenceRow]};
        });
      }

      if (routeChecks.includes('chatbot-input')) {
        await checkpointed(`browser:${routePath}:chatbot-input`, routePath, '1440x900', async () => {
        const chatButton = page.getByRole('button', { name: /open chat assistant/i });
        await page.evaluate(() => {
          const estimate = document.querySelector('#estimate');
          const targetTop = estimate
            ? estimate.getBoundingClientRect().bottom + window.scrollY + 32
            : document.body.scrollHeight;
          window.scrollTo({ top: targetTop, behavior: 'instant' });
        });
        await chatButton.waitFor({ state: 'visible', timeout: 10000 });
        await page.waitForFunction(() => {
          const button = document.querySelector('button[aria-label="Open chat assistant"]');
          if (!button) return false;
          const style = getComputedStyle(button);
          const rect = button.getBoundingClientRect();
          return !button.disabled && style.display !== 'none' && style.visibility === 'visible'
            && style.pointerEvents !== 'none' && rect.width > 0 && rect.height > 0;
        }, undefined, { timeout: 10000 });
        await chatButton.click();
        const inputCandidates = await page.locator('textarea, input[type="text"], [contenteditable="true"]').all();
        let chatInput;
        for (const candidate of inputCandidates) if (await candidate.isVisible().catch(() => false)) chatInput = candidate;
        if (!chatInput) fail(`Chatbot input did not open on ${routePath}`);
        await chatInput.fill('preview smoke test');
        const accepted = (await chatInput.getAttribute('value').catch(() => null)) === 'preview smoke test'
          || (await chatInput.textContent()) === 'preview smoke test'
          || await chatInput.evaluate(element => element.value === 'preview smoke test' || element.textContent === 'preview smoke test');
        const chatScreenshot = await writeHashed(join(outputDir, `chatbot-input-${sha256(Buffer.from(routePath)).slice(0, 12)}.png`), await captureScreenshot(page, { fullPage: false }));
        await chatInput.fill('');
        return { rows: [row('chatbot-input', { status: accepted ? 'PASS' : 'FAIL', opened: true, textInputAccepted: Boolean(accepted), messageSent: false, requestSubmissionBlocked: true }, chatScreenshot)] };
        });
      }

      if (routeChecks.includes('desktop-layout')) {
        await page.goto(routeUrl, { waitUntil: 'domcontentloaded' });
        await page.setViewportSize({ width: 1440, height: 900 });
        await checkpointed(`browser:${routePath}:desktop-layout`, routePath, '1440x900', async () => {
          await page.evaluate(() => document.fonts.ready);
          const desktopMetrics = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, titleVisible: Boolean(document.querySelector('h1')?.getBoundingClientRect().width) }));
          const desktopShot = await writeHashed(join(outputDir, `desktop-${sha256(Buffer.from(routePath)).slice(0, 12)}.png`), await captureScreenshot(page, { fullPage: false }));
          const desktopDefects = [];
          if (desktopMetrics.scrollWidth > desktopMetrics.width + 2 || !desktopMetrics.titleVisible) desktopDefects.push('Horizontal overflow or missing visible page heading');
          const review = await ask(rl, 'Desktop layout review (do not fail solely for geometric overlap involving the sticky estimate bar, chat button, or Call button; retain failures for inaccessible controls or other defects)', desktopShot.path);
          const reassessed = reassessOwnerApprovedOverlayFindings(review);
          desktopDefects.push(...reassessed.blocking);
          return { rows: [row('desktop-layout', { status: desktopDefects.length ? 'FAIL' : 'PASS', viewport: { width: desktopMetrics.width, height: desktopMetrics.height }, blockingDefects: desktopDefects, ...(reassessed.accepted.length ? { ownerApprovedNonBlockingFindings: reassessed.accepted } : {}) }, desktopShot)] };
        });
      }

      if (routeChecks.includes('mobile-layout')) {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(routeUrl, { waitUntil: 'domcontentloaded' });
        await checkpointed(`browser:${routePath}:mobile-layout`, routePath, '390x844', async () => {
          await page.evaluate(() => document.fonts.ready);
          const mobileMetrics = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, titleVisible: Boolean(document.querySelector('h1')?.getBoundingClientRect().width) }));
          const mobileShot = await writeHashed(join(outputDir, `mobile-${sha256(Buffer.from(routePath)).slice(0, 12)}.png`), await captureScreenshot(page, { fullPage: false }));
          const mobileDefects = [];
          if (mobileMetrics.scrollWidth > mobileMetrics.width + 2 || !mobileMetrics.titleVisible) mobileDefects.push('Horizontal overflow or missing visible page heading');
          const review = await ask(rl, 'Mobile layout review (do not fail solely for geometric overlap involving the sticky estimate bar, chat button, or Call button; retain failures for inaccessible controls or other defects)', mobileShot.path);
          const reassessed = reassessOwnerApprovedOverlayFindings(review);
          mobileDefects.push(...reassessed.blocking);
          return { rows: [row('mobile-layout', { status: mobileDefects.length ? 'FAIL' : 'PASS', viewport: { width: mobileMetrics.width, height: mobileMetrics.height }, blockingDefects: mobileDefects, ...(reassessed.accepted.length ? { ownerApprovedNonBlockingFindings: reassessed.accepted } : {}) }, mobileShot)] };
        });
      }

      if (routeChecks.includes('console-errors')) {
        // Scope this check to a fresh load of the candidate route. Earlier navigation
        // checks can visit unrelated routes in the same tab, and browser extensions
        // can inject scripts that fail independently of the candidate page.
        browserErrors.length = 0;
        // Third-party analytics can keep the network perpetually active on this
        // page. The console check needs a fresh candidate document, not network
        // quiescence; wait for DOM readiness, then observe the settled app briefly.
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(routeUrl, { waitUntil: 'domcontentloaded' });
        const consoleCheck = await checkpointed(`browser:${routePath}:console-errors`, routePath, '1440x900', async () => {
          await page.waitForTimeout(500);
          const errorsPath = join(outputDir, `console-${sha256(Buffer.from(routePath)).slice(0, 12)}.json`);
          const consoleBytes = Buffer.from(JSON.stringify(browserErrors, null, 2) + '\n');
          const consoleFile = await writeHashed(errorsPath, consoleBytes);
          const routeBackgroundRequests = backgroundAnalyticsRequests.filter(item => item.route === routePath);
          const routeAttributedErrors = attributedBackgroundAnalyticsErrors.filter(item => item.route === routePath);
          return { rows: [row('console-errors', { status: browserErrors.length ? 'FAIL' : 'PASS', materialErrors: [...browserErrors], attributedBackgroundAnalyticsErrors: routeAttributedErrors }, consoleFile)], value: { backgroundAnalyticsRequests: routeBackgroundRequests, attributedBackgroundAnalyticsErrors: routeAttributedErrors } };
        });
        backgroundAnalyticsRequests.push(...(consoleCheck.value?.backgroundAnalyticsRequests ?? []));
        attributedBackgroundAnalyticsErrors.push(...(consoleCheck.value?.attributedBackgroundAnalyticsErrors ?? []));
        browserErrors.length = 0;
      }
    }

    for (const routePath of routePaths) {
      const names = testRows.filter(row => row.route === routePath).map(row => row.name);
      const expectedNames = [...(assignments.byRoute[routePath] ?? []), ...(assignments.newStaticRoutes.includes(routePath) ? assignments.pageChecks : [])];
      if (expectedNames.some(name => names.filter(item => item === name).length !== 1)) fail(`Browser evidence is incomplete or duplicated for ${routePath}`);
    }

    if (testRows.some(test => test.status !== 'PASS' || test.passed === false || test.blockingDefects?.length || test.materialErrors?.length)) {
      fail(`One or more required preview checks failed: ${testRows.filter(test => test.status !== 'PASS' || test.passed === false || test.blockingDefects?.length || test.materialErrors?.length).map(test => `${test.route}:${test.name}`).join(', ')}`);
    }
    let redirectRef = null, redirectArtifact = null;
    if (requiredChecks.includes('worker-redirect')) {
      const expected = run.workflow.redirectChecks;
      if (!Array.isArray(expected) || !expected.length) fail('Worker redirect smoke policy has no hash-bound redirect destinations');
      const tests = [], evidenceFiles = [];
      for (const item of expected) {
        const sourcePath = item.sourcePath;
        const checkpointId = `worker-redirect:${sourcePath}`;
        const scope = { route: sourcePath, viewport: 'network' };
        const resumed = await checkpointStore.get(checkpointId, scope);
        requiredCheckpointIds.push(checkpointId);
        if (resumed) {
          tests.push(resumed.test);
          evidenceFiles.push(...(resumed.evidenceFiles ?? []));
          continue;
        }
        const search = '?pcm_probe=1&repeat=a&repeat=b&encoded=%2F';
        const response = await context.request.get(run.origin + sourcePath + search, { maxRedirects: 0 });
        const location = response.headers()['location'] ?? null;
        const passed = verifyWorkerRedirectObservation({ origin: run.origin, sourcePath, destinationPath: item.destinationPath, status: response.status(), location, expectedSearch: search });
        const proof = { sourcePath, destinationPath: item.destinationPath, status: response.status(), location, expectedSearch: search, passed, observedAtUtc: timestamp() };
        const proofPath = join(outputDir, `worker-redirect-${sha256(Buffer.from(sourcePath)).slice(0,12)}.json`);
        const proofBytes = Buffer.from(JSON.stringify(proof, null, 2) + '\n');
        const proofRef = await writeHashed(proofPath, proofBytes); evidenceFiles.push(proofRef);
        const testRecord = { name: 'worker-redirect', sourcePath, destinationPath: item.destinationPath, status: passed ? 'PASS' : 'FAIL', versionId: run.versionId, candidateManifestSha256: run.candidateManifestSha256, url: run.origin + sourcePath, verifiedAtUtc: proof.observedAtUtc, browserEnvironment: { browser: 'Chromium', version: browser.version(), platform: `${platformName()} ${platformRelease()} (${process.arch})` }, evidenceFiles: [proofRef], observedAtUtc: proof.observedAtUtc };
        await checkpointStore.save(checkpointId, scope, passed ? 'PASS' : 'FAIL', { test: testRecord, evidenceFiles: [proofRef] }, [proofRef]);
        tests.push(testRecord);
      }
      redirectArtifact = { kind: 'worker-redirect', versionId: run.versionId, candidateManifestSha256: run.candidateManifestSha256, origin: run.origin, status: tests.every(t => t.status === 'PASS') ? 'PASS' : 'FAIL', verifiedAtUtc: timestamp(), browserEnvironment: { browser: 'Chromium', version: browser.version(), platform: `${platformName()} ${platformRelease()} (${process.arch})` }, evidenceFiles, tests };
      if (redirectArtifact.status !== 'PASS') fail('One or more required Worker redirect checks failed');
    }
    if (requiredChecks.includes('submission')) {
      const requiredEstimateRoutes = routePaths.filter(route => assignments.byRoute[route]?.includes('estimate-form'));
      if (!requiredEstimateRoutes.length || submissionRows.length !== requiredEstimateRoutes.length || submissionRows.some(test => test.status !== 'PASS')) fail('Candidate estimate GET evidence is incomplete for required routes');
    }
    await checkpointStore.require(requiredCheckpointIds);
    const collectedFreshness = await checkpointStore.freshness();
    if (redirectArtifact) {
      const artifactPath = join(outputDir, 'worker-redirect-artifact.json'), artifactBytes = Buffer.from(JSON.stringify(redirectArtifact, null, 2) + '\n');
      const artifactFile = await writeHashed(artifactPath, artifactBytes);
      redirectRef = { path: artifactFile.path, sha256: artifactFile.sha256 };
    }
    const browserArtifact = {
      kind: 'browser', versionId: run.versionId, candidateManifestSha256: run.candidateManifestSha256,
      origin: run.origin, riskClassification: run.smokePolicy.classification, status: testRows.every(test => test.passed !== false && test.status === 'PASS' && (!test.blockingDefects || !test.blockingDefects.length) && (!test.materialErrors || !test.materialErrors.length)) ? 'PASS' : 'FAIL',
      verifiedAtUtc: timestamp(), browserEnvironment: { browser: 'Chromium', version: browser.version(), platform: `${platformName()} ${platformRelease()} (${process.arch})` },
      evidenceFiles: [...new Map(evidenceFiles.map(file => [file.path, file])).values()], routes: routePaths, browserInteractionPerformed: true, tests: testRows,
      backgroundAnalyticsRequests: [...new Map(backgroundAnalyticsRequests.map(item => [JSON.stringify(item), item])).values()],
      attributedBackgroundAnalyticsErrors: [...new Map(attributedBackgroundAnalyticsErrors.map(item => [JSON.stringify(item), item])).values()],
    };
    for (const test of testRows) if (test.passed === false || (test.blockingDefects?.length ?? 0) || (test.materialErrors?.length ?? 0)) test.status = 'FAIL';
    const browserArtifactPath = join(outputDir, 'browser-artifact.json');
    const browserArtifactBytes = Buffer.from(JSON.stringify(browserArtifact, null, 2) + '\n');
    const browserArtifactFile = await writeHashed(browserArtifactPath, browserArtifactBytes);
    const browserRef = { path: browserArtifactFile.path, sha256: browserArtifactFile.sha256 };
    const actualBrowserArtifactPath = browserArtifactFile.path;
    let submissionRef = null;
    if (requiredChecks.includes('submission')) {
      const artifact = { kind: 'submission', versionId: run.versionId, candidateManifestSha256: run.candidateManifestSha256, origin: run.origin, status: 'PASS', verifiedAtUtc: timestamp(), browserEnvironment: { browser: 'Chromium', version: browser.version(), platform: `${platformName()} ${platformRelease()} (${process.arch})` }, evidenceFiles: submissionRows.flatMap(test => test.evidenceFiles), requestSubmitted: true, expectedResponseObserved: true, tests: submissionRows };
      const file = join(outputDir, 'submission-artifact.json'), bytes = Buffer.from(JSON.stringify(artifact, null, 2) + '\n');
      const submissionFile = await writeHashed(file, bytes); submissionRef = { path: submissionFile.path, sha256: submissionFile.sha256 };
    }
      const smoke = {
      schema: 'pcm-release-smoke/v1', phase, worker: 'newpurely', versionId: run.versionId,
      candidateManifestSha256: run.candidateManifestSha256, riskClassification: run.smokePolicy.classification, origin: run.origin, verifiedAtUtc: timestamp(),
      freshnessPolicy: {
        id: collectedFreshness.policyId,
        checkpointStoreSha256: collectedFreshness.checkpointStoreSha256,
        collectionStartedAtUtc: collectedFreshness.collectionStartedAtUtc,
        collectionCompletedAtUtc: collectedFreshness.collectionCompletedAtUtc,
        assertionPolicySha256: evidenceAssertionPolicySha256({
          policy: browserPolicy, assignments,
          expectedHttpPaths: [...new Set([...(run.routePolicy.enabled ? run.routePolicy.httpRoutes : assignments.routes), ...run.plan.approvedChanges.filter(change => change.path.startsWith('site-copy/') && change.path !== 'site-copy/_redirects').map(change => '/' + change.path.slice(10))])],
          routePolicy: run.routePolicy, plan: run.plan,
        }),
      },
      probes, checks: [
        { name: 'http', status: probes.length === requiredProbePaths(run.plan, httpAssignments).length ? 'PASS' : 'FAIL' },
        { name: 'browser', status: browserArtifact.status, artifact: browserRef },
        ...(requiredChecks.includes('worker-redirect') ? [{ name: 'worker-redirect', status: redirectArtifact.status, artifact: redirectRef }] : []),
        ...(submissionRef ? [{ name: 'submission', status: 'PASS', artifact: submissionRef }] : []),
      ],
    };
    const requestedSmokePath = join(outputDir, `${phase}-evidence.json`);
    const smokeFile = await writeHashed(requestedSmokePath, Buffer.from(JSON.stringify(smoke, null, 2) + '\n'));
    const smokePath = smokeFile.path;
    if (smoke.checks.some(check => check.status !== 'PASS')) return { status: 'BLOCKED', reason: 'One or more observed checks failed; evidence was preserved for review', outputDir: resolve(outputDir), smokePath: resolve(smokePath), browserArtifactPath: resolve(browserArtifactPath) };
    const checked = await validateSmoke({ evidencePath: resolve(smokePath), plan: run.plan, state: run.state, phase, policyOverride: run.smokePolicy, sourceOwners: run.workflow.owners, expectedHomepageTitle, releaseDir: run.releaseDir });
    return { status: 'PASS', riskClassification: checked.classification, browserChecks: checked.browserChecks, evidencePath: resolve(smokePath), browserArtifactPath: resolve(actualBrowserArtifactPath), verifiedAtUtc: checked.verifiedAtUtc, outputDir: resolve(outputDir), versionId: run.versionId, candidateManifestSha256: run.candidateManifestSha256, candidateFilesVerified: run.filesVerified, probes: probes.map(({ path, status, bodyEvidenceSha256, bodySha256, rawResponseSha256, comparisonBodySha256, cloudflareInsightsBeaconApplied }) => ({ path, status, bodyEvidenceSha256, bodySha256, ...(phase === 'production' ? { rawResponseSha256, comparisonBodySha256, cloudflareInsightsBeaconApplied } : {}) })) };
  } finally {
    rl.close();
    if (cdpEndpoint) await disconnectCdp(browser);
    else await browser.close();
  }
}

export function parseCollectorArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!['--run-dir', '--output-dir', '--version-id', '--manifest-sha256', '--cdp-endpoint', '--phase', '--expected-homepage-title'].includes(key)) fail(`Unknown argument: ${key}`);
    const value = argv[++i];
    if (!value || value.startsWith('--')) fail(`Missing value for ${key}`);
    options[key.slice(2).replaceAll('-', '')] = value;
  }
  if (!options.rundir || !options.outputdir || !options.versionid || !/^[a-f0-9]{64}$/i.test(options.manifestsha256 ?? '')) fail('Usage: node tools/deployment-preflight/collect-preview-evidence.mjs --run-dir DIR --output-dir DIR --version-id UUID --manifest-sha256 SHA256 [--phase preview|production] [--cdp-endpoint http://127.0.0.1:9222]');
  options.phase ??= 'preview';
  if (!['preview', 'production'].includes(options.phase)) fail('Evidence phase must be preview or production');
  if (!isAbsolute(options.rundir) || !isAbsolute(options.outputdir)) fail('Run and evidence output directories must be absolute paths');
  if (options.cdpendpoint) options.cdpendpoint = validateCdpEndpoint(options.cdpendpoint);
  return { runDir: options.rundir, outputDir: options.outputdir, expectedVersionId: options.versionid, expectedManifestSha256: options.manifestsha256.toLowerCase(), expectedHomepageTitle: options.expectedhomepagetitle, cdpEndpoint: options.cdpendpoint, phase: options.phase };
}

async function main(argv) {
  const options = parseCollectorArgs(argv);
  const playwright = await importPlaywright();
  const result = await collectPreviewEvidence({ ...options, playwright });
  stdout.write(JSON.stringify(result, null, 2) + '\n');
  if (result.status !== 'PASS') process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch(error => {
    // Error text is sanitized by the helpers; never print headers, cookies, or auth query strings.
    console.error(sanitizeConsoleMessage(error.message));
    process.exitCode = 1;
  });
}
