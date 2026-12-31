/* What the sector pages promise, against what a line actually does.
 *   node tests/sector-claims.test.js
 *
 * People arrive on these pages from a search and may never see /pricing/. They
 * used to present add-ons as standard, promise texts that US lines do not
 * send, and say callers are told up front that it is an AI while the FAQ said
 * they are told if they ask. Each of those is one answer now. */
const fs = require("fs"), path = require("path"), assert = require("assert");
const { execFileSync } = require("child_process");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p, "index.html"), "utf8");
const words = (s) => s.replace(/<(script|style)[\s\S]*?<\/\1>/g, " ")
  .replace(/<[^>]+>/g, " ").replace(/&rsquo;/g, "\u2019").replace(/\s+/g, " ");
const cat = JSON.parse(execFileSync("python3", ["-c",
  "import json, modules_data as m; print(json.dumps({'base': m.base(), 'modules': m.modules()}))"],
  { cwd: root }).toString());

const SECTORS = ["home-services", "home-services/plumbing", "wedding-venues", "restaurants", "salons", "professional-services", "personal-line"];
const both = (x) => `US$${x.price} / CA$${x.price_cad} a month`;

console.log("Add-ons are called add-ons, at the catalog's price");
for (const s of SECTORS) {
  const t = words(read(s));
  ok(t.includes("What is included, and what you add") && t.includes(both(cat.base)),
     `/${s}/ says what the line costs and includes`);
  const block = t.slice(t.indexOf("What is included, and what you add"), t.indexOf("See every add-on and price"));
  const named = cat.modules.filter(m => block.includes(m.name + ", "));
  ok(named.length >= 3 && named.every(m => block.includes(`${m.name}, ${m.countries.includes("US") ? both(m) : `CA$${m.price_cad} a month`}.`)),
     `...and prices ${named.length} add-ons as the catalog does`);
  const ca = named.filter(m => !m.countries.includes("US"));
  ok((block.match(/Canada only for now/g) || []).length === ca.length,
     "...marking the ones not sold in the US, with no US price");
}

console.log("No texts promised to everyone");
for (const s of ["", "about", "faq", "sectors", ...SECTORS]) {
  const h = read(s);
  const t = words(h) + " " + (h.match(/<meta name="description" content="([^"]*)"/) || [])[1];
  ok(!/texts (you|the client their confirmation|the client the confirmation|the caller their)/i.test(t)
     && !/with a confirmation text/i.test(t), `/${s} does not`);
}

console.log("One answer on saying it is an AI");
for (const s of ["faq", "sectors", ...SECTORS]) {
  const t = words(read(s));
  ok(/AI assistant/.test(t) && /at the start of every call/.test(t),
     `/${s}/ says it answers honestly when asked, and can say so up front`);
  ok(!/told at the start that they are speaking|do not register|says so at the start of the call/.test(t),
     "...and nothing that contradicts it");
}

console.log("One figure for missed calls, and no retired plans");
ok(!/a third of their calls/.test(words(read("home-services"))) && /14% of calls/.test(words(read("home-services"))),
   "home services uses the home page's 14%");
ok(/Up to 85%/.test(words(read(""))), "the home page quotes CallRail's 'up to'");
for (const s of SECTORS)
  ok(!/Business (Lite|Pro)|smallest plan/.test(words(read(s))), `/${s}/ names no retired plan`);

console.log("The plumbing page");
{
  const h = read("home-services/plumbing"), t = words(h);
  const lt = cat.modules.find(m => m.key === "live_transfer");
  ok(t.includes(`US$${cat.base.price + lt.price} / CA$${cat.base.price_cad + lt.price_cad} a month`),
     "adds up the line and live transfer from the catalog");
  /* The live prompt forbids repair and shut-off advice and sends danger to 911. */
  ok(/does not tell callers how to shut off water/.test(t) && /call 911 or their utility/.test(t),
     "says it gives no shut-off advice and sends danger to 911");
  const said = (d) => JSON.parse(execFileSync("python3", ["-c",
    "import re,json,sys; s=open('playground/index.html',encoding='utf-8').read(); print(json.dumps([json.loads(chr(34)+t+chr(34)) for t in re.findall(r'\\[\\s*[\\d.]+,\"(?:agent|caller)\",\"(.*?)\"\\]', s)]))"],
    { cwd: root }).toString());
  const lines = said();
  ok(lines.length > 10 && lines.every(l => t.includes(l)), `carries all ${lines.length} lines of the playground call`);
  ok(fs.existsSync(path.join(root, "sample-call.mp3")) && h.includes('src="/sample-call.mp3"'), "and the recording is there");
  ok(read("home-services").includes('href="/home-services/plumbing/"') && /home-services\/plumbing\//.test(fs.readFileSync(path.join(root, "sitemap.xml"), "utf8")),
     "linked from home services and in the sitemap");
}

console.log("The wedding venue page");
{
  const h = read("wedding-venues"), t = words(h);
  /* One testimonial on two pages reads as the only customer there is. */
  ok(!/Slava|Over The Vines/.test(words(h.split("</header>")[1].split("<footer")[0])), "does not repeat the home page's testimonial");
  ok((h.match(/src="\/img\/p-venue-/g) || []).length === 5, "shows five venue photographs");
  const m = (k) => cat.modules.find(x => x.key === k), c = m("calendar_booking"), k = m("knowledge_base");
  ok(t.includes(`US$${cat.base.price + c.price + k.price} / CA$${cat.base.price_cad + c.price_cad + k.price_cad} a month, with ${cat.base.minutes + c.bonus_minutes + k.bonus_minutes} minutes`),
     "adds up the line, booking and knowledge base from the catalog");
  ok(/It is custom work/.test(t) && /does not hold a date or take a deposit/.test(t),
     "says a connection to a venue's own system is custom, and that no date is held");
  ok(read("sectors").includes('href="/wedding-venues/"'), "linked from sectors");
}

console.log("Restaurants and salons say what people search for");
for (const [s, terms] of [["restaurants", ["answering service", "coffee shop", "AI receptionist"]],
                          ["salons", ["answering service", "hair and beauty salons", "AI receptionist"]]]) {
  const h = read(s), body = words(h.split("</header>")[1].split("<footer")[0]);
  for (const w of terms) ok(body.includes(w), `/${s}/ says "${w}"`);
  ok(new RegExp(terms[s === "salons" ? 1 : 0], "i").test((h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1]),
     "...and the heading says who it is for");
}

console.log(`\n${pass} checks passed`);
