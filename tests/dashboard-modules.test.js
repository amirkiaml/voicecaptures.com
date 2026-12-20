/* The Modules card, behind DASHBOARD_MODULES (default off).
 *   node tests/dashboard-modules.test.js
 *
 * Against the Dashboard's modules-dashboard.js (their modules PR 4). The
 * real dashboard/modules.js is loaded into a stub with api() faked. Offline.
 *
 * The thing this page must not do is lie. Their endpoint files a change
 * REQUEST that Amir applies by hand -- nothing is billed or switched on by
 * the POST -- so a card that showed a module as "on" the moment it was
 * ticked would be wrong for as long as the request sat in the queue. After a
 * successful send the card goes back to what is actually on the line, with
 * the server's own sentence above it. That is most of what is checked here.
 */
const fs = require("fs"), path = require("path"), os = require("os");
const cp = require("child_process"), assert = require("assert"), vm = require("vm");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };

const root = path.join(__dirname, "..");
const PAGE = path.join(root, "dashboard", "index.html");
const client = fs.readFileSync(path.join(root, "dashboard", "modules.js"), "utf8");
const billing = fs.readFileSync(path.join(root, "dashboard", "billing-modular.js"), "utf8");
const py = fs.readFileSync(path.join(root, "dashboard_modules.py"), "utf8");
const CSS = /CSS = """([\s\S]*?)"""/.exec(py)[1];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dm-"));
new vm.Script(client, { filename: "modules.js" });
ok(true, "dashboard/modules.js parses");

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

console.log("The build flag");
{
  const off = build({});
  eq(off.html, original.toString("utf8"),
     "flag off: dashboard/index.html is byte-identical");
  ok(!off.html.includes("modules.js"), "no client, no card, no call");

  const on = build({ DASHBOARD_MODULES: "1" });
  eq(on.status, 0, "flag on: the build runs");
  eq((on.html.match(/id="modMount"/g) || []).length, 1, "one mount point");
  eq((on.html.match(/loadModules\(\)/g) || []).length, 1, "called once");
  ok(/if \(typeof loadModules === "function"\) loadModules\(\);/.test(on.html),
     "guarded, so a page without the client cannot throw");
  ok(on.html.indexOf('id="modCard"') > on.html.indexOf('id="v2Bill"'),
     "the card sits after Billing: what you pay, then what you pay for");
  ok(/id="modCard" hidden/.test(on.html),
     "and starts hidden, so a non-modular customer never sees an empty card");

  fs.writeFileSync(path.join(tmp, "built.html"), on.html);
  fs.writeFileSync(PAGE, on.html);
  const again = build({ DASHBOARD_MODULES: "1" });
  eq(again.html, on.html, "building twice changes nothing");
  restore();
  const back = cp.spawnSync("python3", ["-c",
    "import dashboard_modules,sys;" +
    "sys.stdout.write(dashboard_modules.strip(open(sys.argv[1],encoding='utf-8').read()))",
    path.join(tmp, "built.html")], { cwd: root, encoding: "utf8" });
  eq(back.stdout, original.toString("utf8"),
     "and strip() gives the committed page back byte for byte");
}

console.log("The page moving is caught");
for (const [find, why] of [
  ['  <div class="card v2" id="v2Bill" hidden>', "billing card"],
  ["    loadV2();", "loadV2() call"],
]) {
  fs.writeFileSync(PAGE, original.toString("utf8").replace(find, "// moved"));
  const b = build({ DASHBOARD_MODULES: "1" });
  restore();
  ok(b.status !== 0, `a moved ${why} fails the build`);
}

