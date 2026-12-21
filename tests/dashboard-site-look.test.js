/* The dashboard in the website's look: Billing (DASHBOARD_SITE_LOOK, default off).
 *   node tests/dashboard-site-look.test.js
 *
 * The build flag puts one <script> tag ahead of layout-v2.js and takes it out
 * again. With it on, a customer on modules gets the /pricing look on Billing:
 * the Add rows grouped as /pricing groups them, every row and button still
 * there and still working, one "Manage my plan", the same words. A legacy
 * client's Billing tab is pixel for pixel what it is with the flag off.
 */
const fs = require("fs"), path = require("path"), http = require("http"), cp = require("child_process"), assert = require("assert");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };
const ROOT = path.join(__dirname, "..");
const PAGE = path.join(ROOT, "dashboard", "index.html");
const original = fs.readFileSync(PAGE);
const TAG = '<script src="/dashboard/site-look.js"></script>\n';
/* The URL carries the file's hash (stamp.py), so a browser never keeps an old copy beside a new page. */
const sha8 = require("crypto").createHash("sha256").update(fs.readFileSync(path.join(ROOT, "dashboard", "site-look.js"))).digest("hex").slice(0, 8);
const STAMPED = `<script src="/dashboard/site-look.js?v=${sha8}"></script>\n`;
function build(env) {
  const r = cp.spawnSync("python3", ["build.py"], { cwd: ROOT, env: { ...process.env, ...env }, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stdout + r.stderr);
  return fs.readFileSync(PAGE, "utf8");
}

console.log("The build flag");
ok(original.toString().includes(STAMPED), "the committed page loads site-look.js (on since 20 Dec 2026), stamped with its current hash");
const on = build({ DASHBOARD_SITE_LOOK: "1" });
ok(on.includes(STAMPED + '<script src="/dashboard/layout-v2.js"></script>\n</body>'), "on: one stamped tag, right before layout-v2.js, which stays last");
eq(on.split("site-look.js").length - 1, 1, "on: only once");
const offHtml = build({ DASHBOARD_SITE_LOOK: "0" });
ok(!offHtml.includes("site-look.js"), "=0: the tag comes out, the way down works");
eq(Buffer.from(build({})), original, "unset: on by default, the committed page");
fs.writeFileSync(PAGE, original);
fs.writeFileSync(PAGE, original);

console.log("Same groups as /pricing");
const js = fs.readFileSync(path.join(ROOT, "dashboard", "site-look.js"), "utf8");
const GROUPS = eval(/var GROUPS = (\[[\s\S]*?\]);/.exec(js)[1]);
const pres = JSON.parse(fs.readFileSync(path.join(ROOT, "pricing", "modules-presentation.json"), "utf8"));
eq(GROUPS.map(g => [g.key, g.name, g.members.filter(k => k !== "owner_email_bcc")]), pres.groups.map(g => [g.key, g.name, g.members]),
   "group keys, names, order and members match modules-presentation.json");
ok(!/\bapi\(|fetch\(|XMLHttpRequest/.test(js), "site-look.js makes no requests");

/* ------------------------------------------------------------- fixtures --- */
const DAYS = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"];
const call = (i, o) => ({ id: `c${i}`, created_at: new Date(Date.UTC(2026, 10, 25, 14 + i)).toISOString(), vapi_call_id: `v${i}`, caller_name: "Dana", phone: "+14165550100", caller_id: "+14165550100",
  issue_description: "Leaking tap", urgency: "message", job_status: "booked", call_duration_seconds: 90 + i, outcome: "booked", auto_outcome: "booked", has_recording: false, recording_url: null,
  summary: "Dana booked a visit.", silent: false, _silent: false, messages: [], ...o });
const DASH = (o = {}) => ({ businessName: "Bluewave Plumbing", bookingNoun: "Appointment", businessId: "b-1", receptionistNumber: "+14165550123", changeRequests: true, changeRequestForm: "business_selfserve",
  businesses: [{ id: "b-1", name: "Bluewave Plumbing" }], signedInAs: "o@bluewave.test", isAdmin: false,
  features: { recordings: true, usage: true, callbacks: true }, canSeeRecordings: true, canReview: false, days: 7,
  settings: { timezone: "America/Toronto", openHour: 9, closeHour: 18, openDays: [0, 1, 2, 3, 4], bookingLabel: "Appointments", hiddenSections: [], avgJobValue: null, customStatuses: [] },
  usage: { minutesUsed: 18, minutesAllowed: 60, percent: 30, periodStart: "2026-11-24", periodEnd: "2026-12-08", resetDate: "2026-12-09", trial: true, extraMinutes: 0, overMinutes: 0, overageCharge: 0, overageWaived: false, rates: { overage: 1.5, topup50: 65, topup100: 120 }, hardCap: false, whilePaused: "message" },
  retention: { days: 14, nextCleanup: "2026-11-26T09:00:00Z" }, service: { active: true, mode: "auto", reason: null, since: null, salesEmail: "sales@voicecaptures.com", links: [], whilePaused: "message" },
  topCallers: { byCalls: [], byTime: [] },
  totals: { totalCalls: 6, silent: 0, abandoned: 1, booked: 4, emergencies: 0, conversionRate: 80, avgDurationSeconds: 95, estRevenue: null, afterHours: 2, bookedAfterHours: 1, uniqueCallers: 3, repeatCallers: 1 },
  previous: { totalCalls: 2, booked: 1, afterHours: 0, conversionRate: 50 },
  daily: DAYS.map((label, i) => ({ label, calls: i % 3, booked: i % 2 })),
  byHour: Array.from({ length: 24 }, (_, hour) => ({ hour, calls: hour % 5 === 0 ? 1 : 0, afterHours: hour < 9 || hour >= 18 })),
  byWeekday: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, i) => ({ label, calls: i, booked: 0, closed: i > 4 })),
  outcomes: { booked: 4, pending: 1, emergency: 0, abandoned: 1, other: 0, spam: 0, silent: 0 }, customOutcomes: {}, sentiment: null,
  calls: [call(0), call(1, { job_status: "pending", outcome: "pending", auto_outcome: "pending" })], ...o });
const F = (status, extra = {}) => ({ status, running: true, ...extra });
const SETTINGS = cal => ({ v2: true, plan: { key: "business_lite", label: "Business Lite", minutes: 100, package: { minutes: 50, price_cad: 75 }, emailRecipientsMax: 3 },
  features: { calendar_google: cal, caller_sms: F("none"), transfer: F("none"), email_recipients: F("live", { emails: [], max: 3, owner: "o@bluewave.test", extra: 2 }), coverage_mode: F("none"),
    textback: F("none"), reminders: F("none"), review_requests: F("none"), report: F("none"), sentiment: F("addon"), history_90: F("addon"), priority_support: F("none"), custom_routing: F("none"),
    answers_existing_number: F("live"), spam_screening: F("live"), messages_summary: F("live"), dashboard: F("live"), tailored_to_business: F("live") },
  consent: { version: "2026-11-17.1" } });

const PKG = { personal: { minutes: 20, price_cad: 20 }, business_lite: { minutes: 50, price_cad: 75 }, business_pro: { minutes: 100, price_cad: 110 } };
const plan = (key, label, month, year, minutes, cur, co = true) => ({ key, label, month, year, minutes, package: PKG[key] || null, checkoutEnabled: co, current: cur });
const BILL = { plan: { key: "business_lite", label: "Business Lite", billing: "month", minutes: 100, package: { minutes: 50, price_cad: 75, lookup_key: "x" }, checkoutEnabled: true },
  period: { kind: "billing", start: "2026-11-01", end: "2026-12-01", used: 40, allowance: 100, packages: [], shortCalls: 0 }, outOfMinutes: false,
  autoPackage: { available: false, running: false, enabled: false, max: 2 }, consent: { version: "2026-11-17.1" }, credit: 0, pendingPlan: null, trial: null };
const PLANS = { plans: [plan("personal", "Personal Line", 19, 190, 30, false), plan("business_lite", "Business Lite", 99, 990, 100, true), plan("business_pro", "Business Pro", 199, 1990, 250, false, false)],
  billing: "month", compare: { stay: { label: "Business Lite", cost: 99, coversMinutes: 100, packages: 0 }, next: { plan: "business_pro", label: "Business Pro", price: 199, minutes: 250 } },
  addons: { addon_calendar: { label: "Extra calendar or line", price_cad: 29, status: "available", active: false }, addon_history_90: { label: "90-day call history", price_cad: 19, status: "available", active: true },
    addon_history_365: { label: "1-year call history", price_cad: 49, status: "available", active: false }, addon_sentiment: { label: "Caller sentiment", price_cad: 9, status: "available", active: false } },
  addonsRunning: false, prompts: [], trial: null };
const SUPABASE_STUB = `window.supabase = { createClient: () => ({ auth: {
  getSession: async () => ({ data: { session: { access_token: "t", user: { email: "o@bluewave.test" } } } }),
  onAuthStateChange: () => {}, signOut: async () => {} } }) };`;


const cat = JSON.parse(fs.readFileSync(path.join(ROOT, "pricing", "modules-catalog.json"), "utf8"));
const HELD = ["live_transfer", "owner_email"];
const MODS = { shown: true, v2: true, country: "CA", currency: "CAD", base: { label: "VoiceCaptures line", price: { currency: "CAD", amount: 26 }, minutes: 30 },
  modules: cat.modules.map(m => ({ key: m.key, label: m.label, description: m.description, bonus_minutes: m.bonus_minutes, held: HELD.includes(m.key),
    can_add: m.available && !HELD.includes(m.key) && m.key !== "knowledge_base",
    ...(m.key === "knowledge_base" ? { why_not: "pending", status: "pending", status_label: "Pending approval (within 24 hours)" } : {}),
    ...(!m.available && m.key !== "knowledge_base" ? { why_not: "coming_soon" } : {}),
    price: { currency: "CAD", amount: m.price_month.CAD } })) };
const MOD = { currency: "CAD", symbol: "CA$", country: "CA", interval: "month", plus_tax: true,
  lines: [{ kind: "base", key: "line", label: "VoiceCaptures line", amount: 26, minutes: 30 }, { kind: "module", key: "live_transfer", label: "Live transfer", amount: 21 },
    { kind: "module", key: "owner_email", label: "Email to owner and team", amount: 14 }, { kind: "extra_emails", label: "Extra email recipients", quantity: 1, unit_amount: 7, amount: 7 }],
  total_month: 68, minutes_month: 30, trial: { end: "2026-12-27T00:00:00Z", days_left: 5, note: "Nothing is charged until your free trial ends." },
  manage: { label: "Manage my plan", portal: "/api/dashboard/billing-portal", modules_page: true } };
const PACKS = { packs: [{ minutes: 20, currency: "CAD", amount: 27, label: "20 minutes", price: "CA$27" }, { minutes: 50, currency: "CAD", amount: 62, label: "50 minutes", price: "CA$62" }],
  note: "Packages apply to the month you buy them in. Unused minutes do not carry over.", plusTax: true };
const SUPA = `window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{access_token:"t",user:{email:"o@bbq.test"}}}}),onAuthStateChange:()=>{},signOut:async()=>{}}})};`;
function answers(kind) {
  const modular = kind === "modular";
  const st = SETTINGS(F("live", { connected: true }));
  if (modular) { st.plan = { key: "personal", label: "VoiceCaptures line", minutes: 30, package: null, emailRecipientsMax: 4 }; st.modular = MOD; }
  return { dash: DASH({ layout: "v2", businessName: modular ? "The BBQ" : "Over The Vines" }), st,
    bill: modular ? { ...BILL, plan: { key: "personal", label: "VoiceCaptures line", billing: "month", minutes: 30, package: null, checkoutEnabled: true }, modular: MOD, minutePacks: PACKS } : BILL,
    plans: modular ? null : PLANS, mods: modular ? MODS : null };
}

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const f = path.join(ROOT, p.endsWith("/") ? p + "index.html" : p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  if (f === PAGE) { res.writeHead(200, { "Content-Type": "text/html" }); return res.end(global.PAGE_HTML); }
  const type = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png" }[path.extname(f)] || "application/octet-stream";
  res.writeHead(200, { "Content-Type": type }); fs.createReadStream(f).pipe(res);
}).listen(0);
const BASE = `http://127.0.0.1:${server.address().port}`;

