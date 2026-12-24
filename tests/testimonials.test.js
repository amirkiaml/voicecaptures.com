/* Approved reviews on the site, behind TESTIMONIALS (on since 20 Dec 2026).
 *   node tests/testimonials.test.js
 *
 * What matters here is not that quotes render. It is that a published
 * testimonial used to carry a disclosure -- the reward is 50 bonus minutes for a
 * review of any rating, and an undisclosed incentive makes the testimonial
 * deceptive under the FTC's reviews rule and the Competition Bureau's. So
 * the line is asserted on every card, in the markup and on the rendered
 * page, and the module is checked for a way to turn it off.
 *
 * Since 23 Dec 2026 the reviews are not a section of their own: they are
 * slides after the Over The Vines case study in the customer story, and a
 * /reviews/ page. So the other half of what is asserted here is that with
 * nothing approved the story reads exactly as it was written by hand.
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
const PAGE = path.join(root, "reviews/index.html");
const py = fs.readFileSync(path.join(root, "testimonials.py"), "utf8");
const DISCLOSURE = "Received bonus minutes for leaving a review.";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tst-"));

/* Every build writes index.html in place, so it is snapshotted once and put
   back after each one, pass or fail. */
const original = fs.readFileSync(INDEX);
const restore = () => fs.writeFileSync(INDEX, original);

