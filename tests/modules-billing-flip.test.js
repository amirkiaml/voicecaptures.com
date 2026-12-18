/* MODULES_BILLING_VIEW is on. This is the question that decides whether it
 * can be: does the flag change anything for a customer who is NOT on
 * modules -- legacy, Personal, Business Lite, a hand-built line?
 *   node tests/modules-billing-flip.test.js
 *
 * It answers it the only way worth trusting: build dashboard/index.html
 * BOTH ways, slice the real Billing card out of each, render the same
 * payloads through both, and compare the HTML the card produces. Not "the
 * client returns an empty array" -- the actual card, byte for byte.
 *
 * The positive control at the end matters as much: a modular payload must
 * render differently in the two builds, or this test would pass just as
 * happily if the flag did nothing at all.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const cp = require("child_process");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };

const root = path.join(__dirname, "..");
const PAGE = path.join(root, "dashboard", "index.html");
const client = fs.readFileSync(path.join(root, "dashboard", "billing-modular.js"), "utf8");
const original = fs.readFileSync(PAGE);

/* One build, one restore, however it ends. */
function build(env) {
  try {
    const r = cp.spawnSync("python3", ["build.py"],
      { cwd: root, env: { ...process.env, ...env }, encoding: "utf8" });
    if (r.status !== 0) throw new Error("build failed: " + (r.stderr || r.stdout));
    return fs.readFileSync(PAGE, "utf8");
  } finally { fs.writeFileSync(PAGE, original); }
}
const OFF = build({ MODULES_BILLING_VIEW: "0" });
const ON = build({ MODULES_BILLING_VIEW: "1" });
ok(!OFF.includes("billing-modular.js"), "a MODULES_BILLING_VIEW=0 build carries no modular client");
ok(ON.includes("billing-modular.js"), "a MODULES_BILLING_VIEW=1 build does");
eq(fs.readFileSync(PAGE, "utf8"), ON,
   "and the committed page is the flag-ON build, so an ordinary build keeps it");