(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const errs = [];
  async function open(kind, html, { width = 1366, theme = "light", portal = true, tab = "billing" } = {}) {
    global.PAGE_HTML = html;
    const A = answers(kind);
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: "block", reducedMotion: "reduce" });
    await ctx.addInitScript(t => { try { localStorage.setItem("vc_theme", t); } catch (e) {} }, theme);
    ctx.adds = [];
    await ctx.route("**/*", r => {
      const u = new URL(r.request().url());
      if (u.origin === BASE) return r.continue();
      if (u.hostname === "cdn.jsdelivr.net" && u.pathname.includes("supabase")) return r.fulfill({ contentType: "text/javascript", body: SUPA });
      if (u.hostname !== "api.voicecaptures.com") return r.abort();
      const J = (x, s = 200) => r.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(x) });
      const P = u.pathname;
      if (P === "/api/dashboard/config") return J({ supabaseUrl: "https://x.supabase.co", supabaseKey: "k" });
      if (P === "/api/dashboard") return J(A.dash);
      if (P === "/api/dashboard/v2/settings") return J(A.st);
      if (P === "/api/dashboard/callbacks") return J({ open: [], done: [] });
      if (P === "/api/dashboard/v2/billing") return J(A.bill);
      if (P === "/api/dashboard/billing-portal") return J({ available: portal });
      if (P === "/api/dashboard/v2/invoices") return J({ invoices: [{ id: "in_1", date: "2026-12-19", total_cad: 0, status: "paid", reason: "subscription_create", url: "https://invoice.stripe.test/i/1" }] });
      if (P === "/api/dashboard/v2/plans") return A.plans ? J(A.plans) : J({ error: "no" }, 404);
      if (P === "/api/dashboard/v2/modules") return A.mods ? J(A.mods) : J({ v2: false });
      if (P === "/api/dashboard/v2/modules/add") { ctx.adds.push(r.request().postData()); return J({ ok: true, message: "Added." }); }
      return J({ error: "not here" }, 404);
    });
    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push(e.message));
    await p.goto(BASE + "/dashboard/");
    await p.waitForFunction(() => !document.getElementById("app").hidden);
    await p.click(`#dv2Nav a[data-tab="${tab}"]`);
    await p.waitForTimeout(700);
    return p;
  }
  const texts = p => p.evaluate(() => {
    const b = document.getElementById("dv2-billing");
    return { rows: [...b.querySelectorAll(".v2-add-row")].map(r => r.getAttribute("data-row")).sort(),
      buttons: [...b.querySelectorAll(".v2-add-row button[data-add]")].map(x => x.getAttribute("data-add")).sort(),
      total: (b.querySelector("#v2Modular .v2-total") || {}).textContent,
      words: [...b.querySelectorAll(".v2-add-row, #v2Modular .v2-row")].map(e => e.textContent.replace(/\s+/g, " ").trim()).sort() };
  });

  console.log("A customer on modules");
  const offP = await open("modular", offHtml);
  const before = await texts(offP); await offP.context().close();
  const p = await open("modular", on);
  ok(await p.evaluate(() => document.documentElement.classList.contains("sl") && !!document.getElementById("slStyle")), "the look is on");
  eq(await p.$$eval("#v2Add .sl-group", g => g.map(x => [x.dataset.group, (x.querySelector(".sl-gh") || {}).textContent])),
     [["talk", "Talk to callers"], ["organize", "Organize"], ["keep", "Keep and analyse"]], "the Add rows sit in the /pricing groups, in order");
  const after = await texts(p);
  eq(after.rows, before.rows, "every row is still there, none added");
  eq(after.buttons, before.buttons, "and every Add button");
  eq(after.words, before.words, "the same words on every row and price line");
  eq(after.total, before.total, "the total reads the same");
  ok(await p.evaluate(() => [...document.querySelectorAll("#v2Add .sl-grid")].every(g => g.closest("#v2Add"))), "the rows stay inside the Add section");
  eq(await p.$eval('[data-row="knowledge_base"]', r => [!!r.querySelector("button"), r.querySelector(".v2-add-s").textContent]),
     [false, "Pending approval (within 24 hours)"], "the pending knowledge base keeps its label and no button");
  const visible = await p.$$eval("#dv2-billing button, #dv2-billing a", b => b.filter(x => x.offsetParent && /Manage my plan/.test(x.textContent)).length);
  eq(visible, 1, "one Manage my plan");
  ok(await p.isVisible("#dv2Manage"), "the one at the top");
  ok(await p.$eval(".sl-receipts", e => e.querySelector(".v2-h").textContent === "Billing" && getComputedStyle(e.querySelector("a")).borderRadius === "999px"),
     "receipts: the Billing list is styled, View is a pill link");
  eq(await p.$eval(".sl-receipts a", a => [a.textContent, a.getAttribute("href"), a.target]), ["View", "https://invoice.stripe.test/i/1", "_blank"],
     "and View is the same link, same words");
  const dup = await p.evaluate(() => { const r = document.querySelector("#v2Add > .v2-row.muted"); return [r.textContent.trim(), getComputedStyle(r).display,
    document.getElementById("v2Modular").textContent.includes(r.textContent.trim())]; });
  eq(dup, ["Nothing is charged until your free trial ends.", "none", true], "the repeated trial sentence under the cards is hidden; the summary panel still says it");
  await p.click('[data-row="calendar_booking"] button[data-add]');
  await p.waitForSelector("#vcAddH", { state: "visible" });
  eq(await p.textContent("#vcAddH"), "Add Calendar booking?", "Add still opens the same dialog");
  await p.click("#vcAddYes");
  await p.waitForFunction(() => /Added/.test(document.getElementById("vcAddMsg").textContent));
  eq(p.context().adds, [JSON.stringify({ module: "calendar_booking" })], "and sends the same request");
  await p.context().close();
  const adm = await open("modular", on, { portal: false });
  eq(await adm.$$eval("#dv2-billing button, #dv2-billing a", b => b.filter(x => x.offsetParent && /Manage my plan/.test(x.textContent)).map(x => x.id)), ["v2Portal"],
     "no top bar (admin view): the one Manage my plan is the one under Your plan");
  eq(await adm.$eval("#v2Portal", b => getComputedStyle(b).borderRadius), "999px", "and it is the site's pill");
  await adm.context().close();
  const ph = await open("modular", on, { width: 390, theme: "dark" });
  ok(await ph.$$eval("#v2Add .sl-grid", g => g.every(x => getComputedStyle(x).gridTemplateColumns.split(" ").length === 1)), "phone: one card per row");
  await ph.context().close();

  /* ------------------------------------------------------------ Overview --
   * Unlike Billing, this tab is the same page for everybody, so the look is
   * not scoped by plan. What has to hold is that it is only a look: the same
   * cards in the same order, the same words, the same numbers.
   */
  console.log("Overview");
  {
    const read = q => q.evaluate(() => {
      const o = document.getElementById("dv2-overview");
      return {
        cards: [...o.querySelectorAll(":scope > .card, :scope > .row2 > .card, :scope > .grid > .card")]
          .map(c => c.getAttribute("data-section") || c.id || c.className),
        titles: [...o.querySelectorAll(".panel-title")].map(t => t.textContent.trim()),
        kpis: [...o.querySelectorAll(".kpi")].map(k => k.textContent.replace(/\s+/g, " ").trim()),
        words: o.textContent.replace(/\s+/g, " ").trim(),
      };
    });
    const offO = await open("modular", offHtml, { tab: "overview" });
    const was = await read(offO); await offO.context().close();

    const q = await open("modular", on, { tab: "overview" });
    const now = await read(q);
    eq(now.cards, was.cards, "the same cards, in the same order");
    eq(now.titles, was.titles, "under the same headings");
    eq(now.kpis, was.kpis, "the same figures, with the same notes");
    eq(now.words, was.words, "and not one word of the tab is different");
    ok(was.kpis.length > 0 && was.titles.includes("Calls per day"),
       "(the fixture really does draw the tab)");

    /* Visual: the site's geometry on the cards, and the assistant's number
       in the site's blue, the way /pricing opens with its line card. */
    const geom = await q.evaluate(() => {
      const c = document.querySelector("#dv2-overview .card");
      const a = document.querySelector("#dv2-overview .dv2-assist");
      const h = document.querySelector("#dv2-overview .tc-h");
      return { radius: getComputedStyle(c).borderRadius,
               shadow: getComputedStyle(c).boxShadow !== "none",
               assist: getComputedStyle(a).backgroundColor,
               pill: h ? getComputedStyle(h).borderRadius : null,
               font: getComputedStyle(c).fontFamily };
    });
    eq(geom.radius, "24px", "the site's 24px corners");
    ok(geom.shadow, "and its soft shadow");
    ok(/Manrope/.test(geom.font), "set in Manrope, as the site is");
    eq(geom.assist, "rgb(232, 238, 251)", "the assistant's number sits in the site's pale blue");
    eq(geom.pill, "999px", "and Top callers' column heads are the site's pills");
    await q.context().close();

    /* The flag off is the way back, on this tab too. */
    const back = await open("modular", offHtml, { tab: "overview" });
    eq(await back.evaluate(() => document.documentElement.classList.contains("sl")), false,
       "flag off: no site look, the tab as it was");
    await back.context().close();

    const phone = await open("modular", on, { tab: "overview", width: 390, theme: "dark" });
    eq(await phone.$eval("#dv2-overview .card", c => getComputedStyle(c).borderRadius), "18px",
       "phone: the corners come in, as on the site");
    await phone.context().close();
  }

  /* ---------------------------------------------------------- Calls ---
   * The tab people come back to, so it changes least. Same rows, same
   * order, same words, and the status pills keep the colours that say what
   * happened on the call.
   */
  console.log("Calls");
  {
    const read = q => q.evaluate(() => {
      const c = document.getElementById("dv2-calls");
      return {
        titles: [...c.querySelectorAll(".panel-title")].map(t => t.textContent.trim()),
        rows: [...c.querySelectorAll("#log tr")].map(r => r.textContent.replace(/\s+/g, " ").trim()),
        pills: [...c.querySelectorAll(".pill")].map(x => [x.textContent.trim(),
          getComputedStyle(x).backgroundColor, getComputedStyle(x).color]),
        words: c.textContent.replace(/\s+/g, " ").trim(),
      };
    });
    const offC = await open("modular", offHtml, { tab: "calls" });
    const was = await read(offC); await offC.context().close();

    const q = await open("modular", on, { tab: "calls" });
    const now = await read(q);
    eq(now.titles, was.titles, "the same cards, under the same headings");
    eq(now.rows, was.rows, "the same calls, in the same order");
    eq(now.words, was.words, "and not one word of the tab is different");
    ok(was.rows.length > 0, "(the fixture really does draw a log)");

    /* The colours in that column are the only thing on the tab that says
       what happened to a call. They are not ours to restyle. */
    eq(now.pills.map(p => [p[1], p[2]]), was.pills.map(p => [p[1], p[2]]),
       "booked green and waiting amber are exactly as they were");

    const geom = await q.evaluate(() => {
      const c = document.querySelector("#dv2-calls .card");
      const pill = document.querySelector("#dv2-calls .pill");
      return { radius: getComputedStyle(c).borderRadius,
               shadow: getComputedStyle(c).boxShadow !== "none",
               font: getComputedStyle(c).fontFamily,
               pill: pill ? getComputedStyle(pill).borderRadius : null,
               nums: getComputedStyle(document.querySelector("#dv2-calls td"))
                 .fontVariantNumeric };
    });
    eq(geom.radius, "24px", "the site's 24px corners");
    ok(geom.shadow, "and its soft shadow");
    ok(/Manrope/.test(geom.font), "set in Manrope");
    eq(geom.pill, "999px", "the status pills take the site's shape");
    ok(/tabular-nums/.test(geom.nums), "and times and lengths line up");
    await q.context().close();

    const back = await open("modular", offHtml, { tab: "calls" });
    eq(await back.evaluate(() => document.documentElement.classList.contains("sl")), false,
       "flag off: the tab as it was");
    await back.context().close();
  }

  console.log("Legacy clients: unchanged");
  /* Two screenshots of two separate page loads, compared byte for byte, so
     anything that finishes in its own time can differ between them and fail a
     test about CSS. A web font that had arrived for one shot and not the other
     is the likeliest of those, and it is why this block went red twice tonight
     on branches that touch no dashboard file. Wait for the fonts, and let
     Playwright freeze transitions, before either shot. */
  const shoot = async p => {
    await p.evaluate(() => document.fonts && document.fonts.ready);
    await p.waitForTimeout(50);
    return p.screenshot({ fullPage: true, animations: "disabled", caret: "hide" });
  };
  for (const [w, t] of [[1366, "light"], [1366, "dark"], [390, "light"]]) {
    const a = await open("legacy", offHtml, { width: w, theme: t });
    const shotA = await shoot(a); await a.context().close();
    const b = await open("legacy", on, { width: w, theme: t });
    ok(!(await b.$("#v2Modular")), "legacy Billing has no modular card");
    const shotB = await shoot(b); await b.context().close();
    if (!shotA.equals(shotB)) {
      // Next time this fails, the two shots are on disk to be compared.
      const dir = require("os").tmpdir();
      fs.writeFileSync(path.join(dir, `sl-${w}-${t}-off.png`), shotA);
      fs.writeFileSync(path.join(dir, `sl-${w}-${t}-on.png`), shotB);
      console.log(`  (shots written to ${dir}/sl-${w}-${t}-{off,on}.png)`);
    }
    ok(shotA.equals(shotB), `legacy Billing ${w}px ${t}: pixel for pixel the same with the flag on`);
  }

  eq(errs, [], "no page errors");
  await browser.close(); server.close();
  console.log(`\n${pass} checks passed`);
})().catch(e => { fs.writeFileSync(PAGE, original); console.error(e); process.exit(1); });
