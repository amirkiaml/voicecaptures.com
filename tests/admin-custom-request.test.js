/* The custom request card on the admin client page.
 *   node tests/admin-custom-request.test.js
 *
 * A self-serve customer can ask for a custom integration or a second language
 * at checkout. The Dashboard keeps the latest one and returns it on the
 * client's service state as customRequest (#314): { integration, language,
 * note, at }. Most customers ask for nothing, and for them this card does not
 * exist at all.
 *
 * The fields are the customer's own words rather than flags -- the API omits
 * an empty one and sends "Jobber" or "Persian" when there is something -- so
 * what is typed into a checkout box ends up on an admin's screen. Every bit
 * of it is escaped, and this file checks that with the thing an attacker
 * would actually type.
 */
const fs = require("fs"), path = require("path"), assert = require("assert"), vm = require("vm");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "admin", "index.html"), "utf8");

console.log("The pieces");
const m = /\/\* The custom request a self-serve customer sent[\s\S]*?\nfunction renderCustomRequest\(cr\) \{[\s\S]*?\n\}/.exec(html);
assert.ok(m, "could not find renderCustomRequest in admin/index.html");
new vm.Script(m[0], { filename: "renderCustomRequest" });
pass++; console.log("  \u2713", "renderCustomRequest parses");

ok(/<div class="card mb" id="crCard" hidden><\/div>/.test(html),
   "the client page has a slot for it, hidden until there is something to put in it");
/* The service state is where the field arrives, so that is where it has to be
   read: a card filled from the client record would always be empty. */
ok(/renderCustomRequest\(d\.customRequest\);/.test(html),
   "it is filled from the service state, which is what carries customRequest");

console.log("In a browser");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errs = [];
  page.on("pageerror", e => errs.push(String(e)));
  /* The page itself wants Supabase and a session; none of that is needed to
     exercise one renderer, so the script is taken as it stands and run on a
     bare document with the one element it writes into. */
  await page.setContent('<div id="crCard" hidden></div>');
  await page.evaluate(`
    const $ = id => document.getElementById(id);
    const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
    const fmtWhen = iso => new Date(iso).toLocaleString("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    ${m[0]}
    window.renderCustomRequest = renderCustomRequest;
  `);

  const run = cr => page.evaluate(cr => {
    window.renderCustomRequest(cr);
    const c = document.getElementById("crCard");
    return { hidden: c.hidden, html: c.innerHTML,
             text: c.textContent.replace(/\s+/g, " ").trim() };
  }, cr);

  for (const [what, cr] of [["null", null], ["an empty object", {}],
                            ["only a timestamp", { at: "2026-12-22T19:00:00.000Z" }]]) {
    const r = await run(cr);
    eq([r.hidden, r.html], [true, ""], `${what}: no card at all, not an empty one`);
  }

  const full = await run({ integration: "Jobber", language: "Persian",
                           note: "We book through Jobber and half our callers speak Farsi.",
                           at: "2026-12-22T19:00:00.000Z" });
  eq(full.hidden, false, "with a request: the card appears");
  ok(/Custom integration \u2014 Jobber/.test(full.text),
     "the tick says which thing was asked for, and the words say which one");
  ok(/Another language \u2014 Persian/.test(full.text), "...for the language too");
  ok(full.text.includes("We book through Jobber and half our callers speak Farsi."),
     "their note is there, in their words");
  ok(/Asked for at checkout/.test(full.text) && /Dec 22/.test(full.text),
     "and when they asked");

  const one = await run({ language: "Persian", at: "2026-12-22T19:00:00.000Z" });
  ok(/Another language/.test(one.text) && !/Custom integration/.test(one.text),
     "a request for one thing lists one thing: the API omits what was left empty");

  const noteOnly = await run({ note: "Call me about this", at: "2026-12-22T19:00:00.000Z" });
  eq(noteOnly.hidden, false, "a note on its own is still a request worth showing");

  /* Typed by a customer into a checkout box, rendered on an admin's screen
     while the admin is signed in: the one place on this page where somebody
     else's text meets innerHTML. */
  const nasty = await run({
    integration: '<img src=x onerror="window.__xss=1">',
    language: "</div><script>window.__xss=1<\/script>",
    note: "Line one\nLine two & <b>bold</b>",
    at: "2026-12-22T19:00:00.000Z" });
  eq(await page.evaluate(() => window.__xss || null), null,
     "a customer's markup does not run on the admin's page");
  eq(await page.evaluate(() => document.querySelectorAll("#crCard img, #crCard script").length), 0,
     "...and nothing of theirs becomes an element");
  ok(nasty.text.includes('<img src=x onerror="window.__xss=1">'),
     "it is shown as the text they typed, which is what an admin needs to see");
  ok(nasty.text.includes("Line two & <b>bold</b>"), "ampersands and tags in a note survive as text");

  eq(errs, [], "no page errors");
  await browser.close();
  console.log(`\n${pass} checks passed`);
})();
