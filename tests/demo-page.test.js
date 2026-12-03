/* The /demo/ page lays out and its photographs load.
 *   node tests/demo-page.test.js
 *
 * Written after finding that .demo-steps and .demo-try had no CSS in
 * build-pages.py at all. The markup is a three-step list and a grid of four
 * cards; with no rules, <b> and <span> are both inline by default, so each
 * card rendered as one run-together line and the steps as a bare numbered
 * list. Nothing was missing from the HTML and nothing errored -- the page just
 * quietly looked wrong, which is the kind of thing only a layout assertion
 * catches. */
const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)})`); pass++; console.log("  ✓", m); };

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

const DONE = { waitUntil: "domcontentloaded" };

(async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();

  /* ?src=preview is how the printed codes arrive, so test the real address. */
  const URL = "/demo/?src=preview";

  for (const [width, label, manyCols] of [[1280, "desktop", true], [390, "phone", false]]) {
    console.log(`\n${label} (${width}px)`);
    const ctx = await browser.newContext({ viewport: { width, height: 1000 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", e => errs.push(e.message));
    await page.goto(base + URL, DONE);
    await page.waitForTimeout(500);

    const layout = await page.evaluate(() => {
      const cols = sel => getComputedStyle(document.querySelector(sel)).gridTemplateColumns
        .split(" ").length;
      return {
        stepCols: cols(".demo-steps"), tryCols: cols(".demo-try"),
        stepItems: document.querySelectorAll(".demo-steps li").length,
        tryItems: document.querySelectorAll(".demo-try > div").length,
        /* The bug: both of these were "inline". */
        stepB: getComputedStyle(document.querySelector(".demo-steps li b")).display,
        stepSpan: getComputedStyle(document.querySelector(".demo-steps li span")).display,
        tryB: getComputedStyle(document.querySelector(".demo-try b")).display,
        trySpan: getComputedStyle(document.querySelector(".demo-try span")).display,
        wide: document.documentElement.scrollWidth > window.innerWidth,
      };
    });

    /* Everything in the hero ranges left off the same edge. The Canada notice
       was a flex row with justify-content:center, left over from when it sat
       under the home page's CENTRED hero -- on this page it floated in the
       middle of the column while the heading, lede, button and phone number
       all ranged left around it. */
    const edges = await page.evaluate(() => {
      const left = s => Math.round(document.querySelector(s).getBoundingClientRect().left);
      return { h1: left(".demo-hero h1"), lede: left(".demo-hero .lede"),
               button: left(".demo-go"), note: left(".ca-note"),
               flag: left(".ca-note .ca-flag"), call: left(".demo-call") };
    });
    const [first, ...rest] = Object.values(edges);
    ok(rest.every(v => Math.abs(v - first) <= 1),
       `the hero rules off one left edge at ${first}px: ${JSON.stringify(edges)}`);

    eq(layout.stepItems, 3, "three steps");
    eq(layout.tryItems, 4, "four things to try");
    for (const [k, v] of Object.entries({ stepB: layout.stepB, stepSpan: layout.stepSpan,
                                          tryB: layout.tryB, trySpan: layout.trySpan })) {
      eq(v, "block", `${k} is its own block, not run together on one line`);
    }
    if (manyCols) {
      ok(layout.stepCols === 3, `the steps sit in ${layout.stepCols} columns`);
      ok(layout.tryCols === 2, `the four cards sit in ${layout.tryCols} columns`);
    } else {
      ok(layout.stepCols === 1 && layout.tryCols === 1, "both stack to one column");
    }
    ok(!layout.wide, "no sideways scroll");

    /* The photographs: present, loaded, and the shape they claim to be. */
    const shots = await page.evaluate(() => [...document.querySelectorAll(".cl-art")].map(i => ({
      src: i.getAttribute("src"), nw: i.naturalWidth, nh: i.naturalHeight,
      w: Math.round(i.getBoundingClientRect().width),
      declared: [Number(i.getAttribute("width")), Number(i.getAttribute("height"))],
      alt: (i.getAttribute("alt") || "").length, lazy: i.getAttribute("loading"),
    })));
    eq(shots.length, 2, "two photographs on the page");
    for (const s of shots) {
      const file = path.join(root, s.src.replace(/^\//, ""));
      ok(fs.existsSync(file), `${s.src} is a real file`);
      eq([s.nw, s.nh], s.declared, `${s.src} is the size the markup declares`);
      ok(s.alt > 20, `${s.src} has alt text worth reading`);
      eq(s.lazy, "lazy", `${s.src} is lazy-loaded`);
      ok(s.w > 0 && s.w <= width, `${s.src} fits the ${label} window`);
    }

    ok(errs.length === 0, `no script errors${errs.length ? ": " + errs[0] : ""}`);
    await ctx.close();
  }

  /* The reveal runs here too, and must not strand either photograph. */
  console.log("\nreveal");
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(base + URL, DONE);
  await page.waitForTimeout(400);
  ok(await page.evaluate(() => document.documentElement.classList.contains("rv-on")),
     "the reveal script is on this page");
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(1200);
  const hidden = await page.$$eval(".rv", els =>
    els.filter(e => getComputedStyle(e).opacity !== "1").length);
  ok(hidden === 0, "nothing is left hidden after a jump to the bottom");
  await ctx.close();

  await browser.close();
  server.close();
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
