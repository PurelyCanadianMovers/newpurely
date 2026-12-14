import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { edmontonToMontrealRoute as approved } from "./edmonton-to-montreal-route-data.mjs";
import { restoreRoutePromo, validateRoutePromo } from "./finalize-route-promo.mjs";

const toolsDir = dirname(fileURLToPath(import.meta.url));
const templatePath = resolve(toolsDir, "templates/edmonton-to-montreal-route.html");
const escapeHtml = (value) => String(value).replace(/[&<>\"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[c]);
const faqSchema = (route) => JSON.stringify({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: route.faqs.map(([name, text]) => ({ "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text } })) });

function replaceSectionContaining(html, marker, replacement) {
  const markerAt = html.indexOf(marker);
  if (markerAt < 0) throw new Error(`Route template is missing section marker: ${marker}`);
  const openAt = html.lastIndexOf("<section", markerAt);
  if (openAt < 0) throw new Error(`No section begins before marker: ${marker}`);
  const sectionTags = /<\/?section\b[^>]*>/gi;
  sectionTags.lastIndex = openAt;
  let depth = 0;
  let match;
  while ((match = sectionTags.exec(html))) {
    if (match[0][1] === "/") depth -= 1;
    else depth += 1;
    if (depth === 0) return `${html.slice(0, openAt)}${replacement}${html.slice(sectionTags.lastIndex)}`;
  }
  throw new Error(`Unclosed section containing marker: ${marker}`);
}

function replaceDivByClass(html, className, replacement) {
  const marker = `class="${className}"`;
  const markerAt = html.indexOf(marker);
  if (markerAt < 0 || html.indexOf(marker, markerAt + marker.length) >= 0) throw new Error(`Expected one route template div: ${className}`);
  const openAt = html.lastIndexOf("<div", markerAt);
  const tags = /<\/?div\b[^>]*>/gi;
  tags.lastIndex = openAt;
  let depth = 0, match;
  while ((match = tags.exec(html))) {
    depth += match[0][1] === "/" ? -1 : 1;
    if (!depth) return `${html.slice(0, openAt)}${replacement}${html.slice(tags.lastIndex)}`;
  }
  throw new Error(`Unclosed route template div: ${className}`);
}

export function resolveEdmontonToMontrealFaqs(route = approved) {
  return route.faqs.map(([question, answer]) => {
    let resolved = answer.replaceAll("{{transit}}", route.transit).replaceAll("{{distance}}", route.distance);
    route.prices.forEach(({ amount }, index) => { resolved = resolved.replaceAll(`{{price${index}}}`, amount); });
    if (/\{\{[^}]+\}\}/.test(resolved)) throw new Error(`Unresolved route FAQ value in: ${question}`);
    return [question, resolved];
  });
}

function renderRoute(template, route) {
  const faqs = resolveEdmontonToMontrealFaqs(route);
  let html = template
    .replace(/<title[^>]*>[\s\S]*?<\/title>/i, `<title data-pcm-authoritative-route-title="${escapeHtml(route.title)}">${escapeHtml(route.title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/i, `<meta name="description" content="${escapeHtml(route.description)}">`)
    .replace(/<meta property="og:title" content="[^"]*">/i, `<meta property="og:title" content="${escapeHtml(route.title)}">`)
    .replace(/<meta property="og:description" content="[^"]*">/i, `<meta property="og:description" content="${escapeHtml(route.description)}">`)
    .replace(/<meta name="twitter:title" content="[^"]*">/i, `<meta name="twitter:title" content="${escapeHtml(route.title)}">`)
    .replace(/<meta name="twitter:description" content="[^"]*">/i, `<meta name="twitter:description" content="${escapeHtml(route.description)}">`)
    .replace(/<meta property="og:url" content="[^"]*">/i, `<meta property="og:url" content="${route.canonical}">`)
    .replace(/<link rel="canonical"[^>]*>/i, `<link rel="canonical" id="canonical-tag" href="${route.canonical}">`)
    .replace(/<h1[^>]*>[\s\S]*?<\/h1>/i, `<h1>${escapeHtml(route.h1)}</h1>`)
    .replace(/(<p data-loc="client\/src\/pages\/services\/EdmontonToMontrealMovers\.tsx:163" class="font-body text-lg text-gray-300 mb-8 leading-relaxed">)[\s\S]*?(<\/p>)/, `$1${escapeHtml(route.heroDescription)}$2`)
    .replace(/<script id="pcm-step62-montreal-edmonton-runtime">[\s\S]*?<\/script>\s*/i, "")
    .replace(/<script type="application\/ld\+json" id="pcm-step62-route-faq-schema">[\s\S]*?<\/script>/i, `<script type="application/ld+json" id="pcm-step62-route-faq-schema">${faqSchema({ ...route, faqs })}</script>`);

  const oldIntro = ["The Edmonton–Montreal corridor spans approximately 3,500 km and crosses four provinces.", "As agents of <strong data-loc=\"client/src/pages/services/EdmontonToMontrealMovers.tsx:207\">Great Canadian Van Lines</strong>, we combine the reach of a national carrier with the personal accountability of a family-owned business. your move is coordinated"];
  const introParagraphs = route.overviewParagraphs.map((paragraph) => `<p>${escapeHtml(paragraph.replaceAll("{{distance}}", route.distance))}</p>`);
  for (const [index, marker] of oldIntro.entries()) {
    const start = html.indexOf(marker);
    if (start < 0 || html.indexOf(marker, start + marker.length) >= 0) throw new Error(`Expected unique approved intro anchor: ${marker.slice(0, 55)}`);
    const open = html.lastIndexOf("<p", start), close = html.indexOf("</p>", start) + 4;
    html = `${html.slice(0, open)}${introParagraphs[index]}${html.slice(close)}`;
  }
  const tipCards = route.destinationTips.map(({ title, text, reference }) => `<div class="bg-gray-50 rounded-xl p-5 border border-gray-200"><h3 class="font-heading text-base font-bold text-gray-900 mb-2">${escapeHtml(title)}</h3><p class="font-body text-sm text-gray-600 leading-relaxed">${escapeHtml(text)}${reference ? ` <a href="${escapeHtml(reference)}" target="_blank" rel="noopener noreferrer">Official reference</a>` : ""}</p></div>`).join("");
  html = replaceDivByClass(html, "grid sm:grid-cols-2 gap-4 mb-10", `<div class="grid sm:grid-cols-2 gap-4 mb-10">${tipCards}</div>`);
  const destinationLinks = route.relatedDestinations.map(({ label, href }) => `<a href="${escapeHtml(href)}" class="flex items-center gap-1.5 text-sm font-body font-semibold text-[#CC1A1A] hover:text-[#A31515] hover:underline"><svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-arrow-right"><path d="M5 12h14"></path><path d="m12 5 7 7-7 7"></path></svg>${escapeHtml(label)}</a>`).join("");
  html = replaceDivByClass(html, "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3", `<div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">${destinationLinks}</div>`);

  const priceRows = route.prices.map(({ size, amount, note }) => `<tr><td>${escapeHtml(size)}</td><td>${escapeHtml(amount)}</td><td>${escapeHtml(note)}</td><td>${escapeHtml(route.transit)}</td></tr>`).join("");
  const pricing = `<section class="pcm-lead-boost pcm-route-cost" aria-label="Edmonton to Montreal moving cost estimates"><div class="pcm-route-cost__inner"><div class="pcm-route-cost__eyebrow">Edmonton to Montreal moving cost</div><h2>How much does it cost to move from Edmonton to Montreal?</h2><p>An Edmonton to Montreal move typically ranges from about <strong>${escapeHtml(route.prices[0].amount)}</strong> for a studio to <strong>${escapeHtml(route.prices.at(-1).amount)}</strong> for a 4+ bedroom home, depending on weight or volume, access, packing, storage, season, and valuation coverage.</p><div class="pcm-route-cost__table-wrap"><table><thead><tr><th>Home size</th><th>Estimated cost</th><th>Notes</th><th>Typical transit</th></tr></thead><tbody>${priceRows}</tbody></table></div><p class="pcm-route-cost__note">These estimated moving costs include in-home pickup and delivery, fuel surcharge, Declared Value Protection, and zero deductible. Prices are planning ranges in CAD, not guaranteed quotes. Edmonton to Montreal pricing depends on inventory weight or volume, pickup and delivery access, stairs, elevators, packing, storage timing, specialty items, and service dates.</p></div></section>`;
  html = replaceSectionContaining(html, "pcm-route-cost__eyebrow", pricing);
  html = html
    .replaceAll("3,500 km", escapeHtml(route.distance))
    .replaceAll("~3,500 km", escapeHtml(route.glanceDistance))
    .replaceAll("7–19 days", escapeHtml(route.transit))
    .replace("$2,450–$14,300+", `${escapeHtml(route.prices[0].amount.replace("+", ""))}–${escapeHtml(route.prices.at(-1).amount)}`)
    .replace(/(<input name="from" type="text" value=")[^"]*(" placeholder=")[^"]*(">)/, `$1${escapeHtml(route.formDefaults.from)}$2${escapeHtml(route.formDefaults.from)}$3`)
    .replace(/(<input name="to" type="text" value=")[^"]*(" placeholder=")[^"]*(">)/, `$1${escapeHtml(route.formDefaults.to)}$2${escapeHtml(route.formDefaults.to)}$3`);

  const faqItems = faqs.map(([question, answer]) => `<article class="bg-white rounded-xl p-6 border border-gray-200"><h3 class="font-heading text-base font-bold text-gray-900 mb-2">${escapeHtml(question)}</h3><p class="font-body text-sm text-gray-600 leading-relaxed">${escapeHtml(answer)}</p></article>`).join("");
  const faqSection = `<section id="pcm-step62-route-faq" class="py-16 bg-gray-50 pcm-step62-faq"><div class="container max-w-3xl"><h2 class="font-heading text-3xl font-bold text-gray-900 mb-8 text-center">Frequently Asked Questions</h2><div class="space-y-4" data-pcm-route-faq-list>${faqItems}</div></div></section>`;
  html = replaceSectionContaining(html, "Frequently Asked Questions", faqSection);

  return html;
}

export async function buildEdmontonToMontrealRoute({ outputRoot = resolve("site-copy"), route = approved, template = undefined } = {}) {
  const source = template ?? await readFile(templatePath, "utf8");
  const routeUrl = `/${route.slug}/`;
  const html = restoreRoutePromo(renderRoute(source, route), routeUrl);
  validateRoutePromo(html, routeUrl);
  const outputPath = resolve(outputRoot, route.slug, "index.html");
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, html, "utf8");
  return { outputPath, html };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outputRoot = resolve(process.argv[2] ?? "site-copy");
  const { outputPath } = await buildEdmontonToMontrealRoute({ outputRoot });
  console.log(`Built independent Edmonton → Montreal route: ${outputPath}`);
}
