/* admin/index.html, the Reviews tab, in Chromium (offline), api() faked.
 *   node tests/admin-reviews.test.js
 *
 * Reviews arrive from customers and sit as pending; nothing a customer
 * writes reaches the website by being written. Approving is what publishes
 * it (reviews.js -> approved.json), and until this screen existed there was
 * no way to approve one at all: the API has been there since the review ask
 * shipped, with nothing to call it.
 *
 * The one that matters most is the same as the knowledge base queue's: the
 * tab hides when the feature is off, because an empty list and a list that
 * cannot be reached look identical and only one of them means nobody is
 * waiting on us.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };

const html = fs.readFileSync(path.join(__dirname, "..", "admin", "index.html"), "utf8");
const style = /<style>([\s\S]*?)<\/style>/.exec(html)[1];
const js = /(\/\* ---------------- reviews ----------------[\s\S]*?)\/\* ---------------- end reviews ---------------- \*\//.exec(html)[1];

console.log("Wired into the page");
ok(/<button type="button" data-tab="reviews" id="rvTab" hidden>Reviews <span class="pill" id="rvCount" hidden><\/span><\/button>/.test(html),
   "the tab is in the nav, hidden until the list answers");
ok(/<section id="tab-reviews" hidden>/.test(html), "and it has a section of its own");
ok(/"kb", "reviews", "money"/.test(html) && /reviews: loadReviews/.test(html),
   "showTab knows how to show it and what to load");
ok(/\n  rvCount\(\);\n/.test(html) && /setInterval\(rvCount, 5 \* 60 \* 1000\)/.test(html),
   "the count runs at sign-in and again every few minutes, like the KB pill");
ok(/"kb", "reviews", "money", "notif", "features", "health"\]\.includes\(want\)/.test(html),
   "#reviews in the address bar opens it");

const P = "11111111-1111-4111-8111-111111111111";
const A = "22222222-2222-4222-8222-222222222222";
const LIST = {
  disclosure: "Received bonus minutes for leaving a review.",
  reviews: [
    { id: P, customer_id: "c-1", rating: 5, testimonial: "They answered every call while we were on a roof.\nTwo jobs booked the first week.",
      display_name: "Sadjad", business_name: "Piaz", city: "Toronto", status: "pending",
      photo_type: "image/jpeg", has_photo: true, minutes_credited: 50,
      consent_version: "2026-12-23.1", consent_at: "2026-12-22T19:00:00Z", created_at: "2026-12-22T19:00:00Z" },
    { id: A, customer_id: "c-2", rating: 4, testimonial: "Good.", display_name: "Dana",
      business_name: "Bluewave", status: "approved", has_photo: false, minutes_credited: 50,
      consent_version: "2026-12-23.1", consent_at: "2026-12-20T10:00:00Z", created_at: "2026-12-20T10:00:00Z",
      reviewed_by: "amir@voicecaptures.com", reviewed_at: "2026-12-21T09:00:00Z", published_at: "2026-12-21T09:00:00Z" },
  ],
};

/* The real block, the helpers it leans on, and an api() that records every
   call and answers from a script. */
const page0 = (opts = {}) => `<!doctype html><style>${style}</style>
<body>
<nav id="tabs"><button type="button" data-tab="reviews" id="rvTab" hidden>Reviews <span class="pill" id="rvCount" hidden></span></button></nav>
<section id="tab-reviews"><div class="card" id="rvBody"></div></section>
<script>
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const fmtWhen = iso => new Date(iso).toLocaleString("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
window.sent = [];
const OPTS = ${JSON.stringify(opts)};
window.prompt = () => OPTS.reason === undefined ? "" : OPTS.reason;
let LIST = ${JSON.stringify(LIST)};
async function api(path, o) {
  const method = (o && o.method) || "GET";
  window.sent.push({ path, method, body: o && o.body ? JSON.parse(o.body) : null });
  if (OPTS.off) { const e = new Error("Not found"); e.status = 404; throw e; }
  if (method === "GET") return JSON.parse(JSON.stringify(LIST));
  if (OPTS.conflict) { const e = new Error("This review is approved."); e.status = 409; throw e; }
  // The server moved it; the next GET says so.
  const id = path.split("/")[5], what = path.split("/")[6];
  const row = LIST.reviews.find(r => r.id === id);
  if (row) row.status = what === "approve" ? "approved" : what === "reject" ? "rejected" : "unpublished";
  return { ok: true };
}
${js}
</script>`;

