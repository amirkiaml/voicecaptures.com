/* The admin client page, for a customer on modules: no "Map to new plan",
 * and retention priced in their own currency.
 *   node tests/admin-modular-client.test.js
 *
 * Both come off `r.modular` from GET /client/:id (TorontoLeads #300, the
 * field section 5 of ops/website-brief-dashboard-admin-2026-12-19.md already
 * reads). A customer who is NOT on modules has none of it, so their page is
 * what it was: the plan card they can still be moved between, and the old
 * plan catalog's prices, which are the ones they are charged.
 *
 * The retention one is a money bug, not a cosmetic one. 90-day history is
 * US$19 and CA$26 in the published catalog; the dropdown said "$19/mo" to
 * everybody, so an admin quoting a Canadian customer off this screen was
 * quoting them a third under what they would be charged.
 */
const fs = require("fs"), path = require("path"), assert = require("assert"), vm = require("vm");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "admin", "index.html"), "utf8");
const CATALOG = JSON.parse(fs.readFileSync(
  path.join(root, "pricing", "modules-catalog.json"), "utf8"));
const price = (key, cur) =>
  (CATALOG.modules.find(m => m.key === key) || {}).price_month[cur];

const slice = (re, name) => {
  const m = re.exec(html);
  assert.ok(m, `could not find ${name} in admin/index.html`);
  new vm.Script(m[0], { filename: name });
  pass++; console.log("  \u2713", `${name} parses`);
  return m[0];
};

console.log("The pieces");
const rtPrices = slice(/const RT_LABEL = [\s\S]*?\nasync function rtPrices\(\)[\s\S]*?\n}/, "rtPrices");
/* The guard is read in place rather than sliced out: it is the first thing
   wireMapPlan does, and what matters is that it is inside that function and
   before the fetch. */
const mapPlan = /async function wireMapPlan\(\)[\s\S]*?const draw = /.exec(html);
assert.ok(mapPlan, "could not find wireMapPlan in admin/index.html");

ok(/CL\.modular = r\.modular \|\| null;/.test(html),
   "loadClient remembers whether this client is on modules");
ok(/if \(CL\.modular\) \{ card\.hidden = true; card\.innerHTML = ""; return; \}/
     .test(mapPlan[0]),
   "and Map to new plan takes itself off the page for them");
ok(mapPlan[0].indexOf("CL.modular") < mapPlan[0].indexOf("const draw = "),
   "before the draw that would fetch a preview nobody can act on");

/* The old plans are still in that card. That is the point: they are what a
   legacy customer can be moved between, and what a modular customer cannot. */
ok(/MAP_PLANS = \[\["personal"/.test(html), "the plan list is untouched for everybody else");

console.log("\nRetention prices");
(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH
    ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage();
  const errs = [];
  page.on("pageerror", e => errs.push(e.message));

  /* rtPrices() on its own, with the catalog served from this repo and CL
     set by hand: the whole admin page needs a sign-in, and what is under
     test is the lookup, not the page. */
  const harness = `<!doctype html><meta charset="utf-8"><body><script>
    window.CATALOG = ${JSON.stringify(CATALOG).replace(/<\//g, "<\\/")};
    window.fetched = 0;
    window.fetch = async (u) => {
      window.fetched++;
      if (u !== "/pricing/modules-catalog.json") throw new Error("wrong url: " + u);
      return { ok: true, json: async () => window.CATALOG };
    };
    let CL = { id: "c1", modular: null };
    ${rtPrices}
  </script>`;
  await page.setContent(harness);

  const run = m => page.evaluate(async mod => {
    CL = { id: "c1", modular: mod };
    return await rtPrices();
  }, m);

  const legacy = await run(null);
  eq(legacy["90"], "$19/mo",
     "a customer not on modules: the old plan catalog's price, as before");
  eq(legacy["365"], "$49/mo", "and the same for a year");
  eq(await page.evaluate(() => window.fetched), 0,
     "and the catalog is not even fetched for them");

  const ca = await run({ currency: "CAD", symbol: "CA$" });
  eq(ca["90"], `CA$${price("history_90", "CAD")}/mo`,
     `a Canadian customer on modules sees CA$${price("history_90", "CAD")}, the price they are charged`);
  eq(ca["365"], `CA$${price("history_365", "CAD")}/mo`, "and the catalog's year price");
  eq(ca["14"], "included", "14 days is still included");
  ok(ca["90"] !== legacy["90"],
     "which is not the figure the screen used to show them");

  const us = await run({ currency: "USD", symbol: "US$" });
  eq(us["90"], `US$${price("history_90", "USD")}/mo`, "a US customer sees theirs");
  eq(await page.evaluate(() => window.fetched), 1,
     "the catalog is fetched once, not once per client");

  /* If the catalog cannot be read, the labels say what they said before
     rather than nothing or a guess. */
  await page.evaluate(() => {
    modCatalog = null;
    window.fetch = async () => { throw new Error("offline"); };
  });
  const broken = await run({ currency: "CAD", symbol: "CA$" });
  eq(broken["90"], "$19/mo", "the catalog unreachable: back to what it said before");
  eq(errs, [], "no page errors");

  await browser.close();
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
