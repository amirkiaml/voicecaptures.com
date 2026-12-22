/* The Speak orb's label and its first-visit nudge (talk.js), offline.
 *   node tests/speak-nudge.test.js
 * Covers: the orb says what the visitor gets rather than what they do; the
 * nudge appears once on an inner page, never on the home page or inside the
 * builder, never twice, and goes away when dismissed, when the orb is pressed,
 * or on its own.
 * Serves the repo over http on 127.0.0.1 -- talk.js is a module and
 * localStorage needs a real origin -- and talks to nothing else. */
const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  ✓", m); };

const root = path.join(__dirname, "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
                ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
                ".jpg": "image/jpeg", ".webp": "image/webp", ".mp3": "audio/mpeg",
                ".ico": "image/x-icon", ".webmanifest": "application/json" };

function serve() {
  return new Promise(resolve => {
    const s = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split("?")[0]);
      if (p.endsWith("/")) p += "index.html";
      const file = path.join(root, p);
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); return res.end("no");
      }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
      res.end(fs.readFileSync(file));
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
}

/** A page with the widget loaded and the clock under our control.
 *
 * The home page now opens with the founder video bubble in that corner, and
 * while it is up talk.js's launcher and this nudge both step aside -- one
 * corner, one invitation (see video-bubble.js). This file is about the nudge,
 * so every page here starts from the state a visitor reaches by dismissing
 * the bubble: tested on its own terms in tests/video-bubble.test.js. */
async function open(ctx, base, url) {
  const p = await ctx.newPage();
  await p.addInitScript(() => {
    try { localStorage.setItem("vc-vb-hidden-until", String(Date.now() + 864e5)); } catch (e) {}
  });
  await p.goto(base + url);
  await p.waitForSelector("#vc-bubble", { timeout: 5000 });
  return p;
}
const nudge = p => p.evaluate(() => {
  const el = document.querySelector(".vc-nudge");
  return el ? el.textContent.replace(/\s+/g, " ").trim() : null;
});
/* The nudge waits 8s or 40% of the page; scrolling is the fast, honest way to
   ask for it, and it is what most visitors do first anyway. */
const scrollDown = p => p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight * 0.6));

(async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch(
    process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});

  console.log("The label");
  {
    const ctx = await browser.newContext();
    const p = await open(ctx, base, "/pricing/");
    eq(await p.evaluate(() => document.querySelector(".vc-bubble .lbl").textContent), "Hear it",
       'the orb says "Hear it", not what the visitor must do');
    ok(!/>Speak</.test(fs.readFileSync(path.join(root, "talk.js"), "utf8")),
       "…and the old label is gone from the widget");
    await ctx.close();
  }

  console.log("Where it shows, and where it does not");
  {
    const ctx = await browser.newContext();
    const p = await open(ctx, base, "/pricing/");
    eq(await nudge(p), null, "nothing on arrival: it waits for a second of intent");
    await scrollDown(p); await p.waitForTimeout(300);
    ok(/Hear it answer your phone/.test(await nudge(p) || ""), "after scrolling, one line beside the orb");
    await ctx.close();
  }
  {
    /* The home page hero already says "Tap to talk to it now" and puts both
       buttons under it. A third invitation there is noise. */
    const ctx = await browser.newContext();
    const p = await open(ctx, base, "/");
    await scrollDown(p); await p.waitForTimeout(300);
    eq(await nudge(p), null, "home page: never, the hero already asks");
    await ctx.close();
  }
  /* /demo/ used to be the builder page and was checked here. It is a
     redirect to build.voicecaptures.com now, with no page of its own to
     nudge on; tests/demo-redirect.test.js covers it. */

  console.log("Once in a visitor's life");
  {
    const ctx = await browser.newContext();
    const p = await open(ctx, base, "/pricing/");
    await scrollDown(p); await p.waitForTimeout(300);
    ok(await nudge(p), "first visit: shown");
    const p2 = await open(ctx, base, "/faq/");
    await scrollDown(p2); await p2.waitForTimeout(300);
    eq(await nudge(p2), null, "another page in the same browser: not again");
    eq(await p2.evaluate(() => localStorage.getItem("vc-nudged")), "1",
       "…because it is remembered, in localStorage like the call counter");
    await ctx.close();
  }

  console.log("Going away");
  {
    const ctx = await browser.newContext();
    const p = await open(ctx, base, "/pricing/");
    await scrollDown(p); await p.waitForTimeout(300);
    await p.click(".vc-nudge button");
    eq(await nudge(p), null, "dismissed: gone on the press");
    await ctx.close();
  }
  {
    const ctx = await browser.newContext();
    const p = await open(ctx, base, "/pricing/");
    await scrollDown(p); await p.waitForTimeout(300);
    ok(await nudge(p), "shown");
    await p.click("#vc-bubble");
    eq(await nudge(p), null, "pressing the orb answers the question the nudge was asking");
    await ctx.close();
  }

  console.log("A browser that refuses to remember");
  {
    /* A private window throws on localStorage. The nudge is the thing we give
       up, not the page: nothing may break, and nobody gets it on every visit. */
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await p.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() { throw new Error("blocked"); }
      });
    });
    const errs = [];
    p.on("pageerror", e => errs.push(e.message));
    await p.goto(base + "/pricing/");
    await p.waitForSelector("#vc-bubble", { timeout: 5000 });
    await scrollDown(p); await p.waitForTimeout(300);
    eq(await nudge(p), null, "storage blocked: no nudge rather than one every time");
    eq(errs, [], "…and the widget itself raises nothing");
    await ctx.close();
  }

  await browser.close();
  server.close();
  console.log(`\n${pass} checks passed`);
})();
