/* /demo/ is the self-serve builder now.
 *   node tests/demo-redirect.test.js
 *
 * Twenty links on this site point at /demo/?src=something, and that src is
 * how we know which of them brought somebody. The redirect has to carry it
 * across: a redirect that drops the query string loses the attribution for
 * every one of those links at once, silently, and nothing else would notice.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };

const root = path.join(__dirname, "..");
const DEST = "https://build.voicecaptures.com/";
const page = fs.readFileSync(path.join(root, "demo/index.html"), "utf8");

console.log("The page");
ok(page.length < 2000, `it is a redirect, not a page (${page.length} bytes)`);
ok(new RegExp('<meta http-equiv="refresh" content="0; url=' + DEST + '">').test(page),
   "a meta refresh, for a browser with no JavaScript");
ok(page.includes(`<link rel="canonical" href="${DEST}">`),
   "a canonical, so a crawler is told where the page went");
ok(/<meta name="robots" content="noindex,follow">/.test(page),
   "and noindex, because the destination is the page now");
ok(page.includes("build.voicecaptures.com"), "it points at the build host");
ok(!page.includes("demo.voicecaptures.com"), "not the old demo host");

console.log("The sitemap");
{
  const map = fs.readFileSync(path.join(root, "sitemap.xml"), "utf8");
  ok(!/\/demo\//.test(map), "does not ask a crawler to fetch a redirect");
  ok(/\/pricing\//.test(map), "and still has the pages that are pages");
}

console.log("The links that point here still say where they came from");
{
  /* Not a sample: every link on every built page. */
  const pages = fs.readdirSync(root, { withFileTypes: true })
    .filter(d => d.isDirectory() && !d.name.startsWith("."))
    .map(d => path.join(root, d.name, "index.html"))
    .filter(f => fs.existsSync(f))
    .concat([path.join(root, "index.html")]);
  let withSrc = 0, bare = 0;
  for (const f of pages)
    for (const m of fs.readFileSync(f, "utf8").matchAll(/href="\/demo\/([^"]*)"/g))
      (m[1].includes("src=") ? withSrc++ : bare++);
  ok(withSrc > 10, `${withSrc} links carry a ?src=, which the redirect must keep`);
  console.log(`    (${bare} link(s) without one)`);
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  /* Nothing leaves this machine: the destination is answered locally, and
     what it was asked for is what gets checked. */
  let asked = null;
  await ctx.route("**build.voicecaptures.com/**", r => {
    asked = r.request().url();
    return r.fulfill({ status: 200, contentType: "text/html", body: "<p>build</p>" });
  });

  console.log("What the browser actually asks for");
  for (const [from, want, what] of [
    ["", DEST, "a bare /demo/"],
    ["?src=nav", DEST + "?src=nav", "the nav link"],
    ["?src=faq", DEST + "?src=faq", "the FAQ button"],
    ["?src=tradeshow&utm_campaign=x", DEST + "?src=tradeshow&utm_campaign=x",
     "a campaign link with more than one parameter"],

  ]) {
    asked = null;
    const p = await ctx.newPage();
    await p.goto("file://" + path.join(root, "demo/index.html") + from);
    await p.waitForTimeout(250);
    eq(asked, want, `${what} arrives as ${want}`);
    await p.close();
  }

  {
    /* A fragment never leaves the browser, so it cannot show up in the
       request -- it has to survive in the address bar instead. */
    const p = await ctx.newPage();
    await p.goto("file://" + path.join(root, "demo/index.html") + "#how");
    await p.waitForTimeout(250);
    ok(p.url().endsWith("#how"), `a fragment survives the redirect (${p.url()})`);
    await p.close();
  }

  console.log("With JavaScript off");
  {
    const noJs = await browser.newContext({ javaScriptEnabled: false });
    await noJs.route("**build.voicecaptures.com/**", r => {
      asked = r.request().url();
      return r.fulfill({ status: 200, contentType: "text/html", body: "<p>build</p>" });
    });
    asked = null;
    const p = await noJs.newPage();
    await p.goto("file://" + path.join(root, "demo/index.html") + "?src=nav");
    await p.waitForTimeout(600);
    eq(asked, DEST, "the meta refresh still gets them there");
    ok(true, "(without the src — a meta refresh cannot carry one; the script does)");
    await noJs.close();
  }

  await browser.close();
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
