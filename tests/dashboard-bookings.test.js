/* (harness copied from tests/dashboard-v2.test.js) dashboard/index.html, pricing v2 settings card, in Chromium (offline):
 * the card's markup, the page's own styles and the v2 script, with api() faked.
 *   - legacy ({ v2: false }) and a 404 (server flag off): card hidden;
 *   - Lite: plan line, Google connect, caller texts behind the consent modal,
 *     transfer, the owner + 2 email fields, settings, locked cards; Personal: 1 email field, locked;
 *   - nothing is sent without ticking the consent box; phone width has no sideways scroll.
 *   node tests/dashboard-v2.test.js   (Playwright with a Chromium; preinstalled here) */
const fs = require("fs"), path = require("path"), assert = require("assert"), vm = require("vm");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  ✓", m); };
const html = fs.readFileSync(path.join(__dirname, "..", "dashboard", "index.html"), "utf8");
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
for (const [i, s] of scripts.entries()) new vm.Script(s, { filename: `dashboard-inline-${i}.js` });
ok(true, `${scripts.length} inline script(s) parse`);
const style = /<style>([\s\S]*?)<\/style>/.exec(html)[1];
const markup = /(<div class="card v2" id="v2Card"[\s\S]*?<\/dialog>)/.exec(html)[1];
const js = /(\/\* ---------- Pricing v2 settings ----------[\s\S]*?)\nasync function api\(/.exec(html)[1];
/**
 * THE HANDFUL OF HELPERS BOTH CARDS SHARE, sliced out of the page rather than retyped.
 *
 * "Rolling out" is one badge with one look wherever it appears, so what draws it lives
 * above both cards in the page's single script. This harness takes only the settings
 * section, so without this the section references functions that are not here and the
 * card silently fails to render — which is exactly what it did.
 */
const shared = /(const V2_SALES = [\s\S]*?const v2Switchable = [^\n]*\n)/.exec(html);
if (!shared) throw new Error("the shared rolling-out helpers moved; update this slice");
ok(html.includes("    loadV2();\n"), "load() calls loadV2()");
ok(/v2Post\("review-link", \{ link: \$\("v2Review"\)\.value\.trim\(\) \}\)/.test(html) && /v2Usable\(f\.review_requests\) \? `<div class="v2-row"><label>Google review link/.test(html), "Pro: the Google review link field, shown only where review requests are on the plan");

const CONSENT = { version: "2026-11-17.1", caller_sms_version: "2026-11-24.1", caller_sms: "CALLER TEXT CONSENT", transfer: "TRANSFER CONSENT" };
const F = (status, extra = {}) => ({ status, running: true, ...extra });
/*
 * THE FIXTURE EXERCISES EVERY GATE, which is why it is not one plan's real entitlements:
 *   live + running          -> a working control (calendar, caller texts, transfer, emails, coverage)
 *   live + running: false   -> nothing: the server would refuse the POST (textback, report)
 *   rolling_out             -> nothing (custom_routing)
 *   coming_soon             -> nothing, not even in "Not on your plan" (Outlook, Apple)
 *   none / addon            -> a row in "Not on your plan" (reminders, review requests, caller mood)
 */
const LITE = { v2: true, plan: { key: "business_lite", label: "Business Lite", minutes: 100, package: { minutes: 50, price_cad: 75 }, emailRecipientsMax: 3 },
  features: { caller_sms: F("live", { enabled: false }), transfer: F("live", { enabled: false, destination: null, ringSeconds: 20 }), calendar_google: F("live", { connected: false }),
    calendar_outlook: F("coming_soon"), calendar_apple: F("coming_soon"), email_recipients: F("live", { emails: ["a@x.test"], max: 3, owner: "owner@bluewave.test", extra: 2 }), coverage_mode: F("live", { value: null }),
    textback: F("live", { value: false, running: false }), reminders: F("none", { value: null }), review_requests: F("none", { value: null }), report: F("live", { value: false, running: false }),
    sentiment: F("addon"), history_90: F("none"), priority_support: F("none"), custom_routing: F("rolling_out") }, consent: CONSENT };
/* Business Pro: the plan that is mostly made of features that have not shipped. */
const PRO = JSON.parse(JSON.stringify(LITE));
Object.assign(PRO.plan, { key: "business_pro", label: "Business Pro", minutes: 250 });
Object.assign(PRO.features, { reminders: F("rolling_out", { value: null }), review_requests: F("rolling_out", { value: null }),
  report: F("rolling_out", { value: null }), custom_routing: F("rolling_out"), sentiment: F("live"), history_90: F("live") });
const PER = JSON.parse(JSON.stringify(LITE));
Object.assign(PER.plan, { key: "personal", label: "Personal", minutes: 30, package: { minutes: 20, price_cad: 20 }, emailRecipientsMax: 1 });
Object.assign(PER.features, { caller_sms: F("none"), transfer: F("none"), calendar_google: F("none"), email_recipients: F("live", { emails: [], max: 1, owner: "me@personal.test", extra: 0 }) });

const page0 = (settings, status = 200) => `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><style>${style}</style><body>${markup}<script>
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
window.sent = []; window.SETTINGS = ${JSON.stringify(settings)};
async function api(p, o = {}) {
  window.sent.push({ p, body: o.body ? JSON.parse(o.body) : null });
  if (p === "/api/dashboard/v2/settings") return new Response(JSON.stringify(window.SETTINGS), { status: ${status} });
  if (p === "/api/dashboard/v2/bookings") return window.BOOKINGS ? new Response(JSON.stringify(window.BOOKINGS), { status: 200 }) : new Response("{}", { status: 404 });
  if (p === "/api/dashboard/calendar/connect") return new Response(JSON.stringify({ error: "Google sign-in isn't set up on the server." }), { status: 503 });
  return new Response(JSON.stringify({ ok: true }), { status: 200 });
}
${shared[1]}
${js}
</script>`;

(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const ctx = await browser.newContext({ viewport: { width: 390, height: 900 } });
  await ctx.route("**/*", r => r.request().url().startsWith("data:") ? r.continue() : r.abort());
  let page; const errs = [];
  const open = async (s, b) => { if (page) await page.close(); page = await ctx.newPage(); page.on("pageerror", e => errs.push(e.message)); await page.setContent(page0(s));
    await page.evaluate(b => { window.BOOKINGS = b; }, b || null); await page.evaluate(() => loadV2()); await page.waitForTimeout(150); };
  const CONNECTED = JSON.parse(JSON.stringify(LITE)); CONNECTED.features.calendar_google = F("live", { connected: true });
  const B = { shown: true, today: "2026-11-29", upcoming: [{ start: "2026-11-30T18:30", name: "Al", what: "Dinner for 6" }, { start: "2026-12-02T19:00", name: "Lulu", what: null }],
    past: [{ start: "2026-11-20T12:00", name: "Joe", what: "Lunch" }] };

  console.log("Booked by your receptionist");
  await open(CONNECTED, null);
  eq(await page.$$eval("#v2Bookings .bk-row", x => x.length), 0, "the API doesn't offer it (404: flag off): nothing drawn");
  await open(LITE, B);
  ok(!(await page.$("#v2Bookings")), "calendar not connected: no list");
  await open(CONNECTED, B);
  const txt = await page.textContent("#v2Bookings");
  ok(/Booked by your receptionist/.test(txt) && /Mon, Nov 30, 6:30 PM · Al · Dinner for 6/.test(txt) && /Wed, Dec 2, 7 PM · Lulu/.test(txt), "upcoming: when, who, what for");
  ok(/Last 30 days \(1\)/.test(txt) && /Fri, Nov 20, 12 PM · Joe · Lunch/.test(txt), "the last 30 days, folded");
  ok(!/\+1416/.test(txt), "no phone numbers on the card");
  await open(CONNECTED, { shown: true, today: "2026-11-29", upcoming: [], past: [] });
  ok(/Nothing coming up\./.test(await page.textContent("#v2Bookings")), "none: \"Nothing coming up.\"");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "phone width: no sideways scroll");
  eq(errs, [], "no page errors");
  await browser.close();
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
