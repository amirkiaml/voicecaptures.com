/* admin/index.html, client page → Plan & billing for a customer on modules.
 *   node tests/admin-modular-billing.test.js
 *
 * ops/website-brief-dashboard-admin-2026-12-19.md section 5 (TorontoLeads #300).
 * When r.modular is there, plan, price, minutes and add-ons are read-only lines,
 * and Save sends only what is still editable. When it is absent the card is the
 * same markup as before, byte for byte, and Save sends the same body.
 */
const fs = require("fs"), path = require("path"), assert = require("assert"), vm = require("vm");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };
const html = fs.readFileSync(path.join(__dirname, "..", "admin", "index.html"), "utf8");

// The card's template, from its heading to the Save button, evaluated as a template literal.
const card = /(<div class="card mb"><h3>Plan &amp; billing[\s\S]*?<span id="pfMsg" class="small"><\/span><\/div>)/.exec(html)[1];
const helpers = /(\/\* ---------- Plan & billing for a customer on modules \(read-only\)[\s\S]*?)\/\* ---------- end Plan & billing for a customer on modules ---------- \*\//.exec(html)[1];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const PLAN_LABEL = { home_starter: "Home Starter", personal: "Personal" };
const render = r => vm.runInNewContext(`${helpers}\n\`${card}\``, { r, esc, PLAN_LABEL });

const LEGACY = { plan: "home_starter", status: "active", planPrice: { cad: 149 }, planMinutes: 150, billingAnchorDay: 3,
  stripeCustomerId: "cus_1", trialStart: "", trialEnd: "", trialMinutesCap: 100, alertPhone: "", addons: { extra_lines: 1 } };
const MOD = { ...LEGACY, plan: "personal", modular: { readOnly: true, currency: "CAD", symbol: "CA$", country: "CA", total_month: 81,
  minutes_month: 50, plus_tax: true, base: { label: "VoiceCaptures line", amount: 26, minutes: 30 },
  addOns: [{ label: "Calendar booking", amount: 34 }, { label: "90-day history", amount: 21 }],
  text: "VoiceCaptures line CA$26/month + Calendar booking CA$34 + 90-day history CA$21 = CA$81/month plus applicable tax" } };

console.log("Without modules: exactly as before");
// The card as it was on main before this change, same evaluation.
const before = `<div class="card mb"><h3>Plan &amp; billing <span class="muted small">(entered by hand until Stripe sync)</span></h3>
        <div class="form-grid">
          <label>Plan<select id="pfPlan"><option value="">—</option>\${Object.entries(PLAN_LABEL).map(([k, v]) => \`<option value="\${k}" \${r.plan === k ? "selected" : ""}>\${v}</option>\`).join("")}</select></label>
          <label>Status<select id="pfStatus">\${["trialing", "active", "past_due", "cancelled"].map(x => \`<option \${r.status === x ? "selected" : ""}>\${x}</option>\`).join("")}</select></label>
          <label>Plan price (CAD / month)<input id="pfPrice" type="number" step="1" min="0" value="\${r.planPrice.cad || ""}"></label>
          <label>Minutes included<input id="pfMin" type="number" step="1" min="0" value="\${r.planMinutes ?? ""}"></label>
          <label>Billing day (1–31)<input id="pfAnchor" type="number" min="1" max="31" value="\${r.billingAnchorDay ?? ""}"></label>
          <label>Stripe customer<input id="pfStripe" placeholder="cus_…" value="\${esc(r.stripeCustomerId || "")}"></label>
          <label>Trial start<input id="pfTs" type="date" value="\${esc(r.trialStart || "")}"></label>
          <label>Trial end<input id="pfTe" type="date" value="\${esc(r.trialEnd || "")}"></label>
          <label>Trial minutes cap<input id="pfCap" type="number" min="0" value="\${r.trialMinutesCap ?? 100}"></label>
          <label>Alert phone (else owner phone)<input id="pfAlert" type="tel" placeholder="+1…" value="\${esc(r.alertPhone || "")}"></label>
          <label style="grid-column:1/-1">Add-ons (JSON; keys ending _cad are monthly CAD revenue)<textarea id="pfAddons" rows="2">\${esc(JSON.stringify(r.addons || {}))}</textarea></label>
        </div>
        <div style="margin-top:8px"><button class="btn" id="pfSave" type="button">Save</button> <span id="pfMsg" class="small"></span></div>`;
