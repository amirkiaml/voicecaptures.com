/* Presentation of the PLAN GRID pricing page: sparkles, card density, the
 * boxed minutes section, and the Beta tag on the CTA.
 *   node tests/pricing-presentation.test.js
 *
 * /pricing/ has been the modular calculator since the launch on 19 December
 * 2026, and the grid is what MODULAR_PRICING=0 brings back. So this builds
 * the flag-off page into a temporary file and reads that: the rollback page
 * is still a page we might ship, and a test deleted with the flip is one
 * nobody notices has rotted until the day it is needed.
 *
 * Offline. Needs Playwright with a Chromium. */
const fs = require("fs"), path = require("path"), assert = require("assert");
const cp = require("child_process");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  ✓", m); };

const root = path.join(__dirname, "..");
const LIVE = path.join(root, "pricing/index.html");

/* The grid is built in place and the committed page put back at the end,
   because the page has to sit where its own links and assets expect it. */
const SAVED = fs.readFileSync(LIVE);
let restored = false;
function restore() {
  if (restored) return;
  restored = true;
  fs.writeFileSync(LIVE, SAVED);
  /* build-pages.py rewrote the sector pages and the Persian page too. */
  cp.spawnSync("python3", ["build-pages.py"], { cwd: root, encoding: "utf8" });
}
process.on("exit", restore);
{
  const r = cp.spawnSync("python3", ["build-pages.py"],
    { cwd: root, env: { ...process.env, MODULAR_PRICING: "0" }, encoding: "utf8" });
  if (r.status !== 0) { restore(); throw new Error("build-pages.py failed: " + (r.stderr || r.stdout)); }
}
const pricing = fs.readFileSync(LIVE, "utf8");

/* The sparkle set, written out here rather than imported from the generator:
 * this is the list Amir specified, and a test that reads the constant it is
 * checking would pass however the constant drifted. */
const SPARKLES = {
  "Business Lite": [
    "Custom-tailored to your business: services, hours, FAQs, area",
    "Live booking into your calendar (Google now; Outlook and Apple coming soon)",
    "Confirmation texts to your callers",
  ],
  "Business Pro": [
    "Up to 3 calendars",
    "Appointment reminders (text + email)",
    "Automatic backup assistant and speech providers, so calls survive an outage",
  ],
  "Enterprise": [
    "Multi-location and multi-team setup",
    "Custom integrations: CRM, EMR, POS, field service",
  ],
  "Personal Line": [],
};

