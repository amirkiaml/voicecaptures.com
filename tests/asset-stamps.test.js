/* Long-cached assets carry their content hash in the URL.
 *   node tests/asset-stamps.test.js
 *
 * These files are served with a long max-age, so without a version in the URL
 * a browser keeps an old copy beside fresh HTML. The repo learned that once
 * already -- the voice panel the hero replaced came back on a live screen --
 * and again when a typo was corrected inside img/dashboard.webp and there was
 * no URL change to make anyone re-fetch it.
 *
 * The scripts were covered; the search thumbnails were not, because the
 * search index writes them as IMG+"name.webp" rather than as a src=
 * attribute, which the script pattern does not match. Offline, no browser. */
const fs = require("fs"), path = require("path"), assert = require("assert");
const crypto = require("crypto");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  ✓", m); };

const root = path.join(__dirname, "..");
const pages = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f);
    else if (e.name.endsWith(".html")) pages.push(f);
  }
})(root);

const sha = f => crypto.createHash("sha256")
  .update(fs.readFileSync(f)).digest("hex").slice(0, 8);

console.log("Scripts");
for (const asset of ["talk.js", "attr.js"]) {
  const want = sha(path.join(root, asset));
  const wrong = [];
  for (const p of pages) {
    const src = fs.readFileSync(p, "utf8");
    const re = new RegExp(`src="[^"]*${asset.replace(".", "\\.")}(\\?v=([0-9a-f]+))?"`, "g");
    for (const m of src.matchAll(re)) {
      if (m[2] !== want) wrong.push(`${path.relative(root, p)}: ${m[0]}`);
    }
  }
  eq(wrong, [], `${asset}: every page loads it at the current hash (${want})`);
}

console.log("Search thumbnails");
/* The search index names them as IMG+"name.webp". Each must carry the hash of
   the file actually on disk, so correcting an image moves its URL. */
const REF = /IMG\+"([A-Za-z0-9._-]+\.(?:webp|png|jpg|jpeg|svg))(?:\?v=([0-9a-f]+))?"/g;
const seen = new Set(), unstamped = [], stale = [], missing = [];
for (const p of pages) {
  for (const m of fs.readFileSync(p, "utf8").matchAll(REF)) {
    const [, name, got] = m;
    seen.add(name);
    const f = path.join(root, "img", name);
    if (!fs.existsSync(f)) { missing.push(name); continue; }
    if (!got) unstamped.push(`${path.relative(root, p)}: ${name}`);
    else if (got !== sha(f)) stale.push(`${path.relative(root, p)}: ${name} has ${got}, file is ${sha(f)}`);
  }
}
ok(seen.size > 0, `the search index names ${seen.size} thumbnails`);
eq(unstamped, [], "every one of them carries a ?v= hash");
eq(stale, [], "and the hash is the one the file on disk actually has");
eq(missing, [], "every thumbnail the index names is on disk");

/* The whole point: a changed image must change its URL. */
console.log("A change moves the URL");
const one = [...seen][0];
const before = sha(path.join(root, "img", one));
const bytes = fs.readFileSync(path.join(root, "img", one));
const after = crypto.createHash("sha256")
  .update(Buffer.concat([bytes, Buffer.from([0])])).digest("hex").slice(0, 8);
ok(before !== after, `${one}: one byte more would give a different hash, so the URL would move`);

/* And stamping twice must not keep rewriting the pages. */
console.log("Idempotent");
const { execFileSync } = require("child_process");
const out = execFileSync("python3", [path.join(root, "stamp.py")], { cwd: root }).toString();
ok(/search thumbnail hashes written into 0 page\(s\)/.test(out),
   "running stamp.py on an already-stamped tree changes nothing");

console.log(`\n${pass} checks passed`);
