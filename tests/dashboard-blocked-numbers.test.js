/* The Blocked numbers card in Settings (TorontoLeads #313).
 *   node tests/dashboard-blocked-numbers.test.js
 *
 * A caller on this list is rejected by Twilio before the assistant answers:
 * no greeting, no message, no minutes. The list on somebody's own phone is
 * invisible to us, which is the only reason this screen has to exist.
 *
 * The API decides who may have one: 404 while BLOCK_LIST is off, 403 for a
 * legacy or Enterprise line. Both mean no card at all -- a switch for
 * something a customer cannot have is worse than nothing. Everything below is
 * the real contract from blocked-numbers.js: { numbers, max }, a 400 that
 * names what it refused, and a warning that means saved-but-not-live-yet.
 */
const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };

const root = path.join(__dirname, "..");
const SUPA = `window.supabase={createClient(){return{auth:{
  getSession:async()=>({data:{session:{access_token:"t",user:{email:"o@x.test"}}}}),
  onAuthStateChange(){return{data:{subscription:{unsubscribe(){}}}}},signOut:async()=>{}}}}};`;
/* The dashboard fixture, the same shape as tests/dashboard-layout-v2.test.js
   uses: the page renders everything else before it reaches this card, and a
   thin fixture throws on the way there -- which is how the card first looked
   broken when it was not. */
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

