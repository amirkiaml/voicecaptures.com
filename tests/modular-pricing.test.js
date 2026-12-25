/* The modular pricing page, offline.
 *   node tests/modular-pricing.test.js
 *
 * The page renders only with MODULAR_PRICING on, and the flag is OFF: the
 * committed pricing/index.html is the plan grid that is live today. So this
 * test does two separate jobs.
 *
 *   1. Guard the flag itself. A flag that flips by accident ships USD prices
 *      and a half-built checkout link to every visitor, so the default in
 *      build-pages.py is pinned here and the committed page is checked for
 *      modular markup that should not be in it.
 *   2. Guard the figures and the calculator. pricing/modules.json is a local
 *      copy standing in for a canonical module catalog the dashboard has not
 *      published yet. Every figure in it is written out below as a literal
 *      contract -- the same arrangement tests/pricing-catalog.test.js uses
 *      for catalog.json -- so a copy that drifts fails here instead of
 *      quietly repricing the page. The page itself is built into a temp file
 *      with the flag on and driven in a real browser.
 *
 * Needs Playwright with a Chromium (preinstalled here). No network. */
const fs = require("fs"), path = require("path"), assert = require("assert");
const os = require("os"), cp = require("child_process");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  ✓", m); };

const root = path.join(__dirname, "..");

/* The total rolls to its new value over ~260ms, so reading it the instant
   after a click catches it mid-flight. Wait for it to stop moving rather
   than guessing a delay. */
/* On a phone the summary collapses to one row -- total and button -- and the
   currency switch lives in the panel behind the toggle, because at 390px
   there is no room for it beside them. Open the panel before reaching for
   anything that lives in it. */
async function openSummary(p) {
  const sum = await p.$("#mp-sum");
  if (await sum.evaluate(e => e.getAttribute("data-open") === "false")) {
    await p.click("#mp-peek");
    await p.waitForTimeout(120);
  }
}

/* Every page below that is not about the currency guess is opened in a US
   context on purpose. The page now picks its opening currency from the
   browser, so a test that inherits the runner's time zone would show USD on
   GitHub (UTC) and CAD on a laptop in Toronto -- green in CI, red on the
   machine of whoever has to fix it. Pin it. */
const US = { timezoneId: "America/New_York", locale: "en-US" };

async function closeSummary(p) {
  const sum = await p.$("#mp-sum");
  if (await sum.evaluate(e => e.getAttribute("data-open") === "true")) {
    await p.click("#mp-peek");
    await p.waitForTimeout(120);
  }
}

async function total(p) {
  // The page sets data-rolling while the number is moving and clears it on
  // the final value, so this waits on the page's own signal rather than on
  // two reads happening to match mid-roll.
  await p.waitForSelector("#mp-total:not([data-rolling])", { timeout: 4000 });
  return p.textContent("#mp-total");
}
/* The figures are no longer written down here.
 *
 * TorontoLeads owns every module price and publishes a catalog; the
 * catalog-sync workflow copies it into pricing/modules-catalog.json byte for
 * byte. A literal contract in this file would have been a second copy of
 * those figures, and every price change in TorontoLeads would have turned
 * every unrelated pull request red until somebody updated it here.
 *
 * So the contract is BUILT FROM the committed copy, and what these checks
 * actually assert is that the page shows what the catalog says -- which is
 * the thing that can really break. Whether the copy itself is current is the
 * sync job's business, and whether it is well-formed is
 * scripts/catalog_sync.py --check.
 */
const catalog = JSON.parse(fs.readFileSync(
  path.join(root, "pricing/modules-catalog.json"), "utf8"));
const presentation = JSON.parse(fs.readFileSync(
  path.join(root, "pricing/modules-presentation.json"), "utf8"));
const py = fs.readFileSync(path.join(root, "build-pages.py"), "utf8");

const byKey = Object.fromEntries(catalog.modules.map(m => [m.key, m]));
const oneOf = {};
(catalog.one_of || []).forEach((g, i) => {
  const keys = Array.isArray(g) ? g : (g.keys || []);
  for (const k of keys) oneOf[k] = (g && g.name) || `group${i + 1}`;
});
const CONTRACT = {
  base: {
    price: catalog.base.price_month.USD,
    price_cad: catalog.base.price_month.CAD,
    minutes: catalog.base.minutes,
    trial_days: (catalog.base.trial || {}).days,
    trial_minutes_cap: (catalog.base.trial || {}).minutes,
  },
  packs: catalog.packs.map(p => [p.minutes, p.price.USD, p.price.CAD]),
  groups: Object.fromEntries((presentation.groups || []).map(g => [g.key, g.members])),
  modules: Object.fromEntries(catalog.modules.map(m => [m.key, [
    // `bonus_minutes` is the published name; `minutes_included` was a guess
    // that silently read as zero and cost calendar booking its +20 minutes.
    m.price_month.USD, m.price_month.CAD,
    m.bonus_minutes || m.minutes_included || 0,
    (m.countries || []).join() === "CA", oneOf[m.key] || null,
  ]])),
  /* available:false in the catalog, minus anything the wording file sells
     ahead of it (sell_before_catalog). That list is meant to be empty; see
     the check further down that makes it remove itself. */
  comingSoon: catalog.modules.filter(m => m.available === false)
    .map(m => m.key)
    .filter(k => !(presentation.sell_before_catalog || {})[k]),
};
const SELL_EARLY = presentation.sell_before_catalog || {};
/* Which modules a visitor can switch on is the catalog's business, not this
   test's. knowledge_base was named here as a clickable module; a later
   catalog marked it available:false and CI failed on a page that was right.
   So the clickable ones are read off the catalog, and nothing below names a
   module key.

   The picks avoid taking two members of one `one_of` group, which would
   clear each other and quietly break the arithmetic. */
const CLICKABLE = catalog.modules
  .filter(m => m.available !== false || SELL_EARLY[m.key]).map(m => m.key);
const UNAVAILABLE = CONTRACT.comingSoon;
const groupOf = k => CONTRACT.modules[k][4];
/* Charged only once somebody approves it, so it is not in the total: the
   arithmetic checks below would be wrong about it on purpose. */
const ON_APPROVAL = Object.keys(presentation.modules)
  .filter(k => presentation.modules[k].approval);
const distinct = n => {
  const out = [];
  for (const k of CLICKABLE) {
    if (ON_APPROVAL.includes(k)) continue;
    const g = groupOf(k);
    if (g && out.some(o => groupOf(o) === g)) continue;
    out.push(k);
    if (out.length === n) break;
  }
  return out;
};
const [PICK_A, PICK_B, PICK_C] = distinct(3);
/* A pair that must never bill together: the first `one_of` group with two
   clickable members. Null if the catalog has none, and the checks skip. */
