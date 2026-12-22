/* The founder video bubble (video-bubble.js), offline.
 *   node tests/video-bubble.test.js
 * Covers: the four derived assets and their budgets, the cue second read off
 * the video, that the script is on the English home page and nowhere else,
 * and then the whole thing in a browser -- the loop, the tag, the player, the
 * cue, the end overlay, the hand-over to talk.js, dismissal across a reload
 * and reduced motion.
 * Serves the repo over http on 127.0.0.1, WITH byte ranges, because a video
 * that cannot be seeked cannot be tested past its first second. Talks to
 * nothing else. */
const http = require("http"), fs = require("fs"), path = require("path"),
      assert = require("assert"), cp = require("child_process");
const { chromium, devices } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  ✓", m); };

const root = path.join(__dirname, "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
                ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
                ".jpg": "image/jpeg", ".webp": "image/webp", ".mp4": "video/mp4",
                ".mp3": "audio/mpeg", ".ico": "image/x-icon", ".webmanifest": "application/json" };

function serve() {
  return new Promise(resolve => {
    const s = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split("?")[0]);
      if (p.endsWith("/")) p += "index.html";
      const file = path.join(root, p);
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); return res.end("no");
      }
      const st = fs.statSync(file), type = TYPES[path.extname(file)] || "application/octet-stream";
      const range = req.headers.range;
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range) || [];
        const start = m[1] ? parseInt(m[1], 10) : 0;
        const end = m[2] ? parseInt(m[2], 10) : st.size - 1;
        res.writeHead(206, { "Content-Type": type, "Accept-Ranges": "bytes",
          "Content-Range": `bytes ${start}-${end}/${st.size}`, "Content-Length": end - start + 1 });
        return fs.createReadStream(file, { start, end }).pipe(res);
      }
      res.writeHead(200, { "Content-Type": type, "Accept-Ranges": "bytes",
        "Content-Length": st.size });
      fs.createReadStream(file).pipe(res);
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
}

try { cp.execFileSync("ffprobe", ["-version"], { stdio: "ignore" }); }
catch (e) {
  console.error("ffprobe not found. The asset checks read the real files rather " +
                "than trusting a note in a commit message, so this test needs " +
                "ffmpeg installed (it is on ubuntu-latest by default).");
  process.exit(1);
}

const probe = (file, entries) => cp.execFileSync("ffprobe",
  ["-v", "error", "-show_entries", entries, "-of", "default=noprint_wrappers=1:nokey=1",
   path.join(root, file)], { encoding: "utf8" }).trim().split("\n");

