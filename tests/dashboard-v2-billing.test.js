/* dashboard/index.html, pricing v2 usage / packages / plan / add-ons card, in
 * Chromium (offline), with api() faked:
 *   - hidden for legacy (403) and when the server flag is off (404);
 *   - usage meter, buy button, Personal out-of-minutes banner, trial card;
 *   - auto-package behind its consent modal; plan switch (monthly/annual),
 *     upgrade and downgrade confirmations; add-ons; prompts; receipts;
 *   - no sideways scroll at 390 px; no page errors.
 *   node tests/dashboard-v2-billing.test.js */
const fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  ✓", m); };
const html = fs.readFileSync(path.join(__dirname, "..", "dashboard", "index.html"), "utf8");
const vm = require("vm");
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
for (const [i, sc] of scripts.entries()) new vm.Script(sc, { filename: `dashboard-inline-${i}.js` });
ok(true, `${scripts.length} inline script(s) parse (no name clashes with the rest of the page)`);
const style = /<style>([\s\S]*?)<\/style>/.exec(html)[1];
/*
 * GREEDY TO THE LAST </dialog>, deliberately. This card has two dialogs behind it now —
 * its own plan dialog and the consent one it shares with the settings card — and a lazy
 * match stops at whichever comes first in the file, which silently left the consent modal
 * out of the harness the day a second dialog was added.
 */
// The page's own day formatter (and the timezone it reads), not a copy.
const fmtDaySrc = /(const fmtDay = d => \{[\s\S]*?\n\};)/.exec(html)[1], tzSrc = /(const TZ = \(\) => [^\n]*)/.exec(html)[1];
const markup = /(<div class="card v2" id="v2Bill"[\s\S]*<\/dialog>)/.exec(html)[1];
const js = /(\/\* ---------- Pricing v2 usage, packages, plan, add-ons ----------[\s\S]*?)\nasync function api\(/.exec(html)[1];
ok(html.includes("    loadV2Bill();\n"), "load() calls loadV2Bill()");
ok(!/\$(19|99|199|20|75|110)\b/.test(js.replace(/\$\{[^}]*\}/g, "")), "no plan or package price written into the page script");

const plan = (key, label, month, year, minutes, cur, co = true) => ({ key, label, month, year, minutes, package: null, checkoutEnabled: co, current: cur });
const BILL = (o = {}) => ({ plan: { key: "business_lite", label: "Business Lite", billing: "month", minutes: 100, package: { minutes: 50, price_cad: 75, lookup_key: "x" }, checkoutEnabled: true },
  period: { kind: "billing", start: "2026-11-01", end: "2026-12-01", used: 120, allowance: 150, packages: [{ minutes: 50, price_cad: 75, source: "package" }], shortCalls: 2 },
  outOfMinutes: false, autoPackage: { available: true, running: true, enabled: false, max: 2 }, consent: { version: "2026-11-17.1", auto_package: "AUTO PACKAGE CONSENT" },
  credit: 30, pendingPlan: null, trial: null, ...o });
// The page's one day format: "Dec 1" ("Jan 5, 2027" in another year). Plain dates are that calendar day.
const day = (d, tz = "America/Toronto") => { const plain = /^\d{4}-\d{2}-\d{2}$/.test(d), t = new Date(plain ? `${d}T12:00:00Z` : d), z = plain ? "UTC" : tz;
  const y = t.toLocaleDateString("en-CA", { timeZone: z, year: "numeric" });
  return t.toLocaleDateString("en-US", { timeZone: z, month: "short", day: "numeric", ...(y !== String(new Date().getFullYear()) ? { year: "numeric" } : {}) }); };
const PLANS = (o = {}) => ({ plans: [plan("personal", "Personal Line", 19, 190, 30, false), plan("business_lite", "Business Lite", 99, 990, 100, true), plan("business_pro", "Business Pro", 199, 1990, 250, false, false)],
  billing: "month", compare: { stay: { label: "Business Lite", cost: 174, coversMinutes: 150, packages: 1 }, next: { plan: "business_pro", label: "Business Pro", price: 199, minutes: 250 } },
  addons: { addon_calendar: { label: "Extra calendar or line", price_cad: 29, status: "available", active: false }, addon_history_90: { label: "90-day call history", price_cad: 19, status: "available", active: true },
    addon_history_365: { label: "1-year call history", price_cad: 49, status: "quoted", active: false } },
  addonsRunning: true, prompts: [{ kind: "lite_to_pro", title: "Time for Business Pro?", body: "Lite plus two extra packages is $249 for 200 minutes; Business Pro is $199 for 250." }], trial: null, ...o });

const page0 = (bill, plans, status = 200, rep = { reports: [{ month: "2026-11-01", data: { calls: 42, spam: 3, minutes: 96, booked: 7, busiestHour: 10 } }] }, inv = { invoices: [{ date: "2026-11-01", total_cad: 111.87, status: "paid", url: "https://invoice.stripe.com/i/x" }] }, repStatus = 200, invStatus = 200) => `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><style>${style}</style><body>${markup}<script>
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
window.sent = []; window.confirms = []; window.confirm = t => { confirms.push(t); return true; };
window.last = { businessName: "Bluewave Plumbing" };
${tzSrc}
${fmtDaySrc}
const BILL = ${JSON.stringify(bill)}, PLANS = ${JSON.stringify(plans)};
async function api(p, o = {}) {
  sent.push({ p, body: o.body ? JSON.parse(o.body) : null });
  const R = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
  if (p === "/api/dashboard/v2/billing") return R(window.BILL_NOW || BILL, ${status});
  if (p === "/api/dashboard/v2/plans") return R(PLANS, ${status});
  if (p === "/api/dashboard/v2/settings") return R({ v2: false });
  if (p === "/api/dashboard/v2/reports") return R(${JSON.stringify(rep)}, ${repStatus});
  if (p === "/api/dashboard/v2/invoices") return R(${JSON.stringify(inv)}, ${invStatus});
  if (p === "/api/dashboard/v2/package/checkout") return R({ error: "Buying minutes isn't available right now." }, 503);
  if (p === "/api/dashboard/v2/keep-plan") { window.BILL_NOW && (window.BILL_NOW.cancel = { at: null, cancelled: false, canReactivate: false }); return R({ ok: true, kept: true }); }
  if (p === "/api/dashboard/v2/reactivate") return window.REACT_FAIL ? R({ error: "Restarting isn't available right now." }, 503) : R({ url: "https://checkout.stripe.com/c/pay/cs_react" });
  if (p.startsWith("/api/dashboard/v2/plan/preview")) return window.PREVIEW ? R(window.PREVIEW) : R({ error: "Not available right now." }, 503);
  if (p === "/api/dashboard/v2/plan") return R(window.PLAN_REPLY || (o.body.includes('"expect":"trial"') ? { changed: "now", trial: true, firstChargeAt: "2026-11-27T15:00:00Z" } : { changed: o.body.includes("personal") ? "at_period_end" : "now", at: "2026-12-01T00:00:00Z" }));
  if (p === "/api/dashboard/change-request") return R({ ok: true, message: "Thanks, we have got it." });
  return R({ ok: true });
}
${js}
async function loadV2() {}
</script>`;

