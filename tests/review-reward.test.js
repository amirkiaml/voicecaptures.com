/* The review ask on the dashboard, behind REVIEW_REWARD (default off).
 *   node tests/review-reward.test.js
 *
 * ops/queued-review-reward-announcements-2026-12-14.md part A. The Dashboard
 * decides who is asked; this draws the ask, takes the review and sends it.
 *
 * Three things here matter more than the rest.
 *
 * The minutes must never be conditioned on what the review says: one button
 * for one star and for five, and no wording that asks for a good one. An
 * incentive that bends what somebody writes buys a testimonial nobody can
 * publish, and the FTC rule and the Competition Bureau both say so.
 *
 * The consent sentence must be the API's, and its version must go back with
 * the submission: a page that wrote its own would be recording agreement to
 * words nobody saw.
 *
 * A 404 must draw nothing. While the Dashboard's flag is off, every
 * customer's GET is a 404, and an error on a dashboard is worse than silence.
 */
const fs = require("fs"), path = require("path"), cp = require("child_process");
const assert = require("assert"), vm = require("vm");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };

const root = path.join(__dirname, "..");
const PAGE = path.join(root, "dashboard", "index.html");
const original = fs.readFileSync(PAGE);
const js = fs.readFileSync(path.join(root, "dashboard", "review-reward.js"), "utf8");
const py = fs.readFileSync(path.join(root, "review_reward.py"), "utf8");
const CSS = /CSS = """([\s\S]*?)"""/.exec(py)[1];

new vm.Script(js, { filename: "review-reward.js" });
ok(true, "dashboard/review-reward.js parses");

/* --------------------------------------------------------------- build --- */
function build(env) {
  try {
    const r = cp.spawnSync("python3", ["build.py"],
      { cwd: root, env: { ...process.env, ...env }, encoding: "utf8" });
    return { status: r.status, out: (r.stdout || "") + (r.stderr || ""),
             html: fs.readFileSync(PAGE, "utf8") };
  } finally { fs.writeFileSync(PAGE, original); }
}

console.log("The flag");
{
  /* On since 20 December, in the code rather than in the environment: a
     build.py run without the variable strips the ask back out, so a default
     of False would mean the next ordinary build quietly took it down. */
  ok(/^DEFAULT = True$/m.test(py), "on by default");
  ok(/"0", "false", "no", "off"/.test(py) && /"1", "true", "yes", "on"/.test(py),
     "and the environment can force it either way");
  /* The committed page carries the ask, so an ordinary build leaves it
     alone and =0 is the way back. */
  const plain = build({});
  eq(plain.html, original.toString("utf8"),
     "an ordinary build leaves the committed page alone");

  const off = build({ REVIEW_REWARD: "0" });
  ok(!off.html.includes("review-reward.js"), "off: the client is not referenced");
  ok(!off.html.includes("rvwMount") && !off.html.includes("loadReviewAsk"),
     "and nothing of it is left on the page");

  const on = build({ REVIEW_REWARD: "1" });
  eq(on.status, 0, "on: the build runs");
  eq(on.html, original.toString("utf8"),
     "on: the same page again, so off and on are a round trip");
  eq(on.html.split("review-reward.js").length - 1, 1, "one script tag");
  eq(on.html.split('id="rvwMount"').length - 1, 1, "one mount");
  eq(on.html.split("loadReviewAsk();").length - 1, 1, "called once");
  ok(on.html.indexOf('id="rvwMount"') < on.html.indexOf('class="card hero"'),
     "the ask is above the cards, not below the fold");
  ok(on.html.indexOf("loadReviewAsk();") > on.html.indexOf("loadV2();"),
     "and it is called after the dashboard has a session, not before");

  /* Built twice must not stack, and a page that has been stripped must come
     back identical. */
  const again = build({ REVIEW_REWARD: "1" });
  eq(again.html, on.html, "building twice changes nothing");
  fs.writeFileSync(PAGE, off.html);
  const restored = build({ REVIEW_REWARD: "1" });
  eq(restored.html, original.toString("utf8"),
     "and a stripped page is put back exactly as it was");
  fs.writeFileSync(PAGE, original);
}

console.log("The page moving stops the build");
{
  for (const [what, gone] of [["the header", "  </header>"], ["the load call", "    loadV2();"]]) {
    fs.writeFileSync(PAGE, original.toString("utf8").replace(gone, "// gone"));
    const b = build({ REVIEW_REWARD: "1" });
    fs.writeFileSync(PAGE, original);
    ok(b.status !== 0 && /REVIEW_REWARD/.test(b.out),
       `${what} moving stops the build rather than shipping a flag that does nothing`);
  }
}