(async () => {
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split("?")[0]);
    if (p.endsWith("/")) p += "index.html";
    const f = path.join(root, p);
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": /\.js$/.test(f) ? "text/javascript" : /\.css$/.test(f) ? "text/css" : "text/html" });
    res.end(fs.readFileSync(f));
  });
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  const BASE = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch();
  const errs = [];

  /* `blocked` is what GET answers with; `put` is handed each PUT body so a
     case can answer the way the real server would. */
  async function open({ blocked = { numbers: [], max: 50 }, status = 200, put = null } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 1000 }, serviceWorkers: "block" });
    ctx.puts = [];
    await ctx.route("**/*", r => {
      const u = new URL(r.request().url());
      if (u.origin === BASE) return r.continue();
      if (u.hostname === "cdn.jsdelivr.net" && u.pathname.includes("supabase"))
        return r.fulfill({ contentType: "text/javascript", body: SUPA });
      if (u.hostname !== "api.voicecaptures.com") return r.abort();
      const J = (x, s = 200) => r.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(x) });
      const P = u.pathname;
      if (P === "/api/dashboard/config") return J({ supabaseUrl: "https://x.supabase.co", supabaseKey: "k" });
      /* Always the v2 layout: a block list is a new-plan feature, and a legacy
         line is answered with a 403 above. */
      if (P === "/api/dashboard") return J(DASH({ layout: "v2" }));
      if (P === "/api/dashboard/callbacks") return J({ open: [], done: [] });
      if (P === "/api/dashboard/v2/blocked-numbers") {
        if (r.request().method() === "PUT") {
          const body = JSON.parse(r.request().postData() || "{}");
          ctx.puts.push(body);
          const answer = put ? put(body) : { body: { numbers: body.numbers, max: 50 } };
          return J(answer.body, answer.status || 200);
        }
        return J(blocked, status);
      }
      return J({ error: "not here" }, 404);
    });
    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push(e.message));
    /* Resource failures are this harness's own doing -- the endpoints the rest
       of the page wants are not faked here -- so only real script errors count. */
    p.on("console", m => {
      if (m.type() === "error" && !/Failed to load resource/.test(m.text()))
        errs.push("console: " + m.text());
    });
    await p.goto(BASE + "/dashboard/");
    await p.waitForFunction(() => !document.getElementById("app").hidden);
    await p.click('#dv2Nav a[data-tab="settings"]').catch(() => {});
    await p.waitForTimeout(400);
    return p;
  }
  const shown = p => p.evaluate(() => {
    const c = document.getElementById("bnCard");
    return c ? !c.hidden : "no card in the page at all";
  });

  console.log("Who gets the card");
  const off = await open({ status: 404, blocked: { error: "Not found" } });
  eq(await shown(off), false, "BLOCK_LIST off (404): no card");
  await off.context().close();

  const legacy = await open({ status: 403, blocked: { error: "The block list is for the new plans.", legacy: true } });
  eq(await shown(legacy), false, "a legacy or Enterprise line (403): no card");
  await legacy.context().close();

  console.log("The card");
  const p = await open({ blocked: { numbers: ["+16475550123"], max: 50 } });
  eq(await shown(p), true, "a new-plan line with the flag on: the card is there");
  eq(await p.textContent("#bnCard .panel-sub"),
     "Callers on this list are hung up on before your assistant answers. Your phone\u2019s own block list doesn\u2019t carry over, so add them here.",
     "the copy says the one thing a customer would otherwise get wrong");
  eq(await p.$$eval(".bn-row .bn-num", n => n.map(x => x.textContent)), ["(647) 555-0123"],
     "a stored number reads the way somebody would say it");
  eq(await p.isHidden("#bnSave"), true, "nothing to save before anything is changed");
  eq(await p.textContent("#bnCount"), "1 of 50", "the limit comes from the API, not from here");

  console.log("Adding and removing");
  await p.fill("#bnNew", "416 555 0188");
  await p.click("#bnAdd");
  eq(await p.$$eval(".bn-row .bn-num", n => n.map(x => x.textContent)),
     ["(647) 555-0123", "(416) 555-0188"], "a number typed any way at all is added");
  eq(await p.isHidden("#bnSave"), false, "...and now there is something to save");
  eq(await p.inputValue("#bnNew"), "", "the box is cleared, ready for the next one");

  await p.fill("#bnNew", "(416) 555-0188");
  await p.click("#bnAdd");
  eq(await p.$$eval(".bn-row", n => n.length), 2, "the same number typed differently is not added twice");
  ok(/already on the list/.test(await p.textContent("#bnMsg")), "...and it says so");

  await p.click("[data-bn-rm='0']");
  eq(await p.$$eval(".bn-row .bn-num", n => n.map(x => x.textContent)), ["(416) 555-0188"], "remove takes one off");

  /* Each save below waits for the message the save produces, not for a
     fixed 250ms. The sleep was enough on a quiet machine and not on a busy
     CI runner, which is where it failed. */
  const saved = async (page) => {
    await page.click("#bnSave");
    await page.waitForFunction(() => {
      const m = document.getElementById("bnMsg");
      return m && !m.hidden && m.textContent.trim() !== "" &&
             !/Saving/i.test(m.textContent);
    }, { timeout: 45000 });   // a wait on a condition, not a sleep: generous is free
  };

  console.log("Saving");
  await saved(p);
  eq(p.context().puts, [{ numbers: ["+14165550188"] }],
     "Save sends the list, once, in E.164");
  eq(await p.textContent("#bnMsg"), "Saved.", "and says so");
  eq(await p.isHidden("#bnSave"), true, "the Save button goes once there is nothing left to save");
  await p.context().close();

  console.log("When the server says no");
  const bad = await open({
    put: () => ({ status: 400, body: { error: "Not a phone number: banana", bad: ["banana"] } }) });
  await bad.fill("#bnNew", "banana");
  await bad.click("#bnAdd");
  await saved(bad);
  /* The server names what it would not take; repeating that verbatim is more
     use than a message of our own. */
  eq(await bad.textContent("#bnMsg"), "Not a phone number: banana",
     "a 400 is shown in the server's own words");
  eq(await bad.isHidden("#bnSave"), false, "...and the list is still there to fix");
  await bad.context().close();

  const warn = await open({
    put: b => ({ body: { numbers: b.numbers, max: 50,
      warning: "Saved, but the line couldn't be updated yet. We'll retry; tell us if blocked callers still get through." } }) });
  await warn.fill("#bnNew", "6475550111");
  await warn.click("#bnAdd");
  await saved(warn);
  /* Saved, but nobody is being blocked yet. A customer has to hear that from
     us rather than from the caller who got through. */
  ok(/couldn't be updated yet/.test(await warn.textContent("#bnMsg")),
     "a warning from the save is shown, not swallowed");
  eq(await warn.$eval("#bnMsg", n => n.className), "bn-msg warn", "...as a warning, not as success");
  await warn.context().close();

  console.log("In the settings tab, in the site look");
  const look = await open({ blocked: { numbers: ["+16475550123"], max: 50 } });
  eq(await look.evaluate(() => {
    const c = document.getElementById("bnCard");
    return { cls: document.documentElement.className,
             tab: c.parentElement && c.parentElement.id,
             radius: getComputedStyle(c).borderRadius,
             shadow: getComputedStyle(c).boxShadow !== "none",
             font: /Manrope/.test(getComputedStyle(c).fontFamily) };
  }), { cls: "dv2 sl", tab: "dv2-settings", radius: "24px", shadow: true, font: true },
     "it sits in Settings, with the site look's corners, shadow and type");
  await look.context().close();

  eq(errs, [], "no page errors anywhere in that");
  await browser.close(); srv.close();
  console.log(`\n${pass} checks passed`);
})();
