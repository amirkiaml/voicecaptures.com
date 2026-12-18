/* The modular Billing card, behind MODULES_BILLING_VIEW (default off).
 *   node tests/modular-billing.test.js
 *
 * Against Dashboard #277 (modular Billing) and #273 (minute packs). The real
 * dashboard/billing-modular.js is loaded into a stub with api() faked, so
 * what is tested is the file that ships. Offline.
 *
 * The thing worth guarding is the money. A customer in Canada is charged the
 * catalog's CAD price, not a conversion of the USD one, and the symbol comes
 * from the API with the amount. Nothing here converts, rounds up, or guesses
 * a currency.
 */
const fs = require("fs"), path = require("path"), os = require("os");
const cp = require("child_process"), assert = require("assert"), vm = require("vm");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };

const root = path.join(__dirname, "..");
const PAGE = path.join(root, "dashboard", "index.html");
const client = fs.readFileSync(path.join(root, "dashboard", "billing-modular.js"), "utf8");
const py = fs.readFileSync(path.join(root, "billing_modular.py"), "utf8");
const CSS = /CSS = """([\s\S]*?)"""/.exec(py)[1];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mb-"));
new vm.Script(client, { filename: "billing-modular.js" });
ok(true, "dashboard/billing-modular.js parses");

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
  /* ON since 18 December 2026: the card is in the committed page and the
     default carries it, so an ordinary build keeps it. MODULES_BILLING_VIEW=0
     is the way down, and it REMOVES the card rather than merely skipping the
     injection -- skipping would have left the page exactly as committed. */
  ok(/^DEFAULT = True$/m.test(py), "the flag defaults to on");
  ok(original.toString("utf8").includes("billing-modular.js"),
     "and the committed page loads the client");
  const off = build({ MODULES_BILLING_VIEW: "0" });
  ok(!off.html.includes("billing-modular.js"),
     "flag off: the card is taken back out");
  ok(!off.html.includes("vcModularBill(b)"),
     "including the call inside renderV2Bill");

  const on = build({ MODULES_BILLING_VIEW: "1" });
  eq(on.status, 0, "flag on: the build runs");
  eq((on.html.match(/vcModularBill\(b\)/g) || []).length, 1,
     "renderV2Bill gains exactly one call");
  ok(/id="v2BuyMsg"><\/div><\/div>`\);\n {2}\/\* Modules:/.test(on.html),
     "placed after the minutes section it sits under");
  ok(on.html.indexOf("billing-modular.js") < on.html.indexOf("</body>"),
     "and the client is loaded with the page's own scripts");

  fs.writeFileSync(path.join(tmp, "built.html"), on.html);
  fs.writeFileSync(PAGE, on.html);
  const again = build({ MODULES_BILLING_VIEW: "1" });
  eq(again.html, on.html, "building twice changes nothing");
  restore();
  const back = cp.spawnSync("python3", ["-c",
    "import billing_modular,sys;" +
    "sys.stdout.write(billing_modular.strip(open(sys.argv[1],encoding='utf-8').read()))",
    path.join(tmp, "built.html")], { cwd: root, encoding: "utf8" });
  eq(back.stdout, off.html,
     "and strip() gives back exactly what a flag-off build writes");
}

console.log("The page moving is caught");
{
  const moved = original.toString("utf8")
    .replace('<div class="v2-msg" id="v2BuyMsg"></div></div>`);', "// gone");
  fs.writeFileSync(PAGE, moved);
  const b = build({ MODULES_BILLING_VIEW: "1" });
  restore();
  ok(b.status !== 0 && /minutes section/.test(b.out),
     "a moved minutes section fails the build rather than shipping a dead flag");
}

