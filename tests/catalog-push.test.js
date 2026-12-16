/* scripts/catalog_sync_push.sh, against a real repository.
 *   node tests/catalog-push.test.js
 *
 * Two catalog-sync runs failed at the push with "failed to push some refs",
 * and there was no way to find out except by waiting six hours for the next
 * scheduled one. The cause: actions/checkout fetches a single branch at
 * depth 1, so the runner has never seen catalog-sync, and a bare
 * `--force-with-lease` compares against a remote-tracking ref that is not
 * there and refuses. It worked once -- when the branch did not exist -- and
 * then failed every run after, until the branch was deleted by hand.
 *
 * So the push is a script now, and this drives it against real git: a bare
 * repository as "origin" and a shallow clone as the runner, which is the
 * shape that actually broke. No network.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const cp = require("child_process"), os = require("os");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  ✓", m); };

const root = path.join(__dirname, "..");
const SCRIPT = path.join(root, "scripts", "catalog_sync_push.sh");
const FILE = "pricing/modules-catalog.json";

const git = (cwd, ...args) => {
  const r = cp.spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}\n${r.stderr}`);
  return (r.stdout || "").trim();
};
const push = (cwd, version) => cp.spawnSync("bash", [SCRIPT, "catalog-sync", version, FILE],
  { cwd, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cp-"));
const origin = path.join(tmp, "origin.git");
const catalog = v => JSON.stringify({ version: v, schema: 1 }, null, 2) + "\n";

/* A bare origin with a main branch carrying the file. */
fs.mkdirSync(origin);
git(origin, "init", "--bare", "--quiet", "--initial-branch=main");
{
  const seed = path.join(tmp, "seed");
  git(tmp, "clone", "--quiet", origin, "seed");
  git(seed, "config", "user.email", "t@example.com");
  git(seed, "config", "user.name", "t");
  fs.mkdirSync(path.join(seed, "pricing"));
  fs.writeFileSync(path.join(seed, FILE), catalog("0".repeat(16)));
  git(seed, "add", "-A");
  git(seed, "commit", "--quiet", "-m", "seed");
  git(seed, "push", "--quiet", "origin", "main");
}

/* A runner: one branch, depth 1, exactly what actions/checkout leaves. */
function runner() {
  const dir = fs.mkdtempSync(path.join(tmp, "run-"));
  cp.spawnSync("git", ["clone", "--quiet", "--depth", "1", "--branch", "main",
                       origin, dir], { encoding: "utf8" });
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  return dir;
}
const remoteFile = () => git(origin, "show", `catalog-sync:${FILE}`);
const remoteSha = () => git(origin, "rev-parse", "catalog-sync");

console.log("The runner starts without the branch, as actions/checkout leaves it");
{
  const dir = runner();
  const refs = git(dir, "branch", "-r");
  ok(!/catalog-sync/.test(refs),
     "a depth-1 single-branch clone has no catalog-sync remote ref");
  ok(/main/.test(refs), "only main");
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log("First run: the branch does not exist yet");
{
  const dir = runner();
  fs.writeFileSync(path.join(dir, FILE), catalog("aaaaaaaaaaaaaaaa"));
  const r = push(dir, "aaaaaaaaaaaaaaaa");
  eq(r.status, 0, "it succeeds");
  ok(/pushed=true/.test(r.stdout), "and reports that it pushed");
  eq(remoteFile(), catalog("aaaaaaaaaaaaaaaa").trimEnd(),
     "the branch carries the new catalog");
  ok(/Catalog aaaaaaaaaaaaaaaa/.test(git(origin, "log", "-1", "--format=%s", "catalog-sync")),
     "under a commit naming the version");
  ok(/Merge AFTER the live reprice/.test(
       git(origin, "log", "-1", "--format=%b", "catalog-sync")),
     "and a message telling whoever merges it when to");
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log("Second run, same bytes — the six-hourly no-op");
{
  const before = remoteSha();
  const dir = runner();
  fs.writeFileSync(path.join(dir, FILE), catalog("aaaaaaaaaaaaaaaa"));
  const r = push(dir, "aaaaaaaaaaaaaaaa");
  eq(r.status, 0, "it succeeds rather than failing on the lease");
  ok(/pushed=false/.test(r.stdout), "and reports that it pushed nothing");
  ok(/already proposes these bytes/.test(r.stderr), "saying why");
  eq(remoteSha(), before,
     "the branch is not force-pushed to an identical file every six hours");
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log("Third run, a new catalog, branch already there — THE CASE THAT FAILED");
{
  const dir = runner();
  fs.writeFileSync(path.join(dir, FILE), catalog("bbbbbbbbbbbbbbbb"));
  const r = push(dir, "bbbbbbbbbbbbbbbb");
  eq(r.status, 0,
     `it succeeds where "failed to push some refs" used to be (${(r.stderr || "").trim().split("\n").pop()})`);
  ok(/pushed=true/.test(r.stdout), "and reports that it pushed");
  eq(remoteFile(), catalog("bbbbbbbbbbbbbbbb").trimEnd(),
     "the branch carries the newer catalog");
  eq(git(origin, "rev-list", "--count", "catalog-sync"), "2",
     "and is reset from main rather than piling commit on commit");
  fs.rmSync(dir, { recursive: true, force: true });
}

/* What is NOT tested here: a commit landing in the window between this
   script's fetch and its push. The lease covers it -- that is why the push
   carries an explicit expected sha rather than a plain --force -- but staging
   that race against a local repository needs a pre-push hook racing a second
   clone, and the hook does not reliably fire before git reads the remote
   refs, so the test passed for the wrong reason. The static checks below say
   what the script does; the window itself is narrow (the branch is the
   workflow's own, under a concurrency group) and git enforces the lease. */

console.log("The push itself");
{
  const sh = fs.readFileSync(SCRIPT, "utf8");
  ok(/--force-with-lease="\$\{BRANCH\}:\$\(git rev-parse/.test(sh),
     "the lease carries the sha this run fetched, not an inferred one");
  ok(!/push[^\n]*--force(?!-with-lease)/.test(sh),
     "and nothing in the script force-pushes unconditionally");
  ok(/git fetch --no-tags --quiet origin/.test(sh),
     "the fetch that was missing is there");
}

/* ------------------------------------------------- the workflow --- */
console.log("The workflow uses it, and asks for the token that makes checks run");
{
  const wf = fs.readFileSync(
    path.join(root, ".github/workflows/catalog-sync.yml"), "utf8");
  ok(/scripts\/catalog_sync_push\.sh/.test(wf),
     "the push goes through the script this test drives");
  ok(!/--force(-with-lease)?[^=]/.test(wf),
     "and there is no hand-rolled force-push left in the YAML");
  /* A pull request opened with GITHUB_TOKEN gets no workflow runs at all --
     GitHub's own guard against a workflow triggering itself. This repo's
     tests run on `pull_request`, so a catalog change would arrive with no
     checks. */
  ok(/secrets\.CATALOG_SYNC_TOKEN \|\| secrets\.GITHUB_TOKEN/.test(wf),
     "the pull request is opened with CATALOG_SYNC_TOKEN when it exists");
  ok(/::warning::CATALOG_SYNC_TOKEN is not set/.test(wf),
     "and says plainly when it does not, instead of a silently checkless PR");
  ok(/contents: write/.test(wf) && /pull-requests: write/.test(wf),
     "with the permissions the job needs");
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${pass} checks passed`);