/* --------------------------------------------------------- behaviour --- */
const CA = {
  shown: true, country: "CA", currency: "CAD",
  base: { label: "Personal line", price: { currency: "CAD", amount: 26 }, minutes: 30 },
  modules: [
    { key: "live_transfer", label: "Live transfer", description: "Put a caller through to you.",
      price: { currency: "CAD", amount: 19 }, bonus_minutes: 0, held: true,
      can_add: false, why_not: null, needs_consent: true, exclusive_with: [] },
    { key: "calendar_booking", label: "Calendar booking", description: "Books into your calendar.",
      price: { currency: "CAD", amount: 34 }, bonus_minutes: 20, held: false,
      can_add: true, why_not: null, needs_consent: false, exclusive_with: [] },
    { key: "history_90", label: "90-day history", description: "Three months of calls.",
      price: { currency: "CAD", amount: 7 }, bonus_minutes: 0, held: true,
      can_add: false, why_not: null, needs_consent: false, exclusive_with: ["history_365"] },
    { key: "history_365", label: "One-year history", description: "A year of calls.",
      price: { currency: "CAD", amount: 14 }, bonus_minutes: 0, held: false,
      can_add: true, why_not: null, needs_consent: false, exclusive_with: ["history_90"] },
    { key: "knowledge_base", label: "Knowledge base", description: "Answers from your own pages.",
      price: { currency: "CAD", amount: 40 }, bonus_minutes: 20, held: false,
      can_add: false, why_not: "by_request", needs_consent: false, exclusive_with: [] },
    { key: "backup_assistant", label: "Backup assistant", description: "A second voice.",
      price: { currency: "CAD", amount: 12 }, bonus_minutes: 0, held: false,
      can_add: false, why_not: "coming_soon", needs_consent: false, exclusive_with: [] },
    { key: "missed_call_textback", label: "Missed-call text-back", description: "Texts a missed caller.",
      price: null, bonus_minutes: 0, held: false,
      can_add: false, why_not: "not_in_country", needs_consent: false, exclusive_with: [] },
  ],
  packs: [{ minutes: 20, price: { currency: "CAD", amount: 27 } }],
};

