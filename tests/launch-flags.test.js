/* docs/launch-flags.md says how to turn this site on. This keeps it true.
 *   node tests/launch-flags.test.js
 *
 * A launch-day list is read once, under pressure, by somebody who will not
 * be reading the source next to it. The failure it has to be protected from
 * is quiet: a flag added or renamed in the build and never written down, so
 * the list looks complete and is not. Every flag the build reads must appear
 * in the doc, with the command that flips it and the way back.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };

const root = path.join(__dirname, "..");
const doc = fs.readFileSync(path.join(root, "docs/launch-flags.md"), "utf8");

/* Every environment variable the build reads, from the build itself. */
const flags = new Set();
for (const f of fs.readdirSync(root).filter(f => f.endsWith(".py"))) {
  const src = fs.readFileSync(path.join(root, f), "utf8");
  for (const m of src.matchAll(/os\.environ(?:\.get)?\(\s*"([A-Z][A-Z_0-9]*)"/g))
    flags.add(m[1]);
}
/* What each flag actually defaults to, read out of the Python. */
const flagDefaults = {};
for (const f of fs.readdirSync(root).filter(f => f.endsWith(".py"))) {
  const src = fs.readFileSync(path.join(root, f), "utf8");
  for (const m of src.matchAll(/^([A-Z][A-Z_0-9]*_)?DEFAULT = (True|False)$/gm)) {
    const envs = [...src.matchAll(/os\.environ(?:\.get)?\(\s*"([A-Z][A-Z_0-9]*)"/g)]
      .map(x => x[1]);
    const name = m[1] ? m[1].replace(/_$/, "") : envs[0];
    if (name) flagDefaults[name] = m[2] === "True";
  }
}
ok(Object.keys(flagDefaults).length >= 3,
   `the Python says which flags are on: ${JSON.stringify(flagDefaults)}`);
ok(flags.size >= 5, `the build reads ${flags.size} flags: ${[...flags].sort().join(", ")}`);

console.log("Every flag the build reads is in the launch list");
for (const f of [...flags].sort())
  ok(doc.includes("`" + f + "`"), `${f} is written down`);

console.log("Each launch flag says how to flip it and how to get back");
for (const f of [...flags].sort()) {
  /* The two test-only overrides are named in their own section; they are not
     launch switches and have no commands. */
  if (/^(MODULES_CATALOG|REVIEWS_FEED)$/.test(f)) {
    ok(doc.split(/\n## /).some(s =>
         s.startsWith("Flags that are not launch switches") &&
         s.includes("`" + f + "`")),
       `${f} is marked as a test override, not a switch`);
    continue;
  }
  /* Its own section, found by its heading -- the flag's name also appears
     in the order table and the dependency map, which carry no commands. */
  const sections = doc.split(/\n## /);
  const section = sections.find(s => s.split("\n")[0].includes("`" + f + "`"))
               || sections.find(s => s.includes("`" + f + "`"));
  /* The companion flag has no command of its own: it changes how the gate
     behaves when the endpoint fails, and what it needs written down is the
     default and what the other setting costs. */
  if (f === "DEMO_GATE_FAIL_OPEN") {
    ok(section && /off by default/.test(section),
       "DEMO_GATE_FAIL_OPEN says which way it sits by default");
    ok(section && /lost silently|lose the lead|lost/.test(section),
       "and what turning it on costs");
    continue;
  }
  /* The command that MOVES it: =1 for a flag still to be flipped, =0 for one
     already on, which needs the way down rather than the way up. */
  ok(section && (new RegExp(f + "=[01]").test(section) ||
                 /_DEFAULT = True/.test(section)),
     `${f} has the command that changes it`);
  /* On or off is the Python's business; the doc has to agree with it. A
     launch list that says "flip this" for a flag that is already on is how
     somebody flips it twice and reverts it. */
  const onInCode = flagDefaults[f];
  if (onInCode === true)
    ok(/already on|defaults to \*\*on\*\*|now defaults to \*\*on\*\*/.test(section),
       `${f} is ON in the code, and the list says so`);
  if (onInCode === false)
    ok(new RegExp(f + "=1|_DEFAULT = True").test(section),
       `${f} is OFF in the code, and the list says how to turn it on`);
  ok(section && /Roll back|roll back|reverting/.test(section),
     `${f} says how to roll it back`);
}

console.log("The things that cost money if they go first are marked");
{
  /* DEMO_GATE before the endpoint means nobody can try the demo, and
     MODULAR_PRICING before the backend means a shop window onto a shut shop.
     Both are called out, in bold, in the dependency table. */
  const table = doc.split(/\n## /).find(s => s.startsWith("The dependency map"));
  ok(table, "there is a dependency map");
  /* DEMO_GATE was the dangerous-if-early one until it went on, on
     17 December. A flag already on needs the way DOWN called out instead. */
  ok(/DEMO_GATE[^\n]*(\*\*no|on since|DEMO_GATE=0)/.test(table),
     "DEMO_GATE says either that it is unsafe early or that it is already on");
  ok(/MODULAR_PRICING[^\n]*\*\*no/.test(table),
     "and so is MODULAR_PRICING");
}

console.log("The build order that has caught people out is in there");
{
  const own = f => doc.split(/\n## /).find(s => s.split("\n")[0].includes("`" + f + "`"));
  const sec = own("MODULAR_PRICING");
  ok(/build-pages\.py[\s\S]*build\.py/.test(sec),
     "build-pages.py comes before build.py, in that order");
  ok(/does not build the pages/.test(sec),
     "with the reason spelled out");
  const gate = own("DEMO_GATE");
  ok(/build_persian\.py/.test(gate),
     "and the demo gate names the Persian build, which is a second command");
}

console.log("It does not promise a switch that does not exist");
{
  ok(/build flag/.test(doc) && /committed/.test(doc),
     "it says plainly that flipping means building and committing");
  /* "Render" the hosting service, not "renders nothing": matched as a whole
     word, case-sensitive, and not when it is a verb. */
  ok(!/Cloudflare dashboard|environment variable on the host|\bRender\b(?! nothing)/.test(doc),
     "and never sends anyone to a hosting panel to flick something");
}

console.log("Where we sell, on the built pages");
{
  /* Canada AND the United States since 18 December, whatever the pricing
     flag says. These lines are flag-independent, so a build with the flag
     off has to be free of them too -- that is the state the site is in
     tonight. */
  const pages = fs.readdirSync(root, { withFileTypes: true })
    .filter(d => d.isDirectory() && !d.name.startsWith(".") && d.name !== "node_modules")
    .map(d => path.join(root, d.name, "index.html"))
    .filter(f => fs.existsSync(f))
    .concat([path.join(root, "index.html")]);
  ok(pages.length > 10, `${pages.length} built pages read`);
  for (const f of pages) {
    const html = fs.readFileSync(f, "utf8");
    const name = path.relative(root, f);
    ok(!/Available to Canadian businesses/.test(html),
       `${name}: no "available to Canadian businesses"`);
    ok(!/Not in Canada\?/.test(html), `${name}: no "Not in Canada?"`);
    ok(!/Give it your website/.test(html),
       `${name}: does not promise we build it from your website`);
  }
  const pricing = fs.readFileSync(path.join(root, "pricing/index.html"), "utf8");
  ok(/live in Canada and the United States/.test(pricing),
     "the waitlist says we are live in both");
  ok(!/<option value="US"/.test(pricing),
     "and does not offer a waitlist for a country somebody can buy in today");
}

console.log(`\n${pass} checks passed`);