console.log("Nothing here asks for a good review");
{
  /* The copy this file ships with, and every sentence it can draw. */
  const copy = /var COPY = \{([\s\S]*?)\n  \};/.exec(js)[1];
  for (const bad of [/\bhappy\b/i, /\blove\b/i, /5[- ]star/i, /positive/i,
                     /if you (?:like|enjoy)/i, /great review/i])
    ok(!bad.test(copy), `no "${bad.source}" in the words it ships`);
  ok(/whatever it says/.test(copy),
     "and it says the minutes come whatever the review says");
  /* One submit button, not one per sentiment. */
  eq((js.match(/type="submit"/g) || []).length, 1, "one way to send a review");
}

/* ------------------------------------------------------------ in a page --- */
/* TorontoLeads reviews.js, read on 20 December: the GET's own answer, with
   its own constants. If this drifts from the server the form breaks, which
   is the point of copying it rather than inventing one. */
const ANSWER = {
  show: true, reward_minutes: 50,
  disclosure: "Received bonus minutes for leaving a review.",
  consent: { version: "2026-12-23.1",
             text: "I agree that VoiceCaptures may publish this review with my name, business name and photo on its website and social media. I can ask for it to be removed at any time." },
  prefill: { display_name: "", business_name: "The BBQ" },
  limits: { testimonial: 1000, photo_mb: 1, photo_types: ["image/png", "image/jpeg", "image/webp"] },
  copy: { title: "Tell us how it's going: get 50 bonus minutes",
          body: "Leave a review of VoiceCaptures for our website. You get 50 bonus minutes for any honest review, good or bad. We only publish it with your OK below." },
};

const harness = (answer, post) => `<!doctype html><meta charset="utf-8">
<style>${CSS}</style><body><div id="rvwMount"></div>
<script>
window.sent = [];
const GET = ${JSON.stringify(answer).replace(/<\//g, "<\\/")};
const POST = ${JSON.stringify(post || { ok: true, data: { minutes_credited: 50, message: "Thank you! 50 bonus minutes are on your account." } }).replace(/<\//g, "<\\/")};
window.loadV2Bill = () => { window.reloaded = (window.reloaded || 0) + 1; };
window.api = async function (p, o) {
  const method = (o && o.method) || "GET";
  window.sent.push({ p, method, body: o && o.body ? JSON.parse(o.body) : null });
  if (method === "GET") {
    if (!GET) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => GET };
  }
  /* status 0 is how the page's own api() surfaces a lapsed session: it
     throws, and review-reward's send() catches it. */
  if (POST.signedOut) throw new Error("Signed out");
  return { ok: POST.ok !== false, status: POST.ok === false ? 400 : 200,
           json: async () => POST.data || {} };
};
</script>
<script>${js}</script>`;

