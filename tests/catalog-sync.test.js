/* The catalog sync, offline.
 *   node tests/catalog-sync.test.js
 *
 * TorontoLeads owns every module price. A workflow fetches the published
 * catalog every six hours and opens a pull request when it moves; the site
 * builds from the committed copy and never fetches at page load, so a broken
 * endpoint can leave the site stale but cannot make it wrong.
 *
 * This runs the script that does the fetching, because that script runs
 * unattended at 04:17 with nobody watching. What matters most is the
 * refusals: a malformed or unreachable endpoint must fail and write NOTHING,
 * or one bad deploy at the other end replaces a good catalog with rubbish
 * and the pricing page follows it.
 *
 * No network: the "endpoint" is a local server, and the committed copy is
 * backed up and restored around anything that writes.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const cp = require("child_process"), http = require("http"), os = require("os");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  ✓", m); };

const root = path.join(__dirname, "..");
const SCRIPT = path.join(root, "scripts", "catalog_sync.py");
const COPY = path.join(root, "pricing", "modules-catalog.json");
const saved = fs.readFileSync(COPY);
const committed = JSON.parse(saved.toString());

function run(args, env = {}) {
  const r = cp.spawnSync("python3", [SCRIPT, ...args],
    { cwd: root, env: { ...process.env, ...env }, encoding: "utf8" });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || "") };
}
const unchanged = () => fs.readFileSync(COPY).equals(saved);

/* ------------------------------------------------------ the copy --- */
console.log("The committed copy");
{
  const r = run(["--check"]);
  eq(r.code, 0, "passes its own validity check");
  ok(/valid/.test(r.out), "and says so");
}
eq(committed.schema, 1, "schema 1");
ok(/^[0-9a-f]{16}$/.test(committed.version), "a 16-hex version");
if (committed.version === "0".repeat(16)) {
  console.log("    note: never synced yet — the first sync run replaces it");
}

/* --------------------------------- the wording file agrees with it --- */
/* catalog-sync run #2 failed here, in the build step, because the wording
 * file called two modules missed_call_text_back and owner_team_email while
 * the published catalog calls them missed_call_textback and owner_email.
 * Nothing was red before that: the seeded copy used the same wrong ids, so
 * both sides agreed with each other and neither agreed with TorontoLeads.
 *
 * These check both directions and both places a key appears -- the per-module
 * wording AND the group member lists, which is where the old check was not
 * looking. They are only ever as good as the committed copy, which is the
 * point: the sync job builds with the NEW copy before opening a pull
 * request, so a renamed id fails there rather than on the live site. */
console.log("The wording file names only modules the catalog carries");
{
  const presentation = JSON.parse(fs.readFileSync(
    path.join(root, "pricing/modules-presentation.json"), "utf8"));
  const inCatalog = new Set(committed.modules.map(m => m.key));

  const wordingKeys = Object.keys(presentation.modules || {});
  ok(wordingKeys.length > 0, `${wordingKeys.length} modules have wording`);
  eq(wordingKeys.filter(k => !inCatalog.has(k)), [],
     "every key in modules-presentation.json exists in the committed catalog");

  const members = (presentation.groups || []).flatMap(g => g.members || []);
  ok(members.length > 0, `${members.length} modules are placed in groups`);
  eq(members.filter(k => !inCatalog.has(k)), [],
     "every module named in a group exists in the committed catalog");

  const dupes = members.filter((k, i) => members.indexOf(k) !== i);
  eq(dupes, [], "and none is placed in two groups at once");

  /* The other direction: a module in the catalog with no home on the page
     would be one nobody can find. */
  eq([...inCatalog].filter(k => !members.includes(k)), [],
     "every catalog module is placed in a group");

  /* And the thing that actually broke: the build must agree. */
  const r = cp.spawnSync("python3", ["modules_data.py"],
    { cwd: root, encoding: "utf8" });
  eq(r.status, 0, "modules_data builds every view from the two files");
  ok(!/CatalogProblem/.test(r.stdout + r.stderr),
     "with no complaint about a key it cannot match");
}

