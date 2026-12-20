/* The testimonials section, behind TESTIMONIALS (on since 20 Dec 2026).
 *   node tests/testimonials.test.js
 *
 * What matters here is not that quotes render. It is that a published
 * testimonial carries the disclosure -- the reward is 50 bonus minutes for a
 * review of any rating, and an undisclosed incentive makes the testimonial
 * deceptive under the FTC's reviews rule and the Competition Bureau's. So
 * the line is asserted on every card, in the markup and on the rendered
 * page, and the module is checked for a way to turn it off.
 *
 * No network. The feed is a fixture; the real one is written by the
 * dashboard and committed as reviews/approved.json.
 */
const fs = require("fs"), path = require("path"), os = require("os");
const cp = require("child_process"), assert = require("assert");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  ✓", m); };

const root = path.join(__dirname, "..");
const INDEX = path.join(root, "index.html");
const py = fs.readFileSync(path.join(root, "testimonials.py"), "utf8");
const DISCLOSURE = "Received bonus minutes for leaving a review.";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tst-"));

/* Every build writes index.html in place, so it is snapshotted once and put
   back after each one, pass or fail. */
const original = fs.readFileSync(INDEX);
const restore = () => fs.writeFileSync(INDEX, original);

function build(env = {}) {
  try {
    const r = cp.spawnSync("python3", ["build.py"],
      { cwd: root, env: { ...process.env, ...env }, encoding: "utf8" });
    return { out: (r.stdout || "") + (r.stderr || ""), status: r.status,
             html: fs.readFileSync(INDEX, "utf8") };
  } finally { restore(); }
}
const feed = (reviews, extra = {}) => {
  const f = path.join(tmp, `feed-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(f, JSON.stringify(
    { schema: 1, version: "a1b2c3d4e5f60718", reviews, ...extra }, null, 2));
  return f;
};
const THREE = [
  { id: "rev_01", rating: 5, quote: "It books jobs while I'm under a sink.",
    display_name: "Sara M.", business_name: "Bluewave Plumbing", city: "Toronto" },
  { id: "rev_02", rating: 4, quote: "Took a week to get the hours right.",
    display_name: "Dave L.", business_name: "ProClimate Heating" },
  { id: "rev_03", rating: 5, quote: "Picks up in Farsi without me explaining.",
    display_name: "Nika R." },
];

console.log("The flag");
{
  /* On by default since the first review cleared the queue. The default is
     in the code, not in whoever remembers the variable: this page is
     generated, so an ordinary build with the default off would take the
     testimonials down without saying so. */
  const py = fs.readFileSync(path.join(root, "testimonials.py"), "utf8");
  ok(/^DEFAULT = True$/m.test(py), "the flag defaults to on");
  ok(/"0", "false", "no", "off"/.test(py) && /"1", "true", "yes", "on"/.test(py),
     "and the environment can force it either way");

  const b = build({ TESTIMONIALS: "0" });
  eq(b.status, 0, "off: the build runs");
  eq(b.html, original.toString("utf8"), "off: index.html is byte-identical");
  ok(!b.html.includes("testimonials:start"), "no section, no markers");
  ok(!b.html.includes(DISCLOSURE), "and no stray disclosure line");
}

console.log("Off takes a published section back out");
{
  /* The way back has to be a way back. Before this, a build with the flag
     off skipped the block entirely, so a section already on the page stayed
     there and TESTIMONIALS=0 did nothing at all. */
  const on = build({ TESTIMONIALS: "1", REVIEWS_FEED: feed(THREE) });
  ok(on.html.includes("testimonials:start"), "a section is published");
  fs.writeFileSync(INDEX, on.html);
  const off = build({ TESTIMONIALS: "0" });
  ok(!off.html.includes("testimonials:start"), "and the flag off removes it");
  ok(!off.html.includes(DISCLOSURE), "disclosure and all");
  eq(off.html, original.toString("utf8"), "leaving the page as it was");
  ok(/section taken out/.test(off.out), "and the build says what it did");
  fs.writeFileSync(INDEX, original);
}

console.log("On, nothing approved yet");
{
  /* What the committed feed holds today: the website's copy is empty until
     a review is written into reviews/approved.json, and the dashboard's own
     feed is not read at build time. So turning the flag on changes nothing
     visible by itself, which is exactly what this asserts. */
  const b = build({ TESTIMONIALS: "1", REVIEWS_FEED: feed([]) });
  eq(b.status, 0, "the build runs");
  eq(b.html, original.toString("utf8"),
     "an empty feed leaves the page exactly as it was");
  ok(/no approved reviews/.test(b.out),
     "and the build says so, rather than printing nothing");
  ok(!/<h2[^>]*>What customers say/.test(b.html),
     "a heading over no quotes is worse than no section, so there is none");
}

console.log("Flag on, three approved reviews");
let page;
{
  const b = build({ TESTIMONIALS: "1", REVIEWS_FEED: feed(THREE) });
  eq(b.status, 0, "the build runs");
  page = b.html;
  const n = (page.match(/class="tst-card"/g) || []).length;
  eq(n, 3, "one card per approved review");
  eq((page.match(new RegExp(DISCLOSURE.replace(/\./g, "\\."), "g")) || []).length, 3,
     "and the disclosure on every one of them, not on the section");
  /* An apostrophe arrives as &#x27;: the quotes are escaped, which is the
     point -- a customer's words go on the page as text, never as markup. */
  const esc = t => t.replace(/&/g, "&amp;").replace(/</g, "&lt;")
                    .replace(/>/g, "&gt;").replace(/"/g, "&quot;")
                    .replace(/'/g, "&#x27;");
  for (const r of THREE)
    ok(page.includes(esc(r.quote)) && page.includes(esc(r.display_name)),
       `${r.display_name}'s words and name are on the page`);
  {
    const nasty = build({ TESTIMONIALS: "1", REVIEWS_FEED: feed([
      { ...THREE[0], quote: "Great <script>alert(1)</script> & \"quotes\"",
        display_name: "A <b>name</b>" }]) });
    ok(!/<script>alert\(1\)<\/script>/.test(nasty.html),
       "a review cannot put markup on the page");
    ok(nasty.html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"),
       "it is shown as the text it is");
  }
  ok(page.includes("Bluewave Plumbing, Toronto"),
     "business and city read as one line when both are given");
  ok(page.includes(">Nika R.<"), "a review with neither still publishes");
  ok(page.indexOf("tst-card") < page.indexOf('<section id="contact"'),
     "the section sits above the contact form, where social proof belongs");
  ok(/<span class="tst-vh">5 out of 5<\/span>/.test(page),
     "the rating is a sentence for a screen reader, not five black stars");
  ok(/aria-hidden="true">(&#9733;){4}&#9734;/.test(page),
     "and four filled stars with one empty for a four");
}

console.log("The disclosure cannot be switched off from the feed");
{
  /* A reviewer who was paid in minutes and a card that does not say so is
     the one failure here that is not cosmetic. */
  const sneaky = THREE.map(r => ({ ...r, incentive: true, disclosure: "",
                                   show_disclosure: false }));
  const b = build({ TESTIMONIALS: "1", REVIEWS_FEED: feed(sneaky) });
  eq((b.html.match(new RegExp(DISCLOSURE.replace(/\./g, "\\."), "g")) || []).length, 3,
     "fields the feed invents to suppress it are ignored");
  ok(!/TESTIMONIALS_DISCLOSURE|NO_DISCLOSURE|disclosure.*env|os\.environ[^)]*DISC/i.test(py),
     "and there is no environment flag that drops it");
  ok(py.includes('DISCLOSURE = "' + DISCLOSURE + '"'),
     "it is one constant in testimonials.py, not copy carried per review");

  /* The one thing that does remove it: a review left with no reward at all.
     Absent means rewarded, because every review in the programme is. */
  const mixed = [{ ...THREE[0], incentive: false }, THREE[1]];
  const c = build({ TESTIMONIALS: "1", REVIEWS_FEED: feed(mixed) });
  eq((c.html.match(new RegExp(DISCLOSURE.replace(/\./g, "\\."), "g")) || []).length, 1,
     "an explicit incentive:false drops it for that card only");
  const d = build({ TESTIMONIALS: "1",
                    REVIEWS_FEED: feed([{ ...THREE[0], incentive: undefined }]) });
  ok(d.html.includes(DISCLOSURE),
     "a review that says nothing about a reward is treated as rewarded");
}

console.log("A malformed feed stops the build instead of misquoting anyone");
{
  const bad = [
    [[{ rating: 5, display_name: "Sara M." }], /no quote/, "a review with no words"],
    [[{ rating: 5, quote: "Good." }], /display_name/, "a review with no name"],
    [[{ rating: 9, quote: "Good.", display_name: "S" }], /1 to 5/, "a rating of 9"],
    [[{ rating: "5", quote: "Good.", display_name: "S" }], /1 to 5/, "a rating as a string"],
    [["just a string"], /not an object/, "a review that is not an object"],
  ];
  for (const [reviews, why, what] of bad) {
    const b = build({ TESTIMONIALS: "1", REVIEWS_FEED: feed(reviews) });
    ok(b.status !== 0, `${what} fails the build`);
    ok(why.test(b.out), `${what} is explained: ${(b.out.match(why) || [""])[0]}`);
  }
  const broken = path.join(tmp, "broken.json");
  fs.writeFileSync(broken, "{ not json");
  const b = build({ TESTIMONIALS: "1", REVIEWS_FEED: broken });
  ok(b.status !== 0 && /not valid JSON/.test(b.out),
     "a feed that is not JSON fails with a sentence, not a traceback");
  const future = build({ TESTIMONIALS: "1",
                         REVIEWS_FEED: feed(THREE, { schema: 2 }) });
  ok(future.status !== 0 && /schema 2/.test(future.out),
     "a feed written to a newer schema is refused rather than half-read");
}

console.log("Building twice leaves one section, not two");
{
  const f = feed(THREE);
  const first = build({ TESTIMONIALS: "1", REVIEWS_FEED: f });
  fs.writeFileSync(INDEX, first.html);          // as a preview branch carries it
  const second = build({ TESTIMONIALS: "1", REVIEWS_FEED: f });
  eq((second.html.match(/testimonials:start/g) || []).length, 1,
     "the section is replaced, not appended to");
  eq(second.html, first.html, "and a second build is byte-identical");
  const off = build({ TESTIMONIALS: "1", REVIEWS_FEED: feed([]) });
  restore();
  ok(true, "(index.html restored)");
  eq(off.html, original.toString("utf8"),
     "an emptied feed takes a previously built section back out");
}

console.log("The committed feed");
{
  const committed = JSON.parse(
    fs.readFileSync(path.join(root, "reviews/approved.json"), "utf8"));
  eq(committed.schema, 1, "is the schema this build reads");
  eq(committed.reviews, [],
     "and carries no reviews yet, so the flag can be flipped the day one is approved");
}

console.log("The page it renders");
{
  const shot = path.join(tmp, "page.html");
  fs.writeFileSync(shot, page);
  (async () => {
    const { chromium } = require("playwright");
    const browser = await chromium.launch();
    const p = await (await browser.newContext(
      { viewport: { width: 1280, height: 900 } })).newPage();
    await p.goto("file://" + shot);
    const box = await p.$eval(".tst-card",
      e => ({ pad: getComputedStyle(e).paddingTop,
              bg: getComputedStyle(e).backgroundColor }));
    /* The site styles bare `figure` and `blockquote` under `section`, which
       beats a bare class: the first build came out with no padding and the
       stars outside the card. */
    ok(parseInt(box.pad, 10) >= 16,
       `the card keeps its padding against the page's own figure rules (${box.pad})`);
    eq(box.bg, "rgb(255, 255, 255)", "and its white card background");
    const dsc = await p.$$eval(".tst-dsc", ns => ns.map(n => ({
      text: n.textContent.trim(),
      px: parseFloat(getComputedStyle(n).fontSize),
      vis: getComputedStyle(n).visibility,
      display: getComputedStyle(n).display,
    })));
    eq(dsc.length, 3, "three disclosures on the rendered page");
    for (const d of dsc) {
      eq(d.text, DISCLOSURE, "reading exactly the agreed line");
      ok(d.px >= 13 && d.vis === "visible" && d.display !== "none",
         `and actually readable (${d.px}px, ${d.vis})`);
    }
    const rows = await p.$$eval(".tst-grid > li",
      ns => ns.map(n => Math.round(n.getBoundingClientRect().top)));
    eq(new Set(rows).size, 1, "the three cards sit on one row at 1280");
    const narrow = await (await browser.newContext(
      { viewport: { width: 390, height: 844 } })).newPage();
    await narrow.goto("file://" + shot);
    const stacked = await narrow.$$eval(".tst-grid > li",
      ns => ns.map(n => Math.round(n.getBoundingClientRect().top)));
    eq(new Set(stacked).size, 3, "and stack on a phone");
    const overflow = await narrow.evaluate(() =>
      document.documentElement.scrollWidth > window.innerWidth);
    eq(overflow, false, "with no sideways scroll");
    await browser.close();
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(`\n${pass} checks passed`);
  })().catch(e => { restore(); console.error(e); process.exit(1); });
}
