/* The dashboard a customer on modules sees: the plan box, the US summary,
 * adding an add-on in place, transcripts with Listen as the add-on, and who
 * an email went to.
 *   node tests/modular-addons.test.js
 *
 * Briefs: ops/website-brief-modular-dashboard-2026-12-18.md and
 * ops/website-brief-addons-2026-12-18.md. API: TorontoLeads #294, #295, #296.
 *
 * The real dashboard/modular-dash.js and dashboard/billing-modular.js are
 * loaded with api() faked, so what is tested is what ships. Offline.
 *
 * Two things here are worth more than the rest. The first is that a customer
 * who is NOT on modules gets the page they got yesterday: every hook has to
 * answer "not mine" and let the page's own line run. The second is the
 * money: no amount is worked out, converted or defaulted here. A missing
 * price means no price on the row, never a number from the other currency.
 */
const fs = require("fs"), path = require("path"), os = require("os");
const cp = require("child_process"), assert = require("assert"), vm = require("vm");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };

const root = path.join(__dirname, "..");
const PAGE = path.join(root, "dashboard", "index.html");
const dash = fs.readFileSync(path.join(root, "dashboard", "modular-dash.js"), "utf8");
const bill = fs.readFileSync(path.join(root, "dashboard", "billing-modular.js"), "utf8");
const mods = fs.readFileSync(path.join(root, "dashboard", "modules.js"), "utf8");
const py = fs.readFileSync(path.join(root, "billing_modular.py"), "utf8");
const CSS = /CSS = """([\s\S]*?)"""/.exec(py)[1];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ma-"));

for (const [name, src] of [["modular-dash.js", dash], ["billing-modular.js", bill],
                           ["modules.js", mods]]) {
  new vm.Script(src, { filename: name });
  ok(true, `dashboard/${name} parses`);
}

/* ------------------------------------------------------------ the build --- */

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