/* ------------------------------------------- what it must refuse --- */
console.log("What it refuses, writing nothing");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cs-"));
const file = (name, body) => {
  const f = path.join(tmp, name);
  fs.writeFileSync(f, typeof body === "string" ? body : JSON.stringify(body));
  return f;
};
const good = () => JSON.parse(JSON.stringify(
  { ...committed, version: "abcdef0123456789" }));

for (const [what, doc] of [
  ["a file that is not JSON", "<html>502 Bad Gateway</html>"],
  ["a JSON array", []],
  ["the wrong schema", { ...good(), schema: 2 }],
  ["a version that is not a hash", { ...good(), version: "latest" }],
  ["a short version", { ...good(), version: "abc123" }],
  ["no modules", { ...good(), modules: [] }],
  ["no packs", { ...good(), packs: [] }],
  ["no countries", { ...good(), countries: {} }],
  ["a base with no USD price",
   { ...good(), base: { ...good().base, price_month: { CAD: 26 } } }],
  ["a module with no USD price", (() => {
    const d = good(); d.modules[0].price_month = { CAD: 21 }; return d; })()],
  ["a module with no Stripe lookup key", (() => {
    const d = good(); delete d.modules[0].lookup_key; return d; })()],
  ["two modules with the same key", (() => {
    const d = good(); d.modules[1].key = d.modules[0].key; return d; })()],
  ["a one_of naming a module that is not there", (() => {
    const d = good(); d.one_of = [{ name: "x", keys: ["no_such_module"] }]; return d; })()],
]) {
  const r = run(["--diff", file("bad.json", doc)]);
  ok(r.code !== 0, `refuses ${what}`);
  ok(/catalog-sync:/.test(r.out) && !/Traceback/.test(r.out),
     `  and says why, without a traceback`);
}
ok(unchanged(), "the committed copy is untouched after every refusal");

/* ------------------------------------------ an unreachable end --- */
console.log("An endpoint that is not there");
{
  // Port 9 is discard; nothing listens on it over TLS.
  const r = run(["--fetch", "--url", "https://127.0.0.1:9/catalog.json"]);
  ok(r.code !== 0, "fails the job");
  ok(/could not be reached/.test(r.out), "says it could not be reached");
  ok(/nothing written/.test(r.out), "and that it wrote nothing");
  ok(unchanged(), "which is true");
}