/* --------------------------------------------------------- behaviour --- */
const CA = {
  currency: "CAD", symbol: "CA$", country: "CA", interval: "month", plus_tax: true,
  lines: [
    { kind: "base", label: "Personal line", amount: 26, minutes: 30 },
    { kind: "module", key: "calendar_booking", label: "Calendar booking",
      amount: 34, bonus_minutes: 20 },
    { kind: "extra_emails", label: "Extra email recipients \u00d7 4",
      quantity: 4, unit_amount: 7, amount: 28 },
  ],
  total_month: 225, minutes_month: 50,
  trial: { end: "2026-12-30T00:00:00Z", days_left: 5,
           note: "Nothing is charged until your free trial ends." },
  manage: { label: "Manage my plan", portal: "/api/dashboard/billing-portal",
            modules_page: true },
};
const PACKS = {
  packs: [
    { minutes: 20, currency: "CAD", amount: 27, label: "20 minutes", price: "CA$27" },
    { minutes: 50, currency: "CAD", amount: 62, label: "50 minutes", price: "CA$62" },
    { minutes: 100, currency: "CAD", amount: 110, label: "100 minutes", price: "CA$110" },
  ],
  note: "Packages apply to the month you buy them in. Unused minutes do not carry over.",
  trialNote: "Minutes you buy during your free trial carry into your first paid month.",
  plusTax: true,
};

