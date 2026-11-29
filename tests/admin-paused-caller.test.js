/* admin/index.html, client page → "Receptionist" card (PAUSE_CALLER_OPTIONS): when the API offers it, the admin
 * chooses what callers get while a new-plan line is paused (the message, or the owner's phone); the choice is
 * POSTed and the change shows in the history. When the API doesn't offer it (flag off, legacy, Enterprise), the
 * card is exactly as before. Chromium, offline, api() faked.
 *   node tests/admin-paused-caller.test.js */
const fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  ✓", m); };
const html = fs.readFileSync(path.join(__dirname, "..", "admin", "index.html"), "utf8");
const style = /<style>([\s\S]*?)<\/style>/.exec(html)[1];
const js = /(\/\* ---------- service on\/off, minutes, trial ---------- \*\/[\s\S]*?)\/\* ---------- one call \(our copies\) ---------- \*\//.exec(html)[1];
const page0 = `<!doctype html><style>${style}</style><body><div class="card mb" id="svcCard"></div><script>
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const B = "/api/dashboard/admin/billing"; const CL = { id: "11111111-1111-4111-8111-111111111111" };
const needsMigration = () => false, fmtWhen = s => String(s), fmtDay = s => String(s), confirmInline = () => true, loadClient = () => {};
const loaded = {};
window.sent = []; window.STATE = null;
async function api(p, o = {}) {
  sent.push({ p, m: o.method || "GET", body: o.body ? JSON.parse(o.body) : null });
  if (o.method === "POST" && /paused-caller$/.test(p)) return { ok: true, pausedCaller: JSON.parse(o.body).behaviour, from: "message" };
  return STATE;
}
${js}
</script>`;
const BASE = { active: false, mode: "off", reason: "admin", since: "2026-11-29T20:00:00Z", ownerPhone: "+14165550199", twilioNumber: "+16475550101", savedVoiceUrl: true,
  gracePct: 10, links: [], plans: [], events: [{ action: "paused_caller", reason: "forward", by_who: "amir@x.test", detail: { from: "message" }, created_at: "2026-11-29T20:01:00Z" }], topups: [] };
const R = { status: "active", overrides: {}, rates: { topup_50_cad: 65, topup_100_cad: 120, overage_rate_cad: 1.5 } };
(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage(); const errs = []; page.on("pageerror", e => errs.push(e.message));
  await page.setContent(page0);

  await page.evaluate(([s, r]) => { STATE = { ...s, events: [] }; return wireService(r); }, [BASE, R]);
  eq(await page.$$eval('input[name="pcOpt"]', x => x.length), 0, "not offered by the API (flag off, legacy, Enterprise): no choice on the card");
  ok(/Calls are ringing/.test(await page.textContent("#svcCard")), "…and the card reads as before");

  await page.evaluate(([s, r]) => { STATE = { ...s, pausedCallerOption: true, pausedCaller: "message", ownerPhoneForward: "+14165550199" }; return wireService(r); }, [BASE, R]);
  ok(/While paused, callers/.test(await page.textContent("#svcCard")), "offered: \"While paused, callers\" with two choices");
  ok(await page.isChecked('input[name="pcOpt"][value="message"]'), "…the message is chosen (the default)");
  ok(/Callers hear "Sorry, we can't take your call right now\. Please try again a little later\." and the call ends\./.test(await page.textContent("#svcCard")), "…and the paused line says what callers hear (not \"ringing the owner\")");
  ok(/forwarded to the owner's phone \(\+14165550199\) for 25 seconds/.test(await page.textContent("#svcCard")), "the forward choice names the owner's phone");
  ok(/While paused, callers → go to the owner's phone/.test(await page.textContent("#svcCard")) && /by amir@x\.test/.test(await page.textContent("#svcCard")), "the history shows who changed it");
  await page.check('input[name="pcOpt"][value="forward"]');
  await page.waitForFunction(() => /owner's phone\./.test($("svcMsg").textContent));
  eq(await page.evaluate(() => sent.filter(x => x.m === "POST").map(x => [x.p.replace(B, ""), x.body])),
    [["/client/11111111-1111-4111-8111-111111111111/service/paused-caller", { behaviour: "forward" }]], "choosing forward POSTs it");

  await page.evaluate(([s, r]) => { STATE = { ...s, pausedCallerOption: true, pausedCaller: "message", ownerPhoneForward: null }; return wireService(r); }, [BASE, R]);
  ok(await page.isDisabled('input[name="pcOpt"][value="forward"]') && /no owner phone on file/.test(await page.textContent("#svcCard")), "no owner phone: forward can't be chosen");
  eq(errs, [], "no page errors");
  await browser.close();
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
