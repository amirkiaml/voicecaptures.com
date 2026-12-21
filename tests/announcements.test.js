/* Announcements on the legacy dashboard, behind ANNOUNCEMENTS (default off).
 *   node tests/announcements.test.js
 *
 * The real dashboard/announcements.js is loaded into a stub page with the
 * page's own api() faked, so what is tested is the file that ships, not a
 * retyped copy. Offline: no Supabase, no endpoint.
 *
 * The cases that matter are the quiet ones. A 404 is the Dashboard's own
 * FEATURE_ANNOUNCEMENTS being off, and it has to render nothing and say
 * nothing -- a legacy customer looking at yesterday's calls should never
 * learn that a flag somewhere is off. And an announcement is written in an
 * admin box, so its text and its link are treated as text and a link, never
 * as markup or as whatever protocol somebody typed.
 */
const fs = require("fs"), path = require("path"), os = require("os");
const cp = require("child_process"), assert = require("assert"), vm = require("vm");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };

const root = path.join(__dirname, "..");
const PAGE = path.join(root, "dashboard", "index.html");
const CLIENT = path.join(root, "dashboard", "announcements.js");
const client = fs.readFileSync(CLIENT, "utf8");
const py = fs.readFileSync(path.join(root, "announcements.py"), "utf8");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "anc-"));
/* The stylesheet the flag injects, taken out of announcements.py so the
   harness is styled by what ships rather than by nothing. */
const CSS = /CSS = """([\s\S]*?)"""/.exec(py)[1];

new vm.Script(client, { filename: "announcements.js" });
ok(true, "dashboard/announcements.js parses");

/* ------------------------------------------------------ the build flag --- */
const original = fs.readFileSync(PAGE);
const restore = () => fs.writeFileSync(PAGE, original);
function build(env = {}) {
  try {
    const r = cp.spawnSync("python3", ["build.py"],
      { cwd: root, env: { ...process.env, ...env }, encoding: "utf8" });
    return { out: (r.stdout || "") + (r.stderr || ""), status: r.status,
             html: fs.readFileSync(PAGE, "utf8") };
  } finally { restore(); }
}

console.log("Flag off");
{
  const b = build({});
  eq(b.status, 0, "the build runs");
  eq(b.html, original.toString("utf8"),
     "dashboard/index.html is byte-identical");
  ok(!b.html.includes("announcements.js"),
     "the committed page does not reference the client at all");
  ok(!b.html.includes("loadAnnouncements"), "and never calls it");
}

console.log("Flag on");
let flagOn;
{
  const b = build({ ANNOUNCEMENTS: "1" });
  eq(b.status, 0, "the build runs");
  flagOn = b.html;
  eq((flagOn.match(/id="ancMount"/g) || []).length, 1, "one mount point");
  ok(/<script src="\/dashboard\/announcements\.js" defer><\/script>/.test(flagOn),
     "the client is loaded, deferred");
  ok(flagOn.indexOf('id="ancMount"') < flagOn.indexOf('id="pwPanel"'),
     "the mount sits above the cards, where an announcement should be");
  eq((flagOn.match(/\n {4}loadAnnouncements\(\);/g) || []).length, 1,
     "and it is called once");
  /* What matters is that it runs after loadV2(), which is to say after the
     dashboard has answered and there is a session: earlier and it fires
     without one, which sends people to the login page. It used to be the
     line straight after; the review ask is injected in the same place now,
     so the test asks for the order rather than for adjacency. */
  {
    const load = /\nasync function load\(\) \{[\s\S]*?\n\}\n/.exec(flagOn)[0];
    ok(load.indexOf("loadAnnouncements();") > load.indexOf("loadV2();"),
       "after the loads that need a session, not before there is one");
  }

  fs.writeFileSync(path.join(tmp, "built.html"), flagOn);
  fs.writeFileSync(PAGE, flagOn);                   // as a preview branch has it
  const again = build({ ANNOUNCEMENTS: "1" });
  eq(again.html, flagOn, "building twice changes nothing");
  restore();
  /* And the injection is reversible: strip() takes out exactly what apply()
     put in, markers, mount, style, script tag and the call, so the page can
     go back to the committed one. */
  const back = cp.spawnSync("python3", ["-c",
    "import announcements,sys;" +
    "src=open(sys.argv[1],encoding='utf-8').read();" +
    "sys.stdout.write(announcements.strip(src))", path.join(tmp, "built.html")],
    { cwd: root, encoding: "utf8" });
  eq(back.status, 0, "strip() runs");
  eq(back.stdout, original.toString("utf8"),
     "and gives back the committed page byte for byte");
}

console.log("The page moving is caught, not shipped");
{
  const moved = original.toString("utf8").replace("    loadV2();", "    loadV2b();");
  fs.writeFileSync(PAGE, moved);
  const b = build({ ANNOUNCEMENTS: "1" });
  restore();
  ok(b.status !== 0 && /loadV2\(\)/.test(b.out),
     "a renamed load() step fails the build instead of shipping a flag that renders nothing");
}

