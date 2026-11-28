/* The demo page's first-visit card, offline.
 *   node tests/demo-first-visit.test.js
 * Covers: the card offers both ways in, appears once per browser on the demo
 * page and nowhere else, carries the campaign through to the builder, books
 * against the real Calendly link, and both of its labels are legible.
 * Serves the repo over http on 127.0.0.1 -- localStorage needs a real origin
 * -- and talks to nothing else. */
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

/* The card waits 2.5s so it does not land on top of someone mid-thought. */
const shown = (p, ms = 6000) =>
  p.waitForSelector("#vc-meet:not([hidden])", { timeout: ms }).then(() => true, () => false);

(async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();

  console.log("\nthe markup is on the demo page and nowhere else");
  {
    const demo = fs.readFileSync(path.join(root, "demo/index.html"), "utf8");
    ok(/id="vc-meet"/.test(demo), "the demo page carries the card");
    ok(/hidden>/.test(demo.slice(demo.indexOf('id="vc-meet"'), demo.indexOf('id="vc-meet"') + 220)),
       "it ships hidden, so no-JS and repeat visitors never see it");
    for (const other of ["index.html", "pricing/index.html", "faq/index.html", "privacy/index.html"]) {
      ok(!/id="vc-meet"/.test(fs.readFileSync(path.join(root, other), "utf8")),
         `${other} has no card`);
    }
  }

  console.log("\nwhat it offers");
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errs = []; page.on("pageerror", e => errs.push(e.message));
    await page.goto(base + "/demo/?src=tradeshow");
    ok(await shown(page), "it appears on a first visit");

    const build = await page.getAttribute("#vc-meet-build", "href");
    ok(build.indexOf("https://demo.voicecaptures.com") === 0, "one way in is the builder");
    ok(/src=tradeshow/.test(build), "and the campaign survives the hop");

    const book = await page.getAttribute(".vc-meet-book", "href");
    eq(book, "https://calendly.com/hello-voicecaptures/30min",
       "the other is the 30-minute booking link");
    eq(await page.getAttribute(".vc-meet-book", "rel"), "noopener",
       "which opens in a new tab safely");

    const text = (await page.textContent("#vc-meet")).replace(/\s+/g, " ");
    ok(/Meet with us/i.test(text), "the booking label says we meet");
    ok(/[Bb]uild your assistant/.test(text), "the self-serve label says build");

    /* `.ported a` sets a link colour; a bare class loses to it and the label
       went blue on blue. Assert the two are different rather than naming one
       colour, so a palette change cannot fail this. */
    for (const sel of [".vc-meet-build", ".vc-meet-book"]) {
      const c = await page.evaluate(s => {
        const el = document.querySelector(s), cs = getComputedStyle(el);
        return { fg: cs.color, bg: cs.backgroundColor };
      }, sel);
      ok(c.fg !== c.bg, `${sel} label is not the colour of its own background`);
    }
    eq(errs, [], "no page errors");
    await ctx.close();
  }

  console.log("\nit asks once");
  {
    const ctx = await browser.newContext();
    const first = await ctx.newPage();
    await first.goto(base + "/demo/");
    ok(await shown(first), "first visit: shown");
    const second = await ctx.newPage();
    await second.goto(base + "/demo/");
    ok(!(await shown(second, 4500)), "second visit in the same browser: not shown");
    await ctx.close();
  }

  console.log("\nhow it goes away");
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(base + "/demo/");
    await shown(page);
    await page.click("#vc-meet-x");
    ok(await page.isHidden("#vc-meet"), "the close button dismisses it");
    await ctx.close();
  }
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(base + "/demo/");
    await shown(page);
    await page.keyboard.press("Escape");
    ok(await page.isHidden("#vc-meet"), "Escape dismisses it");
    await ctx.close();
  }

  console.log("\na private window, where storage throws");
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errs = []; page.on("pageerror", e => errs.push(e.message));
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() { throw new Error("denied"); }
      });
    });
    await page.goto(base + "/demo/");
    ok(!(await shown(page, 4500)), "it stays away rather than asking every visit");
    eq(errs, [], "and raises nothing");
    await ctx.close();
  }

  await browser.close();
  server.close();
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
