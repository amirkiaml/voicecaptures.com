/* The demo gate, offline.
 *   node tests/demo-gate.test.js
 *
 * The gate is ON as of 17 December 2026: it is in the committed pages and
 * DEMO_GATE defaults to on, so an ordinary build cannot strip it out. This
 * does two jobs: it guards that, and it drives the built pages in a real
 * browser.
 *
 * The home page needs a server -- it loads /talk.js by absolute path, which
 * on file:// resolves to the filesystem root and silently does not load, so
 * window.vcTalk never exists and the gate has nothing to wrap. That cost an
 * afternoon once; the server is here so it cannot cost another.
 *
 * Nothing leaves the machine: the endpoint and the Vapi SDK are both routed.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const cp = require("child_process"), http = require("http"), os = require("os");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  ✓", m); };

const root = path.join(__dirname, "..");
const ENDPOINT = "https://build.voicecaptures.com/demo-gate";

/* ------------------------------------------------------------- flag --
 * On, in the committed pages AND in the default. Both halves matter: the
 * pages are what the live site serves, and the default is what stops the
 * next unrelated build from quietly stripping the gate back out. */
console.log("Flag");
const gatePy = fs.readFileSync(path.join(root, "demo_gate.py"), "utf8");
ok(/^DEFAULT = True$/m.test(gatePy),
   "the gate defaults to on, so an ordinary build keeps it");
ok(/"0", "false", "no", "off"/.test(gatePy),
   "and DEMO_GATE=0 forces it off, which is how to take it down without a revert");