(async () => {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH
    ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const errs = [];
  /* Served from an origin rather than set as content: a page built with
     setContent has an opaque origin, and localStorage throws there. The
     draft and the once-answered flag both live in localStorage, so a test
     without an origin cannot see either. */
  const ORIGIN = "http://review.test";
  const page = async (answer, post, before) => {
    const p = await browser.newPage();
    p.on("pageerror", e => errs.push(e.message));
    await p.route(ORIGIN + "/**", r =>
      r.fulfill({ contentType: "text/html; charset=utf-8", body: harness(answer, post) }));
    if (before) await p.addInitScript(before.fn, before.arg);
    await p.goto(ORIGIN + "/");
    return p;
  };
  const open = async (answer, post) => {
    const p = await page(answer, post);
    await p.evaluate(() => window.loadReviewAsk());
    await p.waitForTimeout(60);
    return p;
  };

  console.log("\nWhen there is nobody to ask");
  for (const [what, answer] of [
    ["a 404 (the Dashboard's flag is off)", null],
    ["show: false", { show: false }],
    ["already reviewed", { show: false, submitted: true, status: "in_review" }],
    ["dismissed before", { show: false, dismissed: true }],
  ]) {
    const p = await open(answer);
    eq(await p.$eval("#rvwMount", e => e.innerHTML), "", `${what}: nothing is drawn`);
    await p.close();
  }

  console.log("\nThe ask");
  {
    const p = await open(ANSWER);
    const t = await p.textContent("#rvwCard");
    ok(/50 bonus minutes/.test(t), "it says how many minutes");
    ok(/any honest review, good or bad/.test(t),
       "in the server's own words, which say any honest review");
    eq(await p.$$eval("#rvwCard .btn, #rvwCard .btn-ghost", b => b.map(x => x.textContent)),
       ["Leave a review", "Not now"], "two ways out of it, and only two");
    await p.close();
  }

  console.log("\nThe form");
  {
    const p = await open(ANSWER);
    await p.click("#rvwOpen");
    /* Optional since 24 Dec 2026: a reviewer can be a person rather than a
       business, and the card leaves the line out when it is blank. */
    eq(await p.$eval("#rvwBiz", i => i.required), false,
       "the business name is not required");
    ok(/optional/i.test(await p.$eval("#rvwBiz",
         i => i.closest("label").querySelector("span").textContent)),
       "and its label says so, as the city's does");
    eq(await p.$eval("#rvwName", i => i.required), true,
       "the name still is");
    eq(await p.$eval("#rvwBiz", i => i.value), "The BBQ",
       "the business name is filled in, and editable");
    eq(await p.$eval("#rvwName", i => i.value), "",
       "the server sends no name, so the field is empty rather than guessed at");
    eq(await p.$eval("#rvwQuote", i => i.maxLength), 1000,
       "the review is capped where the server caps it");
    ok(await p.$("#rvwPhoto"), "a photo can be attached, since the server takes one");
    eq(await p.$eval("#rvwPhoto", i => i.accept), "image/png,image/jpeg,image/webp",
       "of the types it accepts, and no others");
    /* It used to show what a published card would carry, before they agreed
       to it. The cards stopped carrying it on 24 Dec 2026, so the form no
       longer promises it; the API still sends `disclosure` and this ignores
       it. */
    ok(!/Received bonus minutes for leaving a review/.test(
         await p.textContent("#rvwCard")),
       "the form promises no line the published card does not carry");
    eq(await p.$$eval(".rvw-star input", s => s.length), 5, "five stars");
    eq(await p.$$eval(".rvw-star input:checked", s => s.length), 0, "none picked for them");
    eq(await p.textContent(".rvw-consent"), ANSWER.consent.text,
       "the consent sentence is the API's, word for word");
    eq(await p.$eval(".rvw-consent input", i => i.checked), false, "unticked");

    /* Nothing goes without a rating, words, a name, and the tick. */
    await p.click("#rvwGo");
    ok(/rating/i.test(await p.textContent("#rvwMsg")), "no rating: it says so");
    await p.click('.rvw-star input[value="2"]');
    await p.click("#rvwGo");
    ok(/line or two/i.test(await p.textContent("#rvwMsg")), "no words: it says so");
    await p.fill("#rvwQuote", "It answers when I cannot. The hours took a week to get right.");
    await p.fill("#rvwName", "Sam Patel");
    await p.fill("#rvwCity", "Toronto");
    await p.click("#rvwGo");
    ok(/tick the box/i.test(await p.textContent("#rvwMsg")),
       "no consent: it says so, and nothing is sent");
    eq(await p.evaluate(() => window.sent.filter(x => x.method === "POST").length), 0,
       "really nothing");

    await p.click(".rvw-consent input");
    await p.click("#rvwGo");
    await p.waitForTimeout(80);
    const posts = await p.evaluate(() => window.sent.filter(x => x.method === "POST"));
    eq(posts.length, 1, "one POST");
    eq(posts[0].p, "/api/dashboard/v2/review", "to the review endpoint");
    eq(posts[0].body, { rating: 2,
      testimonial: "It answers when I cannot. The hours took a week to get right.",
      display_name: "Sam Patel", business_name: "The BBQ", city: "Toronto",
      consent: true, consent_version: "2026-12-23.1" },
      "in the fields the server reads, with the tick and the version of the "
      + "words that were ticked");
    ok(/50 bonus minutes/.test(await p.textContent("#rvwMount")),
       "then it says the minutes have landed, from minutes_credited");
    eq(await p.evaluate(() => window.reloaded || 0), 1,
       "and the minutes meter is reloaded, since it is now behind");
    await p.close();
  }

  console.log("\nTwo stars are worth the same as five");
  {
    /* The reward is for an honest review, not a good one. Same button, same
       path, same reward, whatever the rating. */
    const seen = [];
    for (const rating of [1, 5]) {
      const p = await open(ANSWER);
      await p.click("#rvwOpen");
      await p.click(`.rvw-star input[value="${rating}"]`);
      await p.fill("#rvwQuote", "A line about how it is going.");
      await p.fill("#rvwName", "Sam Patel");
      await p.click(".rvw-consent input");
      await p.click("#rvwGo");
      await p.waitForTimeout(80);
      seen.push(await p.evaluate(() => {
        const post = window.sent.filter(x => x.method === "POST")[0];
        return { path: post.p, text: document.getElementById("rvwMount").textContent };
      }));
      await p.close();
    }
    eq(seen[0].path, seen[1].path, "one star and five go the same way");
    eq(seen[0].text, seen[1].text, "and are told the same thing afterwards");
  }

  console.log("\nSaying no");
  {
    const p = await open(ANSWER);
    await p.click("#rvwNo");
    await p.waitForTimeout(60);
    eq(await p.$eval("#rvwMount", e => e.innerHTML), "", "the ask goes");
    const posts = await p.evaluate(() => window.sent.filter(x => x.method === "POST"));
    eq(posts.map(x => x.p), ["/api/dashboard/v2/review/dismiss"],
       "and the Dashboard is told, so it never asks again");
    await p.close();
  }

  console.log("\nWhen the server refuses");
  {
    const p = await open(ANSWER, { ok: false, data: { error: "That line is not eligible." } });
    await p.click("#rvwOpen");
    await p.click('.rvw-star input[value="5"]');
    await p.fill("#rvwQuote", "Worth it.");
    await p.fill("#rvwName", "Sam Patel");
    await p.click(".rvw-consent input");
    await p.click("#rvwGo");
    await p.waitForTimeout(80);
    eq(await p.textContent("#rvwMsg"), "That line is not eligible.",
       "the server's own words");
    eq(await p.$eval("#rvwGo", b => b.disabled), false,
       "and the button comes back, so it can be tried again");
    await p.close();
  }

  console.log("\nNothing from the API is drawn as markup");
  {
    const p = await open({ ...ANSWER,
      consent: { version: "v1", text: "<img src=x onerror=window.pwned=1>Agree?" },
      prefill: { display_name: '"><script>window.pwned=1<\/script>', business_name: "X" },
      limits: ANSWER.limits });
    await p.click("#rvwOpen");
    await p.waitForTimeout(60);
    eq(await p.evaluate(() => window.pwned), undefined, "nothing runs");
    eq(await p.$eval("#rvwName", i => i.value), '"><script>window.pwned=1<\/script>',
       "and the value is in the field as text");
    await p.close();
  }

  console.log("\nA photo, when one is attached");
  {
    const p = await open(ANSWER);
    await p.click("#rvwOpen");
    await p.setInputFiles("#rvwPhoto", {
      name: "logo.png", mimeType: "image/png",
      buffer: Buffer.from("89504e470d0a1a0a0000000d49484452", "hex") });
    ok(/logo\.png/.test(await p.textContent("#rvwPhotoNote")),
       "the file is named back, so it is clear one is attached");
    await p.click('.rvw-star input[value="5"]');
    await p.fill("#rvwQuote", "Worth it.");
    await p.fill("#rvwName", "Sam Patel");
    await p.click(".rvw-consent input");
    await p.click("#rvwGo");
    await p.waitForTimeout(120);
    const body = await p.evaluate(() => window.sent.filter(x => x.method === "POST")[0].body);
    eq(body.photo.type, "image/png", "it goes as the type the server named");
    ok(/^[A-Za-z0-9+/=]+$/.test(body.photo.data),
       "base64, with no data: prefix for the server to strip");
    await p.close();
  }

  console.log("\nA photo the server would refuse");
  {
    const p = await open(ANSWER);
    await p.click("#rvwOpen");
    await p.setInputFiles("#rvwPhoto", {
      name: "big.png", mimeType: "image/png", buffer: Buffer.alloc(1024 * 1024 + 1) });
    await p.click('.rvw-star input[value="5"]');
    await p.fill("#rvwQuote", "Worth it.");
    await p.fill("#rvwName", "Sam Patel");
    await p.click(".rvw-consent input");
    await p.click("#rvwGo");
    await p.waitForTimeout(120);
    ok(/over 1 MB/.test(await p.textContent("#rvwMsg")),
       "is refused here, with the server's own limit, rather than after the upload");
    eq(await p.evaluate(() => window.sent.filter(x => x.method === "POST").length), 0,
       "and nothing is sent");
    await p.close();
  }

  /* ------------------------------------------------ the three bugs --- */
  console.log("\nA draft that outlives the session");
  {
    const p = await open(ANSWER);
    await p.click("#rvwOpen");
    await p.fill("#rvwQuote", "They answered every call while we were on a roof.");
    await p.fill("#rvwName", "Sadjad");
    await p.click('#rvwStars input[value="5"]');
    await p.waitForTimeout(40);
    const kept = await p.evaluate(() => JSON.parse(localStorage.getItem("vc-review-draft") || "{}"));
    const line = Object.keys(kept)[0];
    eq(kept[line].rvwQuote, "They answered every call while we were on a roof.",
       "what is typed is written down as it is typed");
    eq(kept[line].rating, 5, "...the rating with it");

    /* The session lapses while the form sits open. The page's api() throws
       and sends them to the login screen; the words must not go too. */
    await p.evaluate(() => { window.__post = true; });
    await p.close();

    const back = await page(ANSWER, null, {
      fn: d => { try { localStorage.setItem("vc-review-draft", d); } catch (e) {} },
      arg: JSON.stringify(kept) });
    await back.evaluate(() => window.loadReviewAsk());
    await back.waitForTimeout(60);
    await back.click("#rvwOpen");
    await back.waitForTimeout(40);
    eq(await back.inputValue("#rvwQuote"), "They answered every call while we were on a roof.",
       "coming back, the review is still in the box");
    eq(await back.inputValue("#rvwName"), "Sadjad", "...and so is the name");
    eq(await back.$eval('#rvwStars input[value="5"]', n => n.checked), true, "...and the rating");
    ok(/kept what you had typed/i.test(await back.textContent("#rvwMsg")), "...and it says so");
    await back.close();
  }

  {
    const p = await open(ANSWER, { signedOut: true });
    await p.click("#rvwOpen");
    await p.fill("#rvwQuote", "Worth it.");
    await p.fill("#rvwName", "Sadjad");
    await p.fill("#rvwBiz", "Piaz");
    await p.click('#rvwStars input[value="4"]');
    await p.click("#rvwConsent");
    await p.click("#rvwGo");
    await p.waitForTimeout(80);
    ok(/sign-in expired/i.test(await p.textContent("#rvwMsg")),
       "a send that fails on a lapsed session says so, rather than 'try again in a moment'");
    eq(await p.inputValue("#rvwQuote"), "Worth it.", "...and the review is still on screen");
    await p.close();
  }

  console.log("\nA photo off a phone");
  {
    const p = await open(ANSWER);
    await p.click("#rvwOpen");
    /* 2400x2400 of noise: a few megabytes as PNG, far past the server's 1 MB,
       and the shape of what a phone camera produces. */
    const big = await p.evaluate(async () => {
      const c = document.createElement("canvas");
      c.width = c.height = 2400;
      const x = c.getContext("2d");
      const img = x.createImageData(2400, 2400);
      for (let i = 0; i < img.data.length; i += 4) {
        img.data[i] = (i * 7) % 255; img.data[i + 1] = (i * 13) % 255;
        img.data[i + 2] = (i * 29) % 255; img.data[i + 3] = 255;
      }
      x.putImageData(img, 0, 0);
      const blob = await new Promise(r => c.toBlob(r, "image/png"));
      const file = new File([blob], "phone.png", { type: "image/png" });
      const dt = new DataTransfer();
      dt.items.add(file);
      document.getElementById("rvwPhoto").files = dt.files;
      document.getElementById("rvwPhoto").dispatchEvent(new Event("change"));
      return blob.size;
    });
    ok(big > 1048576, `the test's own photo is over the limit (${(big / 1048576).toFixed(1)} MB)`);

    await p.fill("#rvwQuote", "Good.");
    await p.fill("#rvwName", "Sadjad");
    await p.fill("#rvwBiz", "Piaz");
    await p.click('#rvwStars input[value="5"]');
    await p.click("#rvwConsent");
    await p.click("#rvwGo");
    await p.waitForTimeout(600);
    const sent = await p.evaluate(() => window.sent.filter(x => x.method === "POST" && x.body && x.body.photo));
    eq(sent.length, 1, "it goes through instead of being refused");
    eq(sent[0].body.photo.type, "image/jpeg", "...as a JPEG the browser made");
    const bytes = Math.ceil(sent[0].body.photo.data.length * 3 / 4);
    ok(bytes < 1048576, `...and under the server's 1 MB (${Math.round(bytes / 1024)} KB)`);
    ok(/thank you/i.test(await p.textContent("#rvwMount")),
       "...and the thank-you is what they see, not a complaint about the size");
    await p.close();
  }

  console.log("\nOnce it has been answered, it is answered");
  for (const [what, act] of [
    ["submitted", async p => {
      await p.click("#rvwOpen");
      await p.fill("#rvwQuote", "Good."); await p.fill("#rvwName", "S");
      await p.fill("#rvwBiz", "P"); await p.click('#rvwStars input[value="5"]');
      await p.click("#rvwConsent"); await p.click("#rvwGo"); await p.waitForTimeout(120);
    }],
    ["dismissed", async p => { await p.click("#rvwLater"); await p.waitForTimeout(60); }],
  ]) {
    const p = await open(ANSWER);
    await act(p);
    const done = await p.evaluate(() => JSON.parse(localStorage.getItem("vc-review-done") || "{}"));
    /* A submit is final. A dismiss records which ask it waved away, so a
       later one can still get through. */
    eq(Object.values(done), [what === "submitted"
        ? { submitted: true } : { dismissed_ask: 1 }],
       `${what}: written down on this browser`);

    /* The server is asked again and says show: true -- the case he hit, where
       the banner came back on a reload after a review had gone in. It is not
       drawn anyway. */
    const again = await page(ANSWER, null, {
      fn: d => { try { localStorage.setItem("vc-review-done", d); } catch (e) {} },
      arg: JSON.stringify(done) });
    await again.evaluate(() => window.loadReviewAsk());
    await again.waitForTimeout(80);
    eq(await again.$eval("#rvwMount", e => e.innerHTML), "",
       `${what}: nothing is drawn on the next load, whatever the server says`);
    await again.close();
  }

  console.log("\nA review with no business");
  {
    const sent = [];
    const q = await open(ANSWER, { ok: true, data: { minutes_credited: 50 } });
    await q.exposeFunction("__note", b => sent.push(b));
    await q.evaluate(() => {
      window.api = async function (path, o) {
        if (o && o.method === "POST" && o.body) window.__note(JSON.parse(o.body));
        return { ok: true, status: 200, json: async () => ({ minutes_credited: 50 }) };
      };
    });
    await q.click("#rvwOpen");
    await q.fill("#rvwQuote", "It takes my calls while I am on site.");
    await q.fill("#rvwName", "Sam Patel");
    await q.fill("#rvwBiz", "");                    // left blank on purpose
    await q.fill("#rvwCity", "Toronto");
    await q.click('#rvwStars input[value="5"]');
    await q.click("#rvwConsent");
    await q.click("#rvwGo"); await q.waitForTimeout(160);
    eq(sent.length, 1, "it sends with the business left blank");
    eq(sent[0].business_name, "", "...carrying an empty business name");
    eq(sent[0].display_name, "Sam Patel", "...and the name");
    /* The send going through is itself the proof that nothing stopped it to
       ask for a business: on success the form is replaced by the thank-you,
       so there is no message left to read. */
    ok(/Thank you/i.test(await q.textContent("#rvwMount")),
       "and it lands on the thank-you rather than an error");
    await q.close();

    /* A missing name is still refused. */
    const r = await open(ANSWER);
    await r.click("#rvwOpen");
    await r.fill("#rvwQuote", "Good."); await r.fill("#rvwBiz", "The BBQ");
    await r.click('#rvwStars input[value="5"]');
    await r.click("#rvwConsent"); await r.click("#rvwGo");
    await r.waitForTimeout(120);
    ok(/name/i.test(await r.textContent("#rvwMsg")), "a missing name still stops it");
    await r.close();
  }

  console.log("\nThe consent sentence");
  {
    /* It is the API's sentence, rendered as it arrives: nothing in the
       module may carry a copy of it, or we record agreement to words that
       were never on screen. */
    ok(!/I agree that VoiceCaptures/.test(js),
       "no consent wording is written into the module");
    ok(!/20\d\d-\d\d-\d\d\.\d/.test(js),
       "and no consent version either");

    const V2 = { version: "2026-12-30.1",
      text: "I agree that VoiceCaptures may publish this review with my name, business name, photo and city on its website, social media and in advertising. I can ask for it to be removed at any time." };

    /* The sentence moved while the form sat open. The server refuses that
       submit with the new wording attached. */
    const p = await open(ANSWER, { ok: false, data: { consent: V2,
      error: "The consent text has changed." } });
    await p.click("#rvwOpen");
    await p.fill("#rvwQuote", "It answers when I cannot.");
    await p.fill("#rvwName", "Sam Patel"); await p.fill("#rvwBiz", "The BBQ");
    await p.fill("#rvwCity", "Toronto");
    await p.click('#rvwStars input[value="4"]');
    /* The line under the box went on 24 Dec 2026, when the cards stopped
       carrying the sentence it was promising. */
    eq((await p.$$(".rvw-consent ~ .rvw-note")).length, 0,
       "nothing under the consent box promises a line the cards do not show");
    ok(!(await p.textContent("#rvwCard")).includes("If we publish it"),
       "and the old wording is gone from the form");
    const was = await p.textContent(".rvw-consent span");
    ok(/my name, business name and photo/.test(was),
       "the form opens with the version the server sent");
    await p.click("#rvwConsent");
    await p.click("#rvwGo"); await p.waitForTimeout(140);

    eq(await p.textContent(".rvw-consent span"), V2.text,
       "the refusal puts the new sentence on screen");
    eq(await p.$eval("#rvwConsent", e => e.checked), false,
       "and takes the tick off, since it was given to the old one");
    ok(/tick the box again/.test(await p.textContent("#rvwMsg")),
       "and asks for it again in so many words");

    /* The whole point of patching the label rather than redrawing. */
    eq(await p.$eval("#rvwQuote", e => e.value), "It answers when I cannot.",
       "what they typed is still there");
    eq(await p.$eval("#rvwName", e => e.value), "Sam Patel", "...and the name");
    eq(await p.$eval("#rvwCity", e => e.value), "Toronto", "...and the city");
    eq(await p.$eval('#rvwStars input[value="4"]', e => e.checked), true,
       "...and the rating");
    eq(await p.$eval("#rvwGo", e => e.disabled), false,
       "and the button is live again, so they can send it");

    /* Ticking the new one sends the NEW version, not the one the page
       opened with. */
    const sent = [];
    await p.exposeFunction("__note", b => sent.push(b));
    await p.evaluate(() => {
      const real = window.api;
      window.api = async function (path, o) {
        if (o && o.method === "POST" && o.body) window.__note(JSON.parse(o.body));
        return { ok: true, status: 200, json: async () => ({ minutes_credited: 50 }) };
      };
      window.__realApi = real;
    });
    await p.click("#rvwConsent");
    await p.click("#rvwGo"); await p.waitForTimeout(160);
    eq(sent.length, 1, "it sends once");
    eq(sent[0].consent_version, V2.version,
       "carrying the version of the sentence that was actually shown");
    eq(sent[0].consent, true, "with the tick");
    eq(sent[0].testimonial, "It answers when I cannot.",
       "and the words they wrote before the sentence changed");
    await p.close();

    /* A 400 that is not about consent still reads as it did. */
    const q = await open(ANSWER, { ok: false, data: { error: "Too long." } });
    await q.click("#rvwOpen");
    await q.fill("#rvwQuote", "Good."); await q.fill("#rvwName", "S");
    await q.fill("#rvwBiz", "P"); await q.click('#rvwStars input[value="5"]');
    await q.click("#rvwConsent"); await q.click("#rvwGo");
    await q.waitForTimeout(140);
    eq(await q.textContent("#rvwMsg"), "Too long.",
       "an ordinary refusal still says what the server said");
    eq(await q.$eval("#rvwConsent", e => e.checked), true,
       "and leaves the tick alone");
    await q.close();
  }

  console.log("\nRe-asks (REVIEW_REASK)");
  {
    /* The bug this section exists for: before today a dismiss wrote a flat
       "done" and every later ask the server made was swallowed by it. */
    const ask = n => Object.assign({}, ANSWER, {
      ask: n, last_ask: n === 3,
      reward_minutes: n === 3 ? 0 : 50,
      reward: n === 3 ? { type: "free_month" } : { type: "minutes", minutes: 50 },
      disclosure: n === 3 ? "Received a free month for leaving a review."
                          : ANSWER.disclosure,
      copy: n === 3
        ? { title: "One last ask: get a free month",
            body: "Leave a review of VoiceCaptures for our website. We give you a free month, plus applicable tax, once we approve it. This is the last time we'll ask." }
        : ANSWER.copy,
    });
    const withDone = async (d, answer, post) => {
      const q = await page(answer, post, {
        fn: v => { try { localStorage.setItem("vc-review-done", v); } catch (e) {} },
        arg: JSON.stringify({ default: d }) });
      await q.evaluate(() => window.loadReviewAsk());
      await q.waitForTimeout(80);
      return q;
    };
    const drawn = async q => (await q.$eval("#rvwMount", e => e.innerHTML)) !== "";

    let q = await withDone({ dismissed_ask: 1 }, ask(2));
    ok(await drawn(q), "a dismiss of ask 1 does not hide ask 2");
    await q.close();

    q = await withDone({ dismissed_ask: 2 }, ask(2));
    ok(!(await drawn(q)), "but the same ask stays dismissed on a reload");
    await q.close();

    q = await withDone({ dismissed_ask: 3 }, ask(2));
    ok(!(await drawn(q)), "and an older ask never reopens a newer dismiss");
    await q.close();

    q = await withDone({ submitted: true }, ask(3));
    ok(!(await drawn(q)), "a submit ends it for good, on every later ask");
    await q.close();

    /* Browsers that answered before today hold the old flat strings. */
    q = await withDone("dismissed", ask(2));
    ok(await drawn(q), "a dismiss written in the old shape reads as ask 1");
    await q.close();
    q = await withDone("dismissed", ask(1));
    ok(!(await drawn(q)), "...and still hides the ask it was written for");
    await q.close();
    q = await withDone("submitted", ask(3));
    ok(!(await drawn(q)), "an old submit is still final");
    await q.close();

    /* With the flag off there is no ask number, and nothing changes. */
    q = await withDone({ dismissed_ask: 1 }, ANSWER);
    ok(!(await drawn(q)), "with REVIEW_REASK off a dismiss hides it, as before");
    await q.close();

    /* Ask 3: the reward is a month, so nothing may say minutes were added. */
    q = await open(ask(3));
    let t = await q.textContent("#rvwCard");
    ok(/free month/.test(t) && !/bonus minutes/.test(t),
       "the last ask offers a month and does not mention minutes");
    ok(/last time we'll ask/.test(t), "and says it is the last time");
    ok(!/\{minutes\}/.test(t) && !/\b0 bonus\b/.test(t),
       "no placeholder and no zero left in the copy");
    const dis = await q.evaluate(() => window.vcReviewAsk && null);
    eq(dis, null, "the module is still exported");
    await q.close();

    /* A dismiss of ask 3 records 3, not 1. */
    q = await open(ask(3));
    await q.click("#rvwLater"); await q.waitForTimeout(60);
    eq(Object.values(await q.evaluate(() =>
        JSON.parse(localStorage.getItem("vc-review-done") || "{}"))),
       [{ dismissed_ask: 3 }], "a dismiss records the ask it answered");
    await q.close();

    /* The submit answer on the last ask: zero minutes credited. */
    const send = async post => {
      const w = await open(ask(3), post);
      await w.click("#rvwOpen");
      await w.fill("#rvwQuote", "Good."); await w.fill("#rvwName", "S");
      await w.fill("#rvwBiz", "P"); await w.click('#rvwStars input[value="5"]');
      await w.click("#rvwConsent"); await w.click("#rvwGo");
      await w.waitForTimeout(140);
      return w;
    };
    let w = await send({ ok: true, data: { reward: "free_month",
      minutes_credited: 0,
      message: "Thank you. We will add a free month, plus applicable tax, once we approve your review." } });
    t = await w.textContent("#rvwMount");
    ok(/free month/.test(t), "the server's own thank-you is shown");
    ok(!/minutes/.test(t), "and it does not claim minutes were added");
    await w.close();

    /* The server sending no message is the case that used to print
       "0 bonus minutes are on your account." */
    w = await send({ ok: true, data: { reward: "free_month", minutes_credited: 0 } });
    t = await w.textContent("#rvwMount");
    ok(!/minutes/.test(t) && !/\b0\b/.test(t),
       "with no message, the fallback never says 0 minutes were added");
    ok(/free month/.test(t), "it says what they actually get");
    ok(/once we approve/.test(t),
       "and that it lands on approval, since a rejected review gets nothing");
    await w.close();

    /* Asks 1 and 2 are untouched. */
    w = await send({ ok: true, data: { minutes_credited: 50 } });
    await w.close();
    const two = await open(ask(2));
    t = await two.textContent("#rvwCard");
    ok(/50 bonus minutes/.test(t) && !/free month/.test(t),
       "ask 2 still offers minutes");
    await two.close();
  }

  eq(errs, [], "no page errors anywhere");
  await browser.close();
  fs.writeFileSync(PAGE, original);
  console.log(`\n${pass} checks passed`);
})().catch(e => { fs.writeFileSync(PAGE, original); console.error(e); process.exit(1); });
