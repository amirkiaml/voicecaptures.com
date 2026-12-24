/* The "Hear it" bubble and the pricing page's pinned summary bar.
 *   node tests/pricing-bubble-dock.test.js
 *
 * Both live in the bottom-right of a phone screen. The bubble is fixed at
 * z-index 60, the bar at 35, so whatever the bubble covers is simply not
 * readable -- and on 24 Dec 2026 what it covered was the total.
 *
 * The bubble used to clear a hard-coded 84px, which was the height of the
 * bar CLOSED. Open it and the bar grew to three times that, straight up
 * underneath a bubble that had no idea. The bar now publishes its measured
 * height as --vc-dock and talk.js keeps the bubble above it.
 *
 * Measured, in every state, rather than asserted as a number: a number is
 * what broke it. Served over http, because /talk.js does not resolve under
 * file:// and there would be no bubble to look at.
 */
const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };
const root = path.join(__dirname, "..");
const TYPES = { ".js": "text/javascript", ".css": "text/css", ".png": "image/png",
  ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".json": "application/json" };

(async () => {
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split("?")[0]);
    if (p.endsWith("/")) p += "index.html";
    const f = path.join(root, p);
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "text/html" });
    res.end(fs.readFileSync(f));
  });
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  const BASE = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch();
  const errs = [];

  /* Two phones: a small one and a tall one, because the bar's height depends
     on how much it has to say and the small screen is where it hurts. */
  for (const [w, h, name] of [[360, 780, "360x780"], [390, 844, "390x844"]]) {
    console.log(`\nOn ${name}`);
    const ctx = await browser.newContext({ viewport: { width: w, height: h },
      deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push(e.message));
    /* The font host is not reachable from here and says nothing about layout. */
    await p.route("**://fonts.googleapis.com/**", r => r.abort());
    await p.goto(BASE + "/pricing/", { waitUntil: "load" });
    await p.waitForSelector("#vc-bubble", { timeout: 20000 });
    await p.waitForTimeout(400);

    const look = () => p.evaluate(() => {
      const r = sel => { const e = document.querySelector(sel);
        return e && e.getBoundingClientRect(); };
      const hits = (a, b) => !!a && !!b && !(a.bottom <= b.top || a.top >= b.bottom
        || a.right <= b.left || a.left >= b.right);
      const bub = r("#vc-bubble"), bar = r("#mp-sum"), cta = r(".mp-go");
      return { gap: bub && bar ? Math.round(bar.top - bub.bottom) : null,
               onBar: hits(bub, bar), onCta: hits(bub, cta),
               barH: bar && Math.round(bar.height),
               dock: parseFloat(getComputedStyle(document.documentElement)
                 .getPropertyValue("--vc-dock")) || 0,
               onScreen: bub && bub.top >= 0 && bub.bottom <= innerHeight };
    });
    const toggle = async () => {
      await p.click("#mp-peek");
      await p.waitForTimeout(400);     // the bubble eases up or down
    };

    const shut = await look();
    eq(await p.$eval("#mp-sum", e => getComputedStyle(e).position), "fixed",
       "the bar is pinned to the bottom");
    ok(!shut.onBar, "closed: the bubble is clear of the bar");
    ok(!shut.onCta, "closed: and not over the trial button");
    ok(shut.onScreen, "closed: and fully on screen");
    eq(shut.dock, shut.barH, "closed: --vc-dock is the bar's real height");

    await toggle();
    const open = await look();
    ok(open.barH > shut.barH,
       `opened, the bar grows (${shut.barH}px to ${open.barH}px)`);
    ok(!open.onBar,
       "opened: the bubble is still clear of it, not across the total");
    ok(!open.onCta, "opened: and still not over the trial button");
    ok(open.onScreen, "opened: and still fully on screen");
    eq(open.dock, open.barH, "opened: --vc-dock followed it");
    eq(open.gap, shut.gap,
       `the same ${shut.gap}px gap either way, so it tracks rather than guesses`);

    await toggle();
    const again = await look();
    eq(again.gap, shut.gap, "closed again: and it comes back down");
    ok(!again.onBar, "closed again: still clear");

    /* A module turned on adds a line, which makes the bar taller again
       without anybody touching the toggle. */
    await p.click("#mp-peek");
    await p.waitForTimeout(300);
    const box = await p.$(".mp-card input[type=checkbox]:not(:checked)");
    if (box) {
      await box.click();
      await p.waitForTimeout(400);
      const added = await look();
      ok(!added.onBar, "a module added: the bubble moves with the taller bar");
      eq(added.dock, added.barH, "...and --vc-dock is still its real height");
      eq(added.gap, shut.gap, "...at the same gap");
    }
    await ctx.close();
  }

  console.log("\nEverywhere else");
  {
    /* The variable is the pricing page's to set. Nowhere else docks anything,
       so the bubble sits where it always did. */
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push(e.message));
    await p.route("**://fonts.googleapis.com/**", r => r.abort());
    await p.goto(BASE + "/faq/", { waitUntil: "load" });
    await p.waitForSelector("#vc-bubble", { timeout: 20000 });
    const d = await p.evaluate(() => ({
      dock: getComputedStyle(document.documentElement).getPropertyValue("--vc-dock").trim(),
      bottom: getComputedStyle(document.querySelector("#vc-bubble")).bottom }));
    eq(d.dock, "", "a page with nothing docked sets no --vc-dock");
    eq(d.bottom, "18px", "...and the bubble sits where it always has");
    await ctx.close();
  }

  eq(errs, [], "no page errors anywhere");
  await browser.close();
  srv.close();
  console.log(`\n${pass} checks passed`);
})();
