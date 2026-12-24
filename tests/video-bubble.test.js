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

/* The asset checks read the files themselves rather than trusting a note in a
 * commit message -- but ffprobe is not on the CI runner, and installing ffmpeg
 * to read four numbers would slow every run of every test here. An MP4 keeps
 * those numbers in its own boxes, so we walk them: mvhd for the duration,
 * tkhd for the picture size, hdlr for what each track carries, stsz for how
 * many frames are in it. */
function boxes(buf, start, end, want, out) {
  let p = start;
  while (p + 8 <= end) {
    let size = buf.readUInt32BE(p);
    const type = buf.toString("latin1", p + 4, p + 8);
    let head = 8;
    if (size === 1) { size = Number(buf.readBigUInt64BE(p + 8)); head = 16; }
    if (size < head || p + size > end) break;
    if (want.has(type)) (out[type] = out[type] || []).push(buf.subarray(p + head, p + size));
    if (["moov", "trak", "mdia", "minf", "stbl"].includes(type))
      boxes(buf, p + head, p + size, want, out);
    p += size;
  }
  return out;
}

function mp4(file) {
  const buf = fs.readFileSync(path.join(root, file));
  const b = boxes(buf, 0, buf.length, new Set(["mvhd", "tkhd", "hdlr", "stsz"]), {});
  const mvhd = b.mvhd[0];
  const v32 = mvhd[0] === 0;
  const timescale = v32 ? mvhd.readUInt32BE(12) : mvhd.readUInt32BE(20);
  const units = v32 ? mvhd.readUInt32BE(16) : Number(mvhd.readBigUInt64BE(24));
  // tkhd carries width and height as 16.16 fixed point, at its very end.
  const sizes = b.tkhd.map(t => [t.readUInt32BE(t.length - 8) / 65536,
                                 t.readUInt32BE(t.length - 4) / 65536])
                      .filter(([w, h]) => w > 0 && h > 0);
  const kinds = b.hdlr.map(h => h.toString("latin1", 8, 12));
  const frames = (b.stsz || []).map(z => z.readUInt32BE(8));
  return { seconds: units / timescale, width: sizes[0][0], height: sizes[0][1],
           kinds: kinds, frames: Math.max.apply(null, frames.concat(0)),
           bytes: buf.length };
}

/* Width and height out of a JPEG's first SOF marker. The runner has no
   image tooling, and this is a dozen lines. */
function jpeg(rel) {
  const buf = fs.readFileSync(path.join(root, rel));
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error(`${rel} is not a JPEG`);
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7),
               bytes: buf.length };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  throw new Error(`${rel} has no SOF marker`);
}

