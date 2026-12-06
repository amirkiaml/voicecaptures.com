/* Every <img> declares the size its file actually is.
 *   node tests/image-sizes.test.js
 *
 * width and height on an <img> are what the browser uses to reserve the right
 * box before the bytes arrive. Get them wrong and the page jumps when the
 * picture lands -- layout shift, which Google measures and which is invisible
 * on a fast connection, so it survives every visual review.
 *
 * It had drifted on six pages: every *-in photograph claimed 1000x667 while
 * the file was 1400x787, so a 3:2 gap was held open for a 16:9 photograph.
 * build-pages.py now reads the real size off each file, and this holds it
 * there. No browser needed -- the numbers are in the markup and in the WebP
 * header. */
const fs = require("fs"), path = require("path"), assert = require("assert");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; };

const root = path.join(__dirname, "..");

/* The size out of a RIFF/WebP header. Three chunk layouts, all in the wild. */
function webpSize(file) {
  const b = fs.readFileSync(file);
  assert.strictEqual(b.subarray(0, 4).toString("latin1"), "RIFF", `${file}: not RIFF`);
  assert.strictEqual(b.subarray(8, 12).toString("latin1"), "WEBP", `${file}: not WEBP`);
  const kind = b.subarray(12, 16).toString("latin1");
  if (kind === "VP8X") {                              // extended: 24-bit canvas
    return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  }
  if (kind === "VP8 ") {                              // lossy: 14 bits each
    return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  }
  if (kind === "VP8L") {                              // lossless: 14+14, less one
    const bits = b.readUInt32LE(21);
    return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
  }
  throw new Error(`${file}: unknown chunk ${kind}`);
}

const pages = ["index.html", ...fs.readdirSync(root, { withFileTypes: true })
  .filter(d => d.isDirectory() && fs.existsSync(path.join(root, d.name, "index.html")))
  .map(d => `${d.name}/index.html`)].sort();

const TAG = /<img\b[^>]*?\bsrc="(\/img\/[^"]+\.webp)"[^>]*?\bwidth="(\d+)"[^>]*?\bheight="(\d+)"/g;

let checked = 0, pagesWithImages = 0;
for (const rel of pages) {
  const html = fs.readFileSync(path.join(root, rel), "utf8");
  const found = [...html.matchAll(TAG)];
  if (found.length) pagesWithImages++;
  for (const [, src, w, h] of found) {
    const file = path.join(root, src.replace(/^\//, ""));
    ok(fs.existsSync(file), `${rel}: ${src} exists`);
    const [nw, nh] = webpSize(file);
    ok(nw === Number(w) && nh === Number(h),
       `${rel}: ${src} declares ${w}x${h} and the file is ${nw}x${nh}`);
    checked++;
  }
}
console.log(`  ✓ ${checked} images across ${pagesWithImages} pages declare their real size`);

/* A picture with no size at all reserves nothing, which is the same bug with
   no number to be wrong. */
let bare = [];
for (const rel of pages) {
  const html = fs.readFileSync(path.join(root, rel), "utf8");
  for (const m of html.matchAll(/<img\b[^>]*?\bsrc="(\/img\/[^"]+\.(?:webp|png|jpg))"[^>]*>/g)) {
    if (!/\bwidth="\d+"/.test(m[0]) || !/\bheight="\d+"/.test(m[0])) bare.push(`${rel}: ${m[1]}`);
  }
}
ok(bare.length === 0, `every local image states a width and a height${bare.length ? ": " + bare.join(", ") : ""}`);
console.log("  ✓ every local image states a width and a height");

/* No photograph should be heavier than the page it sits on. */
const heavy = fs.readdirSync(path.join(root, "img"))
  .filter(f => f.endsWith(".webp"))
  .map(f => [f, fs.statSync(path.join(root, "img", f)).size])
  .filter(([, size]) => size > 180 * 1024);
ok(heavy.length === 0,
   `no photograph is over 180KB${heavy.length ? ": " + heavy.map(([f, s]) => `${f} ${Math.round(s/1024)}KB`).join(", ") : ""}`);
console.log("  ✓ no photograph is over 180KB");

console.log(`\n${pass} checks passed`);
