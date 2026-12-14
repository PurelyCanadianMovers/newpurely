import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const siteRoot = process.env.PCM_QA_SITE_ROOT;
const playwrightPath = process.env.PLAYWRIGHT_PATH ?? "C:/Users/HP/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs";
const routes = [
  { path: "/vancouver-to-seattle-movers/", from: "Vancouver, BC", to: "Seattle, WA" },
  { path: "/seattle-to-vancouver-movers/", from: "Seattle, WA", to: "Vancouver, BC" },
];

test("Vancouver/Seattle candidate estimate forms hand off selected route data by same-origin GET only", { skip: !siteRoot && "Invoked by guarded workflow with an isolated candidate" }, async (t) => {
  const { chromium } = await import(pathToFileURL(playwrightPath).href);
  const root = resolve(siteRoot);
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://127.0.0.1");
      if (url.pathname === "/contact/") {
        assert.equal(request.method, "GET", "contact stub accepts only a non-mutating GET handoff");
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        response.end("<!doctype html><title>Local contact stub</title>");
        return;
      }
      assert.equal(request.method, "GET", "candidate page and assets use GET");
      const relative = url.pathname.replace(/^\/+/, "").replace(/\/$/, "/index.html");
      const file = resolve(root, relative);
      assert.ok(file.startsWith(root + sep), "candidate request stays inside the isolated package");
      const info = await stat(file);
      assert.ok(info.isFile());
      response.writeHead(200, { "content-type": file.endsWith(".html") ? "text/html; charset=utf-8" : "application/octet-stream" });
      response.end(await readFile(file));
    } catch {
      response.writeHead(404);
      response.end("not found");
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const executablePath = process.env.PCM_BROWSER_EXECUTABLE ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
  const browser = await chromium.launch({ executablePath, headless: true });
  t.after(() => browser.close());

  const changed = JSON.parse(process.env.PCM_QA_CHANGED_PATHS ?? "[]").sort();
  assert.deepEqual(changed, routes.map((route) => `site-copy${route.path}index.html`).sort());
  const moveDate = "2027-06-15";

  for (const route of routes) {
    const page = await browser.newPage();
    const requests = [];
    page.on("request", (request) => requests.push({ method: request.method(), url: request.url() }));
    await page.route("**/*", (handler) => new URL(handler.request().url()).origin === origin ? handler.continue() : handler.abort());
    const response = await page.goto(`${origin}${route.path}`, { waitUntil: "domcontentloaded" });
    assert.equal(response.status(), 200, `${route.path} candidate response`);

    const form = page.locator("form.pcm-estimate-form");
    assert.equal(await form.count(), 1);
    assert.equal(await form.getAttribute("action"), "/contact/");
    assert.equal((await form.getAttribute("method")).toLowerCase(), "get");
    assert.equal(await form.locator('[name="from"]').inputValue(), route.from);
    assert.equal(await form.locator('[name="to"]').inputValue(), route.to);
    await form.locator('[name="homeSize"]').selectOption({ label: "2 bedroom" });
    await form.locator('[name="moveDate"]').fill(moveDate);
    const [handoffResponse] = await Promise.all([
      page.waitForNavigation({ waitUntil: "domcontentloaded" }),
      form.locator('button[type="submit"]').click(),
    ]);
    assert.equal(handoffResponse?.status(), 200, `${route.path} local contact stub response`);

    const handoff = new URL(page.url());
    assert.equal(handoff.origin, origin);
    assert.equal(handoff.pathname, "/contact/");
    assert.equal(handoff.searchParams.get("from"), route.from);
    assert.equal(handoff.searchParams.get("to"), route.to);
    assert.equal(handoff.searchParams.get("homeSize"), "2 bedroom");
    assert.equal(handoff.searchParams.get("moveDate"), moveDate);
    assert.ok(requests.some((request) => request.method === "GET" && new URL(request.url).pathname === "/contact/"));
    assert.deepEqual(requests.filter((request) => request.method !== "GET"), [], "no POST or other mutating request");
    assert.deepEqual(requests.filter((request) => /\/api\//i.test(new URL(request.url).pathname)), [], "no API submission");
    await page.close();
  }
});