function build(env = {}) {
  try {
    const e = { ...process.env, ...env };
    const a = cp.spawnSync("python3", ["build-pages.py"],
      { cwd: root, env: e, encoding: "utf8" });
    const r = cp.spawnSync("python3", ["build.py"],
      { cwd: root, env: e, encoding: "utf8" });
    return { out: (a.stdout || "") + (a.stderr || "") +
                  (r.stdout || "") + (r.stderr || ""),
             status: r.status || a.status,
             html: fs.readFileSync(INDEX, "utf8"),
             page: fs.existsSync(PAGE) ? fs.readFileSync(PAGE, "utf8") : "" };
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

  /* The committed index.html is a BUILT file: reviews-sync pushes it to main
     with the carousel already injected. So "off" cannot equal the committed
     bytes, and asserting that it did left this test quietly red on main from
     the first real sync, unseen because a push by GITHUB_TOKEN does not
     start a workflow. What must hold is that turning the flag off leaves
     exactly the page with this module's injections taken out, and nothing
     else touched. */
  const stripped = globalThis.__strip = src => {
    const A = "<!--testimonials:start-->", B = "<!--testimonials:end-->";
    let out = src;
    for (;;) {
      const a = out.indexOf(A), b = out.indexOf(B);
      if (a < 0 || b < 0) return out;
      out = out.slice(0, a) + out.slice(b + B.length);
    }
  };
  const b = build({ TESTIMONIALS: "0" });
  eq(b.status, 0, "off: the build runs");
  eq(b.html, stripped(original.toString("utf8")),
     "off: index.html is the page with the carousel taken out, to the byte");
  ok(!/tmc-track|tm-card tsr/.test(b.html), "off: and nothing of it is left");
  ok(!b.html.includes("testimonials:start"), "no carousel, no markers");
}

console.log("Off takes a published carousel back out");
{
  /* The way back has to be a way back. Before this, a build with the flag
     off skipped the block entirely, so a section already on the page stayed
     there and TESTIMONIALS=0 did nothing at all. */
  const on = build({ TESTIMONIALS: "1", REVIEWS_FEED: feed(THREE) });
  ok(on.html.includes("testimonials:start"), "a carousel is published");
  fs.writeFileSync(INDEX, on.html);
  const off = build({ TESTIMONIALS: "0" });
  ok(!off.html.includes("testimonials:start"), "and the flag off removes it");
  eq(off.html, globalThis.__strip(original.toString("utf8")),
     "leaving the page as it was, carousel and all taken out");
  ok(/taken out/.test(off.out), "and the build says what it did");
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
  eq(b.html, globalThis.__strip(original.toString("utf8")),
     "an empty feed leaves the page exactly as it was");
  ok(/no approved reviews/.test(b.out),
     "and the build says so, rather than printing nothing");
  ok(!/tmc-track/.test(b.html),
     "no track, no arrows, no dots: the story is the single card it was");
  ok(b.html.includes("In a customer&rsquo;s own words")
     && b.html.includes("Director of Technology, Over The Vines"),
     "and the case study is still there, untouched");
}

console.log("Flag on, three approved reviews");
let page, pageHtml;
{
  const b = build({ TESTIMONIALS: "1", REVIEWS_FEED: feed(THREE) });
  eq(b.status, 0, "the build runs");
  page = b.html;
  pageHtml = b.page;
  const n = (page.match(/class="tm-card tsr"/g) || []).length;
  eq(n, 3, "one slide per approved review");
  ok(!page.includes(DISCLOSURE), "and no card names the reward");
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
  /* The whole point of the 23 Dec change: the reviews joined the customer
     story instead of starting a section of their own above Contact. */
  const story = page.indexOf('<section class="tm" id="story">');
  const storyEnd = page.indexOf("</section>", story);
  ok(story > -1 && page.indexOf("tm-card tsr") > story
     && page.lastIndexOf("tm-card tsr") < storyEnd,
     "every review slide sits inside the customer story section");
  ok(page.indexOf('<div class="tmc-track">') < page.indexOf('<div class="tm-card">')
     && page.indexOf('<div class="tm-card">') < page.indexOf("tm-card tsr"),
     "with the case study first in the track and the reviews after it");
  ok(storyEnd < page.indexOf('<section id="contact"'),
     "and no second testimonials section was added above the contact form");
  ok((page.match(/class="tmc-dot"/g) || []).length === 4,
     "four dots: the case study and the three reviews");
  ok(page.includes('href="/reviews/"'),
     "the carousel links on to the whole list");
  ok(/<span class="tst-vh">5 out of 5<\/span>/.test(page),
     "the rating is a sentence for a screen reader, not five black stars");
  ok(/aria-hidden="true">(&#9733;){4}&#9734;/.test(page),
     "and four filled stars with one empty for a four");
}

console.log("The reward is not named on any card");
{
  /* Removed from the cards on 24 Dec 2026 at the owner's instruction. The
     reward itself is unchanged: reviewers still get 50 bonus minutes, the
     feed still carries `incentive`, and the page simply does not say so.
     These checks hold the removal in place so it cannot come back by
     accident on one card and not another. */
  const rewarded = THREE.map(r => ({ ...r, incentive: true }));
  const b = build({ TESTIMONIALS: "1", REVIEWS_FEED: feed(rewarded) });
  ok(!b.html.includes(DISCLOSURE),
     "a rewarded review names no reward on the home page");
  /* The stylesheet rule stays, unused, for the same reason the constant
     does: putting the line back should be one edit. No card uses it. */
  ok(!/<span class="tsr-dsc"/.test(b.html), "and no card carries the element");
  ok(!b.page.includes(DISCLOSURE), "nor on /reviews/");

  /* The feed can still say either thing; neither changes the page. */
  const mixed = [{ ...THREE[0], incentive: false }, THREE[1]];
  const c = build({ TESTIMONIALS: "1", REVIEWS_FEED: feed(mixed) });
  ok(!c.html.includes(DISCLOSURE), "incentive:false renders the same");
  const d = build({ TESTIMONIALS: "1",
                    REVIEWS_FEED: feed([{ ...THREE[0], incentive: undefined }]) });
  ok(!d.html.includes(DISCLOSURE), "and so does a review that says nothing");
  /* The rest of the card is untouched: one review in, one name, one
     business-and-city line, one quote, one rating. */
  eq((d.html.match(/<span class="tsr-nm">/g) || []).length, 1, "one name");
  eq((d.html.match(/<span class="tsr-biz">/g) || []).length, 1,
     "one business and city line");
  eq((d.html.match(/<blockquote class="tsr-q">/g) || []).length, 1, "one quote");
  ok(/tst-stars/.test(d.html), "and the rating is still shown");

  /* The constant stays, unused, so putting a line back is one edit. */
  ok(py.includes('DISCLOSURE = "' + DISCLOSURE + '"'),
     "the wording is still one constant in testimonials.py");
}

console.log("A review with no business name");
{
  /* The form stopped requiring one on 24 Dec 2026. The card has always
     joined only the parts that are there, but nothing proved it, and the
     failure mode is an ugly stray comma on a live page. */
  const solo = [{ ...THREE[0], business_name: "", city: "Toronto" },
                { ...THREE[1], business_name: "", city: "" }];
  const b = build({ TESTIMONIALS: "1", REVIEWS_FEED: feed(solo) });
  eq(b.status, 0, "the build takes it");
  const by = [...b.html.matchAll(/<span class="tsr-biz">([^<]*)<\/span>/g)]
    .map(m => m[1]);
  eq(by, ["Toronto"],
     "the one with a city shows the city alone, and the one with neither "
     + "shows no line at all");
  ok(!/, *<\/span>|>, |,\s*<\/span>/.test(b.html), "and there is no stray comma");
  ok(b.html.includes(THREE[1].display_name),
     "a review with no business and no city still publishes");
  ok(b.page.includes(THREE[1].display_name), "...on /reviews/ too");
  ok(/Reviews from customers/.test(b.page),
     "and the page says customers, not businesses, since one need not be one");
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

console.log("Building twice leaves one carousel, not two");
{
  const f = feed(THREE);
  const first = build({ TESTIMONIALS: "1", REVIEWS_FEED: f });
  fs.writeFileSync(INDEX, first.html);          // as a preview branch carries it
  const second = build({ TESTIMONIALS: "1", REVIEWS_FEED: f });
  /* Two marker pairs now, one opening the carousel before the case study
     and one closing it after: a rebuild replaces both rather than nesting
     a second track inside the first. */
  eq((second.html.match(/testimonials:start/g) || []).length, 2,
     "the carousel is replaced, not appended to");
  eq((second.html.match(/<div class="tmc-track"/g) || []).length, 1,
     "one track, not two");
  eq(second.html, first.html, "and a second build is byte-identical");
  const off = build({ TESTIMONIALS: "1", REVIEWS_FEED: feed([]) });
  restore();
  ok(true, "(index.html restored)");
  eq(off.html, globalThis.__strip(original.toString("utf8")),
     "an emptied feed takes a previously built carousel back out");
}

console.log("The committed feed");
{
  const committed = JSON.parse(
    fs.readFileSync(path.join(root, "reviews/approved.json"), "utf8"));
  eq(committed.schema, 1, "is the schema this build reads");
  /* It used to assert this was empty, which stopped being true the moment
     reviews-sync published the first approved review. What matters now is
     that whatever the sync committed is something this build can render. */
  ok(Array.isArray(committed.reviews), "and carries a list of reviews");
  ok(/^[0-9a-f]{16}$/.test(committed.version), "under a version this build reads");
  for (const r of committed.reviews) {
    ok(r.display_name && r.quote, `${r.id}: has a name and words`);
    ok(r.rating >= 1 && r.rating <= 5, `${r.id}: has a rating in range`);
  }
}

console.log("The /reviews/ page");
{
  ok(pageHtml.includes("What customers say"), "has its own heading");
  eq((pageHtml.match(/class="tm-card tsr"/g) || []).length, 4,
     "the case study plus one card per approved review");
  /* The case study leads, as it does in the carousel, so somebody who
     followed "All reviews" off that slide finds it here. */
  ok(pageHtml.indexOf("Over The Vines") < pageHtml.indexOf(THREE[0].display_name),
     "with the case study first");
  /* The first <li> only: a slice that ran to the first reviewer's name would
     swallow the next card's stars and pass for the wrong reason. */
  const liAt = pageHtml.indexOf('<ul class="rvp-list">');
  const story = pageHtml.slice(liAt, pageHtml.indexOf("</li>", liAt));
  ok(/slava-otv\.webp/.test(story), "carrying his photo");
  ok(/Director of Technology, Over The Vines/.test(story)
     && /Wisconsin/.test(story), "his title, business and city");
  /* It is not a feed review and must not be dressed as one. */
  ok(!/tst-stars/.test(story), "no stars, because nobody rated anything");
  ok(!story.includes(DISCLOSURE), "and no bonus-minutes line");
  ok(!pageHtml.includes(DISCLOSURE), "no card on the page names it either");
  const ids = THREE.map(r => pageHtml.indexOf(r.display_name));
  ok(ids[0] > -1 && ids[1] > -1 && ids[2] > -1, "all three reviewers are listed");
  /* The feed arrives newest first and is published in that order; the page
     does not re-sort it, so what the carousel shows second is what the page
     shows second. */
  ok(ids[0] < ids[1] && ids[1] < ids[2],
     "in the feed's own order, which the dashboard writes newest first");
  ok(!/<div class="tmc-track"/.test(pageHtml),
     "the page is a list, not a second carousel");

  const empty = build({ TESTIMONIALS: "1", REVIEWS_FEED: feed([]) });
  ok(empty.page.includes("What customers say"),
     "with nothing approved the page still exists rather than 404ing");
  ok(/Over The Vines/.test(empty.page),
     "and with no approved reviews it is the case study alone");
  eq((empty.page.match(/class="tm-card tsr"/g) || []).length, 1,
     "one card, his");
  ok(/rvp-none/.test(empty.page) && /More reviews appear here/.test(empty.page),
     "saying more are coming, rather than that there are none");
  restore();

  const built = fs.readFileSync(path.join(root, "faq/index.html"), "utf8");
  ok(built.includes('href="/reviews/"'),
     "every page's footer links to it, not just the home page");
  const sitemap = fs.readFileSync(path.join(root, "sitemap.xml"), "utf8");
  ok(sitemap.includes("/reviews/"), "and it is in the sitemap");
}

console.log("The carousel in a browser");
{
  /* Everything below runs against the three-review build. The feed is a
     fixture and nothing here touches the network. */
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tst-site-"));
  fs.writeFileSync(path.join(dir, "index.html"), page);
  fs.writeFileSync(path.join(dir, "reviews.html"), pageHtml);
  (async () => {
    const { chromium } = require("playwright");
    const browser = await chromium.launch();
    const open = async (file, opts = {}) => {
      const p = await (await browser.newContext(
        { viewport: { width: 1280, height: 900 }, ...opts })).newPage();
      await p.route("**://fonts.googleapis.com/**", r => r.abort());
      await p.goto("file://" + path.join(dir, file));
      await p.waitForTimeout(250);
      return p;
    };
    const p = await open("index.html");

    /* The case study is slide one and is the card that was already there:
       same quote, same facts, same details element. */
    const first = await p.$eval(".tmc-track > *:first-child",
      e => ({ cls: e.className, txt: e.textContent.replace(/\s+/g, " ").trim() }));
    ok(/tm-card/.test(first.cls) && !/tsr/.test(first.cls),
       "slide one is the case study card, not a review card");
    ok(first.txt.includes("book an actual tour")
       && first.txt.includes("Director of Technology"),
       "with its own words and byline intact");

    const slides = await p.$$eval(".tmc-track > .tm-card", ns => ns.length);
    eq(slides, 4, "four slides in the track");

    /* Only the slide on screen is reachable: the other three are inert and
       hidden, so Tab does not walk into "Read the whole thing" on a card
       nobody can see. */
    const hidden = await p.$$eval(".tmc-track > .tm-card",
      ns => ns.slice(1).every(n => n.inert && n.getAttribute("aria-hidden") === "true"));
    ok(hidden, "the off-screen slides are inert and aria-hidden");

    const at = () => p.$$eval(".tmc-dot",
      ns => ns.findIndex(n => n.getAttribute("aria-current") === "true"));
    eq(await at(), 0, "it opens on the case study");
    await p.click(".tmc-next"); await p.waitForTimeout(600);
    eq(await at(), 1, "the arrow moves on one slide");
    ok(await p.$eval(".tmc-track > .tm-card", n => n.inert),
       "and the slide left behind goes inert");
    await p.click(".tmc-prev"); await p.waitForTimeout(600);
    eq(await at(), 0, "and back");
    await p.click(".tmc-dot:nth-child(3)"); await p.waitForTimeout(600);
    eq(await at(), 2, "a dot jumps straight to its slide");
    await p.keyboard.press("ArrowLeft"); await p.waitForTimeout(600);
    eq(await at(), 1, "the arrow keys work once the carousel has focus");

    /* The live region is what a screen reader hears when the slide changes;
       it is not meant to be read off the page. */
    const live = await p.$eval(".tmc-live", e => ({
      txt: e.textContent.trim(), w: e.getBoundingClientRect().width,
      role: e.getAttribute("aria-live") }));
    ok(/Slide 2 of 4/.test(live.txt) && live.role === "polite",
       `the live region announces the slide (${live.txt})`);
    ok(live.w <= 1, "and is not sitting on the page in plain sight");
    const vh = await p.$eval(".tsr .tst-vh", e => e.getBoundingClientRect().width);
    ok(vh <= 1, "nor is the 5-out-of-5 sentence");

    /* Auto-advance, and the three ways to stop it. The dwell is read from
       the module so this test does not pin its own number. */
    const dwell = parseInt(/DWELL_MS = (\d+)/.exec(py)[1], 10);
    ok(dwell >= 5000 && dwell <= 12000,
       `the dwell is a readable ${dwell / 1000}s, not a flicker`);
    const q = await open("index.html");
    const qAt = () => q.$$eval(".tmc-dot",
      ns => ns.findIndex(n => n.getAttribute("aria-current") === "true"));
    await q.waitForTimeout(dwell + 900);
    eq(await qAt(), 1, "it advances on its own");
    await q.hover(".tmc-win");
    await q.waitForTimeout(dwell + 900);
    eq(await qAt(), 1, "and stops while the pointer is on it");
    await q.mouse.move(5, 5);
    await q.waitForTimeout(dwell + 900);
    ok(await qAt() > 1, "and starts again when the pointer leaves");

    const still = await open("index.html", { reducedMotion: "reduce" });
    const sAt = () => still.$$eval(".tmc-dot",
      ns => ns.findIndex(n => n.getAttribute("aria-current") === "true"));
    await still.waitForTimeout(dwell + 1200);
    eq(await sAt(), 0, "prefers-reduced-motion: it never advances by itself");
    await still.click(".tmc-next"); await still.waitForTimeout(400);
    eq(await sAt(), 1, "but the arrows still work");

    /* A phone: swipe, and nothing sticking out sideways. */
    const ph = await (await browser.newContext({
      viewport: { width: 390, height: 844 }, hasTouch: true,
      isMobile: true })).newPage();
    await ph.route("**://fonts.googleapis.com/**", r => r.abort());
    await ph.goto("file://" + path.join(dir, "index.html"));
    await ph.waitForTimeout(300);
    const win = await ph.$(".tmc-win");
    const b = await win.boundingBox();
    const y = Math.round(b.y + b.height / 2);
    await ph.touchscreen.tap(Math.round(b.x + b.width / 2), y);
    await ph.evaluate(([x0, x1, yy]) => {
      const el = document.querySelector(".tmc-win");
      const t = (x) => new Touch(
        { identifier: 1, target: el, clientX: x, clientY: yy });
      el.dispatchEvent(new TouchEvent("touchstart",
        { bubbles: true, touches: [t(x0)], changedTouches: [t(x0)] }));
      el.dispatchEvent(new TouchEvent("touchend",
        { bubbles: true, touches: [], changedTouches: [t(x1)] }));
    }, [Math.round(b.x + b.width - 30), Math.round(b.x + 30), y]);
    await ph.waitForTimeout(600);
    const pAt = await ph.$$eval(".tmc-dot",
      ns => ns.findIndex(n => n.getAttribute("aria-current") === "true"));
    eq(pAt, 1, "a swipe left moves on one slide");
    const over = await ph.evaluate(() =>
      document.documentElement.scrollWidth > window.innerWidth);
    eq(over, false, "and the carousel does not scroll the page sideways");

    /* The cards themselves, against the page's own figure/blockquote rules,
       which beat a bare class and once left the quote indented and the name
       and business run onto one line. */
    const rp = await open("reviews.html");
    /* The second card: the first is the case study. */
    const card = await rp.$eval(".rvp-list > li:nth-child(2) .tsr", e => ({
      q: getComputedStyle(e.querySelector(".tsr-q")).marginLeft,
      nm: getComputedStyle(e.querySelector(".tsr-nm")).display,
      biz: getComputedStyle(e.querySelector(".tsr-biz")).display }));
    eq(card.q, "0px", "the quote is not indented by the browser default");
    eq(card.nm, "block", "the name is its own line");
    eq(card.biz, "block", "and so is the business and city");
    eq((await rp.$$(".tsr-dsc")).length, 0,
       "and no card renders a disclosure element");
    const nrw = await (await browser.newContext(
      { viewport: { width: 390, height: 844 } })).newPage();
    await nrw.route("**://fonts.googleapis.com/**", r => r.abort());
    await nrw.goto("file://" + path.join(dir, "reviews.html"));
    const o2 = await nrw.evaluate(() =>
      document.documentElement.scrollWidth > window.innerWidth);
    eq(o2, false, "the list does not scroll sideways on a phone either");

    await browser.close();
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`\n${pass} checks passed`);
  })().catch(e => { restore(); console.error(e); process.exit(1); });
}