/* ------------------------------------------- a good fetch --- */
(async () => {
  console.log("A good fetch");
  /* The server runs in its OWN process, deliberately. The script under test
     is started with spawnSync, which blocks this process's event loop -- an
     in-process server could never answer it, and the Python side would just
     time out. The first version of this test did exactly that and "passed"
     the 500 case for the wrong reason. */
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "cs-srv-"));
  const payloadFile = path.join(stateDir, "payload.json");
  const statusFile = path.join(stateDir, "status.txt");
  const portFile = path.join(stateDir, "port.txt");
  const serverJs = path.join(stateDir, "server.js");
  fs.writeFileSync(serverJs, `
    const fs = require("fs"), http = require("http");
    const s = http.createServer((req, res) => {
      const code = parseInt(fs.readFileSync(${JSON.stringify(statusFile)}, "utf8"), 10);
      res.writeHead(code, { "content-type": "application/json" });
      res.end(fs.readFileSync(${JSON.stringify(payloadFile)}));
    });
    s.listen(0, "127.0.0.1", () => fs.writeFileSync(
      ${JSON.stringify(portFile)}, String(s.address().port)));
  `);
  const setPayload = (obj, pretty) => fs.writeFileSync(payloadFile,
    typeof obj === "string" ? obj : JSON.stringify(obj, null, pretty ? 2 : undefined));
  const setStatus = code => fs.writeFileSync(statusFile, String(code));
  setPayload(good()); setStatus(200);
  const server = cp.spawn("node", [serverJs], { stdio: "ignore" });
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++)
    await new Promise(r => setTimeout(r, 50));
  ok(fs.existsSync(portFile), "the stub endpoint came up in its own process");
  const url = `http://127.0.0.1:${fs.readFileSync(portFile, "utf8").trim()}/catalog.json`;

  try {
    /* An HTTP error is not a catalog, however well-formed the body. */
    setStatus(500);
    let r = run(["--fetch", "--url", url]);
    ok(r.code !== 0 && /answered 500/.test(r.out), "a 500 fails and is named");
    ok(unchanged(), "and writes nothing");
    setStatus(200);

    /* The same version is a no-op, so a sync every six hours does not open a
       pull request every six hours. */
    setPayload({ ...committed });
    r = run(["--fetch", "--url", url]);
    eq(r.code, 0, "an unchanged version succeeds");
    ok(/nothing to do/.test(r.out), "and says there is nothing to do");
    ok(unchanged(), "leaving the file alone");

    /* A real change: written byte for byte, and reported readably. */
    const next = good();
    next.base.price_month.USD = 21;
    next.modules[0].price_month = { USD: 18, CAD: 25 };
    next.modules[1].available = false;
    next.packs[0].price.USD = 22;
    setPayload(next, true);
    const outFile = path.join(tmp, "gh-output");
    fs.writeFileSync(outFile, "");
    r = run(["--fetch", "--url", url], { GITHUB_OUTPUT: outFile });
    eq(r.code, 0, "a changed version succeeds");
    const written = fs.readFileSync(COPY, "utf8");
    eq(written.trimEnd(), fs.readFileSync(payloadFile, "utf8").trimEnd(),
       "the copy is the bytes the endpoint served, not a reformatting of them");

    const gh = fs.readFileSync(outFile, "utf8");
    ok(/changed=true/.test(gh), "it tells the workflow something changed");
    ok(new RegExp(`version=${next.version}`).test(gh), "and which version");
    ok(/body<<__EOF__/.test(gh),
       "and hands over the body as a heredoc, so newlines survive");

    const body = gh.split("body<<__EOF__\n")[1].split("\n__EOF__")[0];
    ok(body.includes(committed.version) && body.includes(next.version),
       "the summary names both versions");
    ok(/\$19 .* \$21|\$21/.test(body), "reports the base price change");
    ok(new RegExp(`\\*\\*${next.modules[0].key}\\*\\*`).test(body),
       "names the module whose price moved");
    ok(/no longer available/.test(body),
       "and calls out a module that stopped being sellable, which a price diff would bury");
    ok(/after\b.*reprice/i.test(body),
       "and reminds whoever merges it to do so after the live reprice");

    /* The page still builds from what was just written. A catalog that
       parses but breaks the build should not reach a pull request. */
    const build = cp.spawnSync("python3", ["build-pages.py"],
      { cwd: root, env: { ...process.env, MODULAR_PRICING: "1" }, encoding: "utf8" });
    eq(build.status, 0, "and the pricing page still builds from it");
    const page = fs.readFileSync(path.join(root, "pricing/index.html"), "utf8");
    ok(page.includes("$21"), "showing the new base price");
  } finally {
    fs.writeFileSync(COPY, saved);
    cp.spawnSync("git", ["checkout", "--", "pricing/index.html", "persian/index.html"],
      { cwd: root });
    server.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  }

  ok(unchanged(), "and everything is put back when the test is done");
  console.log(`\n${pass} checks passed`);
})().catch(e => {
  fs.writeFileSync(COPY, saved);
  cp.spawnSync("git", ["checkout", "--", "pricing/index.html", "persian/index.html"], { cwd: root });
  console.error(e);
  process.exit(1);
});
