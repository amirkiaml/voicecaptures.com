/* admin/index.html, the knowledge base queue, in Chromium (offline), api()
 * faked: the tab hides when the feature is off, the pill counts what is
 * waiting and warns at 20 hours, the queue opens a request, Save, Approve
 * and Decline send what the brief says, and the client page lists this
 * customer's requests.
 *   node tests/admin-kb-queue.test.js
 *
 * ops/website-brief-dashboard-admin-2026-12-19.md section 4. Amir approves
 * knowledge bases here, so this screen is on the launch path: the API has
 * existed since TorontoLeads #275 and there was no way to reach it.
 *
 * The one that matters most is the tab being hidden on 404. An empty queue
 * and a queue that cannot be reached look the same, and only one of them
 * means there is nothing waiting on us.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };

const html = fs.readFileSync(path.join(__dirname, "..", "admin", "index.html"), "utf8");
const style = /<style>([\s\S]*?)<\/style>/.exec(html)[1];
const js = /(\/\* ---------- knowledge base queue \(admin\)[\s\S]*?)\/\* ---------- end knowledge base queue ---------- \*\//.exec(html)[1];

console.log("Wired into the page");
ok(/<button type="button" data-tab="kb" id="kbTab" hidden>Knowledge base <span class="pill" id="kbCount" hidden><\/span><\/button>/.test(html),
   "the tab is in the nav, hidden until the queue answers");
ok(/<section id="tab-kb" hidden>/.test(html), "and it has a section of its own");
/* Which tabs sit either side of it is not this test's business -- the
   Reviews tab was added between "kb" and "money" and that is no concern of
   the knowledge base queue's. That it is in the list, and loads, is. */