(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const ctx = await browser.newContext({ viewport: { width: 390, height: 900 } });
  await ctx.route("**/*", r => r.request().url().startsWith("data:") ? r.continue() : r.abort());
  let page; const errs = [];
  let selfUp = false;   // window.V2_SELF_UPGRADE: Personal -> Business by Switch, so the upgrade dialog stays covered
  const open = async (b, p, st, ...rest) => { if (page) await page.close(); page = await ctx.newPage(); page.on("pageerror", e => errs.push(e.message)); await page.setContent(page0(b, p, st, ...rest)); await page.evaluate(u => { if (u) window.V2_SELF_UPGRADE = true; return loadV2Bill(); }, selfUp); };
  const sentTo = path => page.evaluate(p => sent.filter(x => x.p === p), path);
  /* The plan dialog's contents, and the button that confirms it. */
  const planModal = async () => (await page.waitForFunction(() => $("v2PlanModal").open), page.evaluate(() => ({
    title: $("v2PlanModalH").textContent,
    facts: [...$("v2PlanModalFacts").children].map(e => e.textContent),
    text: $("v2PlanModalText").textContent,
    yes: $("v2PlanModalYes").textContent,
    danger: $("v2PlanModalYes").className === "btn-danger",
    open: $("v2PlanModal").open,
  })));

  console.log("Hidden");
  await open({ error: "Not found" }, {}, 404); ok(await page.isHidden("#v2Bill"), "flag off (404): hidden");
  await open({ legacy: true }, {}, 403); ok(await page.isHidden("#v2Bill"), "legacy (403): hidden");

  console.log("Business Lite");
  await open(BILL(), PLANS());
  const t = await page.textContent("#v2Bill");
  ok(t.includes(`120 of 150 minutes used · resets ${day("2026-12-01")}`) && /Extra this period: 50 min/.test(t) && /under 10 seconds don't count/.test(t), "meter (no top card on the page): used of allowance, reset date in the page's one format, packages, what doesn't count");
  ok(/Buy 50 extra minutes for \$75/.test(t), "buy button from the API's package");
  ok(/Time for Business Pro\?/.test(t) && /\$249 for 200 minutes/.test(t), "this period's prompt with the math");
  /*
   * THE PLAN THEY ARE ON, AND NO OTHER.
   *
   * This sentence used to end with the plan above — under "Your plan", a Lite customer
   * read "Business Pro is $199 for 250" as its last words, and a Personal one read
   * "Business Lite is $99 for 100". The tiles below name every plan with its own price,
   * its own minutes and its own Switch button.
   */
  ok(/At this period's usage, Business Lite costs \$174 for 150 minutes \(1 extra package\)\./.test(t), "the cost of the plan they are on, at this usage");
  const costRow = await page.$eval("#v2Plans .v2-row.muted", e => e.textContent);
  ok(!/Business Pro/.test(costRow) && !/\$199/.test(costRow), "...and the plan above is not named in it");
  ok(/Account credit: \$30/.test(t), "credit balance");
  eq(await page.$$eval("[data-addon]", a => a.map(x => [x.dataset.addon, x.textContent])), [["addon_calendar", "Add"], ["addon_history_90", "Remove"]], "add-ons: add / remove; the quoted one not shown");
  await page.click("[data-buy]"); await page.waitForFunction(() => $("v2BuyMsg").textContent.includes("isn't available"));
  ok(true, "buy: the server's refusal is shown");

  console.log("Consent and changes");
  await page.click("#v2Auto");
  ok((await page.textContent("#v2ModalText")) === "AUTO PACKAGE CONSENT" && await page.isDisabled("#v2ModalYes"), "auto-package: the consent text, Switch on disabled until ticked");
  await page.click("#v2ModalNo"); eq((await sentTo("/api/dashboard/v2/auto-package")).length, 0, "cancel: nothing sent");
  await page.click("#v2Auto"); await page.check("#v2ModalOk"); await page.click("#v2ModalYes");
  await page.waitForFunction(() => $("v2AutoMsg").textContent === "On.");
  eq((await sentTo("/api/dashboard/v2/auto-package"))[0].body, { enabled: true, accept: true, consent_version: "2026-11-17.1" }, "accepted: enabled + the version shown");
  // A cheaper plan: no Switch, "Email us" (owner, 24 Nov 2026).
  ok(await page.$("[data-plan=personal]") === null, "a lower plan (Personal from Lite): no Switch button");
  eq(await page.$eval("[data-down=personal]", a => [a.textContent, a.getAttribute("href")]), ["Email us", "mailto:sales@voicecaptures.com?subject=Move%20to%20Personal%20Line"], "…\"Email us\" instead, to sales, naming the plan");
  ok(/To move to Personal Line, email sales@voicecaptures\.com\./.test(await page.textContent(".v2-plans")), "…and says so");
  // The old dialog stays covered behind window.V2_SELF_DOWNGRADE.
  await page.evaluate(() => { window.V2_SELF_DOWNGRADE = true; return loadV2Bill(); });
  await page.click("[data-plan=personal]");
  const down = await planModal();
  ok(down.open && down.title === "Move to Personal Line?", "downgrade: a dialog, not a confirm()");
  ok(down.facts.join(" | ").includes("$19 + tax a month"), "downgrade: the price, with tax named the way the rest of the service names it");
  ok(down.facts.join(" ").includes(`Takes effect ${day("2026-12-01")}`), "downgrade: the date it takes effect");
  ok(/no refund for the rest of this period/.test(down.text), "downgrade: no refund");
  ok(/everything your assistant already knows about your business is kept/i.test(down.text), "downgrade: the knowledge base is kept");
  await page.click("#v2PlanModalYes");
  await page.waitForFunction(() => sent.some(x => x.p === "/api/dashboard/v2/plan"));
  eq((await sentTo("/api/dashboard/v2/plan"))[0].body, { plan_key: "personal", billing: "month", expect: "paid" }, "…sends the plan, interval, and that it expects a paid plan");
  /*
   * AND SAYS IT ONCE. The reload draws the pending-plan row at the top of the section —
   * the date, the interval and the button that undoes it — and the message under the card
   * used to repeat the same date two inches below it. The row is the one that keeps the
   * facts: it comes from the server and survives a reload.
   */
  await page.evaluate(() => { BILL.pendingPlan = { plan_key: "personal", billing: "month", at: "2026-12-23" }; });
  await page.click("[data-plan=personal]"); await planModal(); await page.click("#v2PlanModalYes");
  await page.waitForFunction(() => $("v2PlanMsg").textContent === "Scheduled.");
  const notices = await page.$$eval("#v2Plans .v2-row, #v2PlanMsg", els => els.map(e => e.textContent).filter(x => /Changing to/.test(x)));
  eq(notices.length, 1, "a scheduled change is stated once, not twice");
  ok(/Changing to Personal Line/.test(notices[0]) && notices[0].includes(day("2026-12-23")) && /Keep my plan/.test(notices[0]),
    "...in the row that carries the date and the way to undo it");
  await page.evaluate(() => { BILL.pendingPlan = null; });
  ok(await page.$("[data-plan=business_pro]") === null && /Rolling out/.test(await page.textContent(".v2-plans")), "Pro with checkout off: no switch button, Rolling out");
  await page.check("input[name=v2Iv][value=year]");
  ok(/\$990\/year/.test(await page.textContent(".v2-plans")) && await page.$("[data-plan=business_lite]"), "annual: prices per year; switching Lite to annual is offered");
  await page.click("[data-plan=business_lite]");
  const up = await planModal();
  ok(up.facts.join(" | ").includes("$990 + tax a year"), "monthly → annual: the annual price with tax");
  ok(up.facts.join(" | ").includes("Charged today | The difference for the rest of this period") && /are charged today for the rest of this billing period at the new price/.test(up.text),
    "monthly → annual, no preview from Stripe: says it's charged today, for the rest of the period, without inventing an amount");
  const planCalls = (await sentTo("/api/dashboard/v2/plan")).length;
  await page.click("#v2PlanModalNo");
  eq((await sentTo("/api/dashboard/v2/plan")).length, planCalls, "Cancel on the dialog changes nothing");
  ok(await page.evaluate(() => !$("v2PlanModal").open), "...and closes it");
  await page.click("[data-addon=addon_calendar]");
  await page.waitForFunction(() => sent.some(x => x.p === "/api/dashboard/v2/addon"));
  eq((await sentTo("/api/dashboard/v2/addon"))[0].body, { key: "addon_calendar", enabled: true }, "add-on: confirm, then sent");
  await page.click("[data-dismiss=lite_to_pro]"); await page.waitForFunction(() => sent.some(x => x.p === "/api/dashboard/v2/prompts/dismiss"));
  ok(true, "Not now: dismissed");
  /* Both lists come with the card now, so there is no button to press and none to fail. */
  ok(await page.$("#v2Rcpt") === null && await page.$("#v2Reports") === null, "no Show buttons: the lists arrive with the card");
  eq(await page.getAttribute(".v2-sec a[href^='https://invoice.stripe.com']", "href"), "https://invoice.stripe.com/i/x", "receipts: Stripe's hosted links");
  ok(/2026-11: 42 calls \(3 spam screened out\), 96 minutes, 7 booked, busiest at 10:00/.test(await page.textContent("#v2BillBody")), "monthly reports listed");
  eq(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "390 px: no sideways scroll");

  console.log("Personal out of minutes, trial");
  await open(BILL({ plan: { key: "personal", label: "Personal Line", billing: "month", minutes: 30, package: { minutes: 20, price_cad: 20 } }, outOfMinutes: true, autoPackage: { available: false, running: true, enabled: false, max: 2 },
    period: { kind: "billing", start: "2026-11-01", end: "2026-12-01", used: 34, allowance: 30, packages: [] }, credit: 0 }), PLANS({ prompts: [] }));
  ok(/Your receptionist is paused: you're out of minutes\./.test(await page.textContent(".v2-banner")) && /Buy 20 minutes for \$20/.test(await page.textContent(".v2-banner")), "Personal out of minutes: banner with the package");
  ok(await page.$("#v2Auto") === null && await page.$eval(".v2-meter", e => e.classList.contains("over")), "no auto-package on Personal; the meter shows over");
  await open(BILL({ trial: { end: new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10), cap: 60 }, period: { kind: "trial", start: "2026-11-15", end: "2026-11-29", used: 12, allowance: 60, packages: [] } }), PLANS({ prompts: [] }));
  ok(/(4|5) days and 48 of 60 minutes left/.test(await page.textContent("#v2Bill")), "trial card: days and minutes left");
  /* The red button sits with the plan change now, not in the trial card above it. */
  ok(await page.$eval("#v2Start", e => e.className) === "btn-danger", "start my plan now: a red button");
  ok(await page.$eval("#v2Start", e => !!e.closest("#v2Plans")), "...beside the plan change, not in the trial card");
  await page.click("#v2Start");
  const start = await planModal();
  ok(start.danger, "start my plan now: the confirming button is the red one too");
  /* And the rule reaches it: the dialog is outside the card, so a .v2-scoped rule would not. */
  ok(await page.$eval("#v2PlanModalYes", e => getComputedStyle(e).backgroundColor) === "rgb(220, 38, 38)",
    "...and it is actually painted red, not just classed as it");
  ok(start.facts.join(" | ").includes("Charged today") && start.facts.join(" | ").includes("+ tax"), "start my plan now: what is charged today, with tax");
  ok(/every month on the same day/.test(start.facts.join(" ")), "...and when it recurs");
  ok(/ends your free trial now and charges the card on file today/i.test(start.text), "start my plan now: says plainly what it does");
  await page.click("#v2PlanModalYes");
  await page.waitForFunction(() => sent.some(x => x.p === "/api/dashboard/v2/start-plan"));
  ok(true, "...and only then is it sent");

  /* And in a trial a plan change promises no charge until the trial ends. A fresh card,
     because the one above has just started its plan. */
  await open(BILL({ trial: { end: "2026-12-04", cap: 60 }, period: { kind: "trial", start: "2026-11-15", end: "2026-11-29", used: 12, allowance: 60, packages: [] } }), PLANS({ prompts: [] }));
  ok(await page.$("[data-plan=personal]") === null && await page.$("[data-down=personal]") !== null, "in a trial too: a lower plan is \"Email us\"");
  await page.evaluate(() => { window.V2_SELF_DOWNGRADE = true; return loadV2Bill(); });
  await page.click("[data-plan=personal]");
  const inTrial = await planModal();
  ok(/no charge until/.test(inTrial.facts.join(" ")), "a plan change during a trial: no charge until the trial ends");
  ok(/still in your free trial, so nothing is charged today/.test(inTrial.text) && !/Charged now/.test(inTrial.facts.join(" ")), "...and it never says charged now");
  /* From #62, and it has to survive the dialog: a trial switch is immediate, so a trial
     DOWNGRADE is not "scheduled" — the button says Switch, not Schedule. */
  ok(inTrial.title === "Switch to Personal Line?" && inTrial.yes === "Switch to Personal Line", "...a trial change is a switch, not a scheduled one");
  ok(/trial's minutes and end date stay the same/.test(inTrial.text), "...and the trial itself is untouched");
  await page.click("#v2PlanModalNo");

  console.log("Personal trial: one minutes figure, and switching in a trial");
  const tEnd = new Date(Date.now() + 6 * 864e5).toISOString().slice(0, 10);
  const PER_T = (per, trial) => BILL({ plan: { key: "personal", label: "Personal Line", billing: "month", minutes: 30, package: { minutes: 20, price_cad: 20 }, checkoutEnabled: true },
    autoPackage: { available: false, running: true, enabled: false, max: 2 }, credit: 0, trial: { end: tEnd, cap: 15, ...trial }, period: { kind: "trial", start: "2026-11-20", end: tEnd, allowance: 15, packages: [], ...per } });
  const PPLANS = PLANS({ prompts: [], plans: [plan("personal", "Personal Line", 19, 190, 30, true), plan("business_lite", "Business Lite", 99, 990, 100, false), plan("business_pro", "Business Pro", 199, 1990, 250, false, false)] });
  for (const [label, bill] of [["API before this fix (1:29 = 1.48)", PER_T({ used: 1.48 }, {})], ["API with the rule", PER_T({ used: 2, left: 13 }, { left: 13 })]]) {
    await open(bill, PPLANS);
    const tt = await page.textContent("#v2Bill");
    ok(/13 of 15 minutes left/.test(tt) && /2\s*of 15 minutes used/.test(tt), `1:29 call, ${label}: "13 of 15 minutes left" and "2 of 15 minutes used"`);
  }
  await open(PER_T({ used: 1, left: 14 }, { left: 14 }), PPLANS);
  ok(/14 of 15 minutes left/.test(await page.textContent("#v2Bill")) && /1\s*of 15 minutes used/.test(await page.textContent("#v2Bill")), "0:59 call: 14 left, 1 used");
  // Personal -> Business is by email until the line can be rebuilt with a business prompt (owner, 24 Nov 2026).
  ok(await page.$("[data-plan=business_lite]") === null, "Personal → Business: no Switch");
  eq(await page.$eval("[data-down=business_lite]", a => [a.textContent, a.getAttribute("href")]), ["Email us", "mailto:sales@voicecaptures.com?subject=Move%20to%20Business%20Lite"], "…\"Email us\" instead");
  await open(PER_T({ used: 1, left: 14 }, { left: 14 }), PLANS({ prompts: [], plans: [plan("personal", "Personal Line", 19, 190, 30, true), { ...plan("business_lite", "Business Lite", 99, 990, 100, false), byEmail: null }, plan("business_pro", "Business Pro", 199, 1990, 250, false, false)] }));
  ok(await page.$("[data-plan=business_lite]") !== null, "…an API that says byEmail: null (the rebuild is on): Switch");
  await open(BILL(), PLANS({ prompts: [], plans: [{ ...plan("personal", "Personal Line", 19, 190, 30, false), byEmail: "down" }, { ...plan("business_lite", "Business Lite", 99, 990, 100, true) }, { ...plan("business_pro", "Business Pro", 199, 1990, 250, false), byEmail: null }] }));
  ok(await page.$("[data-down=personal]") !== null && await page.$("[data-plan=personal]") === null, "the API's byEmail \"down\": Email us");
  selfUp = true;
  await open(PER_T({ used: 1, left: 14 }, { left: 14 }), PPLANS);
  await page.click("[data-plan=business_lite]");
  /* #62's wording, now in the dialog rather than a confirm(): the same four promises. */
  const tc = await planModal();
  ok(tc.title === "Switch to Business Lite?", "in a trial: a switch, offered as one");
  ok(tc.facts.join(" ").includes(`no charge until ${day(tEnd)}`), "in a trial: nothing charged today, and the date it starts");
  ok(/still in your free trial, so nothing is charged today/.test(tc.text) && !/charged the difference/.test(tc.text), "in a trial: no \"charged the difference today\"");
  ok(new RegExp(`first charge is the Business Lite price on ${day(tEnd)}`).test(tc.text), "in a trial: the first charge is the NEW plan's price, when the trial ends");
  ok(/trial's minutes and end date stay the same/.test(tc.text), "in a trial: the trial itself is untouched");
  await page.click("#v2PlanModalYes");
  await page.waitForFunction(() => /First charge/.test($("v2PlanMsg").textContent));
  eq([(await sentTo("/api/dashboard/v2/plan"))[0].body, await page.textContent("#v2PlanMsg")], [{ plan_key: "business_lite", billing: "month", expect: "trial" }, `You're on Business Lite. First charge $99 a month on ${day("2026-11-27T15:00:00Z")}.`], "…sends expect: trial; says when the first charge is");
  console.log("Figures the server did not send");
  /*
   * "$NaN" REACHED THE PAGE. `compare()` builds `stay.cost` as `cur.price_cad.month + ...`,
   * and a plan whose `price_cad` is the string "quoted" has no `.month`, so the sum is NaN
   * and the sentence read "Personal Line costs $NaN for 30 minutes".
   */
  await open(BILL({ plan: { key: "personal", label: "Personal Line", billing: "month", minutes: 30, package: null, checkoutEnabled: true },
      period: { kind: "billing", start: "2026-11-01", end: "2026-12-01", used: 12, allowance: 30, packages: [] }, credit: 0 }),
    PLANS({ compare: { stay: { label: "Personal Line", cost: undefined, coversMinutes: 30, packages: 0 }, next: { plan: "business_lite", label: "Business Lite", price: 99, minutes: 100 } }, prompts: [] }));
  const noFig = await page.textContent("#v2BillBody");
  ok(!/NaN/.test(noFig), "a figure the server did not send never renders as $NaN");
  ok(!/Personal Line costs/.test(noFig), "...and the sentence that needed it is dropped whole");
  /* It used to fall back to the next plan up, which is how a sentence about somebody's own
     plan could end up naming only a plan they were not on. */
  ok(!/Business Lite is/.test(noFig) && !/\$99 for 100/.test(noFig), "...with the plan above not standing in for it");

  console.log("Rolling out: nothing to press, and nothing to read either");
  await open(BILL(), PLANS({ addonsRunning: false, prompts: [],
    addons: { addon_calendar: { label: "Extra calendar or line", price_cad: 29, status: "none", active: false },
      addon_history_90: { label: "90-day call history", price_cad: 19, status: "available", active: false } } }));
  const sections = await page.$$eval(".v2-sec", els => els.map(e => ({ h: (e.querySelector(".v2-h") || {}).textContent || "", t: e.textContent, btns: e.querySelectorAll("button").length })));
  /* It was a "Rolling out" heading over a price list with nothing to press: the prices of
     things that cannot be bought. The section waits until the server can sell them. */
  ok(!sections.some(x => /Add-ons/.test(x.h)), "add-ons the server cannot sell yet: no section at all");
  ok(!/Extra calendar or line|90-day call history/.test(await page.textContent("#v2BillBody")), "...and no price list for them either");
  ok(await page.$eval(".v2-sec .v2-badge.soon", e => getComputedStyle(e).backgroundColor !== getComputedStyle(e.closest(".v2-sec")).backgroundColor), "the Rolling out badge is a coloured badge, not the grey one");
  const proTile = await page.$eval(".v2-plans .v2-plan:last-child", e => ({ t: e.textContent, btns: e.querySelectorAll("button").length, mail: !!e.querySelector("a[href^='mailto:']") }));
  ok(/Rolling out/.test(proTile.t) && proTile.btns === 0 && proTile.mail, "Business Pro tile: no button, a Rolling out badge and the address");

  console.log("A prompt that leads nowhere");
  await open(BILL(), PLANS({ prompts: [{ kind: "lite_to_pro", title: "Time for Business Pro?", body: "…" }],
    compare: { stay: { label: "Business Lite", cost: 174, coversMinutes: 150, packages: 1 }, next: { plan: "business_pro", label: "Business Pro", price: 199, minutes: 250, checkoutEnabled: false } } }));
  ok(await page.$("[data-up]") === null, "no 'See Business Pro' button while that plan cannot be switched to");
  ok(/Time for Business Pro\?/.test(await page.textContent(".v2-prompt")) && await page.$("[data-dismiss]") !== null, "...the prompt keeps its words and its Not now");

  console.log("Reports and receipts: shown, said plainly, or not at all");
  await open(BILL({ credit: 0, trial: { end: "2026-12-04", cap: 60 } }), PLANS({ prompts: [] }), 200, { reports: [], running: true }, { invoices: [] });
  const empty = await page.textContent("#v2BillBody");
  ok(/Monthly reports/.test(empty) && /Your first report appears after your first full month\./.test(empty), "reports, none yet: the section is shown and says so");
  ok(empty.includes(`No receipts yet: your first charge is ${day("2026-12-04")}.`), "receipts in a trial: the section names the day the trial ends");
  ok(!/Show reports|Show receipts/.test(empty), "and neither is a button that would have to ask");

  /* Off a trial there is no first charge to name: the period end is when the NEXT one
     lands, which is a different promise, so no date is attached to it. */
  await open(BILL({ credit: 0, trial: null }), PLANS({ prompts: [] }), 200, { reports: [], running: true }, { invoices: [] });
  const noTrial = await page.textContent("#v2BillBody");
  ok(/No receipts yet\./.test(noTrial) && !/first charge/.test(noTrial), "receipts off a trial: no date promised");

  await open(BILL({ credit: 0 }), PLANS({ prompts: [] }), 200, { reports: [], running: false }, { invoices: [] });
  ok(!/Monthly reports/.test(await page.textContent("#v2BillBody")), "reports the server says are not running: no section");
  await open(BILL({ credit: 0 }), PLANS({ prompts: [] }), 200, { error: "no" }, { error: "no" }, 404, 500);
  const gone = await page.textContent("#v2BillBody");
  ok(!/Monthly reports/.test(gone) && !/Billing/.test(gone), "a request that failed: no section at all, and no button to an error");

  console.log("Automatic extra minutes, before the server can do it");
  await open(BILL({ autoPackage: { available: true, running: false, enabled: false, max: 2 } }), PLANS({ prompts: [] }));
  /* A "Rolling out" badge over a disabled checkbox: a row that asks to be read and then
     does nothing. It appears when the server can act on it. */
  ok(!/Automatic extra minutes/.test(await page.textContent("#v2BillBody")) && await page.$("#v2Auto") === null,
    "the server has it off: no section, and no checkbox that cannot be ticked");
  const grey = await page.$$eval(".v2-badge:not(.soon)", els => els.map(e => e.textContent));
  ok(!grey.includes("Rolling out"), "no grey 'Rolling out' badge is left anywhere on the card");

  console.log("After an upgrade to Business");
  await open(BILL({ plan: { key: "personal", label: "Personal Line", billing: "month", minutes: 30, package: null, checkoutEnabled: true },
      period: { kind: "billing", start: "2026-11-01", end: "2026-12-01", used: 12, allowance: 30, packages: [] }, credit: 0, trial: null }),
    PLANS({ prompts: [], compare: { stay: { label: "Personal Line", cost: 19, coversMinutes: 30, packages: 0 }, next: { plan: "business_lite", label: "Business Lite", price: 99, minutes: 100 } },
      plans: [plan("personal", "Personal Line", 19, 190, 30, true), plan("business_lite", "Business Lite", 99, 990, 100, false), plan("business_pro", "Business Pro", 199, 1990, 250, false, false)] }));
  ok(await page.$("#v2Tell") === null, "before the upgrade there is no card asking about the business");
  await page.click("[data-plan=business_lite]");
  await page.click("#v2PlanModalYes");
  await page.waitForFunction(() => sent.some(x => x.p === "/api/dashboard/v2/plan"));
  /* sent.push() is the first line of the fake api(), so the wait above returns
     the moment the request STARTS -- before the response is parsed and before
     v2AfterPlanChange has run. Waiting for the request and then asserting the
     effect is a race, and it failed roughly one CI run in three. Wait for the
     effect; the assertion below still reports it if it never arrives. */
  await page.waitForFunction(() => v2TellWanted()).catch(() => {});
  /*
   * THE CARD IS ARMED BY THE UPGRADE AND SHOWN BY THE PAYLOAD, which is two steps on
   * purpose: an upgrade that did not actually land must not produce the card. The fake
   * server here keeps answering with the old plan, so the two are asserted separately —
   * first that the upgrade armed it, then that a business payload draws it.
   */
  ok(await page.evaluate(() => v2TellWanted()), "an upgrade to Business that took effect now arms the card");
  ok(await page.$("#v2Tell") === null, "...and it stays away while the billing payload still says Personal");
  ok(await page.evaluate(() => { v2TellSet(false); v2AfterPlanChange({ key: "personal" }, { changed: "at_period_end" }); return v2TellWanted(); }) === false,
    "a scheduled downgrade arms nothing");
  ok(await page.evaluate(() => { v2AfterPlanChange({ key: "business_pro" }, { changed: "now" }); return v2TellWanted(); }), "any Business plan arms it");

  await open(BILL({ plan: { key: "business_lite", label: "Business Lite", billing: "month", minutes: 100, package: null, checkoutEnabled: true },
      period: { kind: "billing", start: "2026-11-01", end: "2026-12-01", used: 12, allowance: 100, packages: [] }, credit: 0, trial: null }), PLANS({ prompts: [] }));
  await page.evaluate(() => { v2TellSet(true); renderV2Bill(); });
  await page.waitForSelector("#v2Tell");
  ok(true, "on a Business plan, with the card armed, it is drawn");
  eq(await page.$$eval("#v2Tell .v2TellF", els => els.map(e => e.dataset.k)), ["name", "type", "what", "hours", "area", "asks"],
    "...with the Business builder's six fields, in its order");
  eq(await page.inputValue("#v2Tell-name"), "Bluewave Plumbing", "...the business name prefilled from what we already know");

  /* It is sent down the team's own authenticated, rate-limited channel. */
  await page.fill("#v2Tell-what", "Drain cleaning, water heaters");
  await page.fill("#v2Tell-hours", "Mon-Fri 8-6");
  await page.click("#v2TellSend");
  await page.waitForFunction(() => sent.some(x => x.p === "/api/dashboard/change-request"));
  const tell = (await sentTo("/api/dashboard/change-request"))[0].body;
  ok(/Bluewave Plumbing/.test(tell.text) && /Drain cleaning, water heaters/.test(tell.text) && /Mon-Fri 8-6/.test(tell.text), "the answers reach the team");
  ok(/What do callers usually ask\?\n—/.test(tell.text), "...and a question left blank is sent as blank, not left out");
  ok(tell.text.length <= 1000, "...inside the route's 1000-character limit");
  eq(tell.topics, ["name", "hours", "services"], "...with topics the route accepts");
  await page.waitForFunction(() => /Thanks/.test($("v2TellMsg").textContent));
  ok(true, "the team's reply is shown");

  console.log("Nothing to send, and Not now");
  await open(BILL({ plan: { key: "business_lite", label: "Business Lite", billing: "month", minutes: 100, package: null, checkoutEnabled: true },
      period: { kind: "billing", start: "2026-11-01", end: "2026-12-01", used: 12, allowance: 100, packages: [] }, credit: 0, trial: null }), PLANS({ prompts: [] }));
  await page.evaluate(() => { v2TellSet(true); renderV2Bill(); });
  await page.waitForSelector("#v2Tell");
  const before = (await sentTo("/api/dashboard/change-request")).length;
  /* Cleared, because the name arrives prefilled and a prefilled card is not an empty one. */
  await page.fill("#v2Tell-name", "");
  await page.click("#v2TellSend");
  await page.waitForFunction(() => /Fill in what you can/.test($("v2TellMsg").textContent));
  eq((await sentTo("/api/dashboard/change-request")).length, before, "an empty card sends nothing");
  await page.click("#v2TellNo");
  ok(await page.$("#v2Tell") === null, "Not now puts it away");

  console.log("After a downgrade");
  await open(BILL({ plan: { key: "business_lite", label: "Business Lite", billing: "month", minutes: 100, package: null, checkoutEnabled: true },
      period: { kind: "billing", start: "2026-11-01", end: "2026-12-01", used: 12, allowance: 100, packages: [] }, credit: 0, trial: null,
      pendingPlan: { plan_key: "personal", billing: "month", at: "2026-12-01" } }), PLANS({ prompts: [] }));
  const kept = await page.textContent("#v2BillBody");
  ok(/What happens to what we know/.test(kept) && /is kept/.test(kept), "a scheduled downgrade says the business knowledge base is kept");
  ok(await page.$("#v2Tell") === null, "...and does not ask them to fill the business form in again");

  console.log("A plan priced on a call (price_cad \"quoted\")");
  await open(BILL(), PLANS({ prompts: [], compare: { stay: { plan: "enterprise", label: "Enterprise", quoted: true }, next: null } }));
  const qt = await page.textContent("#v2Plans");
  ok(/Enterprise is priced on a call/.test(qt) && !/NaN|undefined/.test(qt), "Your plan: \"Enterprise is priced on a call\", no $NaN / undefined");

  console.log("Polish (Nov 22): one minutes figure, one date format, no $0 receipts");
  // The top card ("Minutes this period: 2 of 50") is on the page: the Billing card doesn't repeat it.
  await open(BILL({ plan: { key: "personal", label: "Personal Line", billing: "month", minutes: 30, package: { minutes: 20, price_cad: 20 }, checkoutEnabled: true },
      period: { kind: "billing", start: "2026-11-21", end: "2026-12-21", used: 2, allowance: 50, packages: [{ minutes: 20, price_cad: 0, source: "trial_carry" }] }, credit: 0, trial: null }),
    PLANS({ prompts: [] }), 200, { reports: [], running: true },
    { invoices: [{ date: "2026-11-21", total_cad: 22.6, status: "paid", reason: "manual", url: "https://invoice.stripe.com/i/b" }, { date: "2026-11-21", total_cad: 21.47, status: "paid", reason: "subscription_update", url: "https://invoice.stripe.com/i/a" },
      { date: "2026-11-21", total_cad: 0, status: "paid", reason: "subscription_update" }, { date: "2026-11-14", total_cad: 0, status: "paid", reason: "subscription_create" }] });
  await page.evaluate(async () => { const u = document.createElement("div"); u.id = "usageCard"; u.className = "card usage"; u.textContent = "Minutes this period: 2 of 50"; document.body.prepend(u); await loadV2Bill(); });
  const pb = await page.textContent("#v2Bill");
  ok(!/of 50 minutes used/.test(pb) && !/Minutes this period/.test(pb) && /Extra minutes/.test(pb) && /Extra this period: 20 min/.test(pb) && /Buy 20 extra minutes/.test(pb),
    "top card on the page: the Billing card drops its own \"2 of 50\" and keeps the extra minutes and the Buy button");
  const rows = await page.$$eval("#v2BillBody .v2-sec:last-child .v2-row", els => els.map(e => e.textContent.replace(/\s+/g, " ").trim()));
  eq(rows, [`${day("2026-11-21")} · $22.60 · paid View`, `${day("2026-11-21")} · $21.47 · paid View`, `${day("2026-11-14")} · Free trial start · $0 · paid`],
    "receipts: both charges; the trial's $0 invoice labelled \"Free trial start\"; the other $0 row left out");
  ok(!/\d{4}-\d{2}-\d{2}/.test(pb), "no 2026-12-21-style date anywhere in the card");
  // An older API with no `reason`: every $0 row is left out.
  await open(BILL({ credit: 0, trial: null }), PLANS({ prompts: [] }), 200, { reports: [], running: true },
    { invoices: [{ date: "2026-11-21", total_cad: 21.47, status: "paid" }, { date: "2026-11-14", total_cad: 0, status: "paid" }] });
  eq(await page.$$eval("#v2BillBody .v2-sec:last-child .v2-row", els => els.length), 1, "older API (no reason): $0 rows hidden, the charge shown");
  // Trial, pending change, receipts promise: all in the one format.
  await open(BILL({ credit: 0, trial: { end: "2026-12-04", cap: 60 }, pendingPlan: { plan_key: "personal", billing: "month", at: "2026-12-21T05:00:00Z" } }), PLANS({ prompts: [] }), 200, { reports: [], running: true }, { invoices: [] });
  const dt = await page.textContent("#v2Bill");
  ok(dt.includes(`Your plan starts on ${day("2026-12-04")}.`) && dt.includes(`on ${day("2026-12-21T05:00:00Z")}.`) && dt.includes(`your first charge is ${day("2026-12-04")}.`) && !/\d{4}-\d{2}-\d{2}/.test(dt),
    "trial start, scheduled change and first charge: \"Dec 4\" style, never 2026-12-04");

  console.log("Upgrade on a paid plan: the charge before the click (Nov 22)");
  await open(BILL({ plan: { key: "personal", label: "Personal Line", billing: "month", minutes: 30, package: { minutes: 20, price_cad: 20 }, checkoutEnabled: true },
      period: { kind: "billing", start: "2026-11-21", end: "2026-12-21", used: 2, allowance: 30, packages: [] }, credit: 0, trial: null }),
    PLANS({ prompts: [], plans: [plan("personal", "Personal Line", 19, 190, 30, true), plan("business_lite", "Business Lite", 99, 990, 100, false), plan("business_pro", "Business Pro", 199, 1990, 250, false, false)] }));
  await page.evaluate(() => { window.PREVIEW = { ok: true, up: true, exact: true, today_cad: 52.81, proration_date: 1763850000, renews: "2026-12-21T05:00:00Z" };
    window.PLAN_REPLY = { changed: "now", plan_key: "business_lite", charged: { before_tax_cad: 52.81, total_cad: 59.68 } }; });
  await page.click("[data-plan=business_lite]");
  const ex = await planModal();
  ok(ex.facts.join(" | ").includes("Charged today | $52.81 + tax") && ex.text.includes("and are charged $52.81 + tax today") && ex.text.includes(`from ${day("2026-12-21T05:00:00Z")} you pay $99 + tax a month`) && ex.yes === "Pay $52.81 + tax and move",
    "the dialog states the charge (Stripe's preview) before the click, and the button says it");
  await page.evaluate(() => { window.__gate = new Promise(r => { window.__open = r; }); const a = window.api; window.api = async (p, o) => { if (p === "/api/dashboard/v2/plan") await window.__gate; return a(p, o); }; });
  await page.click("#v2PlanModalYes");
  await page.waitForFunction(() => /Saving/.test($("v2PlanMsg").textContent));
  ok(await page.$$eval("#v2Bill [data-plan]", els => els.length > 0 && els.every(e => e.disabled)), "while it saves, every Switch button is off (no second request)");
  await page.evaluate(() => window.__open());
  await page.waitForFunction(() => /You're now on/.test($("v2PlanMsg").textContent));
  eq([(await sentTo("/api/dashboard/v2/plan")).at(-1).body.proration_date, await page.textContent("#v2PlanMsg")], [1763850000, "You're now on Business Lite. Charged today: $52.81 + tax."], "…sends the preview's proration_date; says what was charged");
  await page.evaluate(() => { window.PREVIEW = { ok: true, up: true, exact: false, today_cad: 51.2, proration_date: 1763850000, renews: "2026-12-21T05:00:00Z" }; window.PLAN_REPLY = null; });
  await open(BILL({ plan: { key: "personal", label: "Personal Line", billing: "month", minutes: 30, package: { minutes: 20, price_cad: 20 }, checkoutEnabled: true },
      period: { kind: "billing", start: "2026-11-21", end: "2026-12-21", used: 2, allowance: 30, packages: [] }, credit: 0, trial: null }),
    PLANS({ prompts: [], plans: [plan("personal", "Personal Line", 19, 190, 30, true), plan("business_lite", "Business Lite", 99, 990, 100, false)] }));
  await page.evaluate(() => { window.PREVIEW = { ok: true, up: true, exact: false, today_cad: 51.2, proration_date: 1763850000, renews: "2026-12-21T05:00:00Z" }; });
  await page.click("[data-plan=business_lite]");
  ok((await planModal()).facts.join(" | ").includes("Charged today | about $51.20 + tax"), "Stripe couldn't preview: the server's estimate, said as \"about\"");
  await page.click("#v2PlanModalNo");

  console.log("Cancellation: banner, Keep my plan, Reactivate (Nov 23)");
  const lite = { plan: { key: "business_lite", label: "Business Lite", billing: "month", minutes: 100, package: { minutes: 50, price_cad: 75 }, checkoutEnabled: true }, credit: 0, trial: null };
  await open(BILL({ ...lite, cancel: { at: "2026-12-23T05:00:00Z", cancelled: false, canReactivate: false } }), PLANS({ prompts: [] }));
  const cb = await page.textContent("#v2CancelBanner");
  ok(cb.includes(`Your plan is cancelled. Service ends ${day("2026-12-23T05:00:00Z")}.`) && !!(await page.$("#v2KeepPlan")), "scheduled cancel: \"Your plan is cancelled. Service ends Dec 23.\" with Keep my plan");
  ok(!(await page.$$eval("#v2CancelBanner a", as => as.some(a => /billing\.stripe\.com/.test(a.href)))), "…Keep my plan is a button, not a portal link");
  await page.evaluate(b => { window.BILL_NOW = b; }, BILL({ ...lite, cancel: { at: "2026-12-23T05:00:00Z", cancelled: false, canReactivate: false } }));
  await page.click("#v2KeepPlan");
  await page.waitForFunction(() => !document.getElementById("v2CancelBanner"));
  eq((await sentTo("/api/dashboard/v2/keep-plan")).length, 1, "Keep my plan: one POST to keep-plan; the banner goes after the reload");
  await open(BILL({ ...lite, cancel: { at: null, cancelled: true, canReactivate: true } }), PLANS({ prompts: [] }));
  ok((await page.textContent("#v2Cancelled")).includes("Cancelled.") && !(await page.$("#v2CancelBanner")), "after the period: Cancelled, no \"service ends\" banner");
  const nav = [];
  await page.route("https://checkout.stripe.com/**", r => { nav.push(r.request().url()); r.abort(); });
  await page.click("#v2Reactivate").catch(() => {});
  await page.waitForTimeout(300);
  eq(nav[0], "https://checkout.stripe.com/c/pay/cs_react", "Reactivate: POSTs reactivate and goes to the new Checkout it returns");
  await open(BILL({ ...lite, canManage: false, cancel: { at: "2026-12-23T05:00:00Z", cancelled: false, canReactivate: false } }), PLANS({ prompts: [] }));
  ok(!(await page.$("#v2KeepPlan")) && /The account owner can keep the plan/.test(await page.textContent("#v2CancelBanner")), "a teammate (canManage false): no Keep my plan button, says the owner can");
  await open(BILL({ ...lite, canManage: false, cancel: { at: null, cancelled: true, canReactivate: true } }), PLANS({ prompts: [] }));
  ok(!(await page.$("#v2Reactivate")) && /The account owner can reactivate it/.test(await page.textContent("#v2Cancelled")), "…and no Reactivate button in the Billing card either");
  await open(BILL({ ...lite, cancel: { at: null, cancelled: true, canReactivate: false } }), PLANS({ prompts: [] }));
  ok(!(await page.$("#v2Reactivate")) && /Your old number has been released/.test(await page.textContent("#v2Cancelled")), "number released: no Reactivate, says to start again");
  await open(BILL({ ...lite, cancel: { at: null, cancelled: true, canReactivate: true } }), PLANS({ prompts: [] }));
  ok(!(await page.$("#v2Bill [data-buy]")) && !(await page.$("#v2Bill [data-plan]")) && !!(await page.$("#v2Reactivate")), "a cancelled plan: no \"Buy extra minutes\" and no \"Switch\" (the way back is Reactivate)");
  await open(BILL({ ...lite, cancel: null }), PLANS({ prompts: [] }));
  ok(!(await page.$("#v2CancelBanner")) && !(await page.$("#v2Cancelled")), "flag off (no cancel block): nothing shown");
  await open(BILL({ ...lite, period: { kind: "trial", start: "2026-11-23", end: "2026-12-08", used: 0, allowance: 15, packages: [], shortCalls: 0, frozen: true, cancelledOn: "2026-11-23" },
    cancel: { at: null, cancelled: true, canReactivate: true } }), PLANS({ prompts: [] }));
  const fz = await page.textContent("#v2Bill");
  ok(/0 of 15 minutes used before you cancelled/.test(fz) && !/resets/.test(fz), "cancelled (frozen period): \"used before you cancelled\", no \"resets\" date");

  eq(errs, [], "no page errors");
  await browser.close();
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
