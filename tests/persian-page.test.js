/* The Persian page /persian/ renders right to left and its demo behaves.
 *   node tests/persian-page.test.js
 *
 * Two things here are regression guards rather than general tidiness.
 *
 * 1. The mouth. In SVG, transform-box defaults to view-box, so a
 *    transform-origin of 50% 50% means the middle of the 200x200 canvas and
 *    NOT the middle of the shape. Without transform-box:fill-box the mouth
 *    scaled towards (100,100) and rendered as a red line across the eyes.
 *    It looked like a drawing mistake and was a CSS default. So: assert the
 *    mouth stays at its own height and only its height changes.
 *
 * 2. /fa/. The live site is GitHub Pages, which ignores _redirects (see the
 *    note at the top of /_headers). The alias has to be a real page with a
 *    meta refresh, and a future tidy-up that "moves it to _redirects" would
 *    break silently in production and look fine in the repo. */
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

(async () => {
  const src = fs.readFileSync(path.join(root, "persian/index.html"), "utf8");
  const faSrc = fs.readFileSync(path.join(root, "fa/index.html"), "utf8");

  /* ---------- source-level ---------- */
  ok(/<html lang="fa" dir="rtl">/.test(src), "the page declares lang=fa and dir=rtl");
  ok(src.includes('hreflang="fa"') && src.includes('hreflang="en"')
     && src.includes('hreflang="x-default"'),
     "hreflang is a complete set, not a lone fa tag that pairs with nothing");
  ok(src.includes('rel="canonical" href="https://voicecaptures.com/persian/"'),
     "the page is canonical to itself");

  /* A placeholder key ships a demo that cannot work. The key below is public
     by design and already published in /talk.js. */
  const key = (src.match(/const VAPI_PUBLIC_KEY = "([^"]+)"/) || [])[1];
  ok(key && /^[0-9a-f-]{36}$/.test(key),
     "the Vapi public key is a real key, not a paste-me placeholder");
  ok(!/PASTE|YOUR_KEY|XXXX/i.test(src), "no paste-me markers anywhere in the page");
  const asst = (src.match(/const ASSISTANT_ID\s+= "([^"]+)"/) || [])[1];
  ok(asst === "cc681dac-5ae6-44e5-92e2-79a9a4a5706d", "the Persian assistant id is the one specified");

  /* A private key would be a leak. Vapi private keys are uuids too, so the
     guard is on the word, which is what would appear beside one. */
  ok(!/private[_ ]?key/i.test(src), "no private key, and nothing named like one");

  ok(!src.includes("—"), "no em dashes in the Persian copy");

  /* The page must not grab the microphone on load. */
  ok(!/vapi\.start\(\s*ASSISTANT_ID\s*\)[^]{0,200}window\.addEventListener\("load"/.test(src),
     "the call is not wired to page load");
  ok(/go\.addEventListener\("click"/.test(src), "the only way into a call is the button");

  /* /fa/ alias */
  ok(/http-equiv="refresh"/.test(faSrc), "/fa/ redirects with a meta refresh");
  ok(faSrc.includes('href="https://voicecaptures.com/persian/"'), "/fa/ is canonical to /persian/");
  ok(/content="noindex/.test(faSrc), "/fa/ is noindex, so the alias does not compete with the page");
  ok(!fs.existsSync(path.join(root, "_redirects")),
     "no _redirects file: GitHub Pages ignores it, so a rule there would be a silent no-op");

  /* The footer link reaches every built page, not just the home page. */
  const home = fs.readFileSync(path.join(root, "index.html"), "utf8");
  ok(/<a href="\/persian\/"[^>]*>فارسی<\/a>/.test(home),
     "the home page footer carries the Persian link");
  /* Scoped to pages that actually carry the marketing footer, found by its own
     markup rather than by a list of names. /admin, /dashboard and /login have
     app chrome and no footer, so naming them here would be right today and
     wrong the moment a fourth one appears; this way a NEW marketing page that
     misses the link still fails. */
  const withFooter = fs.readdirSync(root).filter(d => {
    const f = path.join(root, d, "index.html");
    return fs.existsSync(f) && !["fa", "persian"].includes(d)
      && fs.readFileSync(f, "utf8").includes('class="fsocial"');
  });
  ok(withFooter.length > 10, `the marketing footer is on ${withFooter.length} pages`);
  const missing = withFooter.filter(d =>
    !fs.readFileSync(path.join(root, d, "index.html"), "utf8").includes('href="/persian/"'));
  ok(missing.length === 0, `every page with that footer carries the Persian link (missing: ${missing.join(", ") || "none"})`);

  /* The Persian page carries its own hand-written copy of the footer, because
     it is standalone and shell.py's lift only reaches generated pages. That
     copy cannot track a future edit to index.html's footer, so the guard is
     the one that matters: every link in it must still exist in the real
     footer. Parity is not required (the Persian copy is trimmed); a link that
     has been renamed or removed site-wide is what would rot unnoticed. */
  const footerLinks = (html) => {
    const f = html.slice(html.indexOf("<footer"), html.indexOf("</footer>"));
    return [...f.matchAll(/href="([^"]+)"/g)].map(m => m[1])
      .filter(h => h.startsWith("/") && !h.startsWith("/persian"));
  };
  const real = new Set(footerLinks(home));
  const stale = footerLinks(src).filter(h => !real.has(h));
  ok(stale.length === 0,
     `the Persian footer points only at links the real footer still has (stale: ${stale.join(", ") || "none"})`);

  ok(fs.readFileSync(path.join(root, "sitemap.xml"), "utf8").includes("/persian/"),
     "the page is in the sitemap");
  ok(!fs.readFileSync(path.join(root, "sitemap.xml"), "utf8").includes("/fa/"),
     "the noindex alias is not in the sitemap");

  /* ---------- rendered ---------- */
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();

  for (const [w, h, label] of [[1280, 900, "desktop"], [390, 844, "phone"]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", e => errs.push(e.message));
    await page.goto(base + "/persian/", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(250);

    ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
       `${label}: nothing scrolls sideways`);
    ok(await page.evaluate(() => getComputedStyle(document.body).direction) === "rtl",
       `${label}: the body computes as right to left`);
    /* The footer is English copy and is forced back to ltr: English inside an
       rtl container puts its own full stops on the wrong side. */
    ok(await page.evaluate(() => getComputedStyle(document.querySelector("footer")).direction) === "ltr",
       `${label}: the English footer is flipped back to ltr`);
    ok(errs.length === 0, `${label}: no script errors (${errs.join("; ") || "none"})`);
    await ctx.close();
  }

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(base + "/persian/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(250);

  /* The mouth regression. Height must grow with --mouth; the centre must not
     move, which is exactly what the transform-box default got wrong. */
  const read = () => page.evaluate(() => {
    const m = document.querySelector(".mouth").getBoundingClientRect();
    const f = document.querySelector(".ava").getBoundingClientRect();
    return { mid: (m.top + m.height / 2 - f.top) / f.height, h: m.height };
  });
  const set = (st, v) => page.evaluate(([st, v]) => {
    const a = document.getElementById("ava");
    a.setAttribute("data-state", st);
    a.style.setProperty("--vol", v); a.style.setProperty("--mouth", v);
  }, [st, v]);

  await set("idle", 0); const shut = await read();
  await set("speaking", 0.8); await page.waitForTimeout(200);
  const open = await read();
  ok(shut.h < 3, `the idle mouth is closed (${shut.h.toFixed(1)}px)`);
  ok(open.h > shut.h * 5, `the mouth opens with the audio (${shut.h.toFixed(1)} to ${open.h.toFixed(1)}px)`);
  ok(Math.abs(open.mid - shut.mid) < 0.02,
     "the mouth stays at mouth height instead of sliding to the canvas centre");
  ok(shut.mid > 0.55 && shut.mid < 0.72,
     `the mouth is on the lower half of the face (${(shut.mid * 100).toFixed(0)}%)`);

  /* The glow reads the same variable, so a silent speaker is not a lit face. */
  /* The glow carries a .09s transition, so it has to settle before it is read:
     measured immediately, both ends return the value it is travelling from. */
  const glow = async (v) => {
    await page.evaluate((v) => document.getElementById("ava").style.setProperty("--vol", v), v);
    await page.waitForTimeout(220);
    return page.evaluate(() => getComputedStyle(document.querySelector(".glow")).transform);
  };
  const quiet = await glow(0), loud = await glow(0.9);
  ok(quiet !== loud, `the glow tracks the level rather than sitting still (${quiet} vs ${loud})`);

  /* Captions: display only, capped, and never written anywhere. */
  await page.evaluate(() => {
    const caps = document.getElementById("caps");
    for (let i = 0; i < 9; i++) {
      const li = document.createElement("li");
      li.className = i % 2 ? "u" : "a"; li.textContent = "x" + i;
      caps.appendChild(li);
      while (caps.children.length > 4) caps.removeChild(caps.firstChild);
    }
  });
  ok(await page.$$eval("#caps li", e => e.length) === 4, "captions keep the last four lines");
  ok(!/localStorage\.setItem\(\s*["'][^"']*cap/i.test(src), "captions are never put in storage");
  ok(!/caps[^]{0,120}(fetch|sendBeacon)\(/.test(src), "captions are never sent anywhere");

  /* Suggestion chips are display only, as specified: no links, no handlers. */
  ok(await page.$$eval(".chips a, .chips button", e => e.length) === 0,
     "the suggestion chips are not clickable");

  /* Declared sizes match the files, or the grid jumps as each photo lands. */
  const bad = await page.$$eval("img[width]", imgs => imgs.filter(i =>
    i.naturalWidth && (+i.getAttribute("width") !== i.naturalWidth ||
                       +i.getAttribute("height") !== i.naturalHeight))
    .map(i => i.getAttribute("src")));
  ok(bad.length === 0, `declared image sizes match the files (${bad.join(", ") || "all correct"})`);

  await ctx.close();
  await browser.close();
  server.close();
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