ok(/\["overview", "quality", "calls", "checks", "kb",/.test(html) && /kb: loadKb/.test(html),
   "showTab knows how to show it and what to load");
ok(/<div class="card mb" id="kbCard" hidden><\/div>/.test(html) && /\n    wireKb\(\);\n/.test(html),
   "the client page has the card, wired where the others are");
/* Two pills are primed at sign-in now, so they are no longer adjacent
   lines. Each still has to be called once and then on its own timer. */
ok(/\n  kbCount\(\);\n/.test(html) && /setInterval\(kbCount, 5 \* 60 \* 1000\)/.test(html),
   "the count runs at sign-in and again every few minutes");

const ID = "e32d302c-22fc-457b-81f3-d740a244369b";
const LIST = {
  requests: [
    { id: "r-old", status: "approved", business_name: "Over The Vines",
      customer_id: "c-1", created_at: "2026-12-10T15:00:00Z" },
    { id: ID, status: "pending", business_name: "Delam Cafe", customer_id: "c-1",
      created_at: "2026-12-18T15:00:00Z", hours_waiting: 6 },
    { id: "r-late", status: "pending", business_name: "Bluewave Plumbing",
      customer_id: "c-2", created_at: "2026-12-17T09:00:00Z", hours_waiting: 21 },
  ],
};
const ONE = {
  request: { id: ID, status: "pending", business_name: "Delam Cafe",
             created_at: "2026-12-18T15:00:00Z",
             urls: ["https://delam.example/", "https://delam.example/menu"],
             pasted_text: "We close on Mondays.",
             source_notes: { files: "One PDF could not be read." } },
  customer: { id: "c-1", business_name: "Delam Cafe", country: "CA", live: true,
              price: { currency: "CAD", amount: 55 } },
  files: [{ id: "f-1", name: "menu.pdf", size: 240000 }],
  place: { maps_url: "https://maps.google.test/delam" },
  draft: "Delam Cafe, Toronto.\nHours: 8-6.",
  chars: 32, max_chars: 6000,
  selfserve_draft: { at: "2026-12-18T16:00:00Z", chars: 32,
                     draft: "Delam Cafe, Toronto.\nHours: 8-6.",
                     facts: { description: "A cafe in Toronto.", hours: "8-6" } },
};

/* The page under test: the real block, the helpers it leans on, and an
   api() that records every call and answers from a script. */
const page0 = (opts = {}) => `<!doctype html><style>${style}</style>
<body>
<nav id="tabs"><button type="button" data-tab="kb" id="kbTab" hidden>Knowledge base <span class="pill" id="kbCount" hidden></span></button></nav>
<section id="tab-kb"><div class="card" id="kbBody"></div></section>
<div class="card mb" id="kbCard" hidden></div>
<script>
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const CL = { id: "c-1" };
const SB = { auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) } };
const vcAuth = { API: "https://api.test" };
const toLogin = () => {};
function showTab() { window.shown = (window.shown || 0) + 1; }
window.sent = [];
window.confirm = () => ${opts.confirm === false ? "false" : "true"};
const SCRIPT = ${JSON.stringify(opts.api || {}).replace(/<\//g, "<\\/")};
async function api(p, o = {}) {
  const method = (o && o.method) || "GET";
  window.sent.push({ p, method, body: o && o.body ? JSON.parse(o.body) : null });
  let r = SCRIPT[p] !== undefined ? SCRIPT[p] : SCRIPT["*"];
  if (Array.isArray(r)) r = r.length > 1 ? r.shift() : r[0];
  if (!r) { const e = new Error("Not found"); e.status = 404; throw e; }
  if (r.throw) { const e = new Error(r.throw); e.status = r.status || 400; e.body = r.body || { error: r.throw }; throw e; }
  return r;
}
${js}
</script>`;

(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const errs = [];
  let page;
  const open = async (opts) => {
    if (page) await page.close();
    page = await browser.newPage();
    page.on("pageerror", e => errs.push(e.message));
    await page.setContent(page0(opts));
    return page;
  };
  const sent = () => page.evaluate(() => window.sent);

  console.log("The feature being off");
  {
    await open({ api: {} });
    await page.evaluate(() => loadKb());
    ok(await page.isHidden("#kbTab"), "404 from the queue: no tab at all");
    ok(/switched off/.test(await page.textContent("#kbBody")),
       "and the body says so rather than 'no requests'");
    ok(await page.isHidden("#kbCard"), "the client page's card stays hidden too");
  }

  console.log("The count on the tab");
  {
    await open({ api: { "/api/dashboard/admin/kb": LIST } });
    await page.evaluate(() => kbCount());
    ok(await page.isVisible("#kbTab"), "the queue answers: the tab appears");
    eq(await page.textContent("#kbCount"), "2", "the pill counts what is pending, not the approved one");
    ok(await page.$eval("#kbCount", e => e.classList.contains("warn")),
       "and warns, because one of them has been waiting 21 hours");

    await open({ api: { "/api/dashboard/admin/kb": {
      requests: [{ id: "a", status: "pending", business_name: "X", customer_id: "c-9",
                   created_at: "2026-12-19T09:00:00Z", hours_waiting: 3 }] } } });
    await page.evaluate(() => kbCount());
    ok(!await page.$eval("#kbCount", e => e.classList.contains("warn")),
       "three hours in, no warning");

    await open({ api: { "/api/dashboard/admin/kb": { requests: [] } } });
    await page.evaluate(() => kbCount());
    ok(await page.isVisible("#kbTab"), "an empty queue still shows the tab");
    ok(await page.isHidden("#kbCount"), "with no pill on it");
  }

  console.log("The list");
  {
    await open({ api: { "/api/dashboard/admin/kb": LIST } });
    await page.evaluate(() => loadKb());
    const rows = await page.$$eval("#kbBody tbody tr",
      ns => ns.map(n => n.textContent.replace(/\s+/g, " ").trim()));
    ok(/Bluewave Plumbing/.test(rows[0]),
       "pending first, and the oldest of those at the top: it is nearest the 24 hours");
    ok(/Delam Cafe/.test(rows[1]), "then the newer pending one");
    ok(/Over The Vines/.test(rows[2]) && /approved/.test(rows[2]),
       "and what is done is underneath");
    ok(/waiting 21 h/.test(rows[0]), "a pending row says how long it has waited");
    ok(!/waiting/.test(rows[2]), "a finished one does not");
  }

  console.log("Opening a request");
  {
    await open({ api: { "/api/dashboard/admin/kb": LIST, [`/api/dashboard/admin/kb/${ID}`]: ONE } });
    await page.evaluate(id => kbOpen(id), ID);
    const body = await page.textContent("#kbBody");
    ok(/Delam Cafe/.test(body) && /CA/.test(body), "the business and its country");
    ok(/CA\$55\/month/.test(body), "the price it will be charged at, in their currency");
    ok(!/US\$/.test(body), "and not the other currency");
    const links = await page.$$eval("#kbBody a", ns => ns.map(n => n.textContent.trim()));
    ok(links.includes("https://delam.example/"), "every page we read is a link");
    ok(links.includes("Open in Google Maps"), "the Google listing opens in Maps");
    ok(/menu\.pdf/.test(body) && /234 kB/.test(body), "the files, with their size");
    ok(/One PDF could not be read\./.test(body), "the note saying what we could not read");
    ok(/We close on Mondays\./.test(body), "what the owner sent us");
    ok(/Draft from self-serve/.test(body) && /A cafe in Toronto\./.test(body),
       "self-serve's draft and the facts behind it");
    eq(await page.$eval("#kbText", e => e.value), ONE.draft,
       "the editor holds the text that would go on the line");
    ok(/32 \/ 6000 characters/.test(await page.textContent("#kbChars")),
       "with a live count against what the line takes");
    await page.fill("#kbText", "x".repeat(6001));
    ok(await page.$eval("#kbChars span", e => e.classList.contains("err")),
       "over the limit, the count goes red");
  }

  console.log("Saving the text");
  {
    await open({ api: { "/api/dashboard/admin/kb": LIST, [`/api/dashboard/admin/kb/${ID}`]: ONE,
      [`/api/dashboard/admin/kb/${ID}/text`]: { chars: 12, max_chars: 6000, over: false } } });
    await page.evaluate(id => kbOpen(id), ID);
    await page.fill("#kbText", "Delam Cafe.");
    await page.click("#kbSave");
    await page.waitForFunction(() => /Saved/.test(document.getElementById("kbMsg").textContent));
    const posts = (await sent()).filter(x => x.method === "POST");
    eq(posts, [{ p: `/api/dashboard/admin/kb/${ID}/text`, method: "POST",
                 body: { final_text: "Delam Cafe." } }],
       "one POST, carrying what is in the editor");
    ok(/12 characters/.test(await page.textContent("#kbMsg")), "and it says what was stored");
  }

  console.log("Approving");
  {
    await open({ api: { "/api/dashboard/admin/kb": LIST, [`/api/dashboard/admin/kb/${ID}`]: ONE,
      [`/api/dashboard/admin/kb/${ID}/approve`]: { ok: true, message: "It is on the line now." } } });
    await page.evaluate(id => kbOpen(id), ID);
    await page.fill("#kbText", "Delam Cafe, Toronto.");
    await page.click("#kbApprove");
    await page.waitForFunction(() => /on the line/.test(document.getElementById("kbMsg").textContent));
    const posts = (await sent()).filter(x => x.method === "POST");
    eq(posts.length, 1, "one POST");
    eq(posts[0].p, `/api/dashboard/admin/kb/${ID}/approve`, "to approve");
    eq(posts[0].body, { final_text: "Delam Cafe, Toronto." },
       "with the editor's text, not the draft it arrived with");
  }

  console.log("Approving is asked about first");
  {
    await open({ confirm: false, api: { "/api/dashboard/admin/kb": LIST,
      [`/api/dashboard/admin/kb/${ID}`]: ONE,
      [`/api/dashboard/admin/kb/${ID}/approve`]: { ok: true, message: "live" } } });
    await page.evaluate(id => kbOpen(id), ID);
    await page.click("#kbApprove");
    await page.waitForTimeout(150);
    eq((await sent()).filter(x => x.method === "POST").length, 0,
       "saying no charges nobody: it is the button that starts the charge");
  }

  console.log("When the server refuses");
  {
    await open({ api: { "/api/dashboard/admin/kb": LIST, [`/api/dashboard/admin/kb/${ID}`]: ONE,
      [`/api/dashboard/admin/kb/${ID}/approve`]: {
        throw: "x", status: 409,
        body: { error: "Stripe: card declined. Nothing was charged." } } } });
    await page.evaluate(id => kbOpen(id), ID);
    await page.click("#kbApprove");
    await page.waitForFunction(() => /Stripe/.test(document.getElementById("kbMsg").textContent));
    eq(await page.textContent("#kbMsg"), "Stripe: card declined. Nothing was charged.",
       "the server's own words, as they came");
    ok(await page.$eval("#kbApprove", b => !b.disabled), "and the button comes back");
  }

  console.log("Declining");
  {
    await open({ api: { "/api/dashboard/admin/kb": LIST, [`/api/dashboard/admin/kb/${ID}`]: ONE,
      [`/api/dashboard/admin/kb/${ID}/decline`]: { ok: true, message: "Declined." } } });
    await page.evaluate(id => kbOpen(id), ID);
    ok(await page.isHidden("#kbDeclineBox"), "the reason box is out of the way until it is wanted");
    await page.click("#kbDecline");
    await page.click("#kbDeclineGo");
    await page.waitForFunction(() => /Say why/.test(document.getElementById("kbMsg").textContent));
    eq((await sent()).filter(x => x.method === "POST").length, 0,
       "no reason, nothing sent: the customer reads this");
    await page.fill("#kbReason", "We could not read your website.");
    await page.click("#kbDeclineGo");
    await page.waitForFunction(() => /Declined/.test(document.getElementById("kbMsg").textContent));
    const posts = (await sent()).filter(x => x.method === "POST");
    eq(posts[0].body, { reason: "We could not read your website." }, "the reason goes as typed");
  }

  console.log("A request that is already decided");
  {
    const done = { ...ONE, request: { ...ONE.request, status: "approved" } };
    await open({ api: { "/api/dashboard/admin/kb": LIST, [`/api/dashboard/admin/kb/${ID}`]: done } });
    await page.evaluate(id => kbOpen(id), ID);
    ok(await page.$eval("#kbText", e => e.readOnly), "the text is there to read, not to change");
    eq(await page.$$eval("#kbApprove, #kbDecline, #kbSave", ns => ns.length), 0,
       "and there is nothing to press");
  }

  console.log("The client page's card");
  {
    await open({ api: { "/api/dashboard/admin/kb": LIST, [`/api/dashboard/admin/kb/${ID}`]: ONE } });
    await page.evaluate(() => wireKb());
    ok(await page.isVisible("#kbCard"), "this customer has requests: the card shows");
    const rows = await page.$$eval("#kbCard div",
      ns => ns.map(n => n.textContent.replace(/\s+/g, " ").trim()));
    ok(/pending/.test(rows[0]), "newest first, which is the one waiting");
    ok(/approved/.test(rows[1]), "then the older one");
    ok(!/Bluewave/.test(await page.textContent("#kbCard")),
       "and another customer's request is not on this page");
    await page.click("#kbCard [data-kbopen]");
    await page.waitForFunction(() => document.getElementById("kbText"));
    ok(await page.isVisible("#kbText"), "the link opens the request in the queue");
  }

  console.log("A customer with none");
  {
    await open({ api: { "/api/dashboard/admin/kb": {
      requests: [{ id: "x", status: "pending", customer_id: "someone-else",
                   business_name: "Other", created_at: "2026-12-18T15:00:00Z" }] } } });
    await page.evaluate(() => wireKb());
    ok(await page.isHidden("#kbCard"), "no card at all");
  }

  console.log("Nothing from the API is trusted as markup");
  {
    const nasty = { ...ONE, request: { ...ONE.request,
      pasted_text: "<script>window.pwned=1<\/script>", urls: [] } };
    await open({ api: { "/api/dashboard/admin/kb": LIST, [`/api/dashboard/admin/kb/${ID}`]: nasty } });
    await page.evaluate(id => kbOpen(id), ID);
    eq(await page.evaluate(() => window.pwned), undefined, "a script in a field does not run");
    ok(/&lt;script&gt;|<script>/.test(await page.$eval("#kbBody", e => e.innerHTML)) === true,
       "it is shown as text");
  }

  eq(errs, [], "no page errors anywhere");
  await browser.close();
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