(async () => {
  console.log("Assets");
  const src = fs.readFileSync(path.join(root, "video-bubble.js"), "utf8");
  for (const f of ["video/amir-intro.mp4",
                   "video/amir-bubble.jpg", "video/amir-intro-poster.jpg"])
    ok(fs.existsSync(path.join(root, f)), `${f} is in the repo`);

  /* The still is now a photograph taken for the purpose, not a frame cut
     out of the talking-head video: a frame carried whatever the video had
     burnt into it at that moment, and the first one chosen had a caption
     reading "Hello there," sitting in the circle on every page. These
     checks keep its shape and weight honest; whether it is the right
     picture is a thing to look at, not to assert. */
  const face = jpeg("video/amir-bubble.jpg");
  eq([face.width, face.height], [480, 480],
     "the still is a 480px square, so the circle crop is even");
  ok(face.bytes < 120 * 1024,
     `the still is under 120 KB (${Math.round(face.bytes / 1024)} KB)`);

  const intro = mp4("video/amir-intro.mp4");
  eq([intro.width, intro.height], [720, 1280], "the intro is 720x1280");
  ok(intro.bytes < 6 * 1024 * 1024,
     `the intro is under 6 MB (${(intro.bytes / 1048576).toFixed(1)} MB)`);
  ok(intro.kinds.includes("soun"), "...and it still has its sound");

  /* The bubble is a photograph until it is opened, so there is no loop file
     any more and nothing in the page should be asking for one. */
  ok(!fs.existsSync(path.join(root, "video/amir-bubble.mp4")),
     "the bubble loop is gone from the repo");
  ok(!src.includes("amir-bubble.mp4"), "...and nothing asks for it");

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
  eq(await p.evaluate(() => ({
    img: !!document.querySelector(".vb-ball img"),
    video: !!document.querySelector(".vb-ball video") })),
     { img: true, video: false },
     "the closed bubble is a photograph, with nothing playing in it");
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
  /* The dot used to live inside the ball, which clips to the circle, so the
     half of it that sticks out past the edge was cut off. It is a sibling
     now: hit-testing its own centre proves it is really painted there and
     nothing is clipping it away. */
  eq(await p.evaluate(() => {
    const d = document.querySelector(".vb-dot"), r = d.getBoundingClientRect();
    const b = document.querySelector(".vb-ball").getBoundingClientRect();
    const cx = b.left + b.width / 2, cy = b.top + b.height / 2;
    const dx = r.left + r.width / 2 - cx, dy = r.top + r.height / 2 - cy;
    return {
      inBall: !!d.closest(".vb-dot") && !!d.closest(".vb-ball"),
      // Its centre is past the circle's edge: inside the ball it was cut here.
      pastTheEdge: Math.hypot(dx, dy) > b.width / 2,
      clipped: [...document.querySelectorAll(".vb")].some(
        n => getComputedStyle(n).overflow !== "visible"),
      onScreen: r.right <= innerWidth && r.bottom <= innerHeight && r.left > 0 && r.top > 0,
      // It must not eat a click meant for the face behind it.
      clicks: getComputedStyle(d).pointerEvents,
    };
  }), { inBall: false, pastTheEdge: true, clipped: false, onScreen: true, clicks: "none" },
     "the green dot is whole: out past the circle's edge, nothing clipping it, all of it on screen");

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
     "the overlay's last way out is the pricing page");
  eq(await p.$$eval(".vb-end .vb-btn", n => n.map(b => b.textContent)),
     ["Talk to our AI now", "Book a 30-minute chat", "Watch again"],
     "...and somebody who would rather talk to a person can book the call there");
  const booking = await p.$eval(".vb-end a.vb-btn",
    a => [a.getAttribute("href"), a.getAttribute("target"), a.getAttribute("rel")]);
  eq(booking.slice(1), ["_blank", "noopener"],
     "the booking link opens away from the page, without handing it a window");
  /* One Calendly, not two that drift. */
  const pages = fs.readFileSync(path.join(root, "build-pages.py"), "utf8");
  const cal = /^CAL = "([^"]+)"/m.exec(pages);
  ok(cal && booking[0] === cal[1] + "/30min",
     "it books the same 30 minutes the rest of the site books (CAL30)");

  /* The way out has to work when the video has finished, which is exactly
     when it did not: the end overlay covers the card, and the control bar sat
     underneath it, so the cross was drawn but took no clicks. These clicks are
     not forced -- Playwright fails them if anything is in front, which is the
     whole point of checking it this way. */
  await p.click(".vb-bar .vb-ic[aria-label='Close the video']");
  eq(await p.$eval(".vb-wrap", n => n.classList.contains("on")), false,
     "the close button still closes the player with the end overlay up");
  eq(await p.evaluate(() => document.querySelector(".vb").hidden), false,
     "...and the bubble comes back");

  await p.click(".vb-ball");
  await p.waitForTimeout(400);
  await p.keyboard.press("Escape");
  eq(await p.$eval(".vb-wrap", n => n.classList.contains("on")), false, "Esc closes it too");

  await p.click(".vb-ball");
  await p.waitForTimeout(400);
  await p.click(".vb-scrim", { position: { x: 40, y: 40 } });
  eq(await p.$eval(".vb-wrap", n => n.classList.contains("on")), false,
     "and so does clicking away from the card");

  /* Back to the end, for the hand-over. */
  await p.click(".vb-ball");
  await p.waitForTimeout(400);
  await p.$eval(".vb-v", v => { v.currentTime = v.duration - 0.15; });
  await p.waitForTimeout(1200);
  ok(await p.$eval(".vb-end", n => n.classList.contains("on")), "the overlay is back up");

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

  /* The bubble is not a thing to get rid of: on this page it is the way in,
     in place of talk.js's launcher. What a visitor opens and closes is the
     video. So there is no dismiss on the circle, and a reload brings back a
     page that still has it. */
  eq(await p.$$eval(".vb .vb-x", n => n.length), 1,
     "the only cross on the bubble belongs to the tag, which is a message");
  await p.reload({ waitUntil: "load" });
  await p.waitForSelector(".vb-ball", { timeout: 15000 });
  ok(await p.evaluate(() => !!document.querySelector(".vb-ball")),
     "...so it is still there after a reload");
  eq(await p.evaluate(() => {
    const l = document.getElementById("vc-bubble");
    return l ? getComputedStyle(l).display : "missing"; }), "none",
     "...and the launcher it replaced is still out of the way");
  await p.context().close();

  const m = await browser.newContext(Object.assign({}, devices["Pixel 5"]));
  const mp = await m.newPage();
  mp.on("pageerror", e => errs.push(String(e)));
  await mp.route("**://fonts.googleapis.com/**", r => r.abort());
  await mp.goto(base + "/", { waitUntil: "load" });
  await mp.waitForSelector(".vb-ball", { timeout: 15000 });
  eq(await mp.$eval(".vb-ball", n => Math.round(n.getBoundingClientRect().width)), 68,
     "the bubble is 68px on a phone");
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
    pulse: document.querySelector(".vb").classList.contains("vb-pulse") })),
    { img: true, pulse: false },
    "with reduced motion the dot does not pulse either");
  await rm.context().close();

  eq(errs, [], "no page errors anywhere in that");
  await browser.close(); s.close();
  console.log(`\n${pass} checks passed`);
})();