/* ------------------------------------------------------- the behaviour --- */
const A = (over = {}) => ({
  id: "anc_1", title: "Minutes now roll into the next month",
  body: "From January your unused minutes carry over for 30 days.\nNothing to turn on.",
  link: { url: "https://voicecaptures.com/pricing/", label: "See the details" },
  published_at: "2026-12-14T15:00:00Z", audience: "legacy",
  expires_at: null, read: false, dismissed: false, ...over });

/* `</script>` inside the embedded payload would close the harness's own
   script tag -- which is how this test first "passed" with nothing rendered
   at all. */
const embed = v => JSON.stringify(v).replace(/<\//g, "<\\/");
const harness = (reply) => `<!doctype html><meta charset="utf-8">
<meta name=viewport content="width=device-width,initial-scale=1">
<style>${CSS}</style>
<body><div id="ancMount"></div>
<script>
window.calls = [];
window.api = async function (path, opts) {
  window.calls.push({ path: path, method: (opts && opts.method) || "GET",
                      body: opts && opts.body });
  const r = ${embed(reply)};
  if (r.throws) throw new Error("Signed out");
  return { ok: r.status >= 200 && r.status < 300, status: r.status,
           json: async () => { if (r.bad) throw new Error("not json"); return r.data; } };
};
</script>
<script>${client}</script>
<script>window.ready = loadAnnouncements();</script>`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  const open = async (reply) => {
    const f = path.join(tmp, `p-${Math.random().toString(36).slice(2)}.html`);
    fs.writeFileSync(f, harness(reply));
    const p = await ctx.newPage();
    const errs = [];
    p.on("pageerror", e => errs.push(String(e)));
    await p.goto("file://" + f);
    await p.evaluate(() => window.ready);
    return { p, errs };
  };

  console.log("A 404 is the Dashboard's flag being off, not a fault");
  {
    const { p, errs } = await open({ status: 404, data: {} });
    eq(await p.$eval("#ancMount", e => e.innerHTML), "",
       "nothing is rendered");
    eq(await p.evaluate(() => document.body.innerText.trim()), "",
       "and nothing is said to the customer");
    eq(errs, [], "no console errors");
    eq(await p.evaluate(() => window.calls.length), 1,
       "one request per page load, no retry");
    await p.close();
  }

  console.log("So is every other failure");
  for (const [reply, what] of [
    [{ status: 500, data: {} }, "a 500"],
    [{ status: 200, bad: true }, "a body that is not JSON"],
    [{ status: 200, data: null }, "a null payload"],
    [{ throws: true }, "being signed out"],
  ]) {
    const { p, errs } = await open(reply);
    eq(await p.$eval("#ancMount", e => e.innerHTML), "", `${what}: nothing rendered`);
    eq(errs, [], `${what}: and no error thrown at the page`);
    await p.close();
  }

  console.log("Nothing to show");
  {
    const { p } = await open({ status: 200, data: { items: [], unread: 0 } });
    eq(await p.$eval("#ancMount", e => e.innerHTML), "",
       "an empty list draws no empty card");
    await p.close();
  }

  console.log("A banner and a list");
  {
    const data = { banner: A(), unread: 1, items: [
      A(), A({ id: "anc_2", title: "New: call recordings", read: true,
               published_at: "2026-12-01T12:00:00Z", link: null }),
      A({ id: "anc_3", title: "Old news", expires_at: "2026-12-10T00:00:00Z" }),
    ] };
    const { p, errs } = await open({ status: 200, data });
    eq(await p.$$eval(".anc-banner", n => n.length), 1, "one banner");
    eq(await p.$eval(".anc-banner h3", e => e.textContent),
       "Minutes now roll into the next month", "carrying the title");
    ok((await p.$eval(".anc-banner .anc-body", e => e.textContent))
         .includes("\n"), "and the body's line breaks");
    eq(await p.$eval(".anc-banner .anc-body",
         e => getComputedStyle(e).whiteSpace), "pre-wrap",
       "which the page actually shows rather than collapsing");
    eq(await p.$$eval(".anc-item", n => n.map(d => d.dataset.id)), ["anc_2"],
       "the banner is not repeated in the list, and an expired one is dropped");
    eq(errs, [], "no console errors");

    const href = await p.$eval(".anc-banner .anc-link", a => a.href);
    eq(href, "https://voicecaptures.com/pricing/", "the link is the link");
    eq(await p.$eval(".anc-banner .anc-link", a => a.rel), "noopener noreferrer",
       "opened without handing over the page");
    await p.close();
  }

  console.log("Read and dismiss");
  {
    const data = { unread: 2, items: [
      A({ id: "anc_a", read: false }), A({ id: "anc_b", read: false }) ] };
    const { p } = await open({ status: 200, data });
    eq(await p.$eval(".anc-count", e => e.textContent), "2", "two unread");
    await p.click('.anc-item[data-id="anc_a"] summary');
    await p.waitForFunction(() => window.calls.length > 1);
    const read = await p.evaluate(() => window.calls[1]);
    eq(read.path, "/api/dashboard/v2/announcements/anc_a/read",
       "opening one posts a read receipt");
    eq(read.method, "POST", "as a POST");
    eq(read.body, "{}", "with an empty JSON body, as the contract says");
    eq(await p.$eval(".anc-count", e => e.textContent), "1",
       "and the unread count comes down");
    await p.click('.anc-item[data-id="anc_a"] summary');
    await p.click('.anc-item[data-id="anc_a"] summary');
    eq(await p.evaluate(() => window.calls.length), 2,
       "opening the same one again posts nothing further");
    await p.close();
  }
  {
    const { p } = await open({ status: 200, data: { banner: A(), items: [A()] } });
    await p.click(".anc-x");
    await p.waitForFunction(() => window.calls.length > 1);
    eq(await p.evaluate(() => window.calls[1].path),
       "/api/dashboard/v2/announcements/anc_1/dismiss",
       "the close button dismisses");
    eq(await p.$$eval(".anc-banner", n => n.length), 0,
       "and the banner goes at once, not after the server answers");
    await p.close();
  }
  {
    const { p } = await open({ status: 200,
      data: { banner: A({ dismissed: true }), items: [A({ id: "anc_z" })] } });
    eq(await p.$$eval(".anc-banner", n => n.length), 0,
       "an already-dismissed banner does not come back on the next visit");
    eq(await p.$$eval(".anc-item", n => n.length), 1, "the list still shows");
    await p.close();
  }
  {
    /* The contract does not say whether `banner` is the announcement or an
       id into `items`. Both are read until it is pinned down. */
    const { p } = await open({ status: 200,
      data: { banner: "anc_2", items: [A(), A({ id: "anc_2", title: "By id" })] } });
    eq(await p.$eval(".anc-banner h3", e => e.textContent), "By id",
       "a banner given as an id finds its announcement");
    await p.close();
    ok(/TODO\(owner\)/.test(client),
       "and that guess is marked TODO(owner) rather than left as a decision");
  }

  console.log("An announcement is text, and a link is a link");
  {
    const nasty = { items: [A({
      id: "anc_x",
      title: "<img src=x onerror=alert(1)>",
      body: "Line one\n<script>alert(2)<\/script> & \"quotes\"",
      link: { url: "javascript:alert(3)", label: "Click" } })] };
    const { p, errs } = await open({ status: 200, data: nasty });
    eq(await p.$$eval(".anc-item img, .anc-item script", n => n.length), 0,
       "markup in an announcement does not become markup");
    ok((await p.$eval(".anc-item h3", e => e.textContent))
         .includes("<img src=x"), "it is shown as the text it is");
    eq(await p.$$eval(".anc-link", n => n.length), 0,
       "a javascript: link is dropped, not rendered");
    eq(errs, [], "and nothing ran");
    await p.close();
  }
  for (const [url, kept, what] of [
    ["http://voicecaptures.com/x", 0, "an http link is dropped"],
    ["//evil.test/x", 0, "a protocol-relative one too"],
    ["https://voicecaptures.com/x", 1, "an https link is kept"],
  ]) {
    const { p } = await open({ status: 200,
      data: { items: [A({ link: { url, label: "Go" } })] } });
    eq(await p.$$eval(".anc-link", n => n.length), kept, what);
    await p.close();
  }

  console.log("Long text does not run off the dashboard");
  {
    const { p } = await open({ status: 200, data: { banner: A({
      title: "T".repeat(400), body: "B".repeat(5000) }) } });
    ok((await p.$eval(".anc-banner h3", e => e.textContent)).length <= 120,
       "a title longer than the contract allows is clipped at 120");
    ok((await p.$eval(".anc-banner .anc-body", e => e.textContent)).length <= 2000,
       "and a body at 2000");
    await p.close();
  }

  console.log("On a phone");
  {
    const narrow = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const f = path.join(tmp, "phone.html");
    fs.writeFileSync(f, harness({ status: 200,
      data: { banner: A(), unread: 1, items: [A(), A({ id: "anc_2" })] } }));
    const p = await narrow.newPage();
    await p.goto("file://" + f);
    await p.evaluate(() => window.ready);
    eq(await p.evaluate(() =>
         document.documentElement.scrollWidth > window.innerWidth), false,
       "no sideways scroll");
    const x = await p.$eval(".anc-x", e => e.getBoundingClientRect());
    ok(x.width >= 24 && x.height >= 24,
       `the dismiss button is big enough to hit (${Math.round(x.width)}x${Math.round(x.height)})`);
    await p.close();
  }

  console.log("The module");
  {
    ok(!/localStorage|sessionStorage|document\.cookie/.test(client),
       "the client stores nothing in the browser");
    ok(!/access_token|Authorization/.test(client),
       "and never touches the token: that is api()'s business");
    ok(/setInterval|setTimeout/.test(client) === false,
       "one fetch per page load, no polling");
    ok(py.includes("PatchProblem"),
       "and the injector refuses to ship a flag that renders nothing");
  }

  await browser.close();
  restore();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} checks passed`);
})().catch(e => { restore(); console.error(e); process.exit(1); });
