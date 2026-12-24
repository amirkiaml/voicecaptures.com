/* The "Your account" card in Settings (TorontoLeads #317).
 *   node tests/dashboard-account-details.test.js
 *
 * The owner's sign-in email and phone, and changing either. Both changes are
 * two-step on purpose: an email change is confirmed from the NEW inbox, a
 * phone change by a code texted to the NEW number, so a typo cannot lock
 * somebody out of their own line.
 *
 * Everything below is the real contract from account-details.js: a 404 while
 * ACCOUNT_DETAILS is off, a 422 legacy_refused for a hand-built line,
 * can_change false for a teammate, phone_change "email_us" for a US line
 * that cannot be texted, and the tries_left / no_pending / 429 answers the
 * code box has to tell apart.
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

  /* `account` is what GET answers with; `post` is handed each POST path and
     body so a case can answer the way the real server would. */
  async function open({ account = null, status = 200, post = null,
                        dash = {} } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 1000 }, serviceWorkers: "block" });
    ctx.posts = [];
    await ctx.route("**/*", r => {
      const u = new URL(r.request().url());
      if (u.origin === BASE) return r.continue();
      if (u.hostname === "cdn.jsdelivr.net" && u.pathname.includes("supabase"))
        return r.fulfill({ contentType: "text/javascript", body: SUPA });
      if (u.hostname !== "api.voicecaptures.com") return r.abort();
      const J = (x, s = 200) => r.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(x) });
      const P = u.pathname;
      if (P === "/api/dashboard/config") return J({ supabaseUrl: "https://x.supabase.co", supabaseKey: "k" });
      if (P === "/api/dashboard") return J(DASH({ layout: "v2", ...dash }));
      if (P === "/api/dashboard/callbacks") return J({ open: [], done: [] });
      if (P === "/api/dashboard/v2/account") return J(account || { error: "Not found" }, status);
      if (P.startsWith("/api/dashboard/v2/account/")) {
        const body = JSON.parse(r.request().postData() || "{}");
        ctx.posts.push({ path: P, body });
        const a = post ? post(P, body) : { body: { ok: true, message: "Done." } };
        return J(a.body, a.status || 200);
      }
      return J({ error: "not here" }, 404);
    });
    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push(e.message));
    p.on("console", m => {
      if (m.type() === "error" && !/Failed to load resource/.test(m.text()))
        errs.push("console: " + m.text());
    });
    p.ctx = ctx;
    await p.goto(BASE + "/dashboard/");
    await p.waitForFunction(() => !document.getElementById("app").hidden);
    await p.click('#dv2Nav a[data-tab="settings"]').catch(() => {});
    await p.waitForTimeout(400);
    return p;
  }
  const shown = p => p.evaluate(() => {
    const c = document.getElementById("acCard");
    return c ? !c.hidden : "no card in the page at all";
  });
  const text = p => p.evaluate(() =>
    (document.getElementById("acCard") || {}).textContent || "");

  const FULL = { email: "owner@bluewave.test", phone: "+14165550123",
                 can_change: true, phone_change: "sms",
                 pending: { email: null, phone: null } };

  console.log("Who gets the card, and in what state");
  {
    /* ACCOUNT_DETAILS off. The details are still worth seeing, and the main
       dashboard payload already carries them, so the card stays with nothing
       to press rather than vanishing. */
    const off = await open({ status: 404,
      dash: { account: { ownerEmail: "owner@bluewave.test", ownerPhone: "+14165550123" } } });
    eq(await shown(off), true, "flag off: the card is still there, read only");
    const t = await text(off);
    ok(/owner@bluewave\.test/.test(t), "...showing the sign-in email");
    ok(/\(416\) 555-0123/.test(t), "...and the phone, formatted as they write it");
    eq(await off.$$eval("#acCard button", b => b.length), 0,
       "...with nothing to press");
    await off.close();

    /* Nothing to show and nothing to do: no card. */
    const bare = await open({ status: 404 });
    eq(await shown(bare), false, "flag off and no details: no card at all");
    await bare.close();

    /* A hand-built line. Changing these is ours to do, not theirs. */
    const legacy = await open({ status: 422,
      account: { error: "This line is managed by our team.", code: "legacy_refused" } });
    eq(await shown(legacy), true, "a legacy line still gets a card");
    ok(/managed by our team/.test(await text(legacy)), "...saying who to ask");
    ok(/hello@voicecaptures\.com/.test(await text(legacy)), "...with the address");
    eq(await legacy.$$eval("#acCard button", b => b.length), 0,
       "...and nothing to press");
    await legacy.close();

    /* A teammate reads; only the owner writes. */
    const mate = await open({ account: { ...FULL, can_change: false } });
    eq(await shown(mate), true, "a teammate sees the card");
    ok(/owner@bluewave\.test/.test(await text(mate)), "...and the details");
    eq(await mate.$$eval("#acCard button", b => b.length), 0,
       "...but has no Change button");
    await mate.close();
  }

  console.log("The owner's view");
  {
    const p = await open({ account: FULL });
    eq(await shown(p), true, "the owner gets the card");
    ok(await p.$("#acEmailBtn"), "with a Change for the email");
    ok(await p.$("#acPhoneBtn"), "and one for the phone");
    ok(/\(416\) 555-0123/.test(await text(p)),
       "the phone reads as a phone, not as +14165550123");
    await p.close();

    /* A US line cannot be texted a code, so there is nothing to press and a
       sentence saying what to do instead. */
    const us = await open({ account: { ...FULL, phone_change: "email_us" } });
    ok(!(await us.$("#acPhoneBtn")), "a US line has no phone Change button");
    ok(/email us at hello@voicecaptures\.com/.test(await text(us)),
       "...and is told to email us");
    ok(await us.$("#acEmailBtn"), "...while the email can still be changed");
    await us.close();
  }

  console.log("Changing the email");
  {
    const p = await open({ account: FULL, post: (path, body) =>
      ({ body: { ok: true, pending: body.email,
                 message: `We sent a link to ${body.email}. Your sign-in email changes when you press it.` } }) });
    await p.click("#acEmailBtn");
    await p.fill("#acEmailIn", "new@bluewave.test");
    await p.click("#acEmailGo");
    await p.waitForTimeout(300);
    eq(p.ctx.posts.map(x => x.path), ["/api/dashboard/v2/account/email"],
       "it posts to the email route");
    eq(p.ctx.posts[0].body, { email: "new@bluewave.test" }, "...with the address");
    ok(/We sent a link to new@bluewave\.test/.test(await p.textContent("#acMsg")),
       "and the server's own sentence is what they read");
    ok(!(await p.$("#acEmailIn")), "the input closes behind it");
    await p.close();

    /* The server's refusals are shown as given: it knows why. */
    for (const [st, msg] of [[400, "Enter a valid email address."],
                             [429, "Too many changes today. Try tomorrow."],
                             [503, "Unavailable"]]) {
      const q = await open({ account: FULL,
        post: () => ({ status: st, body: { error: msg } }) });
      await q.click("#acEmailBtn");
      await q.fill("#acEmailIn", "x@y.test");
      await q.click("#acEmailGo");
      await q.waitForTimeout(250);
      eq(await q.textContent("#acMsg"), msg, `a ${st} is shown as the server put it`);
      ok(await q.$("#acEmailIn"), `...and the input stays open after a ${st}`);
      await q.close();
    }

    /* A change already in flight. */
    const pend = await open({ account: { ...FULL,
      pending: { email: "new@bluewave.test", phone: null } } });
    ok(/Waiting for you to confirm new@bluewave\.test/.test(await text(pend)),
       "a pending email says what it is waiting for");
    ok(/Check that inbox/.test(await text(pend)), "...and where to look");
    ok(!(await pend.$("#acEmailBtn")),
       "...and offers no second change while it is outstanding");
    await pend.close();
  }

  console.log("Changing the phone");
  {
    const p = await open({ account: FULL, post: (path, body) => path.endsWith("/phone")
      ? { body: { ok: true, pending: "***0199",
                  message: "We texted a 6-digit code to (647) 555-0199. Enter it to switch." } }
      : { body: { ok: true, phone: "+16475550199", forwarding_reminder: false,
                  message: "Done. Your phone is now (647) 555-0199." } } });
    await p.click("#acPhoneBtn");
    await p.fill("#acPhoneIn", "647 555 0199");
    await p.click("#acPhoneGo");
    await p.waitForTimeout(300);
    eq(p.ctx.posts[0].body, { phone: "647 555 0199" },
       "the number goes as typed: the server normalises it");
    ok(/We texted a 6-digit code/.test(await p.textContent("#acMsg")),
       "and they are told a code is coming");
    ok(await p.$("#acCode"), "a code box appears");
    eq(await p.$eval("#acCode", e => e.autocomplete), "one-time-code",
       "...and offering the code from their own phone");

    /* Only digits reach the server. */
    await p.fill("#acCode", "12ab34cd56");
    eq(await p.$eval("#acCode", e => e.value), "123456",
       "letters are dropped as they type, without eating a digit's place");
    await p.fill("#acCode", "1234567890");
    eq(await p.$eval("#acCode", e => e.value), "123456", "and it stops at six");
    await p.fill("#acCode", "123456");
    await p.click("#acCodeGo");
    await p.waitForTimeout(300);
    eq(p.ctx.posts[1], { path: "/api/dashboard/v2/account/phone/verify", body: { code: "123456" } },
       "the code is sent on its own");
    ok(/Done\. Your phone is now/.test(await p.textContent("#acMsg")),
       "and the server's confirmation is shown");
    await p.close();
  }

  console.log("The code box's three refusals");
  {
    /* A wrong code says how many tries are left, because a count that only
       the server knows is the whole reason it sends one. */
    const wrong = await open({ account: FULL, post: (path) => path.endsWith("/verify")
      ? { status: 400, body: { error: "That code isn't right.", tries_left: 3 } }
      : { body: { ok: true, message: "We texted a code." } } });
    await wrong.click("#acPhoneBtn");
    await wrong.fill("#acPhoneIn", "6475550199");
    await wrong.click("#acPhoneGo"); await wrong.waitForTimeout(250);
    await wrong.fill("#acCode", "000000");
    await wrong.click("#acCodeGo"); await wrong.waitForTimeout(250);
    eq(await wrong.textContent("#acMsg"), "That code isn't right (3 tries left).",
       "a wrong code counts down");
    ok(await wrong.$("#acCode"), "...and leaves the box open to try again");
    await wrong.close();

    /* One try reads as a try, not as 1 tries. */
    const one = await open({ account: FULL, post: (path) => path.endsWith("/verify")
      ? { status: 400, body: { error: "That code isn't right.", tries_left: 1 } }
      : { body: { ok: true, message: "We texted a code." } } });
    await one.click("#acPhoneBtn");
    await one.fill("#acPhoneIn", "6475550199");
    await one.click("#acPhoneGo"); await one.waitForTimeout(250);
    await one.fill("#acCode", "000000");
    await one.click("#acCodeGo"); await one.waitForTimeout(250);
    eq(await one.textContent("#acMsg"), "That code isn't right (1 try left).",
       "the last try is singular");
    await one.close();

    const many = await open({ account: FULL, post: (path) => path.endsWith("/verify")
      ? { status: 429, body: { error: "Too many attempts." } }
      : { body: { ok: true, message: "We texted a code." } } });
    await many.click("#acPhoneBtn");
    await many.fill("#acPhoneIn", "6475550199");
    await many.click("#acPhoneGo"); await many.waitForTimeout(250);
    await many.fill("#acCode", "000000");
    await many.click("#acCodeGo"); await many.waitForTimeout(250);
    eq(await many.textContent("#acMsg"), "Too many tries. Ask for a new code.",
       "a 429 says to ask for a new one");
    await many.close();

    /* The code expired while they were typing: there is nothing left to
       verify, so the box is no use and they go back to the number. */
    const gone = await open({ account: FULL, post: (path) => path.endsWith("/verify")
      ? { status: 400, body: { error: "That code has expired. Ask for a new one.", code: "no_pending" } }
      : { body: { ok: true, message: "We texted a code." } } });
    await gone.click("#acPhoneBtn");
    await gone.fill("#acPhoneIn", "6475550199");
    await gone.click("#acPhoneGo"); await gone.waitForTimeout(250);
    await gone.fill("#acCode", "000000");
    await gone.click("#acCodeGo"); await gone.waitForTimeout(250);
    ok(/expired/.test(await gone.textContent("#acMsg")), "an expired code says so");
    ok(await gone.$("#acPhoneIn"), "...and puts them back at the number");
    ok(!(await gone.$("#acCode")), "...with no code box left to type into");
    await gone.close();
  }

  console.log("The forwarding reminder");
  {
    /* The one thing here that costs them calls if they miss it: a new phone
       with no forwarding set means unanswered calls never reach the line. */
    const fwd = await open({ account: FULL, post: (path) => path.endsWith("/verify")
      ? { body: { ok: true, phone: "+16475550199", forwarding_reminder: true,
                  message: "Your phone is now (647) 555-0199. Forward it to your receptionist number, or unanswered calls will not reach your line." } }
      : { body: { ok: true, message: "We texted a code." } } });
    await fwd.click("#acPhoneBtn");
    await fwd.fill("#acPhoneIn", "6475550199");
    await fwd.click("#acPhoneGo"); await fwd.waitForTimeout(250);
    await fwd.fill("#acCode", "123456");
    await fwd.click("#acCodeGo"); await fwd.waitForTimeout(400);
    const warn = await fwd.$(".ac-warn");
    ok(warn, "it gets a block of its own, not the one-line status");
    ok(/Forward it to your receptionist number/.test(await warn.textContent()),
       "...carrying the server's words");
    const size = await fwd.$eval(".ac-warn", e => parseFloat(getComputedStyle(e).fontSize));
    ok(size >= 12, `...at a readable size (${size}px)`);
    /* It survives the reload that follows, which is the easy thing to get
       wrong: the card redraws itself a moment later. */
    await fwd.waitForTimeout(500);
    ok(await fwd.$(".ac-warn"), "...and is still there after the card reloads");
    await fwd.close();

    /* No reminder when there is nothing to forward. */
    const quiet = await open({ account: FULL, post: (path) => path.endsWith("/verify")
      ? { body: { ok: true, phone: "+16475550199", forwarding_reminder: false,
                  message: "Done. Your phone is now (647) 555-0199." } }
      : { body: { ok: true, message: "We texted a code." } } });
    await quiet.click("#acPhoneBtn");
    await quiet.fill("#acPhoneIn", "6475550199");
    await quiet.click("#acPhoneGo"); await quiet.waitForTimeout(250);
    await quiet.fill("#acCode", "123456");
    await quiet.click("#acCodeGo"); await quiet.waitForTimeout(400);
    ok(!(await quiet.$(".ac-warn")), "no reminder when none was sent");
    await quiet.close();
  }

  console.log("A code already in flight");
  {
    /* They sent a code, closed the laptop, came back. The code is still
       live, so the box is where they left it rather than gone. */
    const p = await open({ account: { ...FULL,
      pending: { email: null, phone: "***0199" } } });
    ok(await p.$("#acCode"), "a pending code reopens the box on load");
    ok(/Waiting for the code we texted to \*\*\*0199/.test(await text(p)),
       "...saying which number it went to");
    await p.close();
  }

  console.log("Where it sits");
  {
    const p = await open({ account: FULL });
    const where = await p.evaluate(() => {
      const c = document.getElementById("acCard");
      const panel = c && c.closest("[id^='dv2-']");
      const ids = panel ? [...panel.children].map(n => n.id) : [];
      return { panel: panel && panel.id, ids };
    });
    eq(where.panel, "dv2-settings", "the card is in Settings");
    /* Ahead of the line's own settings: who you are before what it does.
       Not asserted as the panel's first child, because the panel also holds
       furniture this card knows nothing about. */
    const at = id => where.ids.indexOf(id);
    for (const after of ["bnCard", "settings"])
      ok(at("acCard") > -1 && at(after) > -1 && at("acCard") < at(after),
         `it comes before ${after}`);
    await p.close();
  }

  eq(errs, [], "no page errors anywhere");
  await browser.close();
  srv.close();
  console.log(`\n${pass} checks passed`);
})();