eq(render(LEGACY), vm.runInNewContext(`\`${before}\``, { r: LEGACY, esc, PLAN_LABEL }), "the legacy card renders byte for byte as before");

console.log("With modules: read-only lines");
const m = render(MOD);
ok(!/id="pfPlan"|id="pfPrice"|id="pfMin"|id="pfAddons"/.test(m), "no Plan select, price, minutes or add-ons JSON");
ok(/id="pfStatus"/.test(m) && /id="pfAnchor"/.test(m) && /id="pfStripe"/.test(m) && /id="pfTs"/.test(m) && /id="pfTe"/.test(m) && /id="pfCap"/.test(m) && /id="pfAlert"/.test(m),
   "status, billing day, Stripe customer, trial dates, trial cap and alert phone stay editable");
ok(m.includes("VoiceCaptures line (CA$26/month, 30 minutes)"), "Plan: base label, price and minutes");
ok(m.includes("<div>Calendar booking CA$34/month</div><div>90-day history CA$21/month</div>"), "Add-ons: one line each");
ok(m.includes(esc(MOD.modular.text)), "Total: modular.text as sent");
ok(m.includes("Set by the customer's modules and the catalog (read-only). They change from their dashboard."), "the read-only note");
ok(render({ ...MOD, modular: { ...MOD.modular, addOns: [] } }).includes("<span>None</span>"), "no add-ons: None");

(async () => {
  console.log("Save");
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const errs = [];
  const save = /(async function saveClient\(\) \{[\s\S]*?\n\})/.exec(html)[1];
  const run = async (r, answer) => {
    const page = await browser.newPage(); page.on("pageerror", e => errs.push(e.message));
    await page.setContent(`<body><div id="box">${render(r)}</div><script>
      const $ = id => document.getElementById(id);
      const esc = ${esc.toString()};
      const B = "/api/dashboard/admin/billing", CL = { id: "c-1" }, loaded = {};
      window.sent = []; async function loadClient() {}
      async function api(p, o = {}) { sent.push({ p, body: JSON.parse(o.body) }); return ${JSON.stringify(answer)}; }
      ${save}
    </script>`);
    await page.evaluate(() => saveClient());
    const out = { body: await page.evaluate(() => sent[0].body), msg: await page.textContent("#pfMsg") };
    await page.close(); return out;
  };
  const leg = await run(LEGACY, { ok: true, saved: [] });
  eq(Object.keys(leg.body), ["plan_name", "status", "plan_price_cad", "plan_minutes", "billing_anchor_day", "stripe_customer_id",
    "trial_start", "trial_end", "trial_minutes_cap", "alert_phone", "addons"], "legacy: the same body as before");
  eq(leg.body.addons, { extra_lines: 1 }, "legacy: add-ons JSON still sent");
  const NOTE = "Plan, price, minutes and add-ons come from this customer's modules (read-only).";
  const mod = await run(MOD, { ok: true, saved: ["status"], ignored: ["plan_name"], note: NOTE });
  eq(Object.keys(mod.body), ["status", "billing_anchor_day", "stripe_customer_id", "trial_start", "trial_end", "trial_minutes_cap", "alert_phone"],
     "modules: only the editable fields are sent");
  ok(mod.msg.includes("Saved.") && mod.msg.includes(NOTE), "an ignored answer shows its note beside Save");
  ok(!(await run(MOD, { ok: true, saved: ["status"] })).msg.includes(NOTE), "no ignored, no note");
  eq(errs, [], "no page errors");
  await browser.close();
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
