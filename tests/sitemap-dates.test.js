/* The dates in sitemap.xml.
 *   node tests/sitemap-dates.test.js
 *
 * Every page said 2026-09-23 for three months, because the date was typed in.
 * A date that moves on every build is as useless: Google drops lastmod for a
 * site once it stops matching real changes. So these check both directions. */
const fs = require("fs"), path = require("path"), assert = require("assert");
const { execFileSync } = require("child_process");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const py = (code, input) => JSON.parse(execFileSync("python3", ["-c", code],
  { cwd: root, input: JSON.stringify(input || null), maxBuffer: 1 << 26 }).toString());

const about = read("about/index.html"), faq = read("faq/index.html"), home = read("index.html");
const run = (store, pages) => py(
  "import json, sys, sitemap_dates as s; d = json.load(sys.stdin); "
  + "print(json.dumps(s.update(d['store'], d['pages'], '2027-01-02')))", { store, pages });
const seed = Object.fromEntries(Object.entries(run({}, { "about/": about, "faq/": faq, "": home }))
  .map(([k, v]) => [k, { ...v, date: "2026-12-01" }]));
const moved = (pages) => Object.entries(run(seed, { "about/": about, "faq/": faq, "": home, ...pages }))
  .filter(([, v]) => v.date !== "2026-12-01").map(([k]) => k);
const change = (s, a, b) => { assert.ok(s.includes(a), `fixture: ${a}`); return s.replace(a, b); };

console.log("What moves a date");
eq(moved({}), [], "nothing changed, nothing moves");
eq(moved({ "about/": change(about, "</section>", "<p>A new paragraph.</p></section>") }),
   ["about/"], "new words on one page move that page only");
eq(moved({ "faq/": change(faq, "<title>", "<title>New ") }), ["faq/"], "a new title counts");
eq(moved({ "": change(home, '"addressRegion": "ON"', '"addressRegion": "BC"') }), [""],
   "so does the structured data");

console.log("What does not");
const chrome = (s) => change(change(change(s, "</header>", "<a href=/x/>New menu item</a></header>"),
  "</footer>", "<p>New footer line</p></footer>"), "</style>", ".new{color:red}</style>");
eq(moved({ "about/": chrome(about), "faq/": chrome(faq), "": chrome(home) }), [],
   "a new menu item, footer line or style moves nothing");
eq(moved({ "about/": about.replace(/\?v=[0-9a-f]{8}/g, "?v=00000000") }), [],
   "nor does a script or image stamp");
/* reviews-sync commits index.html unattended and may not push the sitemap. */
eq(moved({ "": change(home, "</section>",
   "<!--testimonials:start--><p>A customer said so.</p><!--testimonials:end--></section>") }), [],
   "nor does an approved review on the home page");

console.log("The committed sitemap");
const xml = read("sitemap.xml"), store = JSON.parse(read("sitemap-dates.json"));
const entries = [...xml.matchAll(/<url><loc>https:\/\/voicecaptures\.com\/([^<]*)<\/loc>(?:<lastmod>([^<]+)<\/lastmod>)?<\/url>/g)];
eq(entries.length, (xml.match(/<url>/g) || []).length, "every entry is an address and at most a date");
ok(!/priority|changefreq/.test(xml), "no priority or changefreq, which Google ignores");
eq(entries.filter(e => !e[2]).map(e => e[1]), ["reviews/"],
   "/reviews/ alone has no date: the sync that changes it cannot push this file");
ok(entries.every(e => !e[2] || e[2] === store[e[1]].date), "every date is the one on record");
const now = py("import json, sys, sitemap_dates as s; "
  + "print(json.dumps({k: s.digest(v) for k, v in json.load(sys.stdin).items()}))",
  Object.fromEntries(Object.keys(store).map(k => [k, read(k + "index.html")])));
eq(Object.keys(store).filter(k => store[k].hash !== now[k]), [],
   "and on record for the page as it is now -- if this fails, run build.py and commit");
for (const [, p] of entries) {
  const s = read(p + "index.html");
  assert.ok(s.includes(`<link rel="canonical" href="https://voicecaptures.com/${p}">`), `/${p} canonical`);
}
ok(true, "every address in it is that page's own canonical");

console.log(`\n${pass} checks passed`);