(async () => {
  const browser = await chromium.launch();
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await p.goto("file://" + LIVE);
  await p.waitForTimeout(200);

  console.log("Sparkles");
  const marked = await p.evaluate(() => {
    const out = {};
    document.querySelectorAll(".pr-card").forEach(c => {
      out[c.querySelector("h3").textContent] =
        [...c.querySelectorAll("li.pr-star span")].map(s => s.textContent);
    });
    return out;
  });
  for (const [plan, labels] of Object.entries(SPARKLES)) {
    eq(marked[plan], labels, `${plan}: exactly ${labels.length} sparkled`);
  }
  const total = Object.values(SPARKLES).reduce((n, l) => n + l.length, 0);
  /* Count the markup, not the stylesheet: ".pr-spark" also appears in CSS.
     Feature sparkles only: a card that cannot be bought yet carries one more,
     in its "self-serve rolling out soon" note beside the button, and that one
     is counted on its own below so this number stays tied to SPARKLES. */
  const featureSparkles = pricing.replace(/<p class="pr-soon">[\s\S]*?<\/p>/g, " ");
  eq((featureSparkles.match(/class="pr-ico pr-spark"/g) || []).length, total,
     `${total} sparkles rendered on feature rows`);
  /* The note itself: one sparkle, one card, and it sits with the button rather
     than in the feature list. */
  const soon = [...pricing.matchAll(/<p class="pr-soon">([\s\S]*?)<\/p>/g)].map(m => m[1]);
  eq(soon.length, 1, "one card carries a rolling-out note");
  ok(/class="pr-ico pr-spark"/.test(soon[0]) && /Self-serve rolling out soon/.test(soon[0]),
     "…a sparkle and the words, in the card's own vocabulary");

  console.log("\n  Decorative, and no layout shift");
  const icons = await p.evaluate(() => {
    const i = [...document.querySelectorAll(".pr-feat .pr-ico")];
    return {
      hidden: i.every(e => e.getAttribute("aria-hidden") === "true"),
      focusable: i.every(e => e.getAttribute("focusable") === "false"),
      inAcc: [...document.querySelectorAll("li.pr-star")].map(l => l.textContent.trim()),
      /* offsetWidth, not getBoundingClientRect: the sparkle is mid-twinkle
         when this runs and its painted box is scaled, but the box it reserves
         in layout must not move. That is what "no layout shift" means here. */
      boxes: [...new Set(i.map(e => `${e.offsetWidth}x${e.offsetHeight}`))],
    };
  });
  ok(icons.hidden, "every icon is aria-hidden");
  ok(icons.focusable, "no icon is focusable");
  ok(icons.boxes.length === 1, `tick and sparkle reserve the same box (${icons.boxes[0]})`);
  ok(icons.inAcc.every(t => t.length > 0),
     "the feature text is still the accessible name of the row");

  console.log("\n  One marker per item");
  /* The ported stylesheet draws a tick of its own with a ::before. When the
     markers became inline SVG that rule was left in place and every feature
     rendered two ticks, and every sparkle a sparkle plus a tick. */
  const markers = await p.evaluate(() => {
    const rows = [];
    document.querySelectorAll(".pr-card").forEach(c => {
      const plan = c.querySelector("h3").textContent;
      c.querySelectorAll(".pr-feat li").forEach((li, i) => rows.push({
        plan, i,
        icons: li.querySelectorAll(".pr-ico").length,
        sparks: li.querySelectorAll(".pr-spark").length,
        before: getComputedStyle(li, "::before").content,
        after: getComputedStyle(li, "::after").content,
      }));
    });
    return rows;
  });
  ok(markers.length > 20, `${markers.length} feature rows checked across all four cards`);
  ok(markers.every(r => r.icons === 1),
     "every row has exactly one marker element");
  ok(markers.every(r => r.before === "none" || r.before === "normal"),
     "no ::before marker renders on any row");
  ok(markers.every(r => r.after === "none" || r.after === "normal"),
     "no ::after marker renders on any row");
  ok(markers.every(r => r.sparks === 0 || r.sparks === 1),
     "a sparkled row carries the sparkle and nothing else");
  const dark = markers.filter(r => r.plan === "Enterprise");
  ok(dark.length > 0 && dark.every(r => r.icons === 1),
     `the dark Enterprise card too (${dark.length} rows)`);

  const sheet = pricing.slice(pricing.indexOf("<style"), pricing.indexOf("</style>"));
  ok(!/\.pr-feat li::before\{(?![^}]*content:none)[^}]*border/.test(sheet.replace(/\s+/g, "")),
     "no drawn-tick ::before rule is left in the stylesheet");

  console.log("\n  Twinkle");
  const anim = await p.evaluate(() => {
    const s = getComputedStyle(document.querySelector(".pr-spark"));
    return { name: s.animationName, dur: s.animationDuration,
             timing: s.animationTimingFunction, count: s.animationIterationCount,
             delays: [...document.querySelectorAll(".pr-card .pr-spark")]
               .slice(0, 3).map(e => getComputedStyle(e).animationDelay) };
  });
  eq(anim.dur, "3.2s", "3.2s");
  eq(anim.timing, "ease-in-out", "ease-in-out");
  eq(anim.count, "infinite", "infinite");
  eq(anim.delays, ["0s", "0.45s", "0.9s"], "staggered 0.45s apart");

  const css = pricing.slice(pricing.indexOf("<style"), pricing.indexOf("</style>"));
  ok(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^}]*pr-spark[^}]*animation:\s*none/
     .test(css.replace(/\s+/g, " ")),
     "a prefers-reduced-motion rule turns the animation off");

  const reduced = await browser.newPage({
    viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  await reduced.goto("file://" + path.join(root, "pricing/index.html"));
  const red = await reduced.evaluate(() => {
    const s = getComputedStyle(document.querySelector(".pr-spark"));
    return { name: s.animationName, opacity: s.opacity };
  });
  eq(red.name, "none", "with reduced motion the animation is off");
  eq(red.opacity, "1", "and the sparkle is fully opaque");
  await reduced.close();

  console.log("\n  Dark card");
  const darkSpark = await p.evaluate(() =>
    getComputedStyle(document.querySelector(".pr-dark .pr-spark")).color);
  const lightSpark = await p.evaluate(() =>
    getComputedStyle(document.querySelector(".pr-pop .pr-spark")).color);
  ok(darkSpark !== lightSpark, `the dark card gets its own sparkle colour (${darkSpark})`);

  console.log("\n  Card height");
  for (const [w, limit] of [[1440, 760], [1024, 760], [390, 900]]) {
    const v = await browser.newPage({ viewport: { width: w, height: 900 } });
    await v.goto("file://" + path.join(root, "pricing/index.html"));
    await v.waitForTimeout(150);
    const tallest = await v.evaluate(() => Math.max(...[...document.querySelectorAll(".pr-card")]
      .map(c => c.getBoundingClientRect().height)));
    ok(tallest < limit, `${w}px: tallest card ${Math.round(tallest)}px (under ${limit})`);
    const over = await v.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(over <= 1, `${w}px: no horizontal overflow`);
    await v.close();
  }

  console.log("\n  Minutes section");
  const m = await p.evaluate(() => {
    const cards = [...document.querySelectorAll("#p-minutes .mcard")];
    return {
      n: cards.length,
      heads: cards.map(c => c.querySelector("h3").textContent.trim()),
      icons: cards.every(c => c.querySelector(".mcard-head .mi")),
      heights: [...new Set(cards.map(c => Math.round(c.getBoundingClientRect().height)))],
      cols: getComputedStyle(document.querySelector(".pr-three")).gridTemplateColumns.split(" ").length,
      nowrap: [...document.querySelectorAll(".pr-table-pkg td, .pr-table-pkg th")]
        .every(e => getComputedStyle(e).whiteSpace === "nowrap"),
      pills: document.querySelectorAll(".pr-addons .ad-p").length,
      callout: !!document.querySelector(".mcard-callout"),
      facts: document.querySelectorAll(".mcard-facts li").length,
    };
  });
  eq(m.n, 3, "three cards");
  eq(m.heads, ["If you need more minutes", "Add-ons", "Setup, trial and annual"], "headings");
  ok(m.icons, "each card has an icon");
  eq(m.heights.length, 1, `equal height (${m.heights[0]}px)`);
  eq(m.cols, 3, "three columns at 1440");
  ok(m.nowrap, "the package table does not wrap its cells");
  eq(m.pills, 5, "five add-on price pills");
  ok(m.callout, "the never-stop-answering callout is highlighted");
  eq(m.facts, 3, "three setup fact rows");

  const narrow = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await narrow.goto("file://" + path.join(root, "pricing/index.html"));
  const cols = await narrow.evaluate(() =>
    getComputedStyle(document.querySelector(".pr-three")).gridTemplateColumns.split(" ").length);
  eq(cols, 1, "one column below 1024");
  await narrow.close();

  console.log("\n  The CTA, with the beta tag gone");
  const home = fs.readFileSync(path.join(root, "index.html"), "utf8");
  ok(!/Build your demo/.test(home) && !/Build your demo/.test(pricing),
     "no \"Build your demo\" label anywhere");
  ok(/Build your assistant/.test(home), "the label is \"Build your assistant\"");
  /* The tag went on 20 December. It said the product was unfinished on the
     one button we want pressed, and it had been there since September. */
  for (const [what, re] of [
    ['the "(beta)" parenthetical', /<em class="beta">\(beta\)<\/em>/],
    ["the corner tag", /beta-tag/],
    ["the one in the menu", /mg-beta/],
    ["beta in the aria-label", /aria-label="Build your assistant \(beta\)"/],
  ]) ok(!re.test(home), `no ${what} on the home page`);
  for (const f of ["pricing/index.html", "faq/index.html", "persian/index.html"])
    ok(!/beta-tag|mg-beta|assistant \(beta\)/.test(
         fs.readFileSync(path.join(root, f), "utf8")), `nor on /${f.split("/")[0]}/`);
  /* The contact form named a Personal line in beta. The product is one line
     now, and the catalog calls it the VoiceCaptures line, so the form says
     that; the beta word has gone with the plan it belonged to. */
  ok(!/Personal line \(beta\)/.test(home), "the form no longer offers a beta Personal line");
  ok(/<option>VoiceCaptures line \(for a business or for you\)<\/option>/.test(home),
     "it offers the one line, for a business or for you");
  ok(!/<option>AI receptionist for my business<\/option>/.test(home),
     "and not a second option for the same product");

  console.log("\n  Takes 2 minutes");
  {
    const h = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await h.goto("file://" + path.join(root, "index.html"));
    await h.waitForTimeout(150);
    const seen = await h.evaluate(() => {
      const note = document.querySelector(".hero-cta .cta-note");
      const sub = document.querySelector("header .cta-sub");
      const btn = note && note.previousElementSibling;
      const r = { hero: note && note.textContent.trim(), head: sub && sub.textContent.trim(),
                  headShown: sub && getComputedStyle(sub).display !== "none" };
      if (note && btn) {
        const n = note.getBoundingClientRect(), b = btn.getBoundingClientRect();
        r.under = n.top >= b.bottom - 1;
        r.centred = Math.abs((n.left + n.right) / 2 - (b.left + b.right) / 2) < 2;
      }
      /* The ghost button beside it must not grow to cover the note. */
      const btns = [...document.querySelectorAll(".hero-cta .btn")];
      r.heights = btns.map(b => Math.round(b.getBoundingClientRect().height));
      return r;
    });
    eq(seen.hero, "Takes 2 minutes", "the hero button says what it costs to try");
    ok(seen.under, "under the button");
    ok(seen.centred, "and centred on it");
    eq(seen.head, "Takes 2 minutes", "the header button says the same");
    ok(seen.headShown, "and shows it where the bar has room");
    eq(new Set(seen.heights).size, 1, "both hero buttons are still the same height");
    await h.close();

    /* On a phone the bar is measured to the pixel, so the note is the first
       thing to go there; the hero button on the page still carries it. */
    const mob = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await mob.goto("file://" + path.join(root, "index.html"));
    await mob.waitForTimeout(200);
    const phone = await mob.evaluate(() => ({
      head: getComputedStyle(document.querySelector("header .cta-sub")).display,
      hero: getComputedStyle(document.querySelector(".hero-cta .cta-note")).display,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    eq(phone.head, "none", "390px: the header drops the note");
    ok(phone.hero !== "none", "but the hero button keeps it");
    ok(phone.overflow <= 1, "and the page does not scroll sideways");
    await mob.close();
  }

  /* One shiny button per page. The badge says which plan we are steering
     people to; the shine says which thing to press on it. If a second plan
     ever gets a badge this fails, which is the point. */
  console.log("\nthe shine");
  {
    const p = await browser.newPage();
    await p.goto("file://" + path.join(root, "pricing/index.html"));
    const shiny = await p.$$eval(".pr-cta-btn.btn-shine",
      n => n.map(a => a.getAttribute("data-plan")));
    eq(shiny, ["business_lite"], "only the most popular plan's button shines");
    eq(await p.evaluate(() =>
         getComputedStyle(document.querySelector(".pr-cta-btn.btn-shine"))
           .animationName),
       "vc-shine", "and it is really animating, not just classed");
    /* `.ported .btn-primary` is declared after the shine at the same weight,
       so without the extra class the gradient silently loses to flat blue. */
    ok(/gradient/.test(await p.evaluate(() =>
         getComputedStyle(document.querySelector(".pr-cta-btn.btn-shine"))
           .backgroundImage)),
       "the gradient survives .ported .btn-primary");
    await p.close();
  }

  await browser.close();
  console.log(`\n${pass} checks passed.`);
})().catch(e => { console.error("\nFAILED:", e.message); process.exit(1); });