(async () => {
  console.log("Assets");
  const src = fs.readFileSync(path.join(root, "video-bubble.js"), "utf8");
  for (const f of ["video/amir-intro.mp4", "video/amir-bubble.mp4",
                   "video/amir-bubble.jpg", "video/amir-intro-poster.jpg"])
    ok(fs.existsSync(path.join(root, f)), `${f} is in the repo`);

  const [iw, ih] = probe("video/amir-intro.mp4", "stream=width,height");
  eq([iw, ih], ["720", "1280"], "the intro is 720x1280");
  const intro = fs.statSync(path.join(root, "video/amir-intro.mp4")).size;
  ok(intro < 6 * 1024 * 1024, `the intro is under 6 MB (${(intro / 1048576).toFixed(1)} MB)`);
  ok(probe("video/amir-intro.mp4", "stream=codec_name").includes("aac"),
     "...and it still has its sound");

  const [bw, bh] = probe("video/amir-bubble.mp4", "stream=width,height");
  eq([bw, bh], ["240", "240"], "the loop is a 240px square");
  const dur = parseFloat(probe("video/amir-bubble.mp4", "format=duration")[0]);
  ok(dur > 1.2 && dur < 1.5, `the loop is about 1.3s (${dur.toFixed(2)}s)`);
  const loop = fs.statSync(path.join(root, "video/amir-bubble.mp4")).size;
  ok(loop < 300 * 1024, `the loop is under 300 KB (${Math.round(loop / 1024)} KB)`);
  eq(probe("video/amir-bubble.mp4", "stream=codec_type"), ["video"],
     "the loop carries no audio track at all");

  /* The loop is the first frames played forward and then backwards, so its
     first and last frames are neighbours and the seam does not jump. */
  const frames = parseInt(probe("video/amir-bubble.mp4", "stream=nb_frames")[0], 10);
  ok(frames % 2 === 0, `the loop is a palindrome, so it has an even frame count (${frames})`);

  console.log("Wiring");
  const home = fs.readFileSync(path.join(root, "index.html"), "utf8");
  ok(/<script src="\/video-bubble\.js\?v=[0-9a-f]+" defer><\/script>/.test(home),
     "the home page loads it, with a cache-busting hash");
  const stamp = fs.readFileSync(path.join(root, "stamp.py"), "utf8");
  ok(/ASSETS = \([^)]*"video-bubble\.js"/.test(stamp),
     "...and stamp.py knows to move that hash when the file changes");

  /* It is one page's widget. The shell lifts named pieces out of index.html,
     so this tag should not have travelled. */
  const others = cp.execFileSync("git", ["ls-files", "*.html"], { cwd: root })
    .toString().trim().split("\n").filter(f => f !== "index.html");
  const leaked = others.filter(f =>
    fs.readFileSync(path.join(root, f), "utf8").includes("video-bubble.js"));
  eq(leaked, [], "no other page loads it, the Persian page included");

  const cue = /var TALK_CUE = ([\d.]+)/.exec(src);
  ok(cue && Math.abs(parseFloat(cue[1]) - 16.8) < 0.01,
     "the cue is 16.80s, where the caption turns to \"at the top.\" and the arrow is drawn");

  console.log("In a browser");
  const s = await serve();
  const base = `http://127.0.0.1:${s.address().port}`;
  const browser = await chromium.launch();
  const errs = [];
  const open = async (opts = {}) => {
    const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 860 } }, opts));
    const p = await ctx.newPage();
    p.on("pageerror", e => errs.push(String(e)));
    await p.route("**://fonts.googleapis.com/**", r => r.abort());
    await p.goto(base + "/", { waitUntil: "load" });
    return p;
  };

  const p = await open();
  await p.waitForSelector(".vb-ball", { timeout: 15000 });
  eq(await p.$eval(".vb-ball", n => Math.round(n.getBoundingClientRect().width)), 84,
     "the bubble is 84px on a desktop");
  ok(await p.$eval(".vb-ball video", v => !v.paused && v.currentTime > 0),
     "the loop plays by itself, muted and inline");
  ok(await p.$eval(".vb-ball video", v => v.muted && v.loop && v.hasAttribute("playsinline")),
     "...muted, looping and inline, which is what iOS asks for before it allows that");
  eq(await p.evaluate(() => {
    const l = document.getElementById("vc-bubble");
    return l ? getComputedStyle(l).display : "missing"; }),
     "none", "talk.js's own launcher steps aside while the bubble is up");
  /* The "Hear it answer your phone" nudge points at that launcher. With the
     launcher gone it would float beside nothing, offering a second way in to
     the thing this bubble already fronts. */
  ok(await p.evaluate(() => {
    const el = document.createElement("div"); el.className = "vc-nudge";
    document.body.appendChild(el);
    const gone = getComputedStyle(el).display === "none";
    el.remove(); return gone; }),
     "...and so does its nudge, which pointed at it");
  eq(await p.$eval(".vb-ball", n => n.getAttribute("aria-label")),
     "Play a 23-second intro from Amir, the founder", "the bubble says what it is");
  await p.waitForTimeout(2400);
  ok(await p.$eval(".vb-tag", n => n.classList.contains("on")), "the tag arrives after two seconds");

  await p.click(".vb-ball");
  await p.waitForTimeout(700);
  const playing = await p.$eval(".vb-v", v => ({ on: !v.paused, muted: v.muted }));
  ok(playing.on && !playing.muted, "clicking it plays the intro with sound");
  eq(await p.$eval(".vb-now", n => n.classList.contains("on")), false,
     "the talk button is not there yet");

  await p.$eval(".vb-v", (v, t) => { v.currentTime = t + 0.1; }, parseFloat(cue[1]));
  await p.waitForTimeout(500);
  ok(await p.$eval(".vb-now", n => n.classList.contains("on")),
     "it appears on the cue, where the arrow points");

  await p.$eval(".vb-v", v => { v.currentTime = v.duration - 0.15; });
  await p.waitForTimeout(1200);
  ok(await p.$eval(".vb-end", n => n.classList.contains("on")), "the end overlay follows the video");
  eq(await p.$eval(".vb-now", n => n.classList.contains("on")), false,
     "...and the mid-video button gets out from under it");
  eq(await p.$eval(".vb-end a.lnk", a => a.getAttribute("href")), "/pricing/",
     "the overlay's third way out is the pricing page");

  /* The hand-over is the whole point: one Vapi instance, talk.js's own. */
  await p.evaluate(() => { window.__talk = []; window.vcTalk = (a) => window.__talk.push(a); });
  await p.click(".vb-end .vb-btn");
  await p.waitForTimeout(300);
  eq(await p.evaluate(() => window.__talk), [true],
     "Talk to our AI now calls vcTalk(true) once, and starts nothing itself");
  eq(await p.evaluate(() => ({ player: document.querySelector(".vb-wrap").classList.contains("on"),
                               bubble: document.querySelector(".vb").hidden })),
     { player: false, bubble: true },
     "...the player closes and the bubble stays out of the way of the call");

  await p.evaluate(() => { document.querySelector(".vb").hidden = false; });
  await p.click(".vb-kill", { force: true });
  eq(await p.evaluate(() => {
    const l = document.getElementById("vc-bubble");
    const el = document.createElement("div"); el.className = "vc-nudge";
    document.body.appendChild(el);
    const r = { launcher: l ? getComputedStyle(l).display : "missing",
                nudge: getComputedStyle(el).display };
    el.remove(); return r; }),
     { launcher: "flex", nudge: "flex" },
     "dismissing it gives the normal launcher and its nudge back");
  await p.reload({ waitUntil: "load" });
  await p.waitForTimeout(2200);
  ok(await p.evaluate(() => !document.querySelector(".vb")), "and it stays away across a reload");
  await p.context().close();

  const m = await browser.newContext(Object.assign({}, devices["Pixel 5"]));
  const mp = await m.newPage();
  mp.on("pageerror", e => errs.push(String(e)));
  await mp.route("**://fonts.googleapis.com/**", r => r.abort());
  await mp.goto(base + "/", { waitUntil: "load" });
  await mp.waitForSelector(".vb-ball", { timeout: 15000 });
  eq(await mp.$eval(".vb-ball", n => Math.round(n.getBoundingClientRect().width)), 68,
     "the bubble is 68px on a phone");
  eq(await mp.$eval(".vb-kill", n => getComputedStyle(n).opacity), "1",
     "the dismiss cross is always there on a phone, which has no hover");
  await mp.click(".vb-ball");
  await mp.waitForTimeout(600);
  const card = await mp.$eval(".vb-card", n => {
    const r = n.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  });
  const vp = mp.viewportSize();
  eq(card, { x: 0, y: 0, w: vp.width, h: vp.height }, "the player is a full-screen sheet on a phone");
  await m.close();

  const rm = await open({ reducedMotion: "reduce" });
  await rm.waitForSelector(".vb-ball", { timeout: 15000 });
  eq(await rm.evaluate(() => ({
    img: !!document.querySelector(".vb-ball img"),
    video: !!document.querySelector(".vb-ball video"),
    pulse: document.querySelector(".vb").classList.contains("vb-pulse") })),
    { img: true, video: false, pulse: false },
    "with reduced motion it is the poster, and the dot does not pulse");
  await rm.context().close();

  eq(errs, [], "no page errors anywhere in that");
  await browser.close(); s.close();
  console.log(`\n${pass} checks passed`);
})();
