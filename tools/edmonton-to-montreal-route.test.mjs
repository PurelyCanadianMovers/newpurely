import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { buildEdmontonToMontrealRoute, resolveEdmontonToMontrealFaqs } from "./build-edmonton-to-montreal-route.mjs";
import { edmontonToMontrealRoute } from "./edmonton-to-montreal-route-data.mjs";

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const digest = (value) => createHash("sha256").update(value).digest("hex");

async function filesUnder(root, prefix = "") {
  const result = [];
  for (const item of await readdir(join(root, prefix), { withFileTypes: true })) {
    const rel = join(prefix, item.name);
    if (item.isDirectory()) result.push(...await filesUnder(root, rel));
    else result.push(rel.split(sep).join("/"));
  }
  return result.sort();
}

test("renders approved route facts, SEO, form, FAQ and structured data from independent data", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "pcm-em-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { html } = await buildEdmontonToMontrealRoute({ outputRoot: temp });
  const committedRoute = await readFile(resolve(sourceRoot, "site-copy/edmonton-to-montreal-movers/index.html"), "utf8");
  assert.equal(html, committedRoute, "independent route generation reproduces the owner-approved checked-in payload byte-for-byte");
  const approvedTemplate = await readFile(resolve(sourceRoot, "tools/templates/edmonton-to-montreal-route.html"), "utf8");
  const approvedFaqSchema = approvedTemplate.match(/<script type="application\/ld\+json" id="pcm-step62-route-faq-schema">([\s\S]*?)<\/script>/);
  assert.ok(approvedFaqSchema, "accepted template contains the effective FAQ schema baseline");
  const baselineFaqs = JSON.parse(approvedFaqSchema[1]).mainEntity.map(({ name, acceptedAnswer }) => [name, acceptedAnswer.text]);
  assert.deepEqual(baselineFaqs, resolveEdmontonToMontrealFaqs(), "route data preserves the accepted effective FAQ content");
  assert.ok(html.includes(`<title data-pcm-authoritative-route-title="${edmontonToMontrealRoute.title.replaceAll("&", "&amp;")}">${edmontonToMontrealRoute.title.replaceAll("&", "&amp;")}</title>`));
  assert.match(html, /<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">/);
  assert.match(html, /<link rel="canonical" id="canonical-tag" href="https:\/\/purelycanadianmovers\.com\/edmonton-to-montreal-movers\/">/);
  assert.match(html, /<h1>Edmonton to Montreal Moving Cost, Prices &amp; Transit Time<\/h1>/);
  assert.match(html, /Edmonton–Montreal Route at a Glance/);
  assert.match(html, /approximately 3,500 km/);
  assert.match(html, /\$2,450–\$14,300\+/);
  assert.match(html, /Book before December 31, 2026/);
  assert.match(html, /value="Edmonton, AB"/);
  assert.match(html, /value="Montreal, QC"/);
  assert.match(html, /action="\/contact\/"/);
  assert.match(html, /href="tel:18774856683"/);
  assert.match(html, /\/assets\/static-nav\.js/);
  assert.match(html, /\/assets\/static-chat\.js/);
  assert.match(html, /Family-owned since 1991/);
  assert.match(html, /Great Canadian Van Lines/);
  assert.match(html, /Declared Value Protection, and zero deductible/);
  assert.match(html, /fresh start in Quebec/);
  assert.match(html, /national agent-network support to coordinate your long-distance move/);
  assert.match(html, /business\. Your move is coordinated/);
  assert.ok(html.includes("Ask your building manager about loading-dock hours and elevator booking windows before confirming delivery."));
  assert.match(html, /Understand Quebec Sales Taxes/);
  assert.match(html, /QST\) of 9\.975%/);
  assert.match(html, /Société de l'assurance automobile du Québec/);
  assert.match(html, /French is the official and common language of Quebec/);
  assert.match(html, /https:\/\/www\.revenuquebec\.ca\//);
  assert.match(html, /https:\/\/saaq\.gouv\.qc\.ca\//);
  assert.match(html, /https:\/\/www\.quebec\.ca\//);
  assert.doesNotMatch(html, /Quebec has no PST|River Valley|90 days after establishing Quebec residency|edmonton-to-victoria-movers/);
  assert.match(html, /href="\/edmonton-long-distance-movers\/"/);
  assert.match(html, /href="\/montreal-long-distance-movers\/"/);
  assert.ok(html.includes(edmontonToMontrealRoute.heroDescription));
  assert.match(html, /Not a broker\. No subcontractors\./);
  assert.match(html, /EdmontonToMontrealMovers\.tsx:278[^>]*>No subcontractors — your crew handles your move start to finish/);
  assert.match(html, /<li>No subcontractors<\/li>/);
  assert.doesNotMatch(html, /EdmontonToMontrealMovers\.tsx:278[^>]*>No moving brokers or random subcontractors/);
  assert.doesNotMatch(html, /<li>No moving brokers or random subcontractors<\/li>/);
  assert.match(html, /written estimate/i);
  assert.doesNotMatch(html, /Moving Cost Breakdown|fully insured|guaranteed price|binding estimate|binding price/i);
  assert.doesNotMatch(html, /pcm-step62-montreal-edmonton-runtime|<script[^>]+type="module"/i);

  const schemaMatch = html.match(/<script type="application\/ld\+json" id="pcm-step62-route-faq-schema">([\s\S]*?)<\/script>/);
  assert.ok(schemaMatch, "FAQ schema is present");
  const schema = JSON.parse(schemaMatch[1]);
  assert.equal(schema["@type"], "FAQPage");
  assert.deepEqual(schema.mainEntity.map(({ name, acceptedAnswer }) => [name, acceptedAnswer.text]), resolveEdmontonToMontrealFaqs());
  assert.equal((html.match(/<article class="bg-white rounded-xl/g) ?? []).length, edmontonToMontrealRoute.faqs.length);
  assert.equal((html.match(/Frequently Asked Questions/g) ?? []).length, 1);
  for (const faq of resolveEdmontonToMontrealFaqs()) assert.ok(html.includes(faq[0].replaceAll("&", "&amp;")));
  for (const { size, amount } of edmontonToMontrealRoute.prices) {
    assert.ok(html.includes(size));
    assert.ok(html.includes(amount));
  }
});

test("route maintenance changes only its page and repeats byte-for-byte", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "pcm-edmonton-montreal-isolation-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const controls = [
    "site-copy/montreal-to-edmonton-movers/index.html",
    "site-copy/calgary-to-montreal-movers/index.html",
    "site-copy/long-distance-moving-cost-canada/index.html",
    "site-copy/assets/conversion-boost.js",
    "site-copy/assets/static-chat.js",
  ];
  for (const file of controls) {
    const target = join(temp, file);
    await mkdir(resolve(target, ".."), { recursive: true });
    await cp(join(sourceRoot, file), target);
  }

  const first = await buildEdmontonToMontrealRoute({ outputRoot: temp });
  const originalPage = digest(first.html);
  const otherBefore = new Map(await Promise.all(controls.map(async (file) => [file, digest(await readFile(join(temp, file)))])));
  const second = await buildEdmontonToMontrealRoute({ outputRoot: temp });
  assert.equal(digest(second.html), originalPage, "unchanged inputs produce identical route bytes");
  assert.deepEqual(await filesUnder(temp), [...controls, "edmonton-to-montreal-movers/index.html"].sort());

  const changedRoute = {
    ...edmontonToMontrealRoute,
    distance: "3,501 km",
    glanceDistance: "~3,501 km",
    transit: "8–20 days",
    prices: edmontonToMontrealRoute.prices.map((price, index) => index === 0 ? { ...price, amount: "$2,451+" } : price),
  };
  const changed = await buildEdmontonToMontrealRoute({ outputRoot: temp, route: changedRoute });
  assert.notEqual(digest(changed.html), originalPage, "temporary route value changes the intended page");
  assert.match(changed.html, /\$2,451\+/);
  assert.match(changed.html, /3,501 km/);
  assert.match(changed.html, /8–20 days/);
  for (const file of controls) assert.equal(digest(await readFile(join(temp, file))), otherBefore.get(file), `${file} remains byte-identical`);
  assert.deepEqual(await filesUnder(temp), [...controls, "edmonton-to-montreal-movers/index.html"].sort());
});

if (process.env.PCM_QA_SITE_ROOT) {
  test("isolated deployment candidate preserves estimate and submission route behavior", async () => {
    const html = await readFile(join(process.env.PCM_QA_SITE_ROOT, "edmonton-to-montreal-movers/index.html"), "utf8");
    assert.match(html, /<form class="pcm-estimate-form" action="\/contact\/" method="get">/);
    assert.match(html, /<input name="from" type="text" value="Edmonton, AB"/);
    assert.match(html, /<input name="to" type="text" value="Montreal, QC"/);
    assert.match(html, /<select name="homeSize">/);
    assert.match(html, /<input name="moveDate" type="date">/);
    assert.match(html, /<button class="pcm-primary-button" type="submit">Continue Estimate<\/button>/);
    assert.match(html, /href="tel:18774856683"/);
    assert.match(html, /\/assets\/static-chat\.js/);
    assert.match(html, /Not a broker\. No subcontractors\./);
  });
}
