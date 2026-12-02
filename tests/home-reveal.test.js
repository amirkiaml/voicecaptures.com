/* The home page reveals as you scroll, and never strands its own content.
 *   node tests/home-reveal.test.js
 *
 * Two things are being guarded here.
 *
 * The first is the reveal itself: sections and photographs arrive as you reach
 * them. The failure mode of every scroll-reveal is the same -- something that
 * never gets its class stays invisible for good, and the page silently loses a
 * section. So this walks the page three ways (a steady scroll, a hard jump to
 * the bottom, reduced motion) and with scripting off, and insists that in all
 * of them the count of hidden elements ends at zero.
 *
 * The second is that the four product drawings are STILL. They used to loop
 * their build-up for ever; a frame taken three and a half seconds apart must
 * now be identical to the first. */
const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };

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

/* Google Fonts is not reachable offline, and waiting for it costs seconds we
   would otherwise spend watching the safety timeout fire. */
const DONE = { waitUntil: "domcontentloaded" };
const hidden = p => p.$$eval(".rv", els =>
  els.filter(e => getComputedStyle(e).opacity !== "1").length);

const WIDTHS = [1280, 768, 390];
const DRAWINGS = ["dashboard", "winback", "personal", "integrations"];

(async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();

  for (const width of WIDTHS) {
    console.log(`\n${width}px`);
    const ctx = await browser.newContext({ viewport: { width, height: 800 } });
    const p = await ctx.newPage();

    await p.goto(base + "/", DONE);
    const total = await p.$$eval(".rv", e => e.length);
    ok(total >= 15, `${total} elements are marked to reveal`);
    ok(await hidden(p) > 0, "they start hidden, so there is something to reveal");

    /* A steady scroll, the way a person reads. */
    await p.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 400) {
        window.scrollTo(0, y);
        await new Promise(r => setTimeout(r, 40));
      }
    });
    await p.waitForTimeout(1200);
    ok(await hidden(p) === 0, "nothing is left hidden after reading down the page");

    /* A jump straight to the bottom -- an anchor, a restored position, a fling.
       This is what an IntersectionObserver gets wrong. */
    await p.goto(base + "/", DONE);
    await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await p.waitForTimeout(1200);
    ok(await hidden(p) === 0, "nothing is left hidden after a jump to the bottom");

    await ctx.close();
  }

  console.log("\nfallbacks");
  for (const [label, opts] of [
    ["reduced motion", { reducedMotion: "reduce" }],
    ["scripting off", { javaScriptEnabled: false }],
  ]) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...opts });
    const p = await ctx.newPage();
    await p.goto(base + "/", DONE);
    await p.waitForTimeout(300);
    ok(await hidden(p) === 0, `${label}: everything is visible straight away`);
    await ctx.close();
  }

  console.log("\nthe drawings hold still");
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 400 } });
  const p = await ctx.newPage();
  for (const name of DRAWINGS) {
    const svg = fs.readFileSync(path.join(root, "img", `${name}.svg`), "utf8")
      .replace(/^<\?xml[^>]*\?>/, "");
    await p.setContent('<!doctype html><meta charset="utf-8">' +
      "<style>body{margin:0;background:#fff}svg{width:1100px;height:auto;display:block}</style>" + svg);
    await p.waitForTimeout(300);
    const first = await p.screenshot({ fullPage: true });
    await p.waitForTimeout(3500);
    const later = await p.screenshot({ fullPage: true });
    ok(first.equals(later), `${name}.svg is the same drawing three and a half seconds later`);
  }
  await ctx.close();

  await browser.close();
  server.close();
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
