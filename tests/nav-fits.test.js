/* The header bar fits, offline.
 *   node tests/nav-fits.test.js
 * A horizontal scrollbar on a marketing site is the kind of thing nobody
 * reports and everybody notices. The sales address in the bar is about 100px
 * wider than the phone number it replaced, which pushed the CTA off the right
 * edge between 1200 and 1399 -- in that band the page scrolled sideways on
 * every page of the site. This walks the widths that band sits in. */
const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };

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

/* Every width a laptop actually reports, plus the edges of the band. */
const WIDTHS = [1200, 1280, 1366, 1399, 1400, 1440, 1512, 1600, 1920];
const PAGES = ["/", "/clinics-and-dental/", "/pricing/", "/faq/", "/win-back/"];

(async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();

  for (const page of PAGES) {
    console.log(`\n${page}`);
    for (const width of WIDTHS) {
      const ctx = await browser.newContext({ viewport: { width, height: 800 } });
      const p = await ctx.newPage();
      await p.goto(base + page);
      const over = await p.evaluate(() =>
        document.documentElement.scrollWidth - window.innerWidth);
      ok(over <= 0, `${width}px: no sideways scroll`);
      /* And the call to action has to be reachable, not merely on the page. */
      const cut = await p.evaluate(() => {
        const a = document.querySelector(".bar .btn-primary, header .btn-primary");
        if (!a) return 0;
        return Math.round(a.getBoundingClientRect().right - window.innerWidth);
      });
      ok(cut <= 0, `${width}px: the header button is inside the window`);
      await ctx.close();
    }
  }

  /* The phone menu: four lines, one open at a time, nothing sitting on it. */
  console.log("\nThe phone menu");
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p = await ctx.newPage();
    await p.goto(base + "/");
    await p.click("#burger");
    ok(await p.locator(".mnav-l > *").count() === 4 && await p.locator(".mnav-d[open]").count() === 0,
       "opens as four lines, all closed");
    const fits = await p.evaluate(() => { const m = document.getElementById("mnav"); return m.scrollHeight <= m.clientHeight + 1; });
    ok(fits, "which fit a phone without scrolling");
    await p.locator(".mnav-d summary", { hasText: "Sectors" }).click();
    await p.locator(".mnav-d summary", { hasText: "Company" }).click();
    ok(await p.locator(".mnav-d[open]").count() === 1, "opening one closes the last");
    ok(await p.locator(".mnav-l a").count() <= 16, "and trade pages past the first six stay on /sectors/");
    ok(await p.evaluate(() => [...document.querySelectorAll(".vb, .vc-bubble")]
         .every(e => getComputedStyle(e).display === "none")), "no bubble covers it");
    await ctx.close();
  }

  await browser.close();
  server.close();
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