for (const f of ["index.html", "persian/index.html"]) {
  ok(fs.readFileSync(path.join(root, f), "utf8").includes('id="dg"'),
     `the committed ${f} carries the gate`);
}
/* The notice under the email field. CASL rests on what the person was shown
   when they handed over the address, so it has to be beside the field on
   both pages, in each page's own language, and readable by somebody using a
   screen reader on that field. */
{
  for (const [where, html, want] of [
    ["the home page", fs.readFileSync(path.join(root, "index.html"), "utf8"),
     "We&#39;ll email you about your receptionist. Unsubscribe any time."],
    ["/persian", fs.readFileSync(path.join(root, "persian/index.html"), "utf8"),
     "\u0644\u063a\u0648 \u0627\u0634\u062a\u0631\u0627\u06a9"],
  ]) {
    const note = /<p class="dg-note" id="dg-email-note">([^<]*)<\/p>/.exec(html);
    ok(note, `${where}: the notice is under the email field`);
    ok(note[1].includes(want) || note[1].replace(/'/g, "&#39;").includes(want),
       `${where}: in that page's language -- "${note[1].slice(0, 60)}"`);
    ok(/id="dg-email"[\s\S]{0,200}aria-describedby="dg-email-note"/.test(html),
       `${where}: and the field points at it, so it is read out with the field`);
    ok(html.indexOf('id="dg-email-note"') < html.indexOf('class="dg-go"'),
       `${where}: before the button, not after it`);
  }
}

ok(/^CONSENT_VERSION = "demo-gate-/m.test(gatePy),
   "the consent text is versioned, so a reword is a new version");

/* The privacy page carries the demo paragraph whether the gate is on or
   off. A policy has to be published BEFORE the collecting starts -- not in
   the same commit -- and the sentence is conditional, so it is true on a day
   when the gate is off and nobody has tried the demo. */
{
  const privacy = fs.readFileSync(path.join(root, "privacy/index.html"), "utf8");
  ok(privacy.includes("<strong>If you try our demo</strong>, we keep your email, " +
       "optional phone number and a summary of the demo conversation for 12 " +
       "months, then delete them. If you ticked to receive updates, we keep " +
       "your email until you unsubscribe."),
     "the committed privacy page carries the demo wording, word for word");
  ok(!/demo_gate\.enabled\(\)[^\n]*\n?[^\n]*_DEMO_GATE_PRIVACY|_DEMO_GATE_PRIVACY[\s\S]{0,400}?if demo_gate\.enabled/.test(
       fs.readFileSync(path.join(root, "build-pages.py"), "utf8")),
     "and it is not behind the flag, so flipping the gate cannot forget it");

  /* The reminder emails (ops/nurture-emails-brief-2026-12-20.md, sequences A
     and B) are not sent yet: SELFSERVE_NURTURE is off. The notice goes up
     first, in this PR, because consent rests on what the person was told
     when they gave us the address, and a policy written on the day the first
     email goes out is a policy nobody consented to. */
  ok(privacy.includes("If you build a demo or talk to our assistant on our " +
       "website and give us\n  your email, we may send you a few emails about " +
       "setting up your receptionist.\n  Every email has an unsubscribe link, " +
       "and we stop as soon as you use it."),
     "and the reminder-email sentence, word for word");
}

/* ------------------------------------------------- build with it on --
 * Both builders write over committed files, so snapshot and restore the
 * lot. Restoring one file is how the modular test left flag-on content in
 * the working tree. */
console.log("Build");
const touched = cp.execFileSync("git", ["ls-files", "*.html"], { cwd: root })
  .toString().trim().split("\n").map(f => path.join(root, f))
  .filter(f => fs.existsSync(f));
const before = new Map(touched.map(f => [f, fs.readFileSync(f)]));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dg-"));
let home, fa;
try {
  const env = { ...process.env, DEMO_GATE: "1" };   // explicit; it is also the default
  cp.execFileSync("python3", ["build.py"], { cwd: root, env, stdio: "pipe" });
  cp.execFileSync("python3", ["build_persian.py"], { cwd: root, env, stdio: "pipe" });
  home = fs.readFileSync(path.join(root, "index.html"), "utf8");
  fa = fs.readFileSync(path.join(root, "persian/index.html"), "utf8");
  /* Built twice on purpose: index.html is patched in place and committed, so
     a second build must replace the block rather than add another or skip
     the new one. */
  cp.execFileSync("python3", ["build.py"], { cwd: root, env, stdio: "pipe" });
  const twice = fs.readFileSync(path.join(root, "index.html"), "utf8");
  eq((twice.match(/demo-gate:start/g) || []).length, 1,
     "building twice leaves exactly one gate block, not two");
  eq(twice, home, "and the second build writes the same bytes as the first");
} finally {
  for (const [f, bytes] of before) fs.writeFileSync(f, bytes);
}
eq([...before].filter(([f, b]) => !fs.readFileSync(f).equals(b)).map(
     ([f]) => path.relative(root, f)), [],
   `every committed page (${before.size}) is back as it was`);

ok(home.includes('id="dg"'), "the home page gets the gate");
ok(fa.includes('id="dg"'), "so does the Persian page");
eq([...home.matchAll(/<dialog[^>]*id="dg"[^>]*lang="(\w+)"/g)].map(m => m[1]), ["en"],
   "the home page's gate is in English");
ok(/<dialog[^>]*id="dg"[^>]*dir="rtl"[^>]*lang="fa"/.test(fa),
   "the Persian page's gate is Persian and right-to-left");
ok(fa.includes("پیش از شروع دمو"), "with Persian copy, not translated English");
ok(/<input[^>]*id="dg-email"[^>]*dir="ltr"/.test(fa),
   "the email field stays left-to-right on the Persian page, because addresses are");

/* The Persian page is patched by exact match; if its demo script is reworded
   the build must fail rather than quietly leave that page ungated. */
ok(/window\.vcGate \? window\.vcGate\(start\)/.test(fa),
   "the Persian start button goes through the gate");
ok(/gateMeta \? vapi\.start\(ASSISTANT_ID, gateMeta\)/.test(fa),
   "and its call carries the session id for the end-of-call report");
ok(/live \? stop\(\)/.test(fa),
   "and a click during a live call stops it before the gate is consulted");

/* The home page calls the gate at the one place a call begins. It used to be
   a wrapper around window.vcTalk, which both starts and stops -- so stopping
   opened the gate -- and which the panel's own Start button went around
   entirely, running the demo ungated. */
{
  const talk = fs.readFileSync(path.join(root, "talk.js"), "utf8");
  ok(/function begin\(\)\{[\s\S]*?window\.vcGate\(start\)/.test(talk),
     "talk.js has one place a call begins, and it asks the gate");
  const starts = talk.split("\n")
    .filter(l => /(^|[^a-zA-Z.])start\(\);/.test(l) && !/function |vcGate/.test(l));
  eq(starts.map(l => l.trim()), ["else start();"],
     "and nothing else calls start() directly, so no button can slip past it");
  ok(/live \? stop\(\) : begin\(\)/.test(talk),
     "the panel button stops a live call and otherwise begins one");
  const gate = fs.readFileSync(path.join(root, "demo_gate.py"), "utf8");
  ok(!/window\.vcTalk = function/.test(gate),
     "and the gate no longer wraps window.vcTalk");
}

/* Serve the tree: /talk.js is absolute, so file:// would not load it. */
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
                ".json": "application/json", ".webp": "image/webp", ".svg": "image/svg+xml",
                ".png": "image/png", ".jpg": "image/jpeg", ".mp3": "audio/mpeg",
                ".woff2": "font/woff2", ".xml": "application/xml" };
const pages = { "/": home, "/index.html": home, "/persian/": fa, "/persian/index.html": fa };
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  if (pages[url]) { res.writeHead(200, { "content-type": "text/html" }); return res.end(pages[url]); }
  const f = path.join(root, decodeURIComponent(url));
  if (f.startsWith(root) && fs.existsSync(f) && fs.statSync(f).isFile()) {
    res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" });
    return res.end(fs.readFileSync(f));
  }
  res.writeHead(404); res.end("no");
});

