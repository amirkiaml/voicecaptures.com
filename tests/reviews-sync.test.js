/* The reviews sync, offline.
 *   node tests/reviews-sync.test.js
 *
 * The Dashboard owns the review programme; a workflow follows its published
 * feed every hour and commits what it says. The site builds from the
 * committed copy and never fetches at page load, so a broken endpoint can
 * leave the page stale but cannot make it wrong.
 *
 * This runs the script, because the script runs unattended at 23 past with
 * nobody watching, and because of what it is allowed to do: unlike the
 * catalog sync it writes to main. What matters most is the refusals -- an
 * unreachable or malformed feed must fail and write NOTHING -- and the
 * removal, which is the reason the job exists at all: somebody who asks to
 * stop being quoted has to come off the page on the next run.
 *
 * No network: the "feed" is a local server, and the committed copy is backed
 * up and restored around anything that writes.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const cp = require("child_process"), os = require("os");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  \u2713", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  \u2713", m); };

const root = path.join(__dirname, "..");
const SCRIPT = path.join(root, "scripts", "reviews_sync.py");
const COPY = path.join(root, "reviews", "approved.json");
const WORKFLOW = path.join(root, ".github", "workflows", "reviews-sync.yml");
const backup = fs.readFileSync(COPY, "utf8");

const review = (o = {}) => ({
  id: "11111111-1111-4111-8111-111111111111", rating: 5,
  quote: "They answered every call while we were on a roof.",
  display_name: "Sadjad", business_name: "Piaz", city: "Toronto",
  published_at: "2026-12-22T19:00:00.000Z", consent_version: "2026-12-16.1", ...o });
const feed = (reviews, version = "a1b2c3d4e5f60718") => ({ schema: 1, version, reviews });

/* The server runs in its OWN process, deliberately. The script under test is
   started with spawnSync, which blocks this process's event loop: an
   in-process server could never answer it, and the Python side would time
   out -- which looks exactly like a refusal and would have passed half the
   cases below for the wrong reason. (tests/catalog-sync.test.js learned this
   the same way.) The payload and the status code are files the server reads
   per request, so one server covers every case. */
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "rv-srv-"));
const payloadFile = path.join(stateDir, "payload.json");
const statusFile = path.join(stateDir, "status.txt");
const portFile = path.join(stateDir, "port.txt");
const serverJs = path.join(stateDir, "server.js");
fs.writeFileSync(serverJs, `
  const fs = require("fs"), http = require("http");
  const s = http.createServer((req, res) => {
    const code = parseInt(fs.readFileSync(${JSON.stringify(statusFile)}, "utf8"), 10);
    res.writeHead(code, { "content-type": "application/json" });
    res.end(fs.readFileSync(${JSON.stringify(payloadFile)}, "utf8"));
  });
  s.listen(0, "127.0.0.1", () => fs.writeFileSync(${JSON.stringify(portFile)}, String(s.address().port)));
`);
fs.writeFileSync(payloadFile, "{}");
fs.writeFileSync(statusFile, "200");
const server = cp.spawn("node", [serverJs], { stdio: "ignore" });
const waitForPort = async () => {
  for (let i = 0; i < 100; i++) {
    if (fs.existsSync(portFile)) return fs.readFileSync(portFile, "utf8").trim();
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error("the test's feed server never came up");
};
let PORT = null;

function serving(body, status = 200) {
  fs.writeFileSync(payloadFile, typeof body === "string" ? body : JSON.stringify(body));
  fs.writeFileSync(statusFile, String(status));
  return `http://127.0.0.1:${PORT}/reviews/approved.json`;
}
/* no_proxy, because a machine with a proxy in its environment -- this one,
   and most CI -- sends even 127.0.0.1 through it, and the local "feed"
   below is then unreachable for a reason that has nothing to do with the
   script. */
/* GITHUB_OUTPUT is pointed at a file of ours and read back, because that is
   what the workflow reads: the script prints to stdout only when it is NOT
   in Actions. Asserting on stdout passed here and failed in CI, which is the
   wrong way round for a job that only ever runs in CI. */
let lastOut = {};
const run = (args, url) => {
  const outFile = path.join(stateDir, "gh-output.txt");
  fs.writeFileSync(outFile, "");
  const r = cp.spawnSync("python3", [SCRIPT, ...args], {
    cwd: root, encoding: "utf8",
    env: { ...process.env, REVIEWS_URL: url || "http://127.0.0.1:9/none",
           GITHUB_OUTPUT: outFile,
           no_proxy: "127.0.0.1,localhost", NO_PROXY: "127.0.0.1,localhost" },
  });
  lastOut = Object.fromEntries(fs.readFileSync(outFile, "utf8").trim().split("\n")
    .filter(Boolean).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  return r;
};
const committed = () => JSON.parse(fs.readFileSync(COPY, "utf8"));

(async () => {
  PORT = await waitForPort();

  console.log("The committed copy");
  {
    const r = run(["--check"]);
    eq(r.status, 0, "--check passes on what is in the repo");
    ok(/OK\./.test(r.stdout), "...and says so");
  }

  console.log("\nFollowing the feed");
  {
    const two = feed([review(), review({ id: "22222222-2222-4222-8222-222222222222",
      rating: 4, quote: "The texts to callers are the part our customers mention.",
      display_name: "Dana", business_name: "Bluewave Plumbing", city: "" })]);
    const url = serving(two);
    const r = run(["--fetch"], url);
    eq(r.status, 0, "a good feed is taken");
    eq(committed().version, "a1b2c3d4e5f60718", "...written with its version");
    eq(committed().reviews.length, 2, "...and both reviews");
    eq(lastOut.changed, "true", "the job is told something moved");
    eq(lastOut.summary, "2 published review(s): published Sadjad, Piaz; Dana, Bluewave Plumbing",
       "and the summary names who, so the commit says what it did");

    /* Run again with the same feed: nothing to commit, so no empty commit
       on main every hour. */
    const again = run(["--fetch"], url);
    eq(lastOut.changed, "false", "the same feed again changes nothing");
  }

  console.log("\nTaking one down");
  {
    /* The reason this job writes to main rather than opening a pull
       request: somebody asking to stop being quoted cannot wait for a
       merge. */
    const one = feed([review()], "b9c8d7e6f5a40312");
    const r = run(["--fetch"], serving(one));
    eq(r.status, 0, "the shorter feed is taken");
    eq(committed().reviews.length, 1, "the unpublished review is gone from the copy");
    ok(/took down Dana, Bluewave Plumbing/.test(lastOut.summary || ""),
       "...and the summary says whose review came down");

    /* The page is what a visitor sees, so that is what is checked. */
    cp.execFileSync("python3", ["build-pages.py"], { cwd: root });
    cp.execFileSync("python3", ["build.py"], { cwd: root });
    const page = fs.readFileSync(path.join(root, "index.html"), "utf8");
    ok(page.includes("They answered every call while we were on a roof."),
       "the published review is on the home page");
    ok(!page.includes("Bluewave Plumbing"), "the unpublished one is not");
    ok(page.includes("Received bonus minutes for leaving a review."),
       "and every card carries the disclosure");
  }

  console.log("\nWhat must never happen");
  const bad = [
    ["unreachable", null, null],
    ["a 404, which is the feed being switched off", { error: "Not found" }, 404],
    ["a 503", { error: "Unavailable" }, 503],
    ["not JSON at all", "<html>502</html>", 200],
    ["a schema this build does not read", feed([review()], "c".repeat(16)), 200, f => ({ ...f, schema: 2 })],
    ["a version that is not a version", feed([review()]), 200, f => ({ ...f, version: "latest" })],
    ["a review with no name", feed([review({ display_name: "" })]), 200],
    ["a review with no quote", feed([review({ quote: "" })]), 200],
    ["a rating of 9", feed([review({ rating: 9 })]), 200],
  ];
  for (const [what, body, status, edit] of bad) {
    const before = fs.readFileSync(COPY, "utf8");
    const url = body === null ? null : serving(edit ? edit(body) : body, status);
    const r = run(["--fetch"], url);
    eq(r.status, 1, `${what}: the job fails`);
    eq(fs.readFileSync(COPY, "utf8"), before, `${what}: and writes nothing`);
  }

  console.log("\nThe workflow");
  {
    const y = fs.readFileSync(WORKFLOW, "utf8");
    ok(/cron: "23 \* \* \* \*"/.test(y), "it runs hourly");
    ok(/workflow_dispatch:/.test(y),
       "and can be run by hand, which is how a takedown is made immediate");
    ok(/git push origin HEAD:main/.test(y),
       "it writes to main: a removal cannot wait on a merge");
    /* An unattended job with push rights to main is only safe while it can
       only touch these three paths: the feed, the home page it feeds, and
       the /reviews/ page built from the same data. */
    ok(/git add reviews\/approved\.json reviews\/index\.html index\.html/.test(y),
       "it stages the feed and the two pages, and nothing else");
    const guard = /grep -vE '\^\(([^']+)\)\$'/.exec(y);
    ok(guard && guard[1].split("|").sort().join(",") ===
         ["index\\.html", "reviews/approved\\.json", "reviews/index\\.html"]
           .sort().join(","),
       "...and the guard names exactly those three");
    ok(/exit 1/.test(y),
       "...failing rather than pushing anything else the build changed");
    ok(/concurrency:/.test(y), "one run at a time, so two cannot race to push");
  }

  server.kill();
  fs.rmSync(stateDir, { recursive: true, force: true });
  fs.writeFileSync(COPY, backup);
  cp.execFileSync("python3", ["build-pages.py"], { cwd: root });
  cp.execFileSync("python3", ["build.py"], { cwd: root });
  console.log(`\n${pass} checks passed`);
})().catch(e => {
  server.kill();
  fs.rmSync(stateDir, { recursive: true, force: true });
  fs.writeFileSync(COPY, backup);
  try {
    cp.execFileSync("python3", ["build-pages.py"], { cwd: root });
    cp.execFileSync("python3", ["build.py"], { cwd: root });
  } catch (x) {}
  console.error(e);
  process.exit(1);
});