const harness = (payload, reply, search) => `<!doctype html><meta charset="utf-8">
<meta name=viewport content="width=device-width,initial-scale=1">
<style>.muted{color:#6b7280}${CSS}</style>
<body><div id="v2BillBody"></div>
<script>
window.calls = [];
window.api = async function (p, opts) {
  const rec = { path: p, method: (opts && opts.method) || "GET",
                body: opts && opts.body };
  window.calls.push(rec);
  /* Also sent out of the page: a successful buy navigates to Stripe, and
     the document -- window.calls with it -- does not survive that. */
  if (window.record) window.record(rec);
  const r = ${JSON.stringify(reply || { status: 200, data: { url: "https://checkout.stripe.test/s" } }).replace(/<\//g, "<\\/")};
  return { ok: r.status >= 200 && r.status < 300, status: r.status,
           json: async () => r.data };
};
</script>
<script>${client}</script>
<script>
  const b = ${JSON.stringify(payload).replace(/<\//g, "<\\/")};
  const sec = vcModularBill(b);
  document.getElementById("v2BillBody").innerHTML = sec.join("");
  window.sections = sec.length;
</script>`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 900 } });
  /* Nothing leaves this machine: a navigation to Stripe is blocked. The
     document does not survive an aborted navigation, so each api() call is
     also handed to Node as it is made. */
  await ctx.route("**/*", r => r.request().url().startsWith("file:")
    ? r.continue() : r.abort());
  let sent = [];
  const waitFor = async (cond, ms = 5000) => {
    const until = Date.now() + ms;
    while (!cond()) {
      if (Date.now() > until) throw new Error("waited too long");
      await new Promise(r => setTimeout(r, 20));
    }
  };
  await ctx.exposeFunction("record", c => { sent.push(c); });
  const open = async (payload, reply) => {
    const f = path.join(tmp, `p-${Math.random().toString(36).slice(2)}.html`);
    fs.writeFileSync(f, harness(payload, reply));
    const p = await ctx.newPage();
    const errs = [];
    p.on("pageerror", e => errs.push(String(e)));
    await p.goto("file://" + f);
    return { p, errs };
  };

  console.log("A customer who is not on modules");
  for (const [payload, what] of [
    [{}, "a payload with neither field"],
    [{ modular: null, minutePacks: null }, "nulls"],
    [{ plan: { label: "Business Lite" }, trial: null }, "a plan customer"],
    [{ modular: { lines: [], total_month: 9 } }, "modular with no symbol"],
  ]) {
    const { p, errs } = await open(payload);
    eq(await p.evaluate(() => window.sections), 0, `${what}: no sections`);
    eq(await p.$eval("#v2BillBody", e => e.innerHTML), "",
       `${what}: nothing drawn`);
    eq(errs, [], `${what}: no errors`);
    await p.close();
  }

  console.log("A modular customer in Canada");
  {
    const { p, errs } = await open({ modular: CA, minutePacks: PACKS });
    eq(errs, [], "no console errors");
    const rows = await p.$$eval("#v2Modular .v2-row:not(.muted)",
      ns => ns.map(n => n.textContent.replace(/\s+/g, " ").trim()));
    ok(rows[0].startsWith("Personal line 30 minutes") && rows[0].endsWith("CA$26"),
       `the base line, its minutes and its price: "${rows[0]}"`);
    ok(/Calendar booking \+20 minutes ?CA\$34/.test(rows[1]),
       `a module with what it adds: "${rows[1]}"`);
    ok(/4 × CA\$7 ?CA\$28/.test(rows[2]),
       `extra recipients priced per recipient: "${rows[2]}"`);
    eq(rows[3].replace(/(Total)(CA)/, "$1 $2"),
       "Total CA$225 / month, plus applicable tax",
       "and the total the Dashboard worked out, with tax named");
    ok((await p.textContent("#v2Modular")).includes("50 minutes a month"),
       "minutes a month includes what the modules add");
    ok((await p.textContent("#v2Modular"))
         .includes("Nothing is charged until your free trial ends. 5 days left"),
       "the trial note is the API's sentence, with the days left after it");

    ok(!/\$\s?\d/.test(await p.$eval("#v2Modular", e => e.textContent)
         .then(t => t.replace(/CA\$/g, ""))),
       "every amount carries the customer's own symbol, never a bare $");
    /* The comments name both currencies; what must not be here is
       arithmetic on an amount or anything resembling a rate. */
    const code = client.replace(/\/\*[\s\S]*?\*\//g, "")
                       .replace(/^\s*\/\/.*$/gm, "");
    ok(!/\b(rate|convert|fx|exchange)\b/i.test(code),
       "the client has no rate, no conversion");
    ok(!/amount\s*[*/]|[*/]\s*amount|\*\s*1\.\d/.test(code),
       "and never multiplies or divides an amount");
    await p.close();
  }

  console.log("The same customer in the US");
  {
    const US = { ...CA, currency: "USD", symbol: "US$", country: "US",
      lines: [{ kind: "base", label: "Personal line", amount: 19, minutes: 30 }],
      total_month: 19 };
    const { p } = await open({ modular: US });
    const t = await p.textContent("#v2Modular");
    ok(t.includes("US$19") && !t.includes("CA$"),
       "the US price in US dollars, with no CAD anywhere near it");
    await p.close();
  }

  console.log("No grid, no switch");
  {
    const { p } = await open({ modular: CA, minutePacks: PACKS });
    eq(await p.$$eval(".v2-plans, [data-plan], [data-up], [data-down]",
         n => n.length), 0,
       "nothing this file draws offers a plan, a switch or an upgrade");
    ok(!/plan_key|v2-plan\b|Switch/.test(client),
       "the plan grid is not in the file at all");
    await p.close();
  }

  console.log("Buying minutes");
  {
    const { p } = await open({ modular: CA, minutePacks: PACKS });
    const labels = await p.$$eval("[data-pack]",
      n => n.map(b => b.textContent.replace(/\s+/g, " ").trim()));
    eq(labels, ["20 minutes · CA$27 + tax", "50 minutes · CA$62 + tax",
                "100 minutes · CA$110 + tax"],
       "three packs at the API's prices, with tax named");
    const note = await p.textContent("#v2Packs");
    ok(note.includes("Unused minutes do not carry over"),
       "the carry-over sentence, as the API sends it");
    ok(note.includes("carry into your first paid month"),
       "and the trial exception while they are in a trial");
    const packCode = client.replace(/\/\*[\s\S]*?\*\//g, "");
    ok(!/carry over|carry into/.test(packCode),
       "neither sentence is retyped as code, so they cannot drift from pricing");

    sent = [];
    await p.click('[data-pack="50"]');
    await waitFor(() => sent.length > 0);
    const call = sent[0];
    eq(call.path, "/api/dashboard/v2/package/checkout", "the pack POSTs to checkout");
    eq(call.method, "POST", "as a POST");
    eq(JSON.parse(call.body), { minutes: 50 }, "with the minutes it offered");
    eq(await p.evaluate(() => document.querySelector('[data-pack="50"]').disabled)
         .catch(() => true),
       true, "and the button stays down, so a second press is not a second sale");
    await p.close();
  }
  {
    const { p } = await open({ modular: CA, minutePacks: PACKS },
                             { status: 500, data: { error: "Stripe is having a moment." } });
    await p.click('[data-pack="20"]');
    await p.waitForFunction(() => document.querySelector("#v2PackMsg").textContent);
    eq(await p.textContent("#v2PackMsg"), "Stripe is having a moment.",
       "a refusal is shown in the card's own words");
    eq(await p.evaluate(() => document.querySelector('[data-pack="20"]').disabled),
       false, "and the button comes back so they can try again");
    await p.close();
  }
  {
    const { p } = await open({ modular: CA, minutePacks: PACKS },
                             { status: 200, data: {} });
    await p.click('[data-pack="20"]');
    await p.waitForFunction(() => document.querySelector("#v2PackMsg").textContent);
    ok((await p.textContent("#v2PackMsg")).includes("Couldn't open Stripe"),
       "a 200 with no url is a failure, not a silent nothing");
    await p.close();
  }

  console.log("Manage my plan");
  {
    const { p } = await open({ modular: CA });
    eq(await p.textContent("#v2Portal"), "Manage my plan",
       "the button is labelled as the API asked");
    sent = [];
    await p.click("#v2Portal");
    await waitFor(() => sent.length > 0);
    eq(sent[0].path, "/api/dashboard/billing-portal",
       "and POSTs to the portal path the payload gave");
    await p.close();
  }
  {
    const odd = { ...CA, manage: { label: "Manage my plan",
                                   portal: "/api/dashboard/v2/portal-two" } };
    const { p } = await open({ modular: odd });
    /* The harness has no Modules card, so no link: the link follows what is
       on the page, not what the payload claims. tests/dashboard-modules
       covers the other half, where the card is there. */
    eq(await p.$$eval("#v2Manage a", n => n.length), 0,
       "no Modules link on a page that carries no Modules card");
    sent = [];
    await p.click("#v2Portal");
    await waitFor(() => sent.length > 0);
    eq(sent[0].path, "/api/dashboard/v2/portal-two",
       "a different portal path is followed, not a hard-coded one");
    ok(/getElementById\("modMount"\)/.test(client),
       "and the link is decided by the card being present, not by the payload");
    await p.close();
  }
  {
    const { p } = await open({ modular: { ...CA, manage: null } });
    eq(await p.$$eval("#v2Manage", n => n.length), 0,
       "no manage block, no section");
    ok(await p.$$eval("#v2Modular", n => n.length) === 1,
       "the lines still show");
    await p.close();
  }

  console.log("An odd payload does not draw a broken card");
  {
    const { p, errs } = await open({ modular: {
      ...CA, lines: [{ kind: "base", amount: 26 },
                     { kind: "module", label: "Live transfer", amount: null },
                     { kind: "module", label: "<b>Hack</b>", amount: 12 }],
      total_month: null } });
    const txt = await p.textContent("#v2Modular");
    ok(!txt.includes("undefined") && !txt.includes("NaN") && !txt.includes("null"),
       "a missing amount leaves a blank, not the word null");
    eq(await p.$$eval("#v2Modular b",
         ns => ns.filter(n => /Hack/.test(n.textContent)).length), 0,
       "a label cannot put markup in the card");
    ok(txt.includes("<b>Hack</b>"), "it is shown as the text it is");
    eq(errs, [], "and nothing threw");
    await p.close();
  }

  console.log("On a phone");
  {
    const narrow = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const f = path.join(tmp, "phone.html");
    fs.writeFileSync(f, harness({ modular: CA, minutePacks: PACKS }));
    const p = await narrow.newPage();
    await p.goto("file://" + f);
    eq(await p.evaluate(() =>
         document.documentElement.scrollWidth > window.innerWidth), false,
       "no sideways scroll");
    const w = await p.$$eval("[data-pack]", n => n.map(b => b.getBoundingClientRect().width));
    ok(w.every(x => x > 200), "the pack buttons go full width rather than squeezing to three");
    await p.close();
  }

  await browser.close();
  restore();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} checks passed`);
})().catch(e => { restore(); console.error(e); process.exit(1); });
