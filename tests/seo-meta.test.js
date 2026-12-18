/* Titles, descriptions and structured data across every indexable page.
 *   node tests/seo-meta.test.js
 *
 * The lengths are the point. A description over about 160 characters is cut
 * off in a result, so everything past the cut is written for nobody: the home
 * page was 255 and spent its last two sentences on trial terms no one saw.
 * These bounds are deliberately loose -- they catch "someone pasted a
 * paragraph in", not "this is 162 characters".
 *
 * The JSON-LD checks are stricter, because invalid JSON-LD fails silently:
 * the page looks fine, the rich result never appears, and nothing tells you. */
const fs = require("fs"), path = require("path"), assert = require("assert");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

/* Pages that carry app chrome and are deliberately noindex. */
const APP = ["admin", "dashboard", "login"];
/* /fa/ is the noindex alias for /persian/. /demo/ became a redirect to
   build.voicecaptures.com on 18 December: it is noindex and carries no
   heading or description of its own on purpose. */
const SKIP = [...APP, "fa", "demo"];

const dirs = fs.readdirSync(root).filter(d =>
  fs.existsSync(path.join(root, d, "index.html")) && !SKIP.includes(d));
const pages = [["", "index.html"], ...dirs.map(d => [d, d + "/index.html"])];

const grab = (s, re) => { const m = s.match(re); return m ? m[1].trim() : null; };

let longDesc = [], noDesc = [], noCanon = [], badH1 = [], noTitle = [];
const crumbs = [];

for (const [slug, file] of pages) {
  const s = read(file);
  const url = slug ? `/${slug}/` : "/";
  const title = grab(s, /<title>([\s\S]*?)<\/title>/);
  const desc = grab(s, /<meta name="description" content="([\s\S]*?)"/);
  const h1 = (s.match(/<h1[\s>]/g) || []).length;

  if (!title) noTitle.push(url);
  if (!desc) noDesc.push(url);
  /* 165 not 160: a couple of characters over is not worth a red build. */
  else if (desc.length > 165) longDesc.push(`${url} (${desc.length})`);
  if (!/rel="canonical"/.test(s)) noCanon.push(url);
  if (h1 !== 1) badH1.push(`${url} (${h1})`);

  /* Every JSON-LD block must parse. */
  const blocks = [...s.matchAll(/type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  let types = [];
  for (const [, body] of blocks) {
    let j;
    try { j = JSON.parse(body); }
    catch (e) { assert.fail(`${url}: JSON-LD does not parse (${e.message})`); }
    for (const o of (Array.isArray(j) ? j : [j])) types.push(o["@type"]);
  }
  crumbs.push([url, types]);
}

ok(pages.length > 15, `${pages.length} indexable pages checked`);
ok(noTitle.length === 0, `every page has a title (${noTitle.join(", ") || "all present"})`);
ok(noDesc.length === 0, `every page has a meta description (${noDesc.join(", ") || "all present"})`);
ok(longDesc.length === 0,
   `no description runs past the ~160 character cut (${longDesc.join(", ") || "all within"})`);
ok(noCanon.length === 0, `every page is canonical (${noCanon.join(", ") || "all present"})`);
ok(badH1.length === 0, `exactly one h1 per page (${badH1.join(", ") || "all single"})`);

/* Breadcrumbs on every page but the home page, which is the root of the
   trail and has nothing to sit under. */
const missingCrumb = crumbs.filter(([u, t]) => u !== "/" && !t.includes("BreadcrumbList"));
ok(missingCrumb.length === 0,
   `every inner page carries a BreadcrumbList (${missingCrumb.map(c => c[0]).join(", ") || "all present"})`);

const home = crumbs.find(([u]) => u === "/")[1];
ok(home.includes("Organization") && home.includes("WebSite"),
   "the home page still declares Organization and WebSite");

/* The trades pages are the commercial ones; a Service makes them eligible
   for a richer result than a plain blue link. */
for (const s of ["home-services", "restaurants", "salons", "professional-services", "personal-line"]) {
  const t = crumbs.find(([u]) => u === `/${s}/`);
  ok(t && t[1].includes("Service"), `/${s}/ declares a Service`);
}

/* Schema must not claim a service area the site does not serve: the footer
   sends people outside Canada to a waitlist. */
const all = pages.map(([, f]) => read(f)).join("\n");
ok(!/"areaServed"[^}]*United States|"areaServed"[^}]*"US"/.test(all),
   "no page claims a service area the site sends to a waitlist");

/* App pages stay out of the index. */
for (const d of APP) {
  ok(/name="robots" content="noindex/.test(read(d + "/index.html")),
     `/${d}/ is noindex`);
}
ok(/content="noindex/.test(read("fa/index.html")), "/fa/ is noindex");

ok(read("robots.txt").includes("Sitemap: https://voicecaptures.com/sitemap.xml"),
   "robots.txt points at the sitemap");

console.log(`\n${pass} checks passed`);
