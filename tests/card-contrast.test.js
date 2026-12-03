/* Every tinted card's text is readable against the tint it sits on.
 *   node tests/card-contrast.test.js
 *
 * This exists because of a specific bug. The card paragraph colours are set in
 * index.html; build-pages.py's CSS is emitted with a .ported prefix and
 * appended AFTER it, and ".ported p, .ported li" carries the same specificity
 * as ".sx-ink p". The later rule won, so the dark Sectors card got the slate
 * grey meant for white backgrounds: contrast 1.60, which is unreadable, and
 * invisible in review because the other five cards wanted that colour anyway.
 *
 * Reading the computed colours is the only way to catch it. Nothing about the
 * markup is wrong, the rule is present in the stylesheet, and on five cards in
 * six the override does no harm. So: walk every tinted card on every page and
 * assert WCAG AA against its own background. */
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

/* WCAG 2.1 relative luminance and contrast ratio. */
const channel = v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const rgb = s => s.match(/[\d.]+/g).slice(0, 3).map(Number);
const ratio = (a, b) => {
  const [x, y] = [luminance(rgb(a)), luminance(rgb(b))];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/* AA: 4.5 for body text, 3.0 for large text (>=24px, or >=18.66px bold). */
const floorFor = (px, weight) =>
  px >= 24 || (px >= 18.66 && Number(weight) >= 700) ? 3.0 : 4.5;

const PAGES = ["/", "/sectors/", "/clinics-and-dental/", "/home-services/",
               "/restaurants/", "/salons/", "/professional-services/", "/personal-line/"];

(async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  let cards = 0;

  for (const url of PAGES) {
    await page.goto(base + url, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(250);
    /* The reveal starts things at opacity 0, which getComputedStyle reports as
       the colour it will be, not as transparent -- but reveal them anyway so a
       future change to how hiding works cannot quietly read the wrong thing. */
    await page.evaluate(() => document.querySelectorAll(".rv")
      .forEach(e => e.classList.add("rv-in")));

    const found = await page.evaluate(() => {
      const out = [];
      for (const card of document.querySelectorAll(".sx-card, .card")) {
        const bg = getComputedStyle(card).backgroundColor;
        if (/rgba?\([^)]*,\s*0\)/.test(bg)) continue;   // untinted, skip
        for (const el of card.querySelectorAll("h2, h3, p, a, strong, li")) {
          if (!el.textContent.trim()) continue;
          const cs = getComputedStyle(el);
          /* What the text actually sits on, which is not always the card: a
             button inside a card paints its own background. Walk up to the
             first ancestor that paints one. */
          let behind = bg;
          for (let n = el; n && n !== card.parentElement; n = n.parentElement) {
            const c = getComputedStyle(n).backgroundColor;
            if (!/rgba?\([^)]*,\s*0\)/.test(c)) { behind = c; break; }
          }
          out.push({ tint: [...card.classList].filter(c => c !== "rv" && c !== "rv-in").join("."),
                     tag: el.tagName.toLowerCase(), bg: behind, color: cs.color,
                     px: parseFloat(cs.fontSize), weight: cs.fontWeight,
                     text: el.textContent.trim().slice(0, 28) });
        }
      }
      return out;
    });

    ok(found.length > 0, `${url}: ${found.length} pieces of text on tinted cards`);
    const bad = found
      .map(f => ({ ...f, r: ratio(f.bg, f.color), need: floorFor(f.px, f.weight) }))
      .filter(f => f.r < f.need);
    for (const f of bad) {
      console.log(`      ${f.tint} ${f.tag} "${f.text}" ${f.color} on ${f.bg} ` +
                  `= ${f.r.toFixed(2)}, needs ${f.need}`);
    }
    ok(bad.length === 0, `${url}: all of it meets WCAG AA against its own tint`);
    cards += found.length;
  }

  ok(cards >= 60, `${cards} pieces of text checked in all`);

  await ctx.close();
  await browser.close();
  server.close();
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