(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const errs = [];
  const open = async (opts) => {
    const p = await browser.newPage();
    p.on("pageerror", e => errs.push(e.message));
    await p.setContent(page0(opts));
    return p;
  };

  console.log("\nWhen reviews are switched off");
  {
    const p = await open({ off: true });
    await p.evaluate(() => rvCount());
    eq(await p.$eval("#rvTab", n => n.hidden), true,
       "the tab hides: a list we cannot reach is not an empty list");
    await p.close();
  }

  console.log("\nThe list");
  {
    const p = await open({});
    await p.evaluate(() => rvCount());
    eq(await p.$eval("#rvTab", n => n.hidden), false, "the tab appears once the list answers");
    eq(await p.$eval("#rvCount", n => ({ hidden: n.hidden, text: n.textContent })),
       { hidden: false, text: "1" }, "the pill counts the ones waiting on us, not all of them");

    await p.evaluate(() => loadReviews());
    const text = await p.textContent("#rvBody");
    ok(/They answered every call while we were on a roof/.test(text), "the review is there to read in full");
    ok(/Sadjad/.test(text) && /Piaz/.test(text) && /Toronto/.test(text), "with who wrote it");
    ok(/\u2605\u2605\u2605\u2605\u2605/.test(text), "...and what they gave it");
    ok(/photo attached/.test(text), "...and that there is a photo");
    /* Publishing somebody's words is the one thing here that cannot be
       undone quietly, so what they agreed to is on screen before the
       button that does it. */
    ok(/Agreed/.test(text) && text.includes(LIST.reviews[0].consent_version),
       "what they agreed to, and which wording");
    ok(/Received bonus minutes for leaving a review/.test(text),
       "and what every published review carries");
    ok(/50 minutes credited/.test(text), "the minutes they were given");

    const buttons = await p.$$eval("#rvBody [data-rv-go]", n => n.map(b => b.getAttribute("data-rv-go") + ":" + b.textContent));
    eq(buttons, ["approve:Approve", "reject:Decline", "unpublish:Take down"],
       "pending can be approved or declined; what is published can be taken down");
    await p.close();
  }

  console.log("\nApproving and declining");
  {
    const p = await open({});
    await p.evaluate(() => rvCount());
    await p.evaluate(() => loadReviews());
    await p.click(`[data-rv-go="approve"][data-rv="${P}"]`);
    await p.waitForTimeout(120);
    const posts = await p.evaluate(() => window.sent.filter(s => s.method === "POST"));
    eq(posts.map(x => x.path), [`/api/dashboard/admin/reviews/${P}/approve`],
       "Approve posts to the review it is on, once");
    ok(/published/.test(await p.textContent("#rvBody")), "...and the list comes back saying so");
    await p.close();
  }
  {
    const p = await open({ reason: "Names a competitor." });
    await p.evaluate(() => rvCount());
    await p.evaluate(() => loadReviews());
    await p.click(`[data-rv-go="reject"][data-rv="${P}"]`);
    await p.waitForTimeout(120);
    const posts = await p.evaluate(() => window.sent.filter(s => s.method === "POST"));
    eq(posts.map(x => x.body), [{ reason: "Names a competitor." }],
       "Decline carries the reason, which is ours and not the customer's to see");
    await p.close();
  }
  {
    /* Changed their mind at the prompt: nothing should have happened. */
    const p = await open({ reason: null });
    await p.evaluate(() => { window.prompt = () => null; });
    await p.evaluate(() => rvCount());
    await p.evaluate(() => loadReviews());
    await p.click(`[data-rv-go="reject"][data-rv="${P}"]`);
    await p.waitForTimeout(120);
    eq(await p.evaluate(() => window.sent.filter(s => s.method === "POST").length), 0,
       "cancelling the reason sends nothing");
    await p.close();
  }

  console.log("\nWhen somebody else got there first");
  {
    const p = await open({ conflict: true });
    await p.evaluate(() => rvCount());
    await p.evaluate(() => loadReviews());
    await p.click(`[data-rv-go="approve"][data-rv="${P}"]`);
    await p.waitForTimeout(120);
    /* A 409 says what the review is now. Repeating that is more use than
       "something went wrong". */
    ok(/This review is approved\./.test(await p.textContent("#rvBody")),
       "the server's own words are shown");
    eq(await p.$eval(`[data-rv-go="approve"][data-rv="${P}"]`, n => n.disabled), false,
       "...and the button comes back, since the list may have moved under us");
    await p.close();
  }

  eq(errs, [], "no page errors anywhere");
  await browser.close();
  console.log(`\n${pass} checks passed`);
})();