(async () => {
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const H = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch();

  /* One place that builds a context: the endpoint and the Vapi SDK are
     always routed, so a test can never reach either for real. */
  let sent = null, posts = 0, reply = { status: 200, body: { session_id: "s-1" } };
  async function open(url, { width = 1280, height = 900, abort = false,
                             noStorage = false, fakeSdk = false } = {}) {
    const ctx = await browser.newContext({ viewport: { width, height } });
    /* The home page also mounts the founder video bubble, which takes that
       corner and puts talk.js's launcher away while it is there. This file is
       about the gate in front of a call, reached through that launcher, so the
       bubble stays out of it; it has its own test. */
    await ctx.route("**/video-bubble.js*", r => r.abort());
    if (noStorage) await ctx.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() { throw new DOMException("blocked", "SecurityError"); } });
    });
    await ctx.route(ENDPOINT, r => {
      if (abort) return r.abort();
      sent = JSON.parse(r.request().postData() || "{}");
      posts++;
      r.fulfill({ status: reply.status, contentType: "application/json",
                  body: JSON.stringify(reply.body) });
    });
    for (const sdk of ["**esm.sh/**", "**jsdelivr.net/**"]) await ctx.route(sdk, r => {
      if (!fakeSdk) return r.abort();
      /* A Vapi stand-in, so a call can really go live here. The page imports
         the SDK by URL, so serving a module is all it takes -- and it keeps
         the test offline. */
      r.fulfill({ status: 200, contentType: "text/javascript", body: `
        export default class Vapi {
          constructor(){ this.h = {}; window.__vapi = this; }
          on(ev, f){ (this.h[ev] = this.h[ev] || []).push(f); return this; }
          emit(ev, a){ (this.h[ev] || []).forEach(f => f(a)); }
          async start(id, overrides){ window.__started = (window.__started || 0) + 1;
                         window.__startArgs = { id: id, overrides: overrides || null };
                         setTimeout(() => this.emit("call-start"), 10); }
          stop(){ window.__stopped = (window.__stopped || 0) + 1;
                  setTimeout(() => this.emit("call-end"), 10); }
          setMuted(){} isMuted(){ return false; }
        }` });
    });
    const p = await ctx.newPage();
    const errors = [];
    p.on("pageerror", e => errors.push(String(e)));
    await p.goto(H + url);
    await p.waitForTimeout(400);
    return { ctx, p, errors };
  }
  const isOpen = p => p.$eval("#dg", e => e.open);
  const err = async p => (await p.textContent("#dg-err")).trim();

  for (const [label, url, start] of [["home", "/", ".vc-hero"],
                                     ["persian", "/persian/", "#go"]]) {
    console.log(`The gate on ${label}`);
    const { ctx, p, errors } = await open(url);
    eq(await isOpen(p), false, `${label}: nothing in the way until the demo is asked for`);
    await p.click(start);
    await p.waitForTimeout(250);
    eq(await isOpen(p), true, `${label}: the start button opens the gate`);
    eq(await p.evaluate(() => document.activeElement.id), "dg-email",
       `${label}: focus lands in the email field`);
    eq(await p.$eval("#dg-consent", e => e.checked), false,
       `${label}: the updates box starts unticked`);
    eq(errors, [], `${label}: no script errors`);

    /* Cancelling must not leave a demo queued to start on the next click. */
    await p.click("#dg-no");
    await p.waitForTimeout(150);
    eq(await isOpen(p), false, `${label}: "Not now" closes it`);
    eq(await p.evaluate(() => window.vcGateMeta()), null,
       `${label}: and no session was handed out`);
    await ctx.close();
  }

  console.log("What it refuses, before anything is sent");
  {
    const { ctx, p } = await open("/");
    sent = null;
    await p.click(".vc-hero"); await p.waitForTimeout(200);
    await p.fill("#dg-email", "nope"); await p.click("#dg-go");
    ok(/email address/.test(await err(p)), "an address that is not one");
    await p.fill("#dg-email", "someone@mailinator.com"); await p.click("#dg-go");
    ok(/throwaway/.test(await err(p)), "an obvious throwaway domain");
    await p.fill("#dg-email", "someone@mail.yopmail.com"); await p.click("#dg-go");
    ok(/throwaway/.test(await err(p)), "and a subdomain of one");
    await p.fill("#dg-email", "amir@realco.com");
    await p.fill("#dg-phone", "not a phone"); await p.click("#dg-go");
    ok(/phone number/.test(await err(p)), "a phone number that cannot be one");
    eq(sent, null, "none of which sent anything to the endpoint");
    /* A phone number is optional, so the shapes people actually type must
       all be accepted rather than argued with. */
    for (const good of ["+1 416 555 0134", "(416) 555-0134", "416.555.0134", "00144 20 7946 0958"]) {
      await p.fill("#dg-phone", good);
      await p.fill("#dg-email", "amir@realco.com");
      reply = { status: 429, body: { reason: "daily_cap" } };   // refuse, to stay on the form
      await p.click("#dg-go"); await p.waitForTimeout(200);
      ok(!/phone number/.test(await err(p)), `${good} is accepted as a phone number`);
    }
    await ctx.close();
  }

  console.log("What the server says, the gate says");
  {
    const { ctx, p } = await open("/");
    await p.click(".vc-hero"); await p.waitForTimeout(200);
    await p.fill("#dg-email", "amir@realco.com");
    for (const [status, reason, expect, what] of [
      [429, "active_session", /already a demo running/, "one demo at a time per email"],
      [429, "daily_cap", /demos for today/, "the daily cap"],
      [400, "disposable_email", /throwaway/, "a domain only the server knows is throwaway"],
    ]) {
      reply = { status, body: { reason } };
      await p.click("#dg-go"); await p.waitForTimeout(250);
      ok(expect.test(await err(p)), what);
      eq(await isOpen(p), true, `  the form stays open so it can be corrected`);
      eq(await p.$eval("#dg-go", e => e.disabled), false, "  and the button works again");
    }
    await ctx.close();
  }

  console.log("Getting through");
  {
    const { ctx, p, errors } = await open("/");
    reply = { status: 200, body: { session_id: "s-42" } };
    await p.click(".vc-hero"); await p.waitForTimeout(200);
    await p.fill("#dg-email", "  Amir@RealCo.com  ");
    await p.fill("#dg-phone", "+1 416 555 0134");
    await p.check("#dg-consent");
    await p.click("#dg-go"); await p.waitForTimeout(400);
    eq(sent.email, "Amir@RealCo.com", "the email is sent trimmed, and otherwise as typed");
    eq(sent.phone, "+1 416 555 0134", "with the phone number when there is one");
    eq(sent.consent, true, "and whether the box was ticked");
    eq(sent.page, "home", "tagged with the page it came from");
    eq(sent.lang, "en", "and the language that page was in");
    ok(/^demo-gate-\d{4}-\d{2}-\d{2}$/.test(sent.consent_version),
       "with the version of the wording they agreed to");
    eq(await isOpen(p), false, "the form closes");
    const saved = JSON.parse(await p.evaluate(() => localStorage.getItem("vc-demo-gate")));
    eq(saved.email, "Amir@RealCo.com", "the visitor is remembered on this browser");
    eq(await p.evaluate(() => window.vcGateMeta()),
       { metadata: { gate_session: "s-42", gate_page: "home" } },
       "and the call carries the session id, so the end-of-call report can be tied to them");
    eq(errors, [], "no script errors");

    /* The whole point: the demo runs, without a second click. */
    ok(await p.evaluate(() => !!document.getElementById("vc-hero-state")),
       "the demo starts straight away");

    /* Same browser, new page: not asked again. */
    const p2 = await ctx.newPage();
    await p2.goto(H + "/"); await p2.waitForTimeout(400);
    await p2.click(".vc-hero"); await p2.waitForTimeout(250);
    eq(await p2.$eval("#dg", e => e.open), false,
       "a returning visitor is not asked a second time");
    await ctx.close();
  }

  /* ------------------------------------------------------------------
   * Stopping a call is not starting one.
   *
   * Reported from the live site: during a gated call, clicking the talking
   * head put the "Before the demo starts" card in front of somebody who was
   * mid-sentence, instead of ending the call. The gate wrapped window.vcTalk,
   * which both starts AND stops; now talk.js calls the gate at the one place
   * a call begins, so stopping cannot reach it.
   */
  /* `isLive` is an expression evaluated in the page: the two pages show a
     live call differently, and the home page's own "calling" class goes on
     at the CLICK, before the gate has even opened, so it proves nothing. */
  for (const [label, url, startSel, isLive] of [
    ["home", "/", ".vc-hero", '/End/.test(document.getElementById("vc-go").textContent)'],
    ["persian", "/persian/", "#go", 'document.querySelector(".vc-stage.is-live") !== null'],
  ]) {
    console.log(`Stopping a call on ${label}`);
    reply = { status: 200, body: { session_id: "s-live" } };
    const { ctx, p, errors } = await open(url, { fakeSdk: true });
    await p.click(startSel);
    await p.waitForTimeout(250);
    eq(await isOpen(p), true, `${label}: the gate opens for the start`);
    await p.fill("#dg-email", "amkoxia+gate2@gmail.com");
    await p.click("#dg-go");
    /* Not the hero's own "calling" class: the home page sets that on the
       CLICK, before the gate has even opened, so waiting for it would prove
       nothing. Wait for the SDK to have been told to start. */
    await p.waitForFunction(() => (window.__started || 0) >= 1, null, { timeout: 5000 });
    await p.waitForFunction(isLive, null, { timeout: 5000 });
    eq(await isOpen(p), false, `${label}: it closes and the call runs`);
    eq(await p.evaluate(() => window.__started || 0), 1, `${label}: one call started`);

    await p.click(startSel);                       // the reported click
    await p.waitForTimeout(400);
    eq(await isOpen(p), false,
       `${label}: clicking during a live call does NOT reopen the gate`);
    eq(await p.evaluate(() => window.__stopped || 0), 1,
       `${label}: it ends the call`);
    eq(await p.evaluate(() => window.__started || 0), 1,
       `${label}: and does not start a second one`);
    eq(errors, [], `${label}: no script errors`);

    /* And starting again afterwards is not asked for twice: this browser is
       known by now, so the next start goes through silently. */
    await p.click(startSel);
    await p.waitForTimeout(400);
    eq(await isOpen(p), false, `${label}: a later restart does not ask again`);
    eq(await p.evaluate(() => window.__started || 0), 2, `${label}: it just starts`);
    await ctx.close();
  }

  console.log("The panel's own Start button goes through the gate");
  {
    /* It called start() directly, so the wrapper never saw it: open the
       panel, press Start, and the demo ran with no gate at all. */
    reply = { status: 200, body: { session_id: "s-panel" } };
    const { ctx, p } = await open("/", { fakeSdk: true });
    await p.click("#vc-bubble");
    await p.waitForTimeout(200);
    eq(await isOpen(p), false, "opening the panel is not starting a demo");
    await p.click("#vc-go");
    await p.waitForTimeout(300);
    eq(await isOpen(p), true, "pressing Start in the panel opens the gate");
    eq(await p.evaluate(() => window.__started || 0), 0,
       "and no call has been started behind it");
    await ctx.close();
  }

  console.log("Addresses with a + in them");
  {
    /* Reported: "Please enter an email address we can reach you at." under
       amkoxia+gate2@gmail.com, which is a perfectly good address. */
    reply = { status: 200, body: { session_id: "s-plus" } };
    for (const addr of ["amkoxia+gate2@gmail.com", "a.b+tag+two@sub.example.co.uk",
                        "first.last@example.com", "x+1@y.io"]) {
      const { ctx, p } = await open("/");
      await p.click(".vc-hero");
      await p.waitForTimeout(200);
      await p.fill("#dg-email", addr);
      await p.click("#dg-go");
      await p.waitForTimeout(300);
      eq(await err(p), "", `${addr} is accepted without complaint`);
      eq(sent.email, addr, "and reaches the endpoint exactly as typed");
      await ctx.close();
    }
  }

  console.log("An unexplained 400 is not the visitor's fault");
  {
    /* The old code read EVERY 400 as a bad email, so a server that refused
       for its own reasons told the visitor to fix an address that was fine.
       That is what was seen on the live site. */
    for (const [body, want, what] of [
      [{}, /went wrong at our end/, "a 400 with no reason"],
      [{ reason: "bad_request" }, /went wrong at our end/, "a 400 the gate does not know"],
      [{ reason: "consent_version" }, /went wrong at our end/, "a 400 about a field we sent"],
      [{ reason: "invalid_email" }, /email address we can reach you at/, "a 400 that says the email"],
    ]) {
      reply = { status: 400, body };
      const { ctx, p } = await open("/");
      await p.click(".vc-hero");
      await p.waitForTimeout(200);
      await p.fill("#dg-email", "amkoxia+gate2@gmail.com");
      await p.click("#dg-go");
      await p.waitForTimeout(300);
      ok(want.test(await err(p)), `${what}: "${await err(p)}"`);
      eq(await isOpen(p), true, `${what}: the card stays open so they can retry`);
      await ctx.close();
    }
  }

  console.log("An error is about what was sent, not what is being typed");
  {
    reply = { status: 400, body: { reason: "invalid_email" } };
    const { ctx, p } = await open("/");
    await p.click(".vc-hero");
    await p.waitForTimeout(200);
    await p.fill("#dg-email", "nope");
    await p.click("#dg-go");
    await p.waitForTimeout(200);
    ok((await err(p)).length > 0, "a failed submit says what went wrong");
    await p.fill("#dg-email", "amkoxia+gate2@gmail.com");
    await p.waitForTimeout(100);
    eq(await err(p), "",
       "and the moment they change it, the error goes rather than hanging over a good address");
    eq(await p.$eval("#dg-err", e => e.hidden), true, "the line is hidden, not blank");
    await ctx.close();
  }

  /* ------------------------------------------------------------------
   * The session id has to reach Vapi, or the end-of-call report arrives at
   * the Dashboard with no way back to the person who filled in the form.
   * Reported from the live site: a gated call whose report carried no
   * gate_session. The SDK stub records exactly what vapi.start was given.
   */
  for (const [label, url, startSel, page] of [
    ["home", "/", ".vc-hero", "home"],
    ["persian", "/persian/", "#go", "/persian"],
  ]) {
    console.log(`The call carries the session on ${label}`);
    reply = { status: 200, body: { session_id: "sess-" + label } };
    const { ctx, p, errors } = await open(url, { fakeSdk: true });
    await p.click(startSel);
    await p.waitForTimeout(250);
    await p.fill("#dg-email", "amkoxia+gate2@gmail.com");
    await p.click("#dg-go");
    await p.waitForFunction(() => (window.__started || 0) >= 1, null, { timeout: 5000 });

    const args = await p.evaluate(() => window.__startArgs);
    ok(typeof args.id === "string" && args.id.length === 36,
       `${label}: the assistant id is the first argument`);
    ok(args.overrides && args.overrides.metadata,
       `${label}: assistantOverrides.metadata is the second — where Vapi puts it on the call`);
    eq(args.overrides.metadata.gate_session, "sess-" + label,
       `${label}: carrying the session_id the endpoint handed back, not a made-up one`);
    eq(args.overrides.metadata.gate_page, page,
       `${label}: and which page the demo was started from`);
    eq(errors, [], `${label}: no script errors`);
    await ctx.close();
  }

  console.log("An ungated call carries no session rather than a wrong one");
  {
    /* With no gate on the page at all, start() is called with the id alone.
       A made-up or stale session would be worse than none: the Dashboard
       would file the call against somebody else. */
    const { ctx, p } = await open("/", { fakeSdk: true });
    await p.evaluate(() => { delete window.vcGate; delete window.vcGateMeta; });
    await p.click(".vc-hero");
    await p.waitForFunction(() => (window.__started || 0) >= 1, null, { timeout: 5000 });
    const args = await p.evaluate(() => window.__startArgs);
    eq(args.overrides, null, "no gate, no metadata");
    await ctx.close();
  }

  console.log("Coming back does not ask again, and does not lose the consent");
  {
    /* The logs showed consent_missing on the silent returning POST: it sent
       no consent at all. What they ticked the first time travels with them. */
    reply = { status: 200, body: { session_id: "s-first" } };
    const { ctx, p } = await open("/", { fakeSdk: true });
    await p.click(".vc-hero");
    await p.waitForTimeout(250);
    await p.fill("#dg-email", "amkoxia+gate2@gmail.com");
    await p.check("#dg-consent");
    await p.click("#dg-go");
    await p.waitForFunction(() => (window.__started || 0) >= 1, null, { timeout: 5000 });
    eq(sent.consent, true, "the first submit records what they ticked");

    reply = { status: 200, body: { session_id: "s-again" } };
    await p.click(".vc-hero");                       // stop
    await p.waitForTimeout(300);
    await p.click(".vc-hero");                       // start again
    await p.waitForFunction(() => (window.__started || 0) >= 2, null, { timeout: 5000 });
    eq(sent.returning, true, "the second start says it is a returning visitor");
    eq(sent.consent, true, "and carries the consent they gave, not nothing");
    eq(await isOpen(p), false, "without asking them again");
    const args = await p.evaluate(() => window.__startArgs);
    eq(args.overrides.metadata.gate_session, "s-again",
       "the new call carries the NEW session, not the one from the first call");
    await ctx.close();
  }

  console.log("Stopping sends nothing at all");
  {
    /* The logs showed the stop click re-POSTing /demo-gate: consent_missing,
       then active_session once the first one had taken. Stopping must not
       talk to the endpoint. */
    reply = { status: 200, body: { session_id: "s-quiet" } };
    const { ctx, p } = await open("/", { fakeSdk: true });
    await p.click(".vc-hero");
    await p.waitForTimeout(250);
    await p.fill("#dg-email", "amkoxia+gate2@gmail.com");
    await p.click("#dg-go");
    await p.waitForFunction(() => (window.__started || 0) >= 1, null, { timeout: 5000 });
    const before = posts;
    await p.click(".vc-hero");                       // stop
    await p.waitForTimeout(600);
    eq(posts, before, "no POST to /demo-gate when a call is stopped");
    eq(await p.evaluate(() => window.__stopped || 0), 1, "the call ended");
    await ctx.close();
  }

  console.log("Returning visitors");
  {
    /* They are not asked again, but a session id is still fetched for them,
       so every demo stays attributable and the one-at-a-time limit holds. */
    const { ctx, p } = await open("/");
    reply = { status: 200, body: { session_id: "s-first" } };
    await p.click(".vc-hero"); await p.waitForTimeout(200);
    await p.fill("#dg-email", "amir@realco.com");
    await p.click("#dg-go"); await p.waitForTimeout(400);
    await p.close();

    sent = null;
    reply = { status: 200, body: { session_id: "s-second" } };
    const p2 = await ctx.newPage();
    await p2.goto(H + "/"); await p2.waitForTimeout(400);
    await p2.click(".vc-hero"); await p2.waitForTimeout(500);
    eq(await p2.$eval("#dg", e => e.open), false, "no form the second time");
    ok(sent !== null, "but the endpoint is still called");
    eq(sent.email, "amir@realco.com", "with the remembered email");
    eq(sent.returning, true, "flagged as a returning visitor");
    eq(sent.page, "home", "and still tagged with the page");
    /* It used to send no consent at all, which the brief said meant "carry
       the earlier row's value forward" -- and which the endpoint refused
       with consent_missing. What they actually ticked travels with them. */
    eq(sent.consent, false,
       "carrying the consent they gave the first time, rather than nothing");
    eq(await p2.evaluate(() => window.vcGateMeta()),
       { metadata: { gate_session: "s-second", gate_page: "home" } },
       "the call carries the NEW session id, not the first one");
    await p2.close();

    /* Refused on the silent path: the form has to appear, or the visitor is
       left with a demo that silently did not start. */
    reply = { status: 429, body: { reason: "daily_cap" } };
    const p3 = await ctx.newPage();
    await p3.goto(H + "/"); await p3.waitForTimeout(400);
    await p3.click(".vc-hero"); await p3.waitForTimeout(500);
    eq(await p3.$eval("#dg", e => e.open), true,
       "a refusal opens the form, so the reason can be read");
    ok(/demos for today/.test((await p3.textContent("#dg-err")).trim()),
       "carrying the reason the server gave");
    eq(await p3.$eval("#dg-email", e => e.value), "amir@realco.com",
       "with the email already filled in");
    await p3.close();
    await ctx.close();
  }

  console.log("An unticked box is recorded as unticked");
  {
    const { ctx, p } = await open("/");
    reply = { status: 200, body: { session_id: "s-43" } };
    await p.click(".vc-hero"); await p.waitForTimeout(200);
    await p.fill("#dg-email", "amir@realco.com");
    await p.click("#dg-go"); await p.waitForTimeout(300);
    eq(sent.consent, false, "consent false, not missing, when the box is left alone");
    ok(!("phone" in sent), "and no phone key at all when the field is empty");
    await ctx.close();
  }

  console.log("When our end is unreachable");
  {
    const { ctx, p, errors } = await open("/", { abort: true });
    await p.click(".vc-hero"); await p.waitForTimeout(200);
    await p.fill("#dg-email", "amir@realco.com");
    await p.click("#dg-go"); await p.waitForTimeout(800);
    ok(/couldn't reach/.test(await err(p)), "it says so plainly");
    eq(await isOpen(p), true, "the gate holds -- the default is to fail closed");
    eq(await p.evaluate(() => localStorage.getItem("vc-demo-gate")), null,
       "and nobody is remembered on a submission that never landed");
    eq(errors, [], "with nothing thrown at the visitor");
    await ctx.close();
  }

  console.log("When the browser will not store anything");
  {
    const { ctx, p, errors } = await open("/", { noStorage: true });
    reply = { status: 200, body: { session_id: "s-44" } };
    await p.click(".vc-hero"); await p.waitForTimeout(200);
    await p.fill("#dg-email", "amir@realco.com");
    await p.click("#dg-go"); await p.waitForTimeout(400);
    eq(await isOpen(p), false,
       "the gate still opens and still passes with storage blocked");
    eq(errors, [], "and nothing is thrown at the visitor");
    await ctx.close();
  }

  console.log("The honeypot");
  {
    const { ctx, p } = await open("/");
    sent = null;
    await p.click(".vc-hero"); await p.waitForTimeout(200);
    await p.fill("#dg-email", "bot@realco.com");
    await p.evaluate(() => { document.getElementById("dg-company").value = "Acme"; });
    await p.click("#dg-go"); await p.waitForTimeout(300);
    eq(sent, null, "a filled honeypot sends nothing");
    eq(await isOpen(p), false, "and the form behaves as though it worked, telling it nothing");
    await ctx.close();
  }

  await browser.close();
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} checks passed`);
})().catch(e => { server.close(); console.error(e); process.exit(1); });