console.log("The seams are part of the flag");
{
  const on = build({ MODULES_BILLING_VIEW: "1" });
  eq(on.status, 0, "flag on: the build runs");
  ok(on.html.includes("modular-dash.js"), "the page loads modular-dash.js");
  for (const [what, needle] of [
    ["the plan box", "vcModularPlan(d, $(\"v2Title\")"],
    ["where the module names go", 'id="v2PlanMods"'],
    ["the On your plan wording", "vcModularWords(d, V2_ON_PLAN)"],
    ["the call detail", "vcModularPremium(last, c, i)"],
    ["who an email went to", "vcModularRecipients(m, who(m))"],
  ]) eq((on.html.match(new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length,
        1, `${what}: exactly one seam`);

  /* The flag has to take all of it back out again. A seam left behind on a
     page whose client file is gone is a page that throws. */
  const off = build({ MODULES_BILLING_VIEW: "0" });
  ok(!off.html.includes("modular-dash.js"), "flag off: the client is gone");
  for (const needle of ["vcModularPlan", "vcModularWords", "vcModularPremium",
                        "vcModularRecipients", "v2PlanMods"])
    ok(!off.html.includes(needle), `flag off: no ${needle}`);
  ok(off.html.includes('$("v2Title").textContent = `Your plan: ${p.label}`;'),
     "and the page's own plan box line is back, as it was");
  ok(off.html.includes("<b>${who(m)}</b>"), "as is its message log line");

  const again = build({ MODULES_BILLING_VIEW: "1" });
  eq(again.html, on.html, "building twice changes nothing");
}

console.log("A page that has moved fails the build");
{
  for (const [what, gone] of [
    ["the plan box", '  $("v2Title").textContent = `Your plan: ${p.label}`;'],
    /* The committed page carries the seams, so what is taken away here is
       the patched line: strip() turns it back into the page's own before
       apply() looks for it. */
    ["the call detail", "  if (!last.canSeeRecordings && last.canSeeTranscripts !== true) {"],
    ["the player", '  const audio = modListen !== null ? ""'],
  ]) {
    fs.writeFileSync(PAGE, original.toString("utf8").replace(gone, "// gone"));
    const b = build({ MODULES_BILLING_VIEW: "1" });
    restore();
    ok(b.status !== 0 && /seam \d/.test(b.out),
       `${what} moving stops the build rather than shipping half a dashboard`);
  }
}

/* ------------------------------------------------------------- fixtures --- */

const MODULES = {
  shown: true, v2: true, country: "CA", currency: "CAD",
  base: { label: "VoiceCaptures line", price: { currency: "CAD", amount: 26 }, minutes: 30 },
  modules: [
    { key: "calendar_booking", label: "Calendar booking", held: false, can_add: true,
      description: "Books callers into your calendar.", bonus_minutes: 20,
      price: { currency: "CAD", amount: 34 } },
    { key: "caller_sms", label: "Caller confirmation", held: false, can_add: true,
      description: "Texts the caller what you agreed.", needs_consent: true,
      price: { currency: "CAD", amount: 12 } },
    { key: "audio_recordings", label: "Audio recordings", held: false, can_add: true,
      description: "Listen back to any call.", price: { currency: "CAD", amount: 21 } },
    { key: "knowledge_base", label: "Knowledge base", held: false, can_add: false,
      why_not: "by_request", description: "Answers from your own documents.",
      price: { currency: "CAD", amount: 55 } },
    { key: "textback", label: "Text back", held: false, can_add: false,
      why_not: "not_in_country", price: { currency: "CAD", amount: 9 } },
    { key: "sentiment", label: "Sentiment", held: false, can_add: false,
      why_not: "coming_soon", price: { currency: "CAD", amount: 9 } },
    { key: "owner_email", label: "Email summaries", held: true, can_add: false },
    { key: "transfer", label: "Live transfer", held: true, can_add: false,
      price: { currency: "CAD", amount: 19 } },
  ],
};

const CA = {
  currency: "CAD", symbol: "CA$", country: "CA", interval: "month", plus_tax: true,
  lines: [
    { kind: "base", key: "line", label: "VoiceCaptures line", amount: 26, minutes: 30 },
    { kind: "module", key: "transfer", label: "Live transfer", amount: 19 },
    { kind: "extra_emails", label: "Extra email recipients", quantity: 1,
      unit_amount: 7, amount: 7 },
  ],
  total_month: 52, minutes_month: 30, plus_tax: true,
  summary: "Messages, with a text and email summary",
  manage: { label: "Manage my plan", portal: "/api/dashboard/billing-portal" },
};
const TRIAL = { ...CA, trial: { days_left: 5, note: "Nothing is charged yet." } };
const US = {
  ...CA, currency: "USD", symbol: "US$", country: "US",
  summary: "Messages, with an email summary",
};

/* A scripted api(): one answer per path, or a queue of answers for a path
   that is called more than once (the consent step sends the same request
   twice). Every call is recorded for the assertions. */
const harness = (opts) => `<!doctype html><meta charset="utf-8">
<style>.muted{color:#6b7280}${CSS}</style>
<body><div id="v2BillBody"></div><div id="misc"></div>
<script>
window.calls = [];
const SCRIPT = ${JSON.stringify(opts.api || {}).replace(/<\//g, "<\\/")};
window.api = async function (p, o) {
  const method = (o && o.method) || "GET";
  window.calls.push({ path: p, method, body: o && o.body ? JSON.parse(o.body) : null });
  let r = SCRIPT[p];
  if (Array.isArray(r)) r = r.length > 1 ? r.shift() : r[0];
  if (!r) r = { status: 404, data: { error: "no route" } };
  return { ok: r.status >= 200 && r.status < 300, status: r.status,
           json: async () => r.data };
};
</script>
<script>${dash}</script>
<script>${bill}</script>
<script>
window.loadV2Bill = () => { window.reloaded = (window.reloaded || 0) + 1; };
window.draw = b => {
  const sec = vcModularBill(b);
  document.getElementById("v2BillBody").innerHTML = sec.join("");
  return sec.length;
};
</script>`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 900 } });
  await ctx.route("**/*", r => r.request().url().startsWith("file:")
    ? r.continue() : r.abort());
  const open = async (opts = {}) => {
    const f = path.join(tmp, `p-${Math.random().toString(36).slice(2)}.html`);
    fs.writeFileSync(f, harness(opts));
    const p = await ctx.newPage();
    const errs = [];
    p.on("pageerror", e => errs.push(String(e)));
    await p.goto("file://" + f);
    return { p, errs };
  };
  const settle = p => p.waitForTimeout(120);
  const text = (p, sel) => p.$eval(sel, e => e.textContent.replace(/\s+/g, " ").trim());

  /* ----------------------------------------------- 1. the plan box ------ */
  console.log("The plan box");
  {
    const { p, errs } = await open();
    const out = await p.evaluate(m => {
      const t = document.createElement("p"), s = document.createElement("p");
      const mount = document.createElement("div");
      const handled = window.vcModularPlan({ modular: m, plan: { label: "Personal", minutes: 30 } },
                                           t, s, mount);
      return { handled, title: t.textContent, sub: s.textContent,
               lines: [...mount.querySelectorAll(".v2-mod-line")].map(n => n.textContent),
               hidden: mount.hidden };
    }, { ...CA, minutes_month: 50, total_month: 60 });
    eq(out.handled, true, "a modular customer: the hook takes the box over");
    eq(out.title, "Your plan: VoiceCaptures line",
       "the base product's name, not the plan they are not on");
    eq(out.sub, "50 minutes a month \u00b7 CA$60/month plus applicable tax",
       "the minutes their modules add, their total, and the tax line");
    ok(!/extra \d+ minutes/.test(out.sub),
       "and no 'extra 20 minutes for $20': minutes are bought from the packs card");
    eq(out.lines, ["Live transfer"], "the modules they hold, by name");

    /* Everybody else. The hook has to leave the box alone, not blank it. */
    const other = await p.evaluate(() => {
      const t = document.createElement("p"), s = document.createElement("p");
      t.textContent = "Your plan: Business Lite"; s.textContent = "100 minutes a month";
      const r = [
        window.vcModularPlan({ plan: { label: "Business Lite" } }, t, s, null),
        window.vcModularPlan({ modular: null }, t, s, null),
        window.vcModularPlan({ modular: { lines: [] } }, t, s, null),
      ];
      return { r, title: t.textContent, sub: s.textContent };
    });
    eq(other.r, [false, false, false], "a Lite customer, a null, a modular with no symbol: not mine");
    eq(other.title, "Your plan: Business Lite", "their title is untouched");
    eq(other.sub, "100 minutes a month", "and so is their subtitle");
    eq(errs, [], "no errors");
    await p.close();
  }

  /* ------------------------------------- 2. the US gets email, not text -- */
  console.log("On your plan: a US line is email, not text and email");
  {
    const { p, errs } = await open();
    const out = await p.evaluate(([ca, us]) => {
      const MAP = { messages_summary: "Messages, with a text and email summary",
                    dashboard: "This dashboard" };
      return {
        us: window.vcModularWords({ modular: us }, MAP).messages_summary,
        ca: window.vcModularWords({ modular: ca }, MAP).messages_summary,
        other: window.vcModularWords({ plan: { label: "Lite" } }, MAP).messages_summary,
        untouched: window.vcModularWords({ modular: us }, MAP).dashboard,
        original: MAP.messages_summary,
      };
    }, [CA, US]);
    eq(out.us, "Messages, with an email summary",
       "a US customer is not promised texts nobody sends");
    eq(out.ca, "Messages, with a text and email summary", "a Canadian customer still gets both");
    eq(out.other, "Messages, with a text and email summary",
       "everyone else keeps the page's own sentence");
    eq(out.untouched, "This dashboard", "the other rows are left alone");
    eq(out.original, "Messages, with a text and email summary",
       "and the page's own map is not rewritten under it");
    eq(errs, [], "no errors");
    await p.close();
  }

  /* ------------------------------------------- 3. the Add to your line --- */
  console.log("Add to your line");
  {
    const { p, errs } = await open({ api: { "/api/dashboard/v2/modules": { status: 200, data: MODULES } } });
    await p.evaluate(b => window.draw(b), { modular: TRIAL, canManage: true });
    await settle(p);
    const rows = await p.$$eval("#v2Add .v2-add-row",
      ns => ns.map(n => n.getAttribute("data-row")));
    ok(rows.includes("calendar_booking"), "a module they can add is offered");
    ok(rows.includes("knowledge_base"),
       "the knowledge base is offered too: Add asks for it and charges nothing");
    ok(!rows.includes("textback"), "one they cannot buy in their country is left out");
    ok(!rows.includes("sentiment"), "and so is one that is coming soon");
    ok(!rows.includes("transfer"), "a module already on the line is not in the Add list");
    ok(rows.includes("owner_email_bcc"),
       "an owner who has email summaries can buy more recipients");

    const cal = await text(p, '[data-row="calendar_booking"]');
    ok(cal.includes("CA$34/month"), `the price in their own currency: "${cal}"`);
    ok(cal.includes("+20 minutes a month"), "and the minutes it adds");
    ok(!/US\$/.test(await text(p, "#v2Add")),
       "no US price anywhere on a Canadian customer's list");

    const picks = await p.$$eval('[data-row="owner_email_bcc"] option',
      ns => ns.map(n => n.value));
    eq(picks, ["3", "4"],
       "the recipient picker starts one above what they have (1 owner + 1 extra) and stops at 4");

    eq(await p.evaluate(() => window.calls.filter(c => c.path.endsWith("/modules")).length), 1,
       "the module list is fetched once");
    eq(errs, [], "no errors");
    await p.close();
  }

  console.log("Who does not get Add buttons");
  {
    /* A teammate can look at the bill; only the owner can spend money. */
    const { p } = await open({ api: { "/api/dashboard/v2/modules": { status: 200, data: MODULES } } });
    await p.evaluate(b => window.draw(b), { modular: CA, canManage: false });
    await settle(p);
    eq(await p.$$eval("#v2Add", n => n.length), 0, "a teammate: no Add section");
    eq(await p.evaluate(() => window.calls.length), 0,
       "and the module list is not even fetched");
    await p.close();
  }
  {
    const { p } = await open({ api: { "/api/dashboard/v2/modules": { status: 404, data: {} } } });
    await p.evaluate(() => window.draw({ plan: { label: "Business Lite" } }));
    await settle(p);
    eq(await p.$eval("#v2BillBody", e => e.innerHTML), "",
       "a Lite customer: nothing is drawn at all");
    eq(await p.evaluate(() => window.calls.length), 0, "and nothing is fetched");
    await p.close();
  }

  console.log("A knowledge base that is already with us");
  {
    /* Asked for at checkout or by Add, and waiting on Amir. The row has to
       stay -- somebody who asked for it would otherwise find it simply
       missing and ask again -- and it must not be pressable, because a
       second request for the same thing is one the API refuses. */
    const PENDING = { ...MODULES, modules: MODULES.modules.map(m =>
      m.key === "knowledge_base"
        ? { ...m, can_add: false, why_not: "pending", status: "pending",
            status_label: "Pending approval (within 24 hours)" }
        : m) };
    const { p, errs } = await open({ api: {
      "/api/dashboard/v2/modules": { status: 200, data: PENDING } } });
    await p.evaluate(b => window.draw(b), { modular: CA, canManage: true });
    await settle(p);
    const row = '[data-row="knowledge_base"]';
    eq(await p.$$eval(row, n => n.length), 1, "the row is still there");
    eq(await text(p, row + " .v2-add-s"), "Pending approval (within 24 hours)",
       "saying where it has got to, in the API's words");
    eq(await p.$$eval(row + " [data-add]", n => n.length), 0,
       "and there is no Add button to press again");
    ok((await text(p, row)).includes("CA$55"), "the price is still shown");
    /* Everything else on the list is unaffected. */
    eq(await p.$$eval('[data-row="calendar_booking"] [data-add]', n => n.length), 1,
       "the other rows still have theirs");
    eq(errs, [], "no errors");
    await p.close();
  }

  console.log("Adding one, in the trial and after it");
  for (const [who, payload, expected] of [
    ["in the trial", TRIAL, "Nothing is charged until your free trial ends."],
    ["paying", CA, "The prorated amount for the rest of this billing period is on your next invoice."],
  ]) {
    const { p, errs } = await open({ api: {
      "/api/dashboard/v2/modules": { status: 200, data: MODULES },
      "/api/dashboard/v2/modules/add": { status: 200, data: {
        ok: true, message: "Calendar booking is on." } },
    } });
    await p.evaluate(b => window.draw(b), { modular: payload, canManage: true });
    await settle(p);
    await p.click('[data-row="calendar_booking"] [data-add]');
    await settle(p);
    const body = await text(p, "#vcAddText");
    eq(await text(p, "#vcAddH"), "Add Calendar booking?", `${who}: the dialog names it`);
    ok(body.startsWith("CA$34/month plus applicable tax."),
       `${who}: the price and the tax line: "${body}"`);
    ok(body.endsWith(expected), `${who}: ${expected}`);

    await p.click("#vcAddYes");
    await settle(p);
    const sent = await p.evaluate(() =>
      window.calls.filter(c => c.path.endsWith("/add")).map(c => c.body));
    eq(sent, [{ module: "calendar_booking" }], `${who}: the key, and nothing else`);
    eq(await text(p, "#vcAddMsg"), "Calendar booking is on.",
       `${who}: the API's own words are what the customer reads`);
    await p.waitForTimeout(1800);
    eq(await p.evaluate(() => window.reloaded || 0), 1,
       `${who}: the bill reloads from the server afterwards`);
    eq(errs, [], `${who}: no errors`);
    await p.close();
  }

  console.log("Cancel changes nothing");
  {
    const { p } = await open({ api: {
      "/api/dashboard/v2/modules": { status: 200, data: MODULES },
      "/api/dashboard/v2/modules/add": { status: 200, data: { ok: true, message: "on" } },
    } });
    await p.evaluate(b => window.draw(b), { modular: CA, canManage: true });
    await settle(p);
    await p.click('[data-row="calendar_booking"] [data-add]');
    await p.click("#vcAddNo");
    await settle(p);
    eq(await p.evaluate(() => window.calls.filter(c => c.method === "POST").length), 0,
       "Cancel sends nothing");
    eq(await p.evaluate(() => window.reloaded || 0), 0, "and reloads nothing");
    await p.close();
  }

  console.log("The consent step");
  {
    const CONSENT = { feature: "caller_sms", version: "2026-12-01",
                      text: "I confirm callers agree to be texted." };
    const { p, errs } = await open({ api: {
      "/api/dashboard/v2/modules": { status: 200, data: MODULES },
      "/api/dashboard/v2/modules/add": [
        { status: 409, data: { code: "consent_needed", error: "We need a word from you.",
                               consents: [CONSENT] } },
        { status: 200, data: { ok: true, message: "Caller confirmation is on." } },
      ],
    } });
    await p.evaluate(b => window.draw(b), { modular: CA, canManage: true });
    await settle(p);
    await p.click('[data-row="caller_sms"] [data-add]');
    await settle(p);
    await p.click("#vcAddYes");
    await settle(p);
    eq(await text(p, ".vc-add-consent"), CONSENT.text,
       "the API's wording is shown as it came, not rewritten here");
    eq(await p.$eval("#vcAddYes", b => b.disabled), true,
       "Add stays disabled until the box is ticked");
    await p.click(".vc-add-consent input");
    eq(await p.$eval("#vcAddYes", b => b.disabled), false, "ticking it enables Add");
    await p.click("#vcAddYes");
    await settle(p);
    const sent = await p.evaluate(() =>
      window.calls.filter(c => c.path.endsWith("/add")).map(c => c.body));
    eq(sent.length, 2, "the same request goes again");
    eq(sent[1], { module: "caller_sms",
                  consents: [{ feature: "caller_sms", version: "2026-12-01" }] },
       "carrying the feature and version the API sent, and no wording of ours");
    eq(await text(p, "#vcAddMsg"), "Caller confirmation is on.", "then the success message");
    eq(errs, [], "no errors");
    await p.close();
  }

  console.log("Extra email recipients are bought by the new total");
  {
    const { p } = await open({ api: {
      "/api/dashboard/v2/modules": { status: 200, data: MODULES },
      "/api/dashboard/v2/modules/add": { status: 200, data: { ok: true, message: "Added." } },
    } });
    await p.evaluate(b => window.draw(b), { modular: CA, canManage: true });
    await settle(p);
    await p.selectOption('[data-row="owner_email_bcc"] .v2-add-q', "4");
    await p.click('[data-row="owner_email_bcc"] [data-add]');
    await settle(p);
    ok((await text(p, "#vcAddText")).startsWith("CA$7/month"),
       "the price is per recipient, from what they are charged for the ones they have");
    await p.click("#vcAddYes");
    await settle(p);
    eq(await p.evaluate(() => window.calls.filter(c => c.path.endsWith("/add"))[0].body),
       { module: "owner_email_bcc", quantity: 4 },
       "and what is sent is the new total, not how many were added");
    await p.close();
  }

  console.log("The knowledge base is never charged by Add");
  {
    const { p } = await open({ api: {
      "/api/dashboard/v2/modules": { status: 200, data: MODULES },
      "/api/dashboard/v2/modules/add": { status: 200, data: {
        ok: true, by_request: true,
        message: "We're building your knowledge base from your website. It will be live within 24 hours." } },
    } });
    await p.evaluate(b => window.draw(b), { modular: CA, canManage: true });
    await settle(p);
    await p.click('[data-row="knowledge_base"] [data-add]');
    await settle(p);
    await p.click("#vcAddYes");
    await settle(p);
    eq(await p.evaluate(() => window.calls.filter(c => c.path.endsWith("/add"))[0].body),
       { module: "knowledge_base" }, "Add asks for it by key");
    ok((await text(p, "#vcAddMsg")).includes("within 24 hours"),
       "and the customer reads the API's answer, which says where we build it from");
    await p.close();
  }

  console.log("When the endpoint is not deployed yet");
  {
    const { p } = await open({ api: {
      "/api/dashboard/v2/modules": { status: 200, data: MODULES },
      "/api/dashboard/v2/modules/add": { status: 404, data: {} },
      "/api/dashboard/v2/modules/request": { status: 200, data: {
        message: "Thanks. We'll make the change and email you when it's done." } },
    } });
    await p.evaluate(b => window.draw(b), { modular: CA, canManage: true });
    await settle(p);
    await p.click('[data-row="calendar_booking"] [data-add]');
    await p.click("#vcAddYes");
    await settle(p);
    const sent = await p.evaluate(() => window.calls.filter(c => c.method === "POST")
      .map(c => [c.path, c.body]));
    eq(sent[1], ["/api/dashboard/v2/modules/request", { add: ["calendar_booking"] }],
       "MODULES_ADD_IN_PLACE off: the old change request is filed instead");
    ok((await text(p, "#vcAddMsg")).startsWith("Thanks."),
       "and the customer is told somebody will do it");
    eq(await p.evaluate(() => window.reloaded || 0), 0,
       "nothing is reloaded: nothing has changed on the line yet");
    await p.close();
  }

  console.log("Every other answer is the API's to word");
  for (const [code, error] of [
    ["already_held", "That is already on your line."],
    ["exclusive", "Email sales@voicecaptures.com and we'll switch it."],
    ["not_active", "Your line is not active."],
    ["apply_failed", "We couldn't add it. Nothing was charged. Please try again."],
  ]) {
    const { p } = await open({ api: {
      "/api/dashboard/v2/modules": { status: 200, data: MODULES },
      "/api/dashboard/v2/modules/add": { status: 409, data: { code, error } },
    } });
    await p.evaluate(b => window.draw(b), { modular: CA, canManage: true });
    await settle(p);
    await p.click('[data-row="calendar_booking"] [data-add]');
    await p.click("#vcAddYes");
    await settle(p);
    eq(await text(p, "#vcAddMsg"), error, `${code}: shown as it came`);
    eq(await p.evaluate(() => window.reloaded || 0), 0, `${code}: nothing is reloaded`);
    await p.close();
  }

  /* ------------------------------- 4. transcripts free, Listen is paid --- */
  console.log("Transcripts are free; Listen is the add-on");
  {
    const { p, errs } = await open();
    const ADD = { module: "audio_recordings", label: "Audio recordings",
                  price: { currency: "CAD", amount: 21 },
                  text: "Audio recordings: CA$21/month" };
    const out = await p.evaluate(add => {
      const call = { has_recording: true, vapi_call_id: "c1" };
      return {
        legacy: window.vcModularPremium({ canSeeRecordings: false }, call, 0),
        paid: window.vcModularPremium(
          { canSeeTranscripts: true, canSeeRecordings: true, audioAddOn: add }, call, 0),
        offer: window.vcModularPremium(
          { canSeeTranscripts: true, canSeeRecordings: false, audioAddOn: add }, call, 0),
        noAddOn: window.vcModularPremium(
          { canSeeTranscripts: true, canSeeRecordings: false, audioAddOn: null }, call, 0),
        noAudio: window.vcModularPremium(
          { canSeeTranscripts: true, canSeeRecordings: false, audioAddOn: add },
          { has_recording: false, vapi_call_id: "c2" }, 0),
      };
    }, ADD);
    eq(out.legacy, null,
       "canSeeTranscripts absent: the page's own locked view, exactly as today");
    eq(out.paid, null, "with Audio recordings bought: the player draws as usual");
    ok(out.offer.includes("Listen to this call: Audio recordings: CA$21/month"),
       "transcripts on, audio not: the add-on is offered in the API's own words");
    ok(out.offer.includes('data-add="audio_recordings"'), "with an Add button");
    ok(!/PREMIUM|mailto:|\uD83D\uDD12/.test(out.offer),
       "and no padlock, no PREMIUM badge and no mailto");
    ok(!/US\$/.test(out.offer), "and no price but the one the API sent");
    /* A plan-key line that is not on modules -- Business Lite -- has nothing
       to add from here. It is told why the player is missing and sold
       nothing. */
    ok(out.noAddOn.includes("Listen to this call") &&
       !out.noAddOn.includes("data-add"),
       "audioAddOn null: the line, with no button");
    ok(!/mailto:/.test(out.noAddOn), "and still no email link");
    eq(out.noAudio, "", "a call with no recording offers nothing");
    eq(errs, [], "no errors");
    await p.close();
  }

  /* The seam this hook hangs on, in the page itself: renderPremium has to
     keep drawing the transcript for a line that has transcripts and no
     audio. The first version of the seam returned early and swallowed it,
     so the thing we were giving away for free never appeared. */
  console.log("The page still draws the transcript");
  {
    const page = fs.readFileSync(PAGE, "utf8");
    const fn = page.slice(page.indexOf("function renderPremium(c, i) {"),
                          page.indexOf("/* Recording player"));
    ok(/if \(!last\.canSeeRecordings && last\.canSeeTranscripts !== true\) \{/.test(fn),
       "the padlock is only for a line with neither");
    ok(!/return reviewBtn \+ modLock/.test(fn),
       "nothing returns before the transcript is built");
    ok(/const modListen = typeof vcModularPremium/.test(fn) &&
       fn.indexOf("const modListen") < fn.indexOf("const tx ="),
       "the hook replaces the player, which is drawn before the transcript");
    ok(/return note \+ audio \+ tx \+ \(modListen \|\| ""\);/.test(fn),
       "and the transcript is in what comes back, with the offer under it");
    ok(/const audio = modListen !== null \? ""/.test(fn),
       "nothing is drawn where the player was: the offer is not a player");
  }

  /* ------------------------------------------ 5. who the email went to --- */
  console.log("Who an email went to");
  {
    const { p, errs } = await open();
    const out = await p.evaluate(() => ({
      one: window.vcModularRecipients({ recipients: ["a@x.test"] }, "To you"),
      none: window.vcModularRecipients({}, "To you"),
      personal: window.vcModularRecipients(
        { recipients: ["a@x.test", "b@x.test", "c@x.test"] }, "To you"),
      team: window.vcModularRecipients({ recipients: ["a@x.test", "b@x.test"] }, "To your team"),
      caller: window.vcModularRecipients({ recipients: ["a@x.test"] }, "To caller"),
    }));
    eq(out.one, "", "one address: the page's own wording, untouched");
    eq(out.none, "", "no recipients at all: the same");
    eq(out.caller, "", "and a text to the caller is never touched");
    ok(out.personal.includes("To you and 2 others"), "a personal line says how many others");
    ok(out.team.includes("To your team (2)"), "a team line says how many in all");
    ok(out.personal.includes("<li>b@x.test</li>") && out.personal.includes("<li>c@x.test</li>"),
       "and the addresses are there to open");
    eq(errs, [], "no errors");
    await p.close();
  }

  console.log("Nothing is escaped wrongly");
  {
    const { p } = await open();
    const out = await p.evaluate(() => window.vcModularRecipients(
      { recipients: ["a@x.test", "<script>alert(1)</script>@x.test"] }, "To you"));
    ok(out.includes("&lt;script&gt;"), "an address is escaped before it is drawn");
    ok(!out.includes("<script>"), "so nothing from the API can run");
    await p.close();
  }

  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  restore();
  console.log(`\n${pass} checks passed`);
})().catch(e => { restore(); console.error(e); process.exit(1); });