const PAIR = (() => {
  for (const g of (catalog.one_of || [])) {
    const keys = (Array.isArray(g) ? g : (g.keys || [])).filter(k => CLICKABLE.includes(k));
    if (keys.length >= 2) return keys.slice(0, 2);
  }
  return null;
})();
const card = k => `.mp-card[data-key="${k}"]`;
ok(CLICKABLE.length >= 3 && PICK_C,
   `${CLICKABLE.length} of ${catalog.modules.length} modules are available to click` +
   ` (${UNAVAILABLE.length} marked coming soon)`);

CONTRACT.base.trial_line = CONTRACT.base.trial_minutes_cap
  ? `${CONTRACT.base.trial_days}-day free trial, up to ${CONTRACT.base.trial_minutes_cap} minutes, add-ons included`
  : `${CONTRACT.base.trial_days}-day free trial, add-ons included`;

console.log("The page is built from the catalog, not from copy of its own");
eq(catalog.schema, 1, "the committed copy is schema 1");
ok(/^[0-9a-f]{16}$/.test(catalog.version), "and carries a 16-hex version");
ok(catalog.modules.length > 0, `${catalog.modules.length} modules in the catalog`);
for (const m of catalog.modules) {
  ok(m.lookup_key, `${m.key} has a Stripe lookup key`);
  ok(typeof m.price_month.USD === "number", `${m.key} has a USD price`);
  ok(typeof m.price_month.CAD === "number", `${m.key} has a CAD price`);
}

/* The wording file must hold no figures. Two sources of truth is exactly
   what this whole arrangement exists to prevent, and a price written into
   the copy would quietly win on the page. */
const figures = new Set();
figures.add(String(CONTRACT.base.price));
figures.add(String(CONTRACT.base.price_cad));
for (const [usd, cad] of Object.values(CONTRACT.modules)) {
  figures.add(String(usd)); figures.add(String(cad));
}
for (const [, usd, cad] of CONTRACT.packs) {
  figures.add(String(usd)); figures.add(String(cad));
}
const presText = JSON.stringify(presentation.base) +
  JSON.stringify(presentation.modules) + JSON.stringify(presentation.notes);
ok(!presentation.enterprise,
   "one product: no enterprise plan in the wording file");
const leaked = [...figures].filter(n => new RegExp(`[^0-9]${n}[^0-9]`).test(presText));
eq(leaked, [], "no catalog figure is written into the wording file");

/* An override that outlives its reason is how a page starts lying. Each
   entry in sell_before_catalog is a module the website sells before the
   catalog says it is available -- so the day the catalog agrees, the entry
   has to go, and this fails until it does. */
for (const [key, why] of Object.entries(SELL_EARLY)) {
  const m = catalog.modules.find(x => x.key === key);
  ok(m, `sell_before_catalog names ${key}, which the catalog carries`);
  ok(m.available === false,
     `sell_before_catalog still has a reason to exist for ${key}` +
     (m.available === false ? "" : " — the catalog now says available:true, so delete that entry"));
  ok(/\d{4}/.test(why) && why.length > 60,
     `${key}'s entry says when it was decided and what removes it`);
}

/* Every module in the catalog is placed in a row, or the page would carry a
   module nobody can find. */
const placed = new Set(Object.values(CONTRACT.groups).flat());
eq(catalog.modules.filter(m => !placed.has(m.key)).map(m => m.key), [],
   "every catalog module is placed in a group");
eq(Object.keys(presentation.modules || {}).filter(k => !byKey[k]), [],
   "and the wording file has no entries for modules the catalog dropped");

/* ------------------------------------------------------- carry-over --
 * catalog.json sets packages_carry_over to false and presentation.json has
 * the sentence the plan grid has shown since it shipped. An earlier draft of
 * the modular page said packs "do not expire at the end of the month", which
 * is the opposite of what the customer is billed. The page must read that
 * sentence rather than write its own. */
console.log("Minute packs carry over");
const pres = JSON.parse(fs.readFileSync(path.join(root, "pricing/presentation.json"), "utf8"));
const cat = JSON.parse(fs.readFileSync(path.join(root, "pricing/catalog.json"), "utf8"));
eq(cat.rules.packages_carry_over, false, "the catalog says packages do not carry over");
eq(pres.rules.no_carry_over,
   "Packages apply to the month you buy them in. Unused minutes do not carry over.",
   "and presentation.json has the sentence that says so");
ok(/_NO_CARRY_OVER = pricing_data\.PRESENTATION\["rules"\]\["no_carry_over"\]/.test(py),
   "the modular page reads that sentence instead of writing its own");

/* ----------------------------------------------------------------- flag --
 * ON since the launch on 19 December 2026, and the committed page proves it.
 * The default carries the flip rather than the committed bytes: this page is
 * generated, so with the default left off the next ordinary build would put
 * the plan grid back without a word. */
console.log("Flag");
ok(/^MODULAR_PRICING_DEFAULT = True$/m.test(py),
   "the flag defaults to on -- the one line the launch flip changed");
ok(/"0", "false", "no", "off"/.test(py) && /"1", "true", "yes", "on"/.test(py),
   "and the environment can force it either way, for previews and for a way back");
const committed = fs.readFileSync(path.join(root, "pricing/index.html"), "utf8");
ok(committed.includes("mp-card"), "the committed pricing page is the calculator");
ok(!committed.includes("Business Lite"), "and the plan grid is gone from it");

/* ------------------------------------------------------------ the page --
 * Built with the flag on into a scratch copy of the repo's output, then
 * driven in a browser. Nothing committed is touched: the build writes over
 * pricing/index.html, so it is saved and put back. */
console.log("The page, with the flag on");
const target = path.join(root, "pricing/index.html");
/* Every page build-pages.py writes, not just the pricing one. The flag now
   also widens areaServed on the sector pages, so restoring one file would
   leave the others carrying flag-on content in the working tree -- and in
   somebody's next commit. Snapshot the lot, put the lot back. */
const pages = cp.execFileSync("git", ["ls-files", "*.html"], { cwd: root })
  .toString().trim().split("\n").map(f => path.join(root, f))
  .filter(f => fs.existsSync(f));
const before = new Map(pages.map(f => [f, fs.readFileSync(f)]));
/* One build, one restore, however many times it is called: the flag-on build
   writes over every committed page, and a second build for a fixture catalog
   must leave the tree exactly as it found it too. */
