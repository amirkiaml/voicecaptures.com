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
  comingSoon: catalog.modules.filter(m => m.available === false).map(m => m.key),
};
/* Which modules a visitor can switch on is the catalog's business, not this
   test's. knowledge_base was named here as a clickable module; a later
   catalog marked it available:false and CI failed on a page that was right.
   So the clickable ones are read off the catalog, and nothing below names a
   module key.

   The picks avoid taking two members of one `one_of` group, which would
   clear each other and quietly break the arithmetic. */
/* Sold somewhere other than this page. Knowledge base is sold from the
   dashboard and approved by a person within 48 hours, so the calculator must
   not sell it -- the catalog says so with `sold_via`, and nothing here names
   a module or a channel. */
const SELF_SERVE = [null, undefined, "", "self_serve", "calculator"];
const soldElsewhere = m => !SELF_SERVE.includes(m.sold_via);
const SOLD_ELSEWHERE = catalog.modules.filter(soldElsewhere).map(m => m.key);
const CLICKABLE = catalog.modules
  .filter(m => m.available !== false && !soldElsewhere(m)).map(m => m.key);
const UNAVAILABLE = CONTRACT.comingSoon.filter(k => !SOLD_ELSEWHERE.includes(k));
const groupOf = k => CONTRACT.modules[k][4];
const distinct = n => {
  const out = [];
  for (const k of CLICKABLE) {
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
  JSON.stringify(presentation.modules) + JSON.stringify(presentation.notes) +
  JSON.stringify(presentation.enterprise);
const leaked = [...figures].filter(n => new RegExp(`[^0-9]${n}[^0-9]`).test(presText));
eq(leaked, [], "no catalog figure is written into the wording file");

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
 * Off, and the committed page proves it. */
console.log("Flag");
ok(/MODULAR_PRICING = \{\s*\n\s*"enabled": os\.environ\.get\("MODULAR_PRICING", ""\)/.test(py),
   "the flag defaults to off and is only turned on by the environment");
const committed = fs.readFileSync(path.join(root, "pricing/index.html"), "utf8");
ok(!committed.includes("mp-card"), "the committed pricing page carries no calculator");
ok(committed.includes("Business Lite"), "the committed pricing page is still the plan grid");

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

/* One card, sold somewhere other than this page. Used twice: once over
   whatever the committed catalog marks, once over a fixture catalog that
   marks knowledge base `sold_via: dashboard_request`, which is what the
   dashboard will publish. */
const noteFor = chan => (presentation.sold_via_notes || {})[chan];
async function soldElsewhereCard(p, m, label) {
  const key = m.key, sel = card(key);
  eq(await p.getAttribute(sel, "data-sold"), m.sold_via,
     `${label}: ${key} says which channel sells it`);
  eq(await p.getAttribute(sel, "aria-disabled"), "true",
     `${label}: ${key} cannot be switched on here`);
  eq((await p.textContent(sel + " .mp-sold")).trim(), noteFor(m.sold_via),
     `${label}: ${key} carries the sentence from the wording file, word for word`);
  eq(await p.$eval(sel + " .mp-box", e => getComputedStyle(e).display), "none",
     `${label}: and no tick box, because there is nothing to tick`);
  const totalBefore = await total(p);
  const hrefBefore = await p.getAttribute("#mp-go", "href");
  await p.dispatchEvent(sel, "click");
  eq(await p.getAttribute(sel, "aria-pressed"), "false",
     `${label}: a click does not switch ${key} on`);
  await p.focus(sel);
  await p.keyboard.press("Space");
  eq(await p.getAttribute(sel, "aria-pressed"), "false",
     `${label}: nor does Space`);
  eq(await total(p), totalBefore,
     `${label}: ${key} never enters the total`);
  eq(await p.getAttribute("#mp-go", "href"), hrefBefore,
     `${label}: or the self-serve link`);
  ok(!(await p.getAttribute("#mp-go", "href")).includes(key),
     `${label}: ${key} is not in the link at all`);
  /* The price stays public: it is what the module costs once approved, and
     hiding it would mean asking people to request a thing with no price. */
  eq((await p.textContent(sel + ' [data-role="price"]')).trim(),
     "+$" + m.price_month.USD + "/mo",
     `${label}: ${key}'s price is still on the card`);
}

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
  ok(built.includes("Prices in USD. Canadian customers are charged the CAD equivalent"),
     "the USD/CAD note is on the page, word for word");
  ok(built.includes("In the US, messages are sent by email; text messages are available in Canada."),
     "the US/Canada messaging note is on the page, word for word");
  ok(built.includes("Multi-location or custom?") && built.includes("Talk to us."),
     "Enterprise says talk to us");
  ok(!/Enterprise[\s\S]{0,400}\$\d/.test(built.split("Multi-location")[1] || ""),
     "Enterprise carries no price");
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
  eq([svc.offers[0].price, svc.offers[0].priceCurrency], [String(CONTRACT.base.price), "USD"],
     `the offer is $${CONTRACT.base.price} USD`);
  ok(!JSON.stringify(svc).includes("CAD"), "no CAD anywhere in the Service schema");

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
       ["Talk to callers", "Organize", "Keep and analyse", "More minutes"],
       `${label}: the three module groups, then the minute packs, all in one calculator`);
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
       month, so the question is how many. They go into the month's total,
       because that is when they are paid for -- and the carry-over note has
       to appear with them. */
    const [packMin, packUsd, packCad] = CONTRACT.packs[1];   // the 50 pack
    const step = `.mp-step[data-pack="pack${packMin}"]`;
    eq(await p.$eval("#mp-packnote", e => e.hidden), true,
       `${label}: no carry-over note until a pack is actually in the total`);
    eq(await p.$eval(step + ' [data-step="-1"]', e => e.disabled), true,
       `${label}: cannot go below zero packs`);
    await p.click(step + ' [data-step="1"]');
    await p.click(step + ' [data-step="1"]');
    eq(await p.textContent(step + " .mp-step-n"), "2", `${label}: two packs`);
    eq(await total(p), "$" + (CONTRACT.base.price + packUsd * 2),
       `${label}: ${CONTRACT.base.price} + ${packUsd} x 2 is in the monthly total`);
    eq(await p.textContent("#mp-mins"),
       (CONTRACT.base.minutes + packMin * 2) + " minutes a month",
       `${label}: and ${packMin} x 2 minutes are in the minutes`);
    eq((await p.textContent(".mp-l-pack")).replace(/\s+/g, " ").trim(),
       `${packMin}-minute pack \u00d7 2$${packUsd * 2}`,
       `${label}: the summary itemises them with the count`);
    eq(await p.$eval("#mp-packnote", e => e.hidden), false,
       `${label}: and now the carry-over note is showing`);
    eq((await p.textContent("#mp-packnote")).trim(), pres.rules.no_carry_over,
       `${label}: word for word the sentence the plan grid uses`);
    ok((await p.getAttribute("#mp-go", "href")).includes(`minutes=${packMin}x2`),
       `${label}: packs travel into self-serve too`);
    await openSummary(p);
    await p.click('.mp-cur-b[data-cur="CAD"]');
    eq(await total(p), "CA$" + (CONTRACT.base.price_cad + packCad * 2),
       `${label}: and they follow the currency switch`);
    await p.click('.mp-cur-b[data-cur="USD"]');
    await p.click(step + ' [data-step="-1"]');
    await p.click(step + ' [data-step="-1"]');
    eq(await total(p), "$" + CONTRACT.base.price,
       `${label}: back to zero and the total is the base again`);
    eq(await p.$eval("#mp-packnote", e => e.hidden), true,
       `${label}: the note goes away with them`);
    ok(!(await p.getAttribute("#mp-go", "href")).includes("minutes="),
       `${label}: and so does the link parameter`);

    /* The trial line is the one Amir settled on: days, cap, add-ons. */
    eq((await p.textContent(".mp-trial")).trim(),
       CONTRACT.base.trial_line.charAt(0).toUpperCase() +
       CONTRACT.base.trial_line.slice(1) + ".",
       `${label}: the summary names the trial, the 15-minute cap and the add-ons`);
    ok((await p.textContent(".mp-hero .lede")).includes("up to 15 minutes"),
       `${label}: and so does the hero, so the cap is not only in the small print`);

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

    /* Sold somewhere else: a sentence saying where, and no way to buy it
       here. Driven by the catalog's `sold_via`, so this loop is empty until
       a catalog carries one -- the fixture build further down proves the
       behaviour today. */
    for (const key of SOLD_ELSEWHERE)
      await soldElsewhereCard(p, byKey[key], label);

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

  /* ------------------------------------------- sold from the dashboard --
   * Knowledge base is sold from the dashboard and approved by a person
   * within 48 hours. The published catalog does not carry `sold_via` yet, so
   * the page is built once more against a fixture catalog that does -- the
   * committed copy with the field added, nothing else touched, and
   * `available` left TRUE so what is being proved is that `sold_via` alone
   * takes the module out of the calculator.
   *
   * MODULES_CATALOG points the build at the fixture. The synced file is not
   * edited: it is TorontoLeads' bytes and nobody edits it by hand.
   */
  console.log("A module the catalog sells from the dashboard, not here");
  {
    const fixture = JSON.parse(JSON.stringify(catalog));
    const subject = fixture.modules.find(m => m.key === "knowledge_base")
                 || fixture.modules[0];
    subject.sold_via = "dashboard_request";
    subject.available = true;
    const fpath = path.join(tmp, "catalog-sold-via.json");
    fs.writeFileSync(fpath, JSON.stringify(fixture, null, 2));
    const fbuilt = buildFlagOn({ MODULES_CATALOG: fpath });
    const fpage = path.join(tmp, "sold-via.html");
    fs.writeFileSync(fpage, fbuilt);

    ok(fbuilt.includes(presentation.sold_via_notes.dashboard_request),
       "the dashboard sentence is on the page, word for word from the wording file");
    ok(!py.includes(presentation.sold_via_notes.dashboard_request),
       "and the sentence is not written into build-pages.py, so changing it is a copy edit");

    const fctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...US });
    const fp = await fctx.newPage();
    const ferr = [];
    fp.on("pageerror", e => ferr.push(String(e)));
    await fp.goto("file://" + fpage);
    await soldElsewhereCard(fp, subject, "dashboard-sold");

    /* The rest of the calculator is unharmed: a self-serve module beside it
       still adds up, so this is one card going read-only rather than the
       page losing its nerve. */
    const other = fixture.modules.find(
      m => m.key !== subject.key && m.available !== false && !m.sold_via);
    await fp.click(card(other.key));
    eq(await total(fp), "$" + (catalog.base.price_month.USD + other.price_month.USD),
       "dashboard-sold: the modules beside it still add up");
    eq(new URL(await fp.getAttribute("#mp-go", "href")).searchParams.get("modules"),
       other.key, "dashboard-sold: and only they travel to self-serve");
    eq(ferr, [], "dashboard-sold: no console errors");
    await fp.close();
  }

  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
