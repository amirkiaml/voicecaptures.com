/* The home page's first-visit card, offline.
 *   node tests/first-visit-card.test.js
 * Covers: the card offers both ways in, appears on the home page and
 * nowhere else, stops asking once answered, stops asking after three goes
 * whatever happens, waits for a background tab to be read, carries the
 * campaign through to the builder, and keeps both labels legible.
 * Serves the repo over http on 127.0.0.1 -- localStorage needs a real origin
 * -- and talks to nothing else. */
const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log("  ✓", m); };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); pass++; console.log("  ✓", m); };

const root = path.join(__dirname, "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
                ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
                ".jpg": "image/jpeg", ".webp": "image/webp", ".mp3": "audio/mpeg",
                ".ico": "image/x-icon", ".webmanifest": "application/json" };

function serve() {
  return new Promise(resolve => {
    const s = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split("?")[0]);
      if (p.endsWith("/")) p += "index.html";
      const file = path.join(root, p);
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); return res.end("no");
      }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
      res.end(fs.readFileSync(file));
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
}

/* The card waits 2.5s so it does not land on top of someone mid-thought. */
const shown = (p, ms = 6000) =>
  p.waitForSelector("#vc-meet:not([hidden])", { timeout: ms }).then(() => true, () => false);

(async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();

  console.log("\nthe markup is on the home page and nowhere else");
  {
    const home = fs.readFileSync(path.join(root, "index.html"), "utf8");
    ok(/id="vc-meet"/.test(home), "the home page carries the card");
    ok(/hidden>/.test(home.slice(home.indexOf('id="vc-meet"'), home.indexOf('id="vc-meet"') + 260)),
       "it ships hidden, so no-JS and repeat visitors never see it");
    for (const other of ["demo/index.html", "pricing/index.html", "faq/index.html", "privacy/index.html"]) {
      ok(!/id="vc-meet"/.test(fs.readFileSync(path.join(root, other), "utf8")),
         `${other} has no card`);
    }
  }

  console.log("\nwhat it offers");
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errs = []; page.on("pageerror", e => errs.push(e.message));
    await page.goto(base + "/?src=tradeshow");
    ok(await shown(page), "it appears on a first visit");

    const build = await page.getAttribute("#vc-meet-build", "href");
    ok(build.indexOf("/demo/") === 0, "one way in is our own demo page");
    /* attr.js carries utm_* and ref by itself; ?src= is forwarded by hand,
       the same way the demo page's own button does it. */
    ok(/src=tradeshow/.test(build), "and the printed-code source survives");

    const book = await page.getAttribute(".vc-meet-book", "href");
    eq(book, "https://calendly.com/hello-voicecaptures/30min",
       "the other is the 30-minute booking link");
    eq(await page.getAttribute(".vc-meet-book", "rel"), "noopener",
       "which opens in a new tab safely");

    const text = (await page.textContent("#vc-meet")).replace(/\s+/g, " ");
    ok(/Meet with us/i.test(text), "the booking label says we meet");
    ok(/[Bb]uild your assistant/.test(text), "the self-serve label says build");

    /* `.ported a` sets a link colour; a bare class loses to it and the label
       went blue on blue. Assert the two are different rather than naming one
       colour, so a palette change cannot fail this. */
    for (const sel of [".vc-meet-build", ".vc-meet-book"]) {
      const c = await page.evaluate(s => {
        const el = document.querySelector(s), cs = getComputedStyle(el);
        return { fg: cs.color, bg: cs.backgroundColor };
      }, sel);
      ok(c.fg !== c.bg, `${sel} label is not the colour of its own background`);
    }
    eq(await page.evaluate(() =>
         getComputedStyle(document.getElementById("vc-meet-build")).animationName),
       "vc-shine", "the build button is the shiny one");
    eq(errs, [], "no page errors");
    await ctx.close();
  }

  console.log("\nwhere that link now goes");
  {
    /* /demo/ is a redirect to build.voicecaptures.com since 18 December. The
       card's own link still points at /demo/ -- which is the point: the
       redirect carries ?src= across, so the printed-code source survives the
       hop. tests/demo-redirect.test.js checks the hop itself. */
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    let asked = null;
    await ctx.route("**build.voicecaptures.com/**", r => {
      asked = r.request().url();
      return r.fulfill({ status: 200, contentType: "text/html", body: "<p>build</p>" });
    });
    await page.goto(base + "/demo/?src=tradeshow");
    await page.waitForTimeout(250);
    eq(asked, "https://build.voicecaptures.com/?src=tradeshow",
       "the card's source survives the redirect");
    await ctx.close();
  }

  console.log("\nignored, it comes back -- but not forever");
  {
    const ctx = await browser.newContext();
    for (const n of [1, 2, 3]) {
      const p = await ctx.newPage();
      await p.goto(base + "/");
      ok(await shown(p), `visit ${n}: shown, since it was never answered`);
      await p.close();
    }
    const fourth = await ctx.newPage();
    await fourth.goto(base + "/");
    ok(!(await shown(fourth, 4500)), "visit 4: it stops asking");
    await ctx.close();
  }

  console.log("\nanswered, it stops at once");
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(base + "/");
    await shown(page);
    await page.click("#vc-meet-x");
    const again = await ctx.newPage();
    await again.goto(base + "/");
    ok(!(await shown(again, 4500)), "dismissed on the first visit: never again");
    await ctx.close();
  }
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(base + "/");
    await shown(page);
    /* Following a link answers the question too. The builder is another
       origin, so the click is held on this page -- navigating away would take
       the storage we want to read with it. */
    eq(await page.evaluate(() => {
      const a = document.getElementById("vc-meet-build");
      a.addEventListener("click", e => e.preventDefault());
      a.click();
      return localStorage.getItem("vc-met");
    }), "1", "following the builder link settles it");
    await ctx.close();
  }

  console.log("\na tab opened in the background");
  {
    /* A real backgrounded tab is not reported as hidden under headless
       Chromium, so the visibility state is driven directly: it is the input
       the card actually reads. */
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      window.__hidden = true;
      Object.defineProperty(document, "hidden", { get: () => window.__hidden });
      Object.defineProperty(document, "visibilityState",
        { get: () => (window.__hidden ? "hidden" : "visible") });
    });
    await page.goto(base + "/");
    await page.waitForTimeout(3500);
    ok(await page.isHidden("#vc-meet"), "it waits rather than showing to nobody");
    eq(await page.evaluate(() => localStorage.getItem("vc-met-n")), null,
       "and the unread impression is not counted against the visitor");
    await page.evaluate(() => {
      window.__hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    ok(await shown(page, 3000), "and appears when the tab is read");
    await ctx.close();
  }

  console.log("\nhow it goes away");
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(base + "/");
    await shown(page);
    await page.click("#vc-meet-x");
    ok(await page.isHidden("#vc-meet"), "the close button dismisses it");
    await ctx.close();
  }
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(base + "/");
    await shown(page);
    await page.keyboard.press("Escape");
    ok(await page.isHidden("#vc-meet"), "Escape dismisses it");
    await ctx.close();
  }

  console.log("\na private window, where storage throws");
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errs = []; page.on("pageerror", e => errs.push(e.message));
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() { throw new Error("denied"); }
      });
    });
    await page.goto(base + "/");
    ok(await shown(page), "it still shows, once, for this session");
    eq(errs, [], "and raises nothing");
    await ctx.close();
  }

  console.log("\nwhere it sits");
  {
    /* Bottom-right, as it always was, but lifted clear of the "Hear it" button
       (#vc-bubble) in the same corner instead of overlapping its top edge. */
    const place = async (w, h) => {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      const page = await ctx.newPage();
      await page.goto(base + "/");
      ok(await shown(page), `${w}x${h}: shown`);
      /* The bubble mounts when the page goes idle, so wait for it rather than
         racing it: measuring a corner it has not reached yet would pass for
         the wrong reason. */
      await page.waitForSelector(".vb-ball", { timeout: 8000 }).catch(() => {});
      /* Whatever is in that corner, not whichever one of them it used to be:
         the founder video bubble takes it on the home page and puts talk.js's
         launcher away while it is up, and the card has to clear the one the
         visitor can actually see. */
      const r = await page.evaluate(() => {
        const corner = document.querySelector(".vb-ball") || document.getElementById("vc-bubble");
        return {
          card: document.getElementById("vc-meet").getBoundingClientRect().toJSON(),
          hear: corner.getBoundingClientRect().toJSON(),
          what: corner.className,
          header: (document.querySelector("header") || document.body).getBoundingClientRect().toJSON(),
        };
      });
      await ctx.close();
      return r;
    };
    for (const [w, h] of [[1280, 800], [1440, 900], [1280, 720]]) {
      const { card, hear, what } = await place(w, h);
      ok(/vb-ball|vc-bubble/.test(what), `${w}x${h}: there is something in that corner to clear`);
      eq(Math.round(w - card.right), 18, `${w}x${h}: it stays in the bottom-right, 18px from the edge`);
      ok(card.bottom <= hear.top - 12,
         `${w}x${h}: and clears the corner widget by at least 12px`);
      ok(card.top > 80, `${w}x${h}: without reaching up into the header`);
    }
    const { card, hear } = await place(390, 844);
    eq([Math.round(card.left), Math.round(390 - card.right)], [12, 12], "390: a phone keeps the full-width card");
    ok(card.bottom <= hear.top - 12, "390: and it clears the \"Hear it\" button too");
  }

  await browser.close();
  server.close();
  console.log(`\n${pass} checks passed`);
})().catch(e => { console.error(e); process.exit(1); });
