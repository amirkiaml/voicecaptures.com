/* The JSON-LD on each page, offline.
 *   node tests/structured-data.test.js
 * Every block must parse, carry the fields Google requires for its type, and
 * -- the part that actually matters -- say only what the page itself shows.
 * Markup that claims more than the page is what gets a site penalised. */
const fs = require("fs"), path = require("path"), assert = require("assert");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  ✓", m); };

const root = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8");

/* Every ld+json block in a file, parsed. */
function blocks(file) {
  const html = read(file);
  const out = [];
  const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    let parsed;
    assert.doesNotThrow(() => { parsed = JSON.parse(m[1]); },
      `${file}: a JSON-LD block does not parse`);
    for (const o of [].concat(parsed)) out.push(o);
  }
  return out;
}

const byType = (list, t) => list.find(o => o["@type"] === t);

console.log("\nthe home page");
{
  const b = blocks("index.html");
  pass++; console.log("  ✓ every block parses");
  const org = byType(b, "Organization");
  ok(org, "an Organization is declared");
  eq(org["@id"], "https://voicecaptures.com/#org", "with a stable id the other pages point at");
  for (const k of ["name", "url", "logo", "email", "address", "areaServed"]) {
    ok(org[k], `Organization has ${k}`);
  }
  /* LocalBusiness asserts premises a customer can visit. The registered
     address is a mail service, so claiming it here would be a false signal. */
  ok(!byType(b, "LocalBusiness"), "and does not claim to be a LocalBusiness");
  ok(byType(b, "WebSite"), "a WebSite is declared");

  /* The logo and image have to exist, or the block points at a 404. */
  for (const u of [org.logo, org.image]) {
    const rel = u.replace("https://voicecaptures.com/", "");
    ok(fs.existsSync(path.join(root, rel)), `${rel} is a real file`);
  }

  /* sameAs is what tells a search engine the site, the Page and the account
     are one organisation. It is only worth anything if it matches what the
     footer actually links to, so the two are checked against each other
     rather than against a list written out twice. */
  const html = read("index.html");
  const socials = [...html.matchAll(/<ul class="fsocial">([\s\S]*?)<\/ul>/g)]
    .flatMap(m => [...m[1].matchAll(/href="([^"]+)"/g)].map(h => h[1]));
  ok(socials.length >= 3, `the footer links to ${socials.length} profiles`);
  eq([...(org.sameAs || [])].sort(), [...socials].sort(),
     "sameAs lists exactly the profiles the footer links to");
  for (const u of socials) {
    ok(/^https:\/\//.test(u), `${u} is an absolute https link`);
  }
}

console.log("\nthe FAQ page");
{
  const b = blocks("faq/index.html");
  const faq = byType(b, "FAQPage");
  ok(faq, "an FAQPage is declared");
  ok(faq.mainEntity.length >= 10, `it carries all ${faq.mainEntity.length} questions`);
  const html = read("faq/index.html");
  /* Each question must be on the page. Google drops -- and can penalise --
     markup for answers a visitor cannot see. */
  let found = 0;
  for (const q of faq.mainEntity) {
    ok(q["@type"] === "Question" && q.name && q.acceptedAnswer.text,
       `"${q.name.slice(0, 44)}" is a complete Question`);
    if (html.includes(q.name.replace(/&/g, "&amp;"))) found++;
  }
  ok(found === faq.mainEntity.length,
     `all ${found} questions appear in the page's own text`);
  ok(!faq.mainEntity.some(q => /<[a-z]/i.test(q.acceptedAnswer.text)),
     "answers are plain text, with no markup left in them");
}

console.log("\nthe pricing page");
{
  const b = blocks("pricing/index.html");
  const svc = byType(b, "Service");
  ok(svc, "a Service is declared");
  eq(svc.provider["@id"], "https://voicecaptures.com/#org",
     "pointing back at the Organization rather than restating it");
  /* Three offers was the plan grid. The calculator sells one line with
     add-ons, so one offer is the honest number; what still has to hold is
     that every price in the markup is a price the page prints, in a
     currency the page actually sells in. */
  ok(svc.offers.length >= 1, `with ${svc.offers.length} offers`);
  const html = read("pricing/index.html");
  for (const o of svc.offers) {
    ok(["CAD", "USD"].includes(o.priceCurrency),
       `${o.name} is priced in a currency we sell in (${o.priceCurrency})`);
    /* The figure has to be one the page itself carries: printed on it, or on
       the data-cad / data-usd attribute the currency switch paints from. A
       price in the markup that is nowhere in the page is a price Google
       shows and nobody can find. */
    ok(html.includes("$" + o.price) ||
       new RegExp(`data-(cad|usd)="${o.price}"`).test(html),
       `${o.name}'s ${o.price} is a figure the page carries`);
    ok(!o.priceSpecification || o.priceSpecification.priceCurrency === o.priceCurrency,
       `${o.name}: the price specification agrees with the offer's own currency`);
  }
}

console.log("\nthe careers page");
{
  const b = blocks("careers/index.html");
  const job = byType(b, "JobPosting");
  ok(job, "a JobPosting is declared");
  for (const k of ["title", "description", "datePosted", "hiringOrganization", "jobLocation"]) {
    ok(job[k], `JobPosting has ${k}, which Google requires`);
  }
  ok(/^\d{4}-\d{2}-\d{2}$/.test(job.datePosted), "datePosted is an ISO date");
  /* The description is assembled from the same facts the page prints, so a
     raw entity here means the decoder missed one. Google renders this text. */
  ok(!/&[a-z]+;/.test(job.description),
     "the description carries no undecoded HTML entities");
  ok(job.description.includes("Call local businesses from lead lists"),
     "and lists the duties the page lists");
  const html = read("careers/index.html");
  ok(html.includes(job.title), "the advertised title is the one on the page");
  /* The pay range came off the page, so it must not reappear in the markup. */
  ok(!job.baseSalary, "and no salary is published in the markup either");
  /* One posting per page: the hidden role must not be marked up. */
  eq(b.filter(o => o["@type"] === "JobPosting").length, 1,
     "exactly one posting is marked up, matching what the page lists");
  ok(!html.includes("Digital Marketing Associate"),
     "the unlisted role is absent from the page and the markup");
}

console.log("\nthe pages that declare no entity of their own");
{
  /* This used to assert these pages carried NO markup at all. The thing it
     was guarding is narrower than that: a second copy of the home page's
     Organization, duplicated onto every page, which is how a site ends up
     with twenty competing declarations of itself. A BreadcrumbList is not
     that -- it describes where the page sits, not who the company is, and
     every page should have one. So the guard is now on the entity types
     rather than on the count. */
  for (const f of ["about/index.html", "terms/index.html", "privacy/index.html"]) {
    const types = blocks(f).map(o => o["@type"]);
    eq(types, ["BreadcrumbList"],
       `${f} carries its breadcrumb and nothing else`);
    ok(!types.includes("Organization") && !types.includes("WebSite"),
       `${f} does not restate the home page's Organization`);
  }
}

console.log("\nthe sitemap");
{
  const xml = read("sitemap.xml");
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  for (const u of urls) {
    const rel = u.replace("https://voicecaptures.com/", "").replace(/\/$/, "");
    const file = path.join(root, rel || ".", "index.html");
    ok(fs.existsSync(file), `${u} is a real page`);
    /* Asking Google to crawl a page we have told it to ignore is a
       contradiction, and /login was in here doing exactly that. */
    ok(!read(path.relative(root, file)).includes("noindex"),
       `${u} is not noindex`);
  }
}

console.log(`\n${pass} checks passed`);
