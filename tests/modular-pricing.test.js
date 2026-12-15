/* The modular pricing page, behind MODULAR_PRICING.
 *   node tests/modular-pricing.test.js
 *
 * The flag is OFF and must stay off until the backend carries the modules.
 * So this file has two jobs that pull in opposite directions:
 *
 *   1. Prove the flag is still off and the committed page is still the plan
 *      grid. A flag that flips itself by accident ships USD prices for
 *      modules nobody can buy.
 *   2. Prove the page behind the flag is actually right, without rendering
 *      it into the repo. The modular body is built in a subprocess with the
 *      environment override and printed to stdout; nothing is written. */
const fs = require("fs"), path = require("path"), assert = require("assert");
const { execFileSync } = require("child_process");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const mods = JSON.parse(read("pricing/modules.json"));

/* ---------- the flag is off, and the live page is untouched ---------- */
const src = read("build-pages.py");
ok(/MODULAR_PRICING = \{\s*"enabled": os\.environ\.get\("MODULAR_PRICING"/.test(src),
   "the flag defaults to the environment, which is unset in a normal build");
ok(!/"enabled": True.*MODULAR/.test(src), "the flag is not hard-coded on");

const live = read("pricing/index.html");
for (const name of ["Business Lite", "Business Pro"]) {
  ok(live.includes(name), `the committed page is still the plan grid (${name})`);
}
ok(live.includes("CAD"), "the committed page still prices in CAD");
ok(!live.includes("Add what you need"),
   "the committed page carries none of the modular copy");

/* ---------- render the flag-on body, writing nothing ---------- */
const script = `
import importlib.util as u, os
s = u.spec_from_file_location("bp", os.path.join(${JSON.stringify(root)}, "build-pages.py"))
m = u.module_from_spec(s); s.loader.exec_module(m)
assert m.MODULAR_PRICING["enabled"], "flag did not take"
print(m.PRICING_BODY)
`;
const body = execFileSync("python3", ["-c", script],
  { env: { ...process.env, MODULAR_PRICING: "1" }, encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024 });

const text = body.replace(/<style[\s\S]*?<\/style>/g, " ")
                 .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

ok(body.length > 2000, `the modular body renders (${body.length} bytes)`);

/* The old grid and the CAD tables are gone, which is the brief. */
for (const gone of ["Business Lite", "Business Pro", "Personal Line"]) {
  ok(!text.includes(gone), `the modular page drops ${gone}`);
}
ok(!/All prices in CAD/.test(text), "the modular page drops the CAD price note");
/* The annual billing toggle belongs to the plan grid: the modular page is
   month-to-month, so neither the switch nor the yearly figures survive. */
ok(!/Annual/.test(text) && !/pay as you go/.test(text),
   "the modular page drops the annual billing switch and its tables");

/* Base product. */
const b = mods.base;
ok(text.includes(`One assistant, $${b.price}.`), "the headline carries the base price");
ok(text.includes(`${b.minutes} minutes a month`), `the base states ${b.minutes} minutes`);
ok(text.includes(`${b.trial_days}-day free trial`), `the base states the ${b.trial_days}-day trial`);
ok(body.includes(b.href), "the base links to checkout");

/* Every module, at its price, with its qualifiers. */
ok(mods.modules.length === 12, `${mods.modules.length} modules in the data file`);
for (const m of mods.modules) {
  ok(text.includes(m.name), `${m.name} is on the page`);
  ok(text.includes(`$${m.price}`), `${m.name} shows $${m.price}`);
}
const bonus = mods.modules.filter(m => m.bonus_minutes);
ok(bonus.length === 2, "two modules carry bonus minutes");
for (const m of bonus) {
  ok(text.includes(`+${m.bonus_minutes} minutes a month`),
     `${m.name} shows +${m.bonus_minutes} minutes`);
}
const ca = mods.modules.filter(m => m.canada_only);
ok(ca.length === 1 && /Canada only/i.test(text),
   `${ca[0].name} is marked Canada only`);
const extra = mods.modules.find(m => m.extra);
ok(text.includes(`+$${extra.extra.price} ${extra.extra.per}`),
   `${extra.name} shows the per-address price`);

/* Minute packs, with the per-minute figure derived rather than written. */
for (const p of mods.packs) {
  ok(text.includes(`${p.minutes} minutes`), `pack of ${p.minutes} is listed`);
  ok(text.includes(`$${p.price}`), `pack of ${p.minutes} costs $${p.price}`);
  const unit = (p.price / p.minutes).toFixed(2);
  ok(text.includes(`$${unit} a minute`),
     `pack of ${p.minutes} shows $${unit} a minute, computed from the figures`);
}

/* The two notes, exactly as specified. */
for (const n of mods.notes) {
  ok(text.includes(n), `note present: "${n.slice(0, 48)}..."`);
}

/* Enterprise is a conversation, not a price. */
ok(text.includes("Multi-location or custom?"), "Enterprise asks the question");
ok(text.includes("Talk to us."), "Enterprise says talk to us");
const entSeg = body.slice(body.indexOf("mp-ent"), body.indexOf("mp-notes"));
ok(!/\$\d/.test(entSeg.replace(/<[^>]+>/g, " ")), "Enterprise shows no price");

/* The waitlist anchor is linked from every page's footer and handed out by
   the ChatGPT agent, so the modular page has to keep carrying it. */
ok(body.includes('id="waitlist"'), "the modular page keeps the #waitlist anchor");
ok(/live in Canada and the United States/.test(text),
   "with the flag on, the waitlist no longer tells Americans it is unavailable");

/* The build-word guard must stay green on the rendered page. */
const BANNED = ["lawyer", "legal review", "draft", "pending", "TODO", "TBD",
                "placeholder", "to be confirmed", "coming shortly", "under review"];
const hit = BANNED.filter(w => new RegExp(`\\b${w}\\b`, "i").test(text));
ok(hit.length === 0, `no banned build words in the modular copy (${hit.join(", ") || "clean"})`);

console.log(`\n${pass} checks passed`);