/* The card, sliced out of each build exactly as the other billing tests do. */
const slice = html => ({
  style: /<style>([\s\S]*?)<\/style>/.exec(html)[1],
  markup: /(<div class="card v2" id="v2Bill"[\s\S]*<\/dialog>)/.exec(html)[1],
  /* loadV2Bill swallows its own errors ("catch { card.hidden = true }"),
     which in a harness means a missing helper looks exactly like a legacy
     customer. Here it reports instead, so a broken slice fails loudly. */
  js: /(\/\* ---------- Pricing v2 usage, packages, plan, add-ons ----------[\s\S]*?)\nasync function api\(/.exec(html)[1]
        .replace("} catch { card.hidden = true; }",
                 "} catch (e) { window.__why = String(e); card.hidden = true; }"),
  tz: /(const TZ = \(\) => [^\n]*)/.exec(html)[1],
  fmtDay: /(const fmtDay = d => \{[\s\S]*?\n\};)/.exec(html)[1],
  modular: html.includes("billing-modular.js"),
});

const PLAN_BILL = (o = {}) => ({
  plan: { key: "business_lite", label: "Business Lite", billing: "month", minutes: 100,
          package: { minutes: 50, price_cad: 75, lookup_key: "x" }, checkoutEnabled: true },
  period: { kind: "billing", start: "2026-11-01", end: "2026-12-01", used: 120, allowance: 150,
            packages: [{ minutes: 50, price_cad: 75, source: "package" }], shortCalls: 2 },
  outOfMinutes: false, autoPackage: { available: true, running: true, enabled: false, max: 2 },
  consent: { version: "2026-11-17.1", auto_package: "AUTO PACKAGE CONSENT" },
  credit: 30, pendingPlan: null, trial: null, ...o });
/* compare.stay is read without a guard, so a null compare is not a shape the
   card survives -- the real /plans never sends one. */
const PLANS = { plans: [], billing: "month",
                compare: { stay: { label: "Business Lite", cost: 174, coversMinutes: 150,
                                   packages: 1 }, next: null },
                addons: {}, addonsRunning: false, prompts: [], trial: null };

/* The four customers this flag must not touch, as the server sends them. */
const CASES = [
  ["Business Lite", PLAN_BILL(), 200],
  ["Personal", PLAN_BILL({ plan: { key: "personal", label: "Personal Line", billing: "month",
      minutes: 30, package: { minutes: 20, price_cad: 20, lookup_key: "p" }, checkoutEnabled: true },
      outOfMinutes: true, credit: 0 }), 200],
  ["a hand-built line with no package", PLAN_BILL({ plan: { key: "custom", label: "Custom",
      billing: "month", minutes: 500, package: null, checkoutEnabled: false },
      autoPackage: { available: false }, credit: 0 }), 200],
  ["a line inside its trial", PLAN_BILL({ trial: { endsAt: "2026-12-24T00:00:00Z", days: 7 } }), 200],
  ["legacy (the server flag off)", {}, 404],
];
/* And the one it must: a modular customer, as Dashboard #277 sends them. */
const MODULAR = PLAN_BILL({
  modular: { currency: "CAD", symbol: "CA$", country: "CA", interval: "month", plus_tax: true,
    lines: [{ kind: "base", label: "Personal line", amount: 26, minutes: 30 },
            { kind: "module", key: "calendar_booking", label: "Calendar booking",
              amount: 34, bonus_minutes: 20 }],
    total_month: 60, minutes_month: 50, trial: null,
    manage: { label: "Manage my plan", portal: "/api/dashboard/billing-portal", modules_page: false } },
  minutePacks: { packs: [{ minutes: 20, currency: "CAD", amount: 27, label: "20 minutes",
                           price: "CA$27" }], note: "Unused minutes do not carry over.",
                 trialNote: "", plusTax: true },
});

const harness = (s, bill, status) => `<!doctype html><meta charset="utf-8">
<meta name=viewport content="width=device-width,initial-scale=1"><style>${s.style}</style>
<body>${s.markup}
${s.modular ? `<script>${client}</script>` : ""}
<script>
const $ = id => document.getElementById(id);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
window.sent = []; window.last = { businessName: "Bluewave Plumbing" };
window.confirm = () => true;
${s.tz}
${s.fmtDay}
const BILL = ${JSON.stringify(bill).replace(/<\//g, "<\\/")};
async function api(p, o = {}) {
  sent.push(p);
  const R = (b, st = 200) => new Response(JSON.stringify(b), { status: st });
  if (p.startsWith("/api/dashboard/v2/billing")) return R(BILL, ${status});
  if (p === "/api/dashboard/v2/plans") return R(${JSON.stringify(PLANS)}, ${status});
  if (p === "/api/dashboard/v2/reports") return R({ reports: [] });
  if (p === "/api/dashboard/v2/invoices") return R({ invoices: [] });
  return R({ ok: true });
}
${s.js}
async function loadV2() {}
window.ready = loadV2Bill();
</script>`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 1000 } });
  const render = async (s, bill, status) => {
    const p = await ctx.newPage();
    const errors = [];
    p.on("pageerror", e => errors.push(String(e)));
    await p.setContent(harness(s, bill, status));
    await p.evaluate(() => window.ready);
    await p.waitForTimeout(100);
    const why = await p.evaluate(() => window.__why || null);
    if (why) errors.push("loadV2Bill: " + why);
    const out = {
      hidden: await p.$eval("#v2Bill", e => e.hidden),
      html: await p.$eval("#v2BillBody", e => e.innerHTML),
    };
    await p.close();
    return { out, errors };
  };
  const off = slice(OFF), on = slice(ON);

  console.log("Customers who are not on modules");
  for (const [label, bill, status] of CASES) {
    const a = await render(off, bill, status);
    const b = await render(on, bill, status);
    eq(b.errors, [], `${label}: the flag-on page throws nothing`);
    eq(b.out.hidden, a.out.hidden,
       `${label}: the card is shown or hidden exactly as before`);
    eq(b.out.html, a.out.html,
       `${label}: and renders the same HTML, byte for byte`);
    if (status === 200)
      ok(a.out.html.length > 200, `${label}: (the old view really did render — ${a.out.html.length} chars)`);
  }

  console.log("And the customer it is for");
  {
    /* The control. Without this, a flag that did nothing at all would pass
       every check above. */
    const a = await render(off, MODULAR, 200);
    const b = await render(on, MODULAR, 200);
    ok(!a.out.html.includes("v2Modular"),
       "flag off: a modular customer still gets the old view");
    ok(b.out.html.includes("v2Modular") && b.out.html.includes("What you pay for"),
       "flag on: they get what they pay for, by line");
    ok(b.out.html.includes("CA$60") && b.out.html.includes("plus applicable tax"),
       "with the total in their own currency and tax named");
    ok(b.out.html.includes("v2Packs") && b.out.html.includes("CA$27"),
       "and the minute packs at the API's prices");
    ok(b.out.html.length > a.out.html.length,
       "so the two builds really do differ where they should");
  }

  console.log("The old minutes view is untouched for everyone");
  {
    /* The specific thing reported: "Buy 20 extra minutes for $20" is the
       Personal package view. It stays exactly where it was for a Personal
       customer, and a modular customer sees the packs card instead. */
    const personal = CASES[1][1];
    const a = await render(off, personal, 200);
    const b = await render(on, personal, 200);
    ok(a.out.html.includes("20 extra minutes") || /20 minutes/.test(a.out.html),
       "a Personal customer's package offer is in the old view");
    eq(b.out.html, a.out.html, "and the flag does not touch it");
  }

  await browser.close();
  console.log(`\n${pass} checks passed`);
})().catch(e => { fs.writeFileSync(PAGE, original); console.error(e); process.exit(1); });