const buildFlagOn = (env = {}) => {
  try {
    cp.execFileSync("python3", ["build-pages.py"], {
      cwd: root, env: { ...process.env, MODULAR_PRICING: "1", ...env },
      stdio: "pipe" });
    return fs.readFileSync(target, "utf8");
  } finally {
    for (const [f, bytes] of before) fs.writeFileSync(f, bytes);   // even on a throw
  }
};
const built = buildFlagOn();
eq([...before].filter(([f, bytes]) => !fs.readFileSync(f).equals(bytes)).map(
     ([f]) => path.relative(root, f)), [],
   `every committed page (${before.size}) is byte-identical after the test builds over them`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mp-"));
const page_path = path.join(tmp, "index.html");
fs.writeFileSync(page_path, built);

(async () => {
  const browser = await chromium.launch();

  /* ---- what the flag-on page says and no longer says ---- */
  ok(!/Business Lite|Business Pro/.test(built),
     "the old plan grid is gone: no Business Lite, no Business Pro");
  ok(!/price_cad|CA\$\d+ *\/mo *<\/td>/.test(built), "no CAD price table");
  ok(!/do not expire at the end of the month|minutes? (?:that )?carry over/i.test(built),
     "the page does not claim minutes carry over -- catalog.json says they do not");
  ok(built.includes(pres.rules.no_carry_over),
     "it carries the canonical carry-over sentence instead");
  ok(built.includes("Prices are charged in your own currency: Canadian dollars " +
       "in Canada, US dollars in the United States, plus applicable taxes."),
     "the two-currency note is on the page, word for word");
  ok(built.includes("In the US, messages are sent by email; text messages are available in Canada."),
     "the US/Canada messaging note is on the page, word for word");
  /* One product: the line and its modules. No second plan, no "talk to us",
     nothing a visitor has to ask the price of -- with one exception, added
     on 22 December 2026: the custom integrations and languages card, which
     is work we quote rather than a plan, and which is the only place on the
     page allowed to ask for a call. Everything outside that card, and
     outside the footer, is still held to the rule. */
  const page = built.split("<footer")[0]    // the footer's "Book a call" is
                                            // the company link, not a plan
    .replace(/<section class="mp-group mp-custom">[\s\S]*?<\/section>/, "");
  // The class name alone would match this page's own stylesheet, so look for
  // the card's markup.
  ok(built.includes('<section class="mp-group mp-custom">'),
     "the custom integrations card is on the page");
  ok(!page.includes('<section class="mp-group mp-custom">'),
     "...and it is the only part of the page the rule below does not cover");
  for (const gone of ["Multi-location", "Talk to us", "Business Lite",
                      "Business Pro", "Enterprise", "Book a call"])
    ok(!page.includes(gone), `the page does not offer "${gone}" outside that card`);
  ok(built.includes('id="wl-form"') || built.includes("Not in Canada or the US?"),
     "the waitlist block survives, so /pricing/#waitlist still lands somewhere");
  /* The structured data has to move with the page. _pricing_ld() advertises
     the three CAD plans, which would have Google showing a price list this
     page no longer has. */
  const ld = [...built.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(m => JSON.parse(m[1]));
  const svc = ld.find(o => o["@type"] === "Service");
  ok(svc, "the page still declares a Service");
  eq(svc.offers.length, 1, "one offer, the base line, not the three old plans");
  /* CAD, like every other offer on the site: a Canadian company, and a result
     that says "$19" to a Canadian searcher undersells the line by a third
     before they have even reached the page. The USD figure is the same price
     in the other currency, not a second offer. */
  eq([svc.offers[0].price, svc.offers[0].priceCurrency],
     [String(CONTRACT.base.price_cad), "CAD"],
     `the offer is CA$${CONTRACT.base.price_cad}`);
  eq(svc.offers[0].priceSpecification.priceCurrency, "CAD",
     "and so is its price specification");
  ok(!JSON.stringify(svc).includes("USD"), "with no USD figure beside it to be read as the price");

  /* ---- the calculator ---- */
  for (const [w, h, label] of [[1280, 900, "desktop"], [390, 844, "mobile"]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...US });
    const p = await ctx.newPage();
    const errors = [];
    p.on("pageerror", e => errors.push(String(e)));
    await p.goto("file://" + page_path);
    await p.waitForTimeout(250);

    eq(errors, [], `${label}: no script errors`);
    eq(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
       false, `${label}: nothing overflows sideways`);
    eq(await p.$$eval(".mp-card", n => n.length), 12, `${label}: twelve toggles`);
    eq(await p.$$eval(".mp-group h3", n => n.map(e => e.textContent)),
       ["Talk to callers", "Organize", "Keep and analyse",
        "Custom integrations and languages", "More minutes"],
       `${label}: the three module groups, then what we quote, then the minute packs, all in one calculator`);
    eq(await p.$$eval(".mp-packs-sec", n => n.length), 0,
       `${label}: the packs are not a separate section any more`);
    eq(await p.$$eval(".mp-step", n => n.length), CONTRACT.packs.length,
       `${label}: a stepper for each pack size`);
    eq(await total(p), "$19", `${label}: the total starts at the base`);
    eq(await p.textContent("#mp-mins"), "30 minutes a month",
       `${label}: the minutes start at the base`);

    /* Every toggle is a real button with a pressed state, which is what makes
       it work by tap, by Enter and by Space, and what a screen reader reads.
       Drag was ruled out for exactly this. */
    eq(await p.$$eval(".mp-card", n => n.map(e => e.tagName)), Array(12).fill("BUTTON"),
       `${label}: every toggle is a <button>`);
    eq(await p.$$eval(".mp-card", n => n.every(e => e.getAttribute("aria-pressed") === "false")),
       true, `${label}: all start unpressed`);

    /* Minute packs. A stepper, not a toggle: more than one can be bought in a
       month, so the question is how many. They are a one-time purchase, so
       they are a separate one-time line, never in the monthly total -- and
       the carry-over note has to appear with them. */
    const [packMin, packUsd, packCad] = CONTRACT.packs[1];   // the 50 pack
    const step = `.mp-step[data-pack="pack${packMin}"]`;
    eq(await p.$eval("#mp-packnote", e => e.hidden), true,
       `${label}: no carry-over note until a pack is actually in the total`);
    eq(await p.$eval(step + ' [data-step="-1"]', e => e.disabled), true,
       `${label}: cannot go below zero packs`);
    await p.click(step + ' [data-step="1"]');
    await p.click(step + ' [data-step="1"]');
    eq(await p.textContent(step + " .mp-step-n"), "2", `${label}: two packs`);
    eq(await total(p), "$" + CONTRACT.base.price,
       `${label}: ${packUsd} x 2 is not in the monthly total`);
    eq(await p.textContent("#mp-mins"), CONTRACT.base.minutes + " minutes a month",
       `${label}: nor in the minutes a month`);
    eq(await p.$$eval(".mp-l-pack", n => n.length), 0,
       `${label}: nor among the monthly lines`);
    eq((await p.textContent("#mp-once")).trim(),
       `One time: ${packMin}-minute pack \u00d7 2, $${packUsd * 2} (+${packMin * 2} minutes)`,
       `${label}: a separate one-time line, with the count, price and minutes`);
    eq(await p.$eval("#mp-packnote", e => e.hidden), false,
       `${label}: and now the carry-over note is showing`);
    eq((await p.textContent("#mp-packnote")).trim(), pres.rules.no_carry_over,
       `${label}: word for word the sentence the plan grid uses`);
    ok((await p.getAttribute("#mp-go", "href")).includes(`minutes=${packMin}x2`),
       `${label}: packs travel into self-serve too`);
    await openSummary(p);
    await p.click('.mp-cur-b[data-cur="CAD"]');
    ok((await p.textContent("#mp-once")).includes("CA$" + packCad * 2),
       `${label}: and the one-time line follows the currency switch`);
    ok((await p.getAttribute("#mp-go", "href")).includes("currency=cad"),
       `${label}: the currency travels in lower case`);
    await p.click('.mp-cur-b[data-cur="USD"]');
    await p.click(step + ' [data-step="-1"]');
    await p.click(step + ' [data-step="-1"]');
    eq(await total(p), "$" + CONTRACT.base.price,
       `${label}: back to zero and the total is the base again`);
    eq(await p.$eval("#mp-packnote", e => e.hidden), true,
       `${label}: the note goes away with them`);
    eq(await p.$eval("#mp-once", e => e.hidden), true,
       `${label}: and so does the one-time line`);
    ok((await p.getAttribute("#mp-go", "href")).includes("currency=usd"),
       `${label}: currency=usd once switched back`);
    ok(!(await p.getAttribute("#mp-go", "href")).includes("minutes="),
       `${label}: and so does the link parameter`);

    /* The trial line is the one Amir settled on: days, cap, add-ons. */
    eq((await p.textContent(".mp-trial")).trim(),
       CONTRACT.base.trial_line.charAt(0).toUpperCase() +
       CONTRACT.base.trial_line.slice(1) + ".",
       `${label}: the summary names the trial, the 15-minute cap and the add-ons`);
    ok((await p.textContent(".mp-hero .lede")).includes("up to 15 minutes"),
       `${label}: and so does the hero, so the cap is not only in the small print`);

    /* The line over the headline. Not the site's .eyebrow -- that one is a
       small-caps purple label with a spark -- but the product's name in its
       own two weights beside the mark. Measured, because two of these
       declarations lost to `.ported p` when they were written as a single
       class and came out 17px in full-strength ink. */
    const brow = await p.$(".mp-hero .mp-brow");
    ok(brow, `${label}: the hero carries the brand line`);
    eq((await brow.textContent()).replace(/\s+/g, " ").trim(), "Modular VoiceCaptures",
       `${label}: reading "Modular VoiceCaptures"`);
    const bw = await p.$eval(".mp-hero .mp-brow", e => {
      const c = getComputedStyle(e);
      const img = e.querySelector("img");
      const l = e.querySelector(".mp-brow-l"), b2 = e.querySelector(".mp-brow-b");
      return {
        size: parseFloat(c.fontSize), transform: c.textTransform,
        spacing: c.letterSpacing, colour: c.color,
        ink2: getComputedStyle(document.documentElement).getPropertyValue("--ink-2").trim()
          || getComputedStyle(document.body).getPropertyValue("--ink-2").trim(),
        text: getComputedStyle(document.querySelector(".mp-hero h1")).color,
        light: getComputedStyle(l).fontWeight, bold: getComputedStyle(b2).fontWeight,
        imgH: img ? Math.round(img.getBoundingClientRect().height) : 0,
        imgSrc: img ? img.getAttribute("src") : null,
        imgAlt: img ? img.getAttribute("alt") : null,
        imgFirst: img ? img.getBoundingClientRect().right <= l.getBoundingClientRect().left : false,
      };
    });
    eq(bw.size, 16, `${label}: 16px`);
    eq(bw.transform, "none", `${label}: normal case, not the small caps`);
    eq(bw.spacing, "normal", `${label}: and no tracking`);
    eq(bw.light, "300", `${label}: "Modular" is light`);
    eq(bw.bold, "700", `${label}: "VoiceCaptures" is bold`);
    ok(bw.colour !== bw.text,
       `${label}: muted ink, not the headline's (${bw.colour})`);
    ok(bw.imgSrc && /logo-mark/.test(bw.imgSrc),
       `${label}: the logo mark is there`);
    eq(bw.imgAlt, "", `${label}: decorative, so the name is not read twice`);
    ok(bw.imgFirst, `${label}: and sits to the left of the words`);
    ok(bw.imgH > 14 && bw.imgH < 30,
       `${label}: sized to the line, not to the headline (${bw.imgH}px)`);
    const order = await p.evaluate(() => {
      const e = document.querySelector(".mp-hero .mp-brow");
      const h = document.querySelector(".mp-hero h1");
      return e.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING ? "above" : "below";
    });
    eq(order, "above", `${label}: above the headline`);

    /* Manrope 300 has to be asked for: the sheet requested 400 upwards, and
       a browser handed 300 without it either synthesises a thin face or
       serves 400, so "Modular" would not be light at all. */
    const page = fs.readFileSync(path.join(root, "pricing", "index.html"), "utf8");
    ok(/fonts\.googleapis\.com[^"]*Manrope:wght@300/.test(page),
       `${label}: and the stylesheet asks for Manrope 300`);

    /* Unavailable: priced, readable, reachable by keyboard -- and never on,
       for every module the catalog marks available:false, whichever those
       are. Playwright will not even click an aria-disabled element, so the
       click is dispatched directly to prove the handler refuses it too. */
    ok(UNAVAILABLE.length > 0,
       `${label}: the catalog marks ${UNAVAILABLE.length || "no"} module(s) unavailable` +
       ` (${UNAVAILABLE.join(", ") || "none"})`);
    for (const key of UNAVAILABLE) {
      const soon = card(key);
      eq(await p.getAttribute(soon, "aria-disabled"), "true",
         `${label}: ${key} is marked unavailable`);
      eq((await p.textContent(soon + " .mp-soon")).trim(), "Coming soon",
         `${label}: ${key} says so on the card`);
      eq((await p.textContent(soon + ' [data-role="price"]')).trim(),
         "+$" + CONTRACT.modules[key][0] + "/mo",
         `${label}: ${key}'s price is still public`);
      await p.dispatchEvent(soon, "click");
      eq(await p.getAttribute(soon, "aria-pressed"), "false",
         `${label}: a click does not switch ${key} on`);
      await p.focus(soon);
      eq(await p.evaluate(s => document.activeElement.matches(s), soon), true,
         `${label}: ${key} is still reachable by keyboard, not dropped from the tab order`);
      await p.keyboard.press("Space");
      eq(await p.getAttribute(soon, "aria-pressed"), "false",
         `${label}: and Space does not switch ${key} on either`);
      ok(!(await p.getAttribute("#mp-go", "href")).includes(key),
         `${label}: ${key} never reaches the checkout link`);
    }
    eq(await total(p), "$" + CONTRACT.base.price,
       `${label}: so none of them reach the total`);

    /* And the other direction: everything the catalog says is available is
       on offer. A module silently disabled is a module nobody can buy. */
    for (const key of CLICKABLE)
      ok(await p.$eval(card(key), e => e.getAttribute("aria-disabled") !== "true"),
         `${label}: ${key} is available and switchable`);

    /* Add two and check the arithmetic against the contract, not the page. */
    await p.click(card(PICK_A));
    await p.click(card(PICK_B));
    const want = CONTRACT.base.price + CONTRACT.modules[PICK_A][0] +
                 CONTRACT.modules[PICK_B][0];
    const wantMin = CONTRACT.base.minutes + CONTRACT.modules[PICK_A][2] +
                    CONTRACT.modules[PICK_B][2];
    eq(await total(p), "$" + want,
       `${label}: ${CONTRACT.base.price} + ${CONTRACT.modules[PICK_A][0]} + ${CONTRACT.modules[PICK_B][0]} = ${want}`);
    eq(await p.textContent("#mp-mins"), wantMin + " minutes a month",
       `${label}: ${CONTRACT.base.minutes} + ${CONTRACT.modules[PICK_A][2]} + ${CONTRACT.modules[PICK_B][2]} = ${wantMin} minutes`);
    eq(await p.$$eval(".mp-l-mod", n => n.length), 2,
       `${label}: both show up as lines in the summary`);

    /* The selection has to reach self-serve or the page is a toy. */
    const href = await p.getAttribute("#mp-go", "href");
    ok(href.startsWith(presentation.base.href),
       `${label}: the button still goes to self-serve`);
    const picked = new URL(href).searchParams.get("modules").split(",");
    eq(picked.sort(), [PICK_A, PICK_B].sort(),
       `${label}: the selection travels as module keys`);

    /* Keyboard: Space toggles, because a div never would. */
    await p.focus(card(PICK_C));
    await p.keyboard.press("Space");
    eq(await p.getAttribute(card(PICK_C), "aria-pressed"), "true",
       `${label}: Space adds ${PICK_C} from the keyboard`);
    await p.keyboard.press("Space");
    eq(await p.getAttribute(card(PICK_C), "aria-pressed"), "false",
       `${label}: and Space again takes it off`);

    /* Two lengths of one feature never bill together. */
    if (PAIR) {
      await p.click(card(PAIR[1]));
      await p.click(card(PAIR[0]));
      eq(await p.getAttribute(card(PAIR[1]), "aria-pressed"), "false",
         `${label}: choosing ${PAIR[0]} clears ${PAIR[1]}`);
      eq(await total(p), "$" + (want + CONTRACT.modules[PAIR[0]][0]),
         `${label}: and the total charges for one of them, not both`);
      await p.click(card(PAIR[0]));
    }

    /* The currency switch reads figures off the page. It must never compute:
       a rate in the script would drift away from what Stripe charges. */
    await openSummary(p);
    await p.click('.mp-cur-b[data-cur="CAD"]');
    const wantCad = CONTRACT.base.price_cad + CONTRACT.modules[PICK_A][1] +
                    CONTRACT.modules[PICK_B][1];
    eq(await total(p), "CA$" + wantCad,
       `${label}: CAD total is the catalog's own figures, ${wantCad}`);
    eq((await p.textContent(card(PICK_B) + ' [data-role="price"]')).trim(),
       "+CA$" + CONTRACT.modules[PICK_B][1] + "/mo",
       `${label}: the cards switch currency too, so the page never shows both`);
    eq(await p.textContent(".mp-packs .mp-pack .mp-pack-p"), "CA$" + CONTRACT.packs[0][2],
       `${label}: so do the minute packs`);
    await p.click('.mp-cur-b[data-cur="USD"]');
    eq(await total(p), "$" + want, `${label}: and back to USD`);

    await p.close();
  }

  /* ---- where the summary sits ---- */
  let pctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...US });
  let p = await pctx.newPage();
  await p.goto("file://" + page_path);
  await p.waitForTimeout(200);
  eq(await p.$eval("#mp-sum", e => getComputedStyle(e).position), "sticky",
     "desktop: the summary sticks beside the cards");
  eq(await p.$eval("#mp-lines", e => e.hidden), false,
     "desktop: the itemised list is always open");
  /* The ported sheet gives every <section> 72px of padding and outranks a
     bare .mp- class. These three are the ones that were caught by it. */
  for (const sel of [".mp-group", ".mp-sec", ".mp-calc"])
    ok(await p.$eval(sel, e => getComputedStyle(e).paddingTop !== "72px"),
       `${sel} beats the ported section padding`);
  ok(await p.$$eval("[class*='mp-']", n =>
       n.every(e => getComputedStyle(e).paddingTop !== "72px")),
     "nothing else on the page is carrying it either");
  /* Prices line up across a row, whatever the blurbs and footnotes do. */
  /* Every card in a row, not the first two: a module carrying two badges
     used to wrap them onto the price's line and push the price up, so the
     prices in that row stopped lining up. Rows are read off the geometry,
     since which modules share one depends on the catalog. */
  eq(await p.$$eval(".mp-grid > li", n => {
       const rows = new Map();
       for (const li of n) {
         const top = Math.round(li.getBoundingClientRect().top);
         const price = Math.round(
           li.querySelector(".mp-p").getBoundingClientRect().top);
         (rows.get(top) || rows.set(top, []).get(top)).push(price);
       }
       return [...rows.values()]
         .filter(r => r.length > 1)
         .filter(r => new Set(r).size !== 1).length;
     }), 0, "desktop: the prices in every row sit on one line");
  await p.close();

  pctx = await browser.newContext({ viewport: { width: 390, height: 844 }, ...US });
  p = await pctx.newPage();
  await p.goto("file://" + page_path);
  await p.waitForTimeout(200);
  eq(await p.$eval("#mp-sum", e => getComputedStyle(e).position), "fixed",
     "mobile: the summary is pinned to the bottom");
  eq(await p.$eval("#mp-lines", e => e.hidden), true,
     "mobile: the list is folded away so the bar stays one row high");
  eq(await p.$eval("#mp-peek", e => e.getAttribute("aria-expanded")), "false",
     "mobile: and the toggle says so");
  await p.click("#mp-peek");
  eq(await p.$eval("#mp-lines", e => e.hidden), false, "mobile: the toggle opens it");
  await p.click(card(PICK_A));
  eq(await p.textContent("#mp-peek-t"), "1 item added",
     "mobile: the bar says how many are on, singular");
  await p.click(card(PICK_B));
  eq(await p.textContent("#mp-peek-t"), "2 items added", "mobile: and plural");
  await p.click('.mp-step[data-pack="pack20"] [data-step="1"]');
  eq(await p.textContent("#mp-peek-t"), "3 items added",
     "mobile: and a minute pack counts as one of them");
  /* The bar is fixed, so the page needs room under it or it covers the end. */
  /* The spacer only has to clear the bar, so measure the bar rather than
     assert a number that has to be edited every time the bar changes. */
  await closeSummary(p);   // the spacer is sized for the collapsed bar
  const barH = await p.$eval("#mp-sum", e => e.getBoundingClientRect().height);
  const spacerH = await p.$eval(".mp-spacer", e => e.getBoundingClientRect().height);
  ok(spacerH >= barH,
     `mobile: the spacer (${Math.round(spacerH)}px) clears the pinned bar (${Math.round(barH)}px)`);
  /* The whole point of collapsing it: it was taking a third of the screen. */
  ok(barH < 844 * 0.15,
     `mobile: collapsed, the bar is ${Math.round(barH / 844 * 100)}% of the screen, not a third of it`);
  const barTop = await p.$eval("#mp-sum", e => e.getBoundingClientRect().top);
  ok(barTop < 844 && barTop > 300, "mobile: the bar is on screen and not swallowing it");

  /* The "Hear it" bubble shares this corner with the bar, and it is fixed at
     a higher z-index, so anything it covers is unreadable. It used to clear
     a hard-coded 84px -- the height of the bar CLOSED -- and the first
     person to open the summary on a phone had the bubble across the total.
     The bar publishes its real height as --vc-dock and the bubble rides on
     it. The behaviour is in tests/pricing-bubble-dock.test.js, which serves
     the page over http; this file loads it from file://, where /talk.js
     never resolves and there is no bubble to measure. What belongs here is
     that the page does not pin the bubble to a number again. */
  const pageCss = fs.readFileSync(path.join(root, "pricing", "index.html"), "utf8");
  ok(!/#vc-bubble\s*\{[^}]*bottom:\s*calc\(\s*\d/.test(pageCss),
     "the page does not pin the bubble to a fixed height of its own");
  ok(/--vc-dock/.test(pageCss), "it publishes the bar's height instead");

  await p.close();

  /* --------------------------------------------- opening currency --
   * Canadians should not have to go and find the switch. The browser is
   * asked two questions -- time zone and locales -- and either one saying
   * Canada opens the page in CAD. It decides what is SHOWN and nothing
   * else; Stripe charges from the real billing country.
   *
   * These run in real browser contexts with the zone and locale set, which
   * is the only way to know the guess works: a unit test of the regex would
   * have passed happily while the page shipped a broken one. */
  /* ------------------------------------------- the launch decisions ----
   * 18 December 2026, Canada and the US on one page:
   *   one product -- the line, plus modules. No second plan, no quote.
   *   knowledge base sold at checkout, set up within 24 hours, charged on
   *     approval, at the price of whichever currency is showing.
   *   the US gets email; the two text modules say Canada only.
   */
  console.log("The launch decisions");
  {
    const kb = '.mp-card[data-key="knowledge_base"]';
    const note = presentation.modules.knowledge_base.note;
    ok(note && note.includes("{price}"),
       "the knowledge base sentence lives in the wording file, with a {price} hole");
    ok(!py.includes("within 24 hours"),
       "and not in build-pages.py, so changing it is a copy edit");
    for (const [tz, locale, want, base] of [
      /* The headline price says which dollars it is -- "US$19" beside the
         switch that changes it -- while prices further down the page, which
         sit under that switch, stay plain. */
      ["America/New_York", "en-US", "$40", "US$19"],
      ["America/Toronto",  "en-CA", "CA$55", "CA$26"],
    ]) {
      const c = await browser.newContext({ viewport: { width: 1280, height: 1000 },
                                           timezoneId: tz, locale });
      const q = await c.newPage();
      await q.goto("file://" + page_path);
      eq(await q.getAttribute(kb, "aria-disabled"), null,
         `${want}: knowledge base can be added at checkout`);
      const text = (await q.textContent(kb + " .mp-note")).replace(/\s+/g, " ").trim();
      eq(text, note.replace("{price}", want),
         `${want}: its sentence reads word for word, with the price filled in`);
      const before = (await total(q)).trim();
      const mins = (await q.textContent("#mp-mins")).trim();
      await q.click(kb);
      const after = (await total(q)).trim();
      eq(await q.getAttribute(kb, "aria-pressed"), "true",
         `${want}: and it goes on the line`);
      const kbHref = new URL(await q.getAttribute("#mp-go", "href"));
      eq(kbHref.searchParams.get("kb"), "1", `${want}: and travels to checkout as kb=1`);
      ok(!(kbHref.searchParams.get("modules") || "").includes("knowledge_base"),
         `${want}: not as a module key, which self-serve would drop`);
      eq(kbHref.searchParams.get("currency"), want.startsWith("CA$") ? "cad" : "usd",
         `${want}: with the currency showing, lower case`);
      /* NOT in the total. Self-serve and the Dashboard charge it only once
         Amir approves it, so the figure on this page has to be what Stripe
         takes today -- and its +20 minutes are not on the line yet either. */
      eq(after, before, `${want}: the total does not move when it is added`);
      eq((await q.textContent("#mp-mins")).trim(), mins,
         `${want}: and neither do the minutes`);
      eq((await q.textContent("#mp-appr")).trim(),
         presentation.approval_line
           .replace("{name}", presentation.modules.knowledge_base.name)
           .replace("{price}", want),
         `${want}: it is named under the total, word for word from the wording file`);
      eq(await q.$$eval(".mp-lines .mp-l-mod",
           n => n.map(x => x.querySelector("span").textContent)), [],
         `${want}: and it is not an itemised line, which would read as billed`);
      await q.click(kb);
      await total(q);
      eq(await q.$eval("#mp-appr", e => e.hidden), true,
         `${want}: taking it off takes the line away`);
      await q.click(kb);
      await total(q);
      /* One product: the base line is the only thing priced above the modules. */
      ok((await q.textContent(".mp-base-price")).trim().startsWith(base),
         `${want}: the line is ${base}`);
      await c.close();
    }
    /* The two text modules are the only Canada-only ones, and the page says
       what a US customer gets instead. */
    const c2 = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
    const q2 = await c2.newPage();
    await q2.goto("file://" + page_path);
    const onlyCA = await q2.$$eval(".mp-only",
      n => n.map(x => x.closest(".mp-card").dataset.key));
    await c2.close();
    eq(onlyCA.sort(), ["caller_confirmation", "missed_call_textback"],
       "the two text modules are marked Canada only, and nothing else is");
    ok(built.includes("In the US, messages are sent by email"),
       "and the page says what the US gets instead");
    /* No promise that we build the assistant from their website. */
    const body = built.split("<footer")[0];
    ok(!/(build|built|builds)[^.]{0,80}from your (website|site)/i.test(body),
       "the page does not promise we build it from your website");
    ok(!/paste (your|the) (website|url)/i.test(body),
       "or ask for a URL");
  }

  console.log("Opening currency");
  for (const [tz, locale, want, why] of [
    ["America/Toronto",     "en-US", "CAD", "Canadian zone, American locale"],
    ["America/Montreal",    "en-US", "CAD", "an alias zone browsers still report"],
    ["America/St_Johns",    "en-US", "CAD", "Newfoundland, half-hour offset and all"],
    ["America/New_York",    "en-CA", "CAD", "American zone, Canadian locale"],
    ["America/Los_Angeles", "fr-CA", "CAD", "fr-CA is as Canadian as en-CA"],
    ["America/New_York",    "en-US", "USD", "nothing Canadian about it"],
    ["Europe/London",       "en-GB", "USD", "nor this"],
    ["Asia/Tokyo",          "ja-JP", "USD", "or this"],
  ]) {
    const ctx = await browser.newContext({ timezoneId: tz, locale });
    const cp2 = await ctx.newPage();
    await cp2.goto("file://" + page_path);
    await cp2.waitForTimeout(200);
    eq(await cp2.$eval('.mp-cur-b[aria-pressed="true"]', e => e.getAttribute("data-cur")),
       want, `${tz} + ${locale} opens in ${want} (${why})`);
    const money = want === "CAD" ? "CA$" + CONTRACT.base.price_cad
                                 : "$" + CONTRACT.base.price;
    eq(await total(cp2), money, `${tz} + ${locale}: the total opens in ${want}`);
    /* The headline and the lede print the price in prose. They have to move
       with it, or the page says $19 at the top and CA$26 in the panel. */
    ok((await cp2.textContent("h1")).includes(money),
       `${tz} + ${locale}: the headline says ${money} too`);
    ok((await cp2.textContent(".mp-cols .lede")).includes(money),
       `${tz} + ${locale}: and so does the lede`);
    await ctx.close();
  }

  /* Remembered between visits -- but only an explicit tap is stored, never
     the guess, so someone who never touches the switch keeps getting the
     browser's answer if they move or travel. */
  const memCtx = await browser.newContext({ timezoneId: "America/Toronto", locale: "en-CA" });
  let mem = await memCtx.newPage();
  await mem.goto("file://" + page_path);
  await mem.waitForTimeout(200);
  eq(await total(mem), "CA$" + CONTRACT.base.price_cad, "a Canadian opens in CAD");
  eq(await mem.evaluate(() => localStorage.getItem("vc-currency")), null,
     "and nothing is stored, because they have not chosen anything");
  await mem.click('.mp-cur-b[data-cur="USD"]');
  eq(await total(mem), "$" + CONTRACT.base.price, "they tap USD and get USD");
  eq(await mem.evaluate(() => localStorage.getItem("vc-currency")), "USD",
     "now the choice is stored");
  await mem.close();
  mem = await memCtx.newPage();                     // a second visit
  await mem.goto("file://" + page_path);
  await mem.waitForTimeout(200);
  eq(await total(mem), "$" + CONTRACT.base.price,
     "and on the next visit they are still on USD, guess overridden");
  await mem.close();
  await memCtx.close();

  /* localStorage throws outright in Safari's private mode and wherever site
     data is blocked. A pricing page that cannot price itself because of a
     storage preference would be a silly way to lose a sale. */
  const blockedCtx = await browser.newContext({ timezoneId: "America/Toronto", locale: "en-CA" });
  await blockedCtx.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() { throw new DOMException("blocked", "SecurityError"); },
    });
  });
  const blocked = await blockedCtx.newPage();
  const blockedErrors = [];
  blocked.on("pageerror", e => blockedErrors.push(String(e)));
  await blocked.goto("file://" + page_path);
  await blocked.waitForTimeout(200);
  eq(await total(blocked), "CA$" + CONTRACT.base.price_cad,
     "with storage blocked the page still opens in the guessed currency");
  await blocked.click('.mp-cur-b[data-cur="USD"]');
  eq(await total(blocked), "$" + CONTRACT.base.price,
     "and the switch still works");
  eq(blockedErrors, [], "with no errors thrown at the visitor");
  await blocked.close();
  await blockedCtx.close();

  /* A guess, not a decision: the switch still wins. */
  const caCtx = await browser.newContext({ timezoneId: "America/Toronto", locale: "en-CA" });
  const caPage = await caCtx.newPage();
  await caPage.goto("file://" + page_path);
  await caPage.waitForTimeout(200);
  await caPage.click('.mp-cur-b[data-cur="USD"]');
  eq(await total(caPage), "$" + CONTRACT.base.price,
     "a Canadian who taps USD gets USD -- the guess is only a starting point");
  eq(await caPage.$eval('.mp-cur-b[data-cur="CAD"]', e => e.getAttribute("aria-pressed")),
     "false", "and the switch shows which one is on");
  await caCtx.close();

  /* The detection shipped once with its \b eaten by Python's escape for
     backspace, leaving a 0x08 in the page and a regex that matched any
     locale containing "-CA". build.py's control-character guard catches it;
     this catches it here too, next to the code that caused it. */
  ok(!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(built),
     "no control characters in the built page -- a JS escape eaten by Python");

  /* ------------------------------------------------------- motion --
   * "Too static" was the note. These are the four things that move, and the
   * one rule that governs all of them. */
  console.log("Motion");
  let mctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...US });
  let mp = await mctx.newPage();
  await mp.goto("file://" + page_path);
  await mp.waitForTimeout(250);
  eq(await mp.evaluate(() => document.documentElement.classList.contains("rv-on")), true,
     "the page runs index.html's own reveal, rather than a second one of its own");
  await mp.evaluate(() => document.querySelector(".mp-group").scrollIntoView());
  await mp.waitForTimeout(700);
  ok(await mp.$$eval(".mp-grid > li.rv",
       n => n.some(e => e.classList.contains("rv-in"))),
     "the cards reveal as the row comes up");
  ok(await mp.$$eval(".mp-grid > li.rv",
       n => new Set(n.map(e => [...e.classList].find(c => /^rv-s\d$/.test(c)))).size > 1),
     "and a beat apart, not all at once");
  /* The rolling total: catch it mid-flight, then let it land. */
  await mp.click(card(PICK_A));
  const midway = await mp.textContent("#mp-total");
  ok(await mp.$eval("#mp-total", e => e.hasAttribute("data-rolling")),
     "the total marks itself as moving while it rolls");
  const landed = await total(mp);
  eq(landed, "$" + (CONTRACT.base.price + CONTRACT.modules[PICK_A][0]),
     "and lands on the right number");
  ok(midway !== landed, "it rolls to it rather than cutting");
  await mp.close();

  /* Nobody who asked their system to stop animating gets any of that. */
  mctx = await browser.newContext({ viewport: { width: 1280, height: 900 },
                                   reducedMotion: "reduce", ...US });
  mp = await mctx.newPage();
  await mp.goto("file://" + page_path);
  await mp.waitForTimeout(250);
  await mp.click(card(PICK_A));
  eq(await mp.textContent("#mp-total"),
     "$" + (CONTRACT.base.price + CONTRACT.modules[PICK_A][0]),
     "with reduced motion the total is simply correct, immediately");
  eq(await mp.$eval("#mp-total", e => e.hasAttribute("data-rolling")), false,
     "and never claims to be rolling");
  await mp.close();

  /* ------------------------------------------------- feed and schema --
   * Two other surfaces have to move with the flag or the site contradicts
   * itself: products.csv (the ChatGPT feed) priced in CAD for Canada only,
   * and the home page schema saying areaServed Canada.
   *
   * Both are exercised by calling the functions in a subprocess with the flag
   * set, rather than running a flag-on build. A real build rewrites
   * index.html, products.csv, the sitemap and every page; a test that has to
   * put all of that back is a test that will one day not put it back. These
   * write nothing. */
  console.log("The other surfaces, with the flag on");
  const pyjson = (env, code) => JSON.parse(cp.execFileSync("python3",
    ["-c", code], { cwd: root, env: { ...process.env, ...env } }).toString());

  const feedOn = pyjson({ MODULAR_PRICING: "1" },
    "import json, build_feed; print(json.dumps(list(build_feed.rows())))");
  eq(feedOn.length, 1,
     "feed: one row with the flag on -- the base line, not the three old plans");
  eq(feedOn[0].price, CONTRACT.base.price.toFixed(2) + " USD",
     `feed: priced $${CONTRACT.base.price} USD, matching the page`);
  eq(feedOn[0].target_countries, '["CA","US"]', "feed: sells into Canada and the US");
  eq(feedOn[0].store_country, "CA", "feed: the seller is still the Ontario company");
  eq(feedOn[0].url, "https://voicecaptures.com/pricing/", "feed: points at the page it prices");
  ok(!/CAD|Business Lite|Business Pro/.test(JSON.stringify(feedOn)),
     "feed: no CAD and none of the old plan names");
  ok(!/\btexts you\b/i.test(feedOn[0].description),
     "feed: does not promise texts, which are Canada-only");

  const feedOff = pyjson({ MODULAR_PRICING: "" },
    "import json, build_feed; print(json.dumps(list(build_feed.rows())))");
  eq(feedOff.length, 3, "feed: three CAD rows with the flag off, as live today");
  ok(feedOff.every(r => r.price.endsWith(" CAD")), "feed: all CAD with the flag off");
  eq(feedOff[0].target_countries, '["CA"]', "feed: Canada only with the flag off");
  eq(fs.readFileSync(path.join(root, "products.csv"), "utf8").trim().split("\n").length,
     4, "feed: the committed products.csv is untouched -- header and three rows");

  /* The home page is hand-maintained, so its schema is rewritten at build
     time. The swap must match exactly once, or someone reformatted the
     JSON-LD and the home page would quietly stay on Canada. */
  const home = fs.readFileSync(path.join(root, "index.html"), "utf8");
  eq(home.split('"areaServed": {"@type": "Country", "name": "Canada"},').length - 1, 1,
     "home page: the Organization areaServed is where build.py expects it");
  eq(home.split('"areaServed": "CA",').length - 1, 1,
     "home page: and so is the contact point's");
  const widened = cp.execFileSync("python3", ["-c",
    "import build, sys; sys.stdout.write(build.apply_modular_schema(open('index.html', encoding='utf-8').read()))"],
    { cwd: root, env: { ...process.env, MODULAR_PRICING: "1" } }).toString();
  const orgLd = JSON.parse(
    [...widened.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
      .map(m => m[1]).find(t => t.includes("areaServed")));
  const org = (Array.isArray(orgLd) ? orgLd : [orgLd]).find(o => o.areaServed);
  eq(org.areaServed.map(a => a.name), ["Canada", "United States"],
     "home page: areaServed widens to both countries");
  eq(org.contactPoint.areaServed, ["CA", "US"], "home page: so does the sales contact point");
  ok(widened.includes('"addressCountry": "CA"'),
     "home page: the company's own address is untouched -- it is still in Ontario");
  /* Running the flag-on build twice is ordinary -- a preview branch carries
     the widened index.html and gets rebuilt on every push. The swap has to
     survive that rather than exit because it cannot find the narrow form. */
  const twice = cp.execFileSync("python3", ["-c",
    "import build, sys; sys.stdout.write(build.apply_modular_schema(sys.stdin.read()))"],
    { cwd: root, input: widened,
      env: { ...process.env, MODULAR_PRICING: "1" } }).toString();
  eq(twice, widened, "home page: widening an already-widened page is a no-op, not an error");

  /* The sector pages and the pricing page read one shared constant, so they
     cannot end up disagreeing with the home page about the same company. */
  ok(/^AREA_SERVED = /m.test(py), "one AREA_SERVED constant in build-pages.py");
  eq((py.match(/"areaServed": AREA_SERVED,/g) || []).length, 2,
     "both the sector Service and the modular Service read it");
  eq(svc.areaServed.map(a => a.name), ["Canada", "United States"],
     "the pricing page's own Service agrees");

  /* ---- the currency switch, beside the price it changes ---- */
  console.log("\nThe currency switch");
  {
    /* It used to live only in the summary panel at the bottom of the page.
       The first thing a visitor reads is the headline price, and "$19" to a
       Canadian is a number 37% below what we would charge them. */
    for (const [tz, locale, want, price, other] of [
      ["America/New_York", "en-US", "USD", "US$19", "CAD"],
      ["America/Toronto", "en-CA", "CAD", "CA$26", "USD"],
      ["Europe/Paris", "fr-FR", "USD", "US$19", "CAD"],
    ]) {
      const c = await browser.newContext({ viewport: { width: 1280, height: 1000 },
                                           timezoneId: tz, locale });
      const q = await c.newPage();
      await q.goto("file://" + page_path);
      await q.waitForTimeout(150);
      const where = `${tz}`;
      ok(!await q.$eval(".mp-cur-top", e => e.hidden),
         `${where}: the switch is up beside the price, not only in the panel`);
      eq(await q.$$eval(".mp-cur", n => n.length), 2,
         `${where}: two switches, one control`);
      eq((await q.textContent(".mp-base-price")).trim().replace("/mo", ""), price,
         `${where}: the price says which dollars it is (${price})`);
      for (const sel of [".mp-cur-top", "#mp-cur"])
        eq(await q.$eval(`${sel} [data-cur="${want}"]`, e => e.getAttribute("aria-pressed")),
           "true", `${where}: ${sel} opens on ${want}`);

      /* Pressing either one moves both: two controls showing different
         currencies on one page is worse than the one we started with. */
      await q.click(`.mp-cur-top [data-cur="${other}"]`);
      await q.waitForTimeout(350);
      for (const sel of [".mp-cur-top", "#mp-cur"])
        eq(await q.$eval(`${sel} [data-cur="${other}"]`, e => e.getAttribute("aria-pressed")),
           "true", `${where}: tapping the top one moves ${sel} too`);
      const flipped = (await q.textContent(".mp-base-price")).trim();
      ok(flipped.startsWith(other === "CAD" ? "CA$" : "US$"),
         `${where}: and the price follows it (${flipped})`);
      await c.close();
    }
  }

  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