const harness = (reply, extra) => `<!doctype html><meta charset="utf-8">
<meta name=viewport content="width=device-width,initial-scale=1">
<style>.panel-title{font-weight:700}${CSS}</style>
<body><div id="modCard" hidden><div id="modMount"></div></div>${extra || ""}
<script>
window.calls = [];
window.api = async function (p, opts) {
  window.calls.push({ path: p, method: (opts && opts.method) || "GET",
                      body: opts && opts.body });
  const r = ${JSON.stringify(reply).replace(/<\//g, "<\\/")};
  if (r.throws) throw new Error("signed out");
  const which = (opts && opts.method === "POST") ? (r.post || r) : r;
  return { ok: which.status >= 200 && which.status < 300, status: which.status,
           json: async () => { if (which.bad) throw new Error("no"); return which.data; } };
};
</script>
<script>${client}</script>
<script>window.ready = loadModules();</script>`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 1000 } });
  const open = async (reply, extra) => {
    const f = path.join(tmp, `p-${Math.random().toString(36).slice(2)}.html`);
    fs.writeFileSync(f, harness(reply, extra));
    const p = await ctx.newPage();
    const errs = [];
    p.on("pageerror", e => errs.push(String(e)));
    await p.goto("file://" + f);
    await p.evaluate(() => window.ready);
    return { p, errs };
  };
  const hidden = p => p.$eval("#modCard", e => e.hidden);

  console.log("Customers who get no card at all");
  for (const [reply, what] of [
    [{ status: 404, data: {} }, "the Dashboard's flag off (404)"],
    [{ status: 200, data: { v2: false } }, "a legacy line"],
    [{ status: 200, data: { shown: false } }, "a customer not on modules"],
    [{ status: 200, data: { shown: true, modules: [] } }, "a modular line with no modules"],
    [{ status: 500, data: {} }, "a 500"],
    [{ status: 200, bad: true }, "a body that is not JSON"],
    [{ throws: true }, "being signed out"],
  ]) {
    const { p, errs } = await open(reply);
    eq(await hidden(p), true, `${what}: the card stays hidden`);
    eq(await p.$eval("#modMount", e => e.innerHTML), "", `${what}: nothing drawn`);
    eq(errs, [], `${what}: no errors`);
    await p.close();
  }

  console.log("A modular customer");
  {
    const { p, errs } = await open({ status: 200, data: CA });
    eq(await hidden(p), false, "the card shows");
    eq(errs, [], "no console errors");
    eq(await p.$$eval(".mod-item", n => n.length), 7, "every module is listed");
    eq(await p.$$eval(".mod-item.mod-on", n => n.map(x => x.dataset.key)),
       ["live_transfer", "history_90"], "the two on the line are marked");
    eq(await p.$$eval("[data-mod]:checked", n => n.map(x => x.dataset.mod)),
       ["live_transfer", "history_90"], "and start ticked");
    eq(await p.textContent(".mod-base"), "Personal line \u00b7 CA$26/mo \u00b7 30 minutes",
       "the base line is named, priced and its minutes given");
    const price = await p.$eval('.mod-item[data-key="calendar_booking"] .mod-p',
      e => e.textContent);
    eq(price, "+CA$34/mo", "prices are the customer's own currency, as sent");
    ok(!/US\$/.test(await p.textContent("#modMount")),
       "no US price anywhere near a Canadian customer");
    ok((await p.textContent('.mod-item[data-key="calendar_booking"]'))
         .includes("+20 minutes"), "a module says what minutes it adds");
    ok((await p.textContent('.mod-item[data-key="live_transfer"]'))
         .includes("needs a word from you"), "and when it needs consent first");
    await p.close();
  }

  console.log("What cannot be asked for");
  {
    const { p } = await open({ status: 200, data: CA });
    for (const [key, text] of [
      ["backup_assistant", "Coming soon"],
      ["missed_call_textback", "Not available in your country yet"],
      ["knowledge_base", "Added from its own card, after a review"],
    ]) {
      const sel = `.mod-item[data-key="${key}"]`;
      eq(await p.$eval(sel + " input", e => e.disabled), true,
         `${key} cannot be ticked`);
      ok((await p.textContent(sel)).includes(text),
         `${key} says why: "${text}"`);
    }
    eq(await p.$eval('.mod-item[data-key="missed_call_textback"] .mod-p',
         e => e.textContent.trim()), "",
       "a module with no price in this currency shows none, rather than a US one");
    /* why_not comes from the Dashboard; the page does not work it out. */
    ok(!/coming_soon|not_in_country|catalog/.test(
         client.replace(/\/\*[\s\S]*?\*\//g, "").replace(/WHY = \{[\s\S]*?\};/, "")),
       "the page decides nothing about availability: it draws the server's answer");
    await p.close();
  }

  console.log("Asking for a change");
  {
    const { p } = await open({ status: 200, data: CA });
    eq(await p.$$eval("#modAsk", n => n.length), 0,
       "no button until something is actually different");
    await p.click('.mod-item[data-key="calendar_booking"] input');
    ok((await p.textContent(".mod-sum")).includes("Add: Calendar booking"),
       "ticking one says what would be added, by name");
    await p.click('.mod-item[data-key="live_transfer"] input');
    const sum = await p.textContent(".mod-sum");
    ok(sum.includes("Add: Calendar booking") && sum.includes("Remove: Live transfer"),
       "unticking one says what would be removed");
    ok((await p.textContent(".mod-note")).includes("Nothing is charged"),
       "and the card says plainly that nothing has happened yet");
    await p.click("#modReset");
    eq(await p.$$eval("#modAsk", n => n.length), 0, "Start over puts it back");
    eq(await p.$$eval("[data-mod]:checked", n => n.map(x => x.dataset.mod)),
       ["live_transfer", "history_90"], "to what is on the line");
    await p.close();
  }

  console.log("Two modules that replace each other");
  {
    const { p } = await open({ status: 200, data: CA });
    await p.click('.mod-item[data-key="history_365"] input');
    eq(await p.$$eval("[data-mod]:checked", n => n.map(x => x.dataset.mod)),
       ["live_transfer", "history_365"],
       "the one it replaces comes off, because the Dashboard would refuse the pair");
    const sum = await p.textContent(".mod-sum");
    ok(sum.includes("Add: One-year history") && sum.includes("Remove: 90-day history"),
       "and the summary says both halves of that swap");
    await p.close();
  }

  console.log("Sending the request");
  {
    const { p } = await open({ status: 200, data: CA,
      post: { status: 200, data: { ok: true, id: "req_1",
        message: "Thanks. We'll make the change and email you when it's done." } } });
    await p.click('.mod-item[data-key="calendar_booking"] input');
    await p.click('.mod-item[data-key="live_transfer"] input');
    await p.click("#modAsk");
    await p.waitForFunction(() => window.calls.length > 1);
    const call = await p.evaluate(() => window.calls[1]);
    eq(call.path, "/api/dashboard/v2/modules/request", "it POSTs to the request route");
    eq(call.method, "POST", "as a POST");
    eq(JSON.parse(call.body), { add: ["calendar_booking"], remove: ["live_transfer"] },
       "with exactly what changed, in the shape they asked for");

    await p.waitForFunction(() => document.querySelector("#modMsg").textContent.length > 20);
    eq(await p.textContent("#modMsg"),
       "Thanks. We'll make the change and email you when it's done.",
       "their sentence is what the customer reads");
    /* The line has NOT changed: a request is in a queue. */
    eq(await p.$$eval("[data-mod]:checked", n => n.map(x => x.dataset.mod)),
       ["live_transfer", "history_90"],
       "and the card goes back to what is actually on the line");
    eq(await p.$$eval(".mod-item.mod-on", n => n.map(x => x.dataset.key)),
       ["live_transfer", "history_90"],
       "nothing is marked on that has not been switched on");
    eq(await p.$$eval("#modAsk", n => n.length), 0, "the ask is done");
    await p.close();
  }
  for (const [post, shown, what] of [
    [{ status: 429, data: { error: "You've sent several requests today. Please try again tomorrow." } },
     "You've sent several requests today. Please try again tomorrow.", "a daily cap"],
    [{ status: 400, data: { error: "That combination isn't available on your line." } },
     "That combination isn't available on your line.", "a refusal"],
    [{ status: 500, data: {} }, "Couldn't send that just now. Please try again in a moment.",
     "a 500 with nothing to say"],
  ]) {
    const { p } = await open({ status: 200, data: CA, post });
    await p.click('.mod-item[data-key="calendar_booking"] input');
    await p.click("#modAsk");
    await p.waitForFunction(() => document.querySelector("#modMsg").textContent.length > 10);
    eq(await p.textContent("#modMsg"), shown, `${what} is shown in the card's words`);
    eq(await p.$eval("#modAsk", e => e.disabled), false,
       `${what}: the button comes back so they can try again`);
    eq(await p.$$eval("[data-mod]:checked", n => n.map(x => x.dataset.mod)),
       ["live_transfer", "calendar_booking", "history_90"],   // DOM order
       `${what}: their choice is kept, not thrown away`);
    await p.close();
  }

  console.log("It does not sell anything");
  {
    const code = client.replace(/\/\*[\s\S]*?\*\//g, "");
    ok(!/checkout|stripe|portal|location\.href/i.test(code),
       "no checkout, no Stripe, no redirect: this page files a request");
    ok(/request/.test(code), "which is what the route is called");
    const { p } = await open({ status: 200, data: CA });
    await p.click('.mod-item[data-key="calendar_booking"] input');
    ok(!/pending|processing|added|activated/i.test(await p.textContent(".mod-ask")),
       "and never says a module is pending, added or on before it is");
    await p.close();
  }

  console.log("A module's own text cannot put markup in the card");
  {
    const nasty = { ...CA, modules: [{ ...CA.modules[1],
      label: "<img src=x onerror=alert(1)>", description: "<b>bold</b>" }] };
    const { p, errs } = await open({ status: 200, data: nasty });
    eq(await p.$$eval("#modMount img, #modMount script", n => n.length), 0,
       "no markup gets through");
    ok((await p.textContent(".mod-item")).includes("<img src=x"),
       "it is shown as text");
    eq(errs, [], "and nothing ran");
    await p.close();
  }

  console.log("The Billing card links here, now that there is a here");
  {
    /* #174 left this as a TODO: manage.modules_page was true but the website
       had no Modules page. The link is drawn only when the page carries the
       Modules card, not on the payload's say-so. */
    const f = path.join(tmp, "bill.html");
    const b = { modular: { currency: "CAD", symbol: "CA$", interval: "month",
      lines: [{ kind: "base", label: "Personal line", amount: 26 }], total_month: 26,
      manage: { label: "Manage my plan", portal: "/p", modules_page: true } } };
    const mk = withCard => `<!doctype html><meta charset="utf-8"><body>
${withCard ? '<div id="modCard"><div id="modMount"></div></div>' : ""}
<div id="v2BillBody"></div>
<script>window.api=async()=>({ok:true,json:async()=>({})});</script>
<script>${billing}</script>
<script>document.getElementById("v2BillBody").innerHTML =
  vcModularBill(${JSON.stringify(b)}).join("");</script>`;
    for (const [withCard, n, what] of [
      [true, 1, "with a Modules card on the page, the link is drawn"],
      [false, 0, "without one, it is not — a link to a card that is not there is worse than none"],
    ]) {
      fs.writeFileSync(f, mk(withCard));
      const p = await ctx.newPage();
      await p.goto("file://" + f);
      eq(await p.$$eval("#v2Manage a", ns => ns.length), n, what);
      if (n) eq(await p.$eval("#v2Manage a", a => a.getAttribute("href")), "#modCard",
                "and points at the card");
      await p.close();
    }
  }

  console.log("On a phone");
  {
    const narrow = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const f = path.join(tmp, "phone.html");
    fs.writeFileSync(f, harness({ status: 200, data: CA }));
    const p = await narrow.newPage();
    await p.goto("file://" + f);
    await p.evaluate(() => window.ready);
    eq(await p.evaluate(() =>
         document.documentElement.scrollWidth > window.innerWidth), false,
       "no sideways scroll");
    const box = await p.$eval('.mod-item[data-key="calendar_booking"] input',
      e => e.getBoundingClientRect());
    ok(box.width >= 16 && box.height >= 16,
       `the tick boxes are big enough to hit (${Math.round(box.width)}px)`);
    await p.close();
  }

  console.log("A module that is already with us");
  {
    /* The knowledge base, asked for and waiting on Amir. The row stays and
       says where it has got to; neither the Add button nor the tick box
       offers to ask for it a second time. */
    const PENDING = JSON.parse(JSON.stringify(CA));
    const kb = PENDING.modules.find(m => !m.held);
    kb.held = false; kb.can_add = false; kb.why_not = "pending";
    kb.status = "pending";
    kb.status_label = "Pending approval (within 24 hours)";
    const { p, errs } = await open({ status: 200, data: PENDING });
    await p.waitForSelector("#modMount li");
    const row = `[data-key="${kb.key}"]`;
    eq(await p.$$eval(row, n => n.length), 1, "the row is still drawn");
    ok((await p.textContent(row)).includes("Pending approval (within 24 hours)"),
       "with the API's own words for where it has got to");
    eq(await p.$$eval(row + " .mod-add", n => n.length), 0, "no Add button");
    eq(await p.$eval(row + " input[type=checkbox]", b => b.disabled), true,
       "and the tick box cannot ask for it again either");
    eq(errs, [], "no errors");
    await p.close();
  }

  await browser.close();
  restore();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} checks passed`);
})().catch(e => { restore(); console.error(e); process.exit(1); });
