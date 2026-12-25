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
/* reviews/photos holds the photos of REAL published reviews, committed to
   the repo and served on the site. Every block below that runs the sync
   deletes the photos its own fixture feed does not name, which is all of
   them. So the directory is copied out here, beside the feed's own backup,
   and put back on the way out of both the passing and the failing path.
   Without this a run of the suite left a customer's photo deleted in the
   working tree, and the next commit took it off the site. It did. */
const PHOTO_DIR = path.join(root, "reviews", "photos");
const photosBefore = fs.existsSync(PHOTO_DIR);
const photoBackup = fs.mkdtempSync(path.join(os.tmpdir(), "rv-photos-"));
if (photosBefore) fs.cpSync(PHOTO_DIR, photoBackup, { recursive: true });
function restorePhotos() {
  fs.rmSync(PHOTO_DIR, { recursive: true, force: true });
  if (photosBefore) fs.cpSync(photoBackup, PHOTO_DIR, { recursive: true });
  fs.rmSync(photoBackup, { recursive: true, force: true });
}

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
    /* What main is actually carrying when this test starts. */
    const before = committed();
    const two = feed([review(), review({ id: "22222222-2222-4222-8222-222222222222",
      rating: 4, quote: "The texts to callers are the part our customers mention.",
      display_name: "Dana", business_name: "Bluewave Plumbing", city: "" })]);
    const url = serving(two);
    const r = run(["--fetch"], url);
    eq(r.status, 0, "a good feed is taken");
    eq(committed().version, "a1b2c3d4e5f60718", "...written with its version");
    eq(committed().reviews.length, 2, "...and both reviews");
    eq(lastOut.changed, "true", "the job is told something moved");
    /* Not a fixed string: whatever reviews-sync has already published to
       main is the starting point, so anyone it replaces is named as taken
       down. Pinning the literal left this red on main the moment the first
       real review landed. */
    ok(/^2 published review\(s\): /.test(lastOut.summary),
       "the summary counts what is now published");
    ok(/published Sadjad, Piaz; Dana, Bluewave Plumbing/.test(lastOut.summary),
       "and names who went up, so the commit says what it did");
    for (const r of before.reviews)
      ok(lastOut.summary.includes(`took down ${r.display_name}`)
         || two.reviews.some(n => n.id === r.id),
         `and names ${r.display_name} as taken down`);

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
    ok(!page.includes("Received bonus minutes for leaving a review."),
       "and no card names the reward (removed 24 Dec 2026)");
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
    ok(/workflow_dispatch:/.test(y),
       "it can be run by hand, which is how a takedown is made immediate");
    ok(/git push origin HEAD:main/.test(y),
       "it writes to main: a removal cannot wait on a merge");
    /* An unattended job with push rights to main is only safe while it can
       only touch these three paths: the feed, the home page it feeds, and
       the /reviews/ page built from the same data. */
    /* One list. Two of them, in two syntaxes, is what broke the first real
       sync; the behavioural checks below are what actually prove the guard,
       but this keeps the second list from coming back. */
    eq((y.match(/grep -vE/g) || []).length, 1, "one allow-list, not two");
    ok(!/git status --porcelain/.test(y),
       "...and no second check written against a different list");
    const guard = /ALLOWED='\^\(([^']+)\)\$'/.exec(y);
    /* Not split on "|": the photo arm has its own alternation inside it. */
    const allow = guard && guard[1];
    for (const arm of ["reviews/approved\\.json", "reviews/index\\.html",
                       "index\\.html",
                       "reviews/photos/[A-Za-z0-9_-]+\\.(jpg|png|webp)"])
      ok(allow && allow.includes(arm), `the guard allows ${arm}`);
    /* And nothing beyond them: four arms, counting the photo arm once. */
    eq((allow || "").replace(/\(jpg\|png\|webp\)/, "X").split("|").length, 4,
       "...and nothing else");
    ok(/exit 1/.test(y),
       "...failing rather than pushing anything else the build changed");
    ok(/concurrency:/.test(y), "one run at a time, so two cannot race to push");
    ok(guard && /reviews\/photos/.test(guard[1]),
       "the photos are named in the guard, by extension, not as a free-for-all");
    ok(/git add -A/.test(y),
       "everything is staged, so the guard sees the whole tree");
    /* Every 15 minutes, as the brief asks. Not on the quarter hours: Actions
       queues the world's schedules and drops or delays the busy minutes. */
    const crons = [...y.matchAll(/- cron: "([^"]+)"/g)].map(m => m[1]);
    eq(crons.length, 1, "one schedule");
    const mins = crons[0].split(" ")[0].split(",").map(Number);
    eq(mins.length, 4, "four runs an hour");
    const gaps = mins.map((m, i) => (mins[(i + 1) % 4] - m + 60) % 60);
    ok(gaps.every(g => g === 15), `evenly 15 minutes apart (${mins.join()})`);
    ok(mins.every(m => m % 15 !== 0), "and none of them on a quarter hour");
    ok(/workflow_dispatch/.test(y), "and it can still be run by hand");
  }

  console.log("\nSomething watches what the sync pushes");
  {
    /* The sync commits to main with GITHUB_TOKEN, and GitHub does not start
       a workflow for such a push. So from the first real sync the suite was
       failing on main for days and nothing said so. These two triggers are
       what close that, and they are easy to drop by accident while editing
       the test workflow, so they are pinned here, next to the job that
       created the hole. */
    const t = fs.readFileSync(
      path.join(root, ".github", "workflows", "test.yml"), "utf8");
    ok(/workflow_run:/.test(t) && /workflows: \["reviews-sync"\]/.test(t),
       "the test job runs after every reviews-sync");
    ok(/types: \[completed\]/.test(t),
       "...on completion, not only on success: a failed sync can still have "
       + "changed the tree, which is when it most wants checking");
    ok(/schedule:/.test(t) && /cron: "\d+ \d+ \* \* \*"/.test(t),
       "and daily, for anything reaching main another way");
    const cron = /- cron: "(\d+) (\d+) \* \* \*"/.exec(t);
    ok(cron && Number(cron[1]) !== 0, `not on the hour (:${cron && cron[1]})`);

    /* The part that is easy to get wrong and silent when wrong. */
    ok(/ref: \$\{\{ \(github\.event_name == 'workflow_run'/.test(t),
       "those runs check out main's head, not the commit the sync started from");
    ok(/group: test-\$\{\{ github\.ref \}\}-\$\{\{ github\.event_name \}\}/.test(t),
       "and the concurrency key includes the event, so one does not cancel "
       + "the other and report nothing");

    /* No PAT: the whole point of doing it this way. */
    const w = fs.readFileSync(WORKFLOW, "utf8");
    ok(!/secrets\.(?!GITHUB_TOKEN)[A-Z_]*(PAT|TOKEN)/.test(w + t),
       "neither workflow is given a personal access token");
    ok(/permissions:\s*\n\s*contents: read/.test(t),
       "and the test job still gets read-only access");
  }

  console.log("\nThe commit step, run for real");
  {
    /* The guard was asserted by reading the YAML, and it shipped broken
       anyway: two allow-lists in two syntaxes, the second never updated, and
       the first real sync failed on a file the first check had just passed.
       A regex over the YAML could not see that. This runs the step's own
       shell in a scratch repo with a real origin, which can. */
    const y = fs.readFileSync(WORKFLOW, "utf8").split("\n");
    const at = y.findIndex(l => /name: Commit the reviews/.test(l));
    ok(at > -1, "the commit step is found by name");
    const runAt = y.findIndex((l, i) => i > at && /^\s*run: \|/.test(l));
    const indent = y[runAt + 1].match(/^ */)[0].length;
    const body = [];
    for (let i = runAt + 1; i < y.length; i++) {
      if (y[i].trim() && y[i].match(/^ */)[0].length < indent) break;
      body.push(y[i].slice(indent));
    }
    const script = body.join("\n");
    ok(/git push origin HEAD:main/.test(script), "and its shell is extracted");

    const git = (cwd, ...a) =>
      cp.execFileSync("git", a, { cwd, encoding: "utf8", stdio: "pipe" });
    const scratch = () => {
      const d = fs.mkdtempSync(path.join(os.tmpdir(), "rv-repo-"));
      const bare = path.join(d, "origin.git"), work = path.join(d, "work");
      fs.mkdirSync(bare); fs.mkdirSync(work);
      cp.execFileSync("git", ["init", "--bare", "-b", "main", bare], { stdio: "ignore" });
      cp.execFileSync("git", ["init", "-b", "main", work], { stdio: "ignore" });
      git(work, "config", "user.email", "t@t"); git(work, "config", "user.name", "t");
      for (const f of ["reviews/approved.json", "index.html", "reviews/index.html",
                       "faq/index.html", "reviews/photos/rv1.png"]) {
        fs.mkdirSync(path.join(work, path.dirname(f)), { recursive: true });
        fs.writeFileSync(path.join(work, f), "before\n");
      }
      git(work, "add", "-A"); git(work, "commit", "-m", "base");
      git(work, "remote", "add", "origin", bare);
      git(work, "push", "-q", "origin", "main");
      return { d, bare, work };
    };
    const runStep = work => cp.spawnSync("bash", ["-c", script], {
      cwd: work, encoding: "utf8",
      env: { ...process.env, VERSION: "a".repeat(16), SUMMARY: "1 published review",
             GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t",
             GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
    const pushed = bare =>
      cp.execFileSync("git", ["log", "--oneline", "-1", "main"],
        { cwd: bare, encoding: "utf8" }).trim();

    /* Exactly what a real sync changes. This is the case that failed in
       production on run 51446361260. */
    let s1 = scratch();
    for (const f of ["reviews/approved.json", "index.html", "reviews/index.html"])
      fs.writeFileSync(path.join(s1.work, f), "after\n");
    fs.writeFileSync(path.join(s1.work, "reviews/photos/rv2.png"), "new\n");
    let r = runStep(s1.work);
    eq(r.status, 0, "the feed, both pages and a new photo: the step succeeds");
    ok(/Reviews a{16}/.test(pushed(s1.bare)), "and the commit reaches origin/main");
    const inCommit = cp.execFileSync("git",
      ["show", "--name-only", "--pretty=format:", "main"],
      { cwd: s1.bare, encoding: "utf8" }).trim().split("\n").sort();
    eq(inCommit, ["index.html", "reviews/approved.json", "reviews/index.html",
                  "reviews/photos/rv2.png"],
       "carrying those four files and no others");
    fs.rmSync(s1.d, { recursive: true, force: true });

    /* A deleted photo is a takedown, and must still go through. */
    s1 = scratch();
    fs.writeFileSync(path.join(s1.work, "reviews/approved.json"), "after\n");
    fs.unlinkSync(path.join(s1.work, "reviews/photos/rv1.png"));
    r = runStep(s1.work);
    eq(r.status, 0, "a deleted photo: the step succeeds");
    ok(cp.execFileSync("git", ["show", "--name-only", "--pretty=format:", "main"],
         { cwd: s1.bare, encoding: "utf8" }).includes("reviews/photos/rv1.png"),
       "and the deletion is what gets pushed");
    fs.rmSync(s1.d, { recursive: true, force: true });

    /* Anything else in the tree stops the push, which is the whole point. */
    for (const [f, why] of [["faq/index.html", "another built page"],
                            ["reviews/photos/evil.svg", "a photo type we do not serve"],
                            ["scripts/reviews_sync.py", "a file that is not a page"]]) {
      const s2 = scratch();
      fs.writeFileSync(path.join(s2.work, "reviews/approved.json"), "after\n");
      fs.mkdirSync(path.join(s2.work, path.dirname(f)), { recursive: true });
      fs.writeFileSync(path.join(s2.work, f), "touched\n");
      const rr = runStep(s2.work);
      eq(rr.status, 1, `${why}: the step fails`);
      ok(rr.stdout.includes(f), `${why}: and names the file`);
      eq(pushed(s2.bare), pushed(s2.bare) && /base/.test(pushed(s2.bare))
           ? pushed(s2.bare) : "", `${why}: nothing is pushed`);
      fs.rmSync(s2.d, { recursive: true, force: true });
    }

    /* The feed moved but the page was already in step. */
    const s3 = scratch();
    r = runStep(s3.work);
    eq(r.status, 0, "nothing changed: the step succeeds");
    ok(/Nothing to commit/.test(r.stdout), "and says so rather than committing");
    ok(/base/.test(pushed(s3.bare)), "origin is untouched");
    fs.rmSync(s3.d, { recursive: true, force: true });
  }

  console.log("\nPhotos");
  {
    /* The feed's photos must be https, so this half needs TLS: a plain http
       fixture would be refused by the build before the download was ever
       reached, and the test would pass for the wrong reason. The cert is
       made here and thrown away with the directory. */
    const tls = path.join(stateDir, "tls");
    fs.mkdirSync(tls, { recursive: true });
    try {
      cp.execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048",
        "-keyout", path.join(tls, "key.pem"), "-out", path.join(tls, "cert.pem"),
        "-days", "1", "-nodes", "-subj", "/CN=127.0.0.1",
        "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });
    } catch (e) {
      throw new Error("openssl is needed for the photo checks and is not here. " +
        "Not skipped on purpose: skipping would lose the only coverage of the " +
        "download path, which is the half of the sync that writes binary files.");
    }

    /* A 1x1 PNG and a 1x1 GIF: one type the sync takes, one it does not. */
    const PNG = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64");
    const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

    const photoState = path.join(stateDir, "photos.json");
    fs.writeFileSync(photoState, JSON.stringify({ mode: "ok" }));
    const tlsJs = path.join(stateDir, "tls-server.js");
    fs.writeFileSync(tlsJs, `
      const fs = require("fs"), https = require("https"), path = require("path");
      const PNG = Buffer.from(${JSON.stringify(PNG.toString("base64"))}, "base64");
      const GIF = Buffer.from(${JSON.stringify(GIF.toString("base64"))}, "base64");
      const s = https.createServer({
        key: fs.readFileSync(${JSON.stringify(path.join(tls, "key.pem"))}),
        cert: fs.readFileSync(${JSON.stringify(path.join(tls, "cert.pem"))}),
      }, (req, res) => {
        const st = JSON.parse(fs.readFileSync(${JSON.stringify(photoState)}, "utf8"));
        if (req.url.endsWith("/approved.json")) {
          res.writeHead(200, { "content-type": "application/json" });
          return res.end(fs.readFileSync(${JSON.stringify(payloadFile)}, "utf8"));
        }
        if (st.mode === "500") { res.writeHead(500); return res.end("no"); }
        if (st.mode === "404") { res.writeHead(404); return res.end("gone"); }
        if (st.mode === "gif") {
          res.writeHead(200, { "content-type": "image/gif" }); return res.end(GIF);
        }
        if (st.mode === "huge") {
          res.writeHead(200, { "content-type": "image/png" });
          return res.end(Buffer.alloc(6 * 1024 * 1024, 7));
        }
        res.writeHead(200, { "content-type": "image/png" });
        res.end(PNG);
      });
      s.listen(0, "127.0.0.1", () =>
        fs.writeFileSync(${JSON.stringify(path.join(tls, "port.txt"))},
          String(s.address().port)));
    `);
    const tlsServer = cp.spawn("node", [tlsJs], { stdio: "ignore" });
    let tlsPort = null;
    for (let i = 0; i < 100 && !tlsPort; i++) {
      if (fs.existsSync(path.join(tls, "port.txt")))
        tlsPort = fs.readFileSync(path.join(tls, "port.txt"), "utf8").trim();
      else await new Promise(r => setTimeout(r, 50));
    }
    if (!tlsPort) { tlsServer.kill(); throw new Error("the TLS fixture never came up"); }

    const base = `https://127.0.0.1:${tlsPort}`;
    const PHOTOS = path.join(root, "reviews", "photos");
    const shot = (id, v) => ({ id, rating: 5, quote: "It answers when I cannot.",
      display_name: id === "rv1" ? "Sam Patel" : "Dana Reed",
      business_name: id === "rv1" ? "The BBQ" : "Bluewave", city: "Toronto",
      created_at: "2026-12-21T10:00:00Z",
      photo_url: `${base}/reviews/${id}/photo${v ? "?v=" + v : ""}` });
    const feedOf = (version, ids) => ({ schema: 1, version,
      reviews: ids.map(i => shot(i)) });
    const runTls = (body, mode = "ok") => {
      fs.writeFileSync(photoState, JSON.stringify({ mode }));
      fs.writeFileSync(payloadFile, JSON.stringify(body));
      const outFile = path.join(stateDir, "gh-output.txt");
      fs.writeFileSync(outFile, "");
      const r = cp.spawnSync("python3", [SCRIPT, "--fetch"], {
        cwd: root, encoding: "utf8",
        env: { ...process.env, REVIEWS_URL: `${base}/reviews/approved.json`,
               SSL_CERT_FILE: path.join(tls, "cert.pem"),
               GITHUB_OUTPUT: outFile,
               no_proxy: "127.0.0.1,localhost", NO_PROXY: "127.0.0.1,localhost" },
      });
      return r;
    };
    const names = () => fs.existsSync(PHOTOS)
      ? fs.readdirSync(PHOTOS).sort() : [];

    fs.rmSync(PHOTOS, { recursive: true, force: true });

    let r = runTls(feedOf("1".repeat(16), ["rv1", "rv2"]));
    eq(r.status, 0, "a feed with photos syncs");
    eq(names(), ["rv1.png", "rv2.png"], "both photos are downloaded, named by id");
    ok(fs.readFileSync(path.join(PHOTOS, "rv1.png")).equals(PNG),
       "and they are the bytes the server sent, not a redirect page");

    /* The whole reason for downloading them. */
    cp.execFileSync("python3", ["build-pages.py"], { cwd: root });
    cp.execFileSync("python3", ["build.py"], { cwd: root });
    const home = fs.readFileSync(path.join(root, "index.html"), "utf8");
    ok(home.includes('src="/reviews/photos/rv1.png"'),
       "the page serves its own copy");
    ok(!home.includes(base),
       "and never points a visitor's browser at the API");

    /* A takedown: the review goes, and so does its file. */
    r = runTls(feedOf("2".repeat(16), ["rv1"]));
    eq(r.status, 0, "a takedown syncs");
    eq(names(), ["rv1.png"], "the unpublished review's photo is deleted");
    ok(/no longer in the feed, deleted/.test(r.stdout), "and it says so");

    /* A photo that cannot be fetched must never block a takedown: that is
       the one thing this job exists to do promptly. */
    fs.writeFileSync(path.join(PHOTOS, "rv9.png"), PNG);
    r = runTls(feedOf("3".repeat(16), ["rv1", "rv2"]), "500");
    eq(r.status, 0, "a photo answering 500 does not fail the sync");
    eq(committed().version, "3".repeat(16), "the feed is still written");
    ok(/Skipped/.test(r.stdout), "the skip is reported, not swallowed");
    eq(names().includes("rv9.png"), false,
       "and a file for a review that is not in the feed still goes");

    const vers = ["404", "gif", "huge"].map((_, i) =>
      "4".repeat(15) + String(i));           // still 16 hex, one per case
    for (const [n, [mode, why]] of [["404", "a 404"],
                                    ["gif", "a type we do not take"],
                                    ["huge", "a photo over the size cap"]].entries()) {
      fs.rmSync(PHOTOS, { recursive: true, force: true });
      r = runTls(feedOf(vers[n], ["rv1"]), mode);
      eq(r.status, 0, `${why}: the sync still succeeds`);
      eq(names(), [], `${why}: nothing is written`);
      ok(/Skipped/.test(r.stdout), `${why}: and it says why`);
    }

    /* With no local copy the page falls back to the feed's own URL, so a
       build between a feed sync and a photo download still shows a face. */
    cp.execFileSync("python3", ["build-pages.py"], { cwd: root });
    cp.execFileSync("python3", ["build.py"], { cwd: root });
    ok(fs.readFileSync(path.join(root, "index.html"), "utf8").includes(base),
       "with the download skipped, the page uses the feed's URL");

    /* A feed is data. It does not get to name a path or a host. */
    const evil = feedOf("5".repeat(16), ["rv1"]);
    evil.reviews[0].id = "../../index";
    r = runTls(evil);
    ok(r.status !== 0 || !fs.existsSync(path.join(root, "index.png")),
       "an id that is a path writes nothing outside the photo folder");
    const offsite = feedOf("6".repeat(16), ["rv1"]);
    offsite.reviews[0].photo_url = "https://example.invalid/evil.png";
    fs.rmSync(PHOTOS, { recursive: true, force: true });
    r = runTls(offsite);
    eq(r.status, 0, "a photo on another host does not fail the sync");
    eq(names(), [], "...but is not fetched");
    ok(/not 127\.0\.0\.1/.test(r.stdout), "...and says where it was pointing");

    tlsServer.kill();
  }

  server.kill();
  fs.rmSync(stateDir, { recursive: true, force: true });
  fs.writeFileSync(COPY, backup);
  restorePhotos();
  cp.execFileSync("python3", ["build-pages.py"], { cwd: root });
  cp.execFileSync("python3", ["build.py"], { cwd: root });
  console.log(`\n${pass} checks passed`);
})().catch(e => {
  server.kill();
  fs.rmSync(stateDir, { recursive: true, force: true });
  fs.writeFileSync(COPY, backup);
  try { restorePhotos(); } catch (x) {}
  try {
    cp.execFileSync("python3", ["build-pages.py"], { cwd: root });
    cp.execFileSync("python3", ["build.py"], { cwd: root });
  } catch (x) {}
  console.error(e);
  process.exit(1);
});
