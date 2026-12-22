/* The founder's face, bottom right, as the front door to Ava.
 *
 * A circle that loops a second of Amir saying hello. Tapping it plays his
 * 23-second intro, and the intro hands over to the talking head: the point of
 * the thing is the hand-over, so this file never starts a call itself. It
 * calls window.vcTalk, which is the one way a call is started on this page,
 * and talk.js keeps its single Vapi instance, its microphone prompt and its
 * call UI.
 *
 * Loaded by the English home page only. The Persian page has its own launcher
 * and this video is in English.
 */
(function () {
  "use strict";

  var V = {
    loop: "/video/amir-bubble.mp4",
    face: "/video/amir-bubble.jpg",
    intro: "/video/amir-intro.mp4",
    introPoster: "/video/amir-intro-poster.jpg"
  };

  /* Read off the video, not guessed: at 16.80s the caption turns to "at the
   * top." and the chalk arrow starts drawing upward. That is the moment the
   * viewer is told to look up, so that is when the button has to be there to
   * be looked at. It stays for the rest of the video. */
  var TALK_CUE = 16.8;

  /* The same 30-minute Calendly the rest of the site books into (CAL30 in
     build-pages.py). Not everyone who watches to the end wants to talk to the
     assistant right then; some want a person, and this is where the site
     sends them. tests/video-bubble.test.js checks the two have not drifted. */
  var BOOK = "https://calendly.com/hello-voicecaptures/30min";

  var HIDE_KEY = "vc-vb-hidden-until";
  var HIDE_MS = 24 * 60 * 60 * 1000;
  var TAG_DELAY = 2000;

  /* No analytics provider on this site yet. These calls name the events the
   * brief asks for and push them to a dataLayer if one ever appears, so the
   * day a provider is added the events are already being emitted and nothing
   * has to be re-found in this file. Nothing is sent anywhere today. */
  function ev(name, props) {
    try {
      (window.dataLayer = window.dataLayer || []).push(
        Object.assign({ event: name }, props || {}));
    } catch (e) { /* never the visitor's problem */ }
  }

  function stored() {
    try { return parseInt(localStorage.getItem(HIDE_KEY) || "0", 10) || 0; }
    catch (e) { return 0; }
  }
  function hideFor24h() {
    try { localStorage.setItem(HIDE_KEY, String(Date.now() + HIDE_MS)); }
    catch (e) {}
  }

  var calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");
  var still = !!(calm && calm.matches);

  var CSS = [
    /* Under talk.js's own launcher (60) and its meeting card (61), under the
       search overlay (70): a video about the product must never cover the
       thing the visitor opened themselves. */
    /* One corner, one invitation. talk.js's launcher and its "Hear it answer
       your phone" nudge both point at the same thing this bubble now fronts,
       and a nudge beside a hidden button is worse than no nudge. Both step
       aside by class, so dismissing the bubble brings them straight back. */
    "html.vb-on #vc-bubble,html.vb-on .vc-nudge{display:none !important}",
    ".vb{position:fixed;right:16px;bottom:16px;z-index:59}",
    ".vb[hidden]{display:none}",
    ".vb-ball{position:relative;width:84px;height:84px;border-radius:50%;",
    "  padding:0;border:3px solid #fff;background:#0d1729;cursor:pointer;",
    "  box-shadow:0 10px 30px rgba(13,23,41,.28);overflow:hidden;display:block}",
    ".vb-ball:focus-visible{outline:3px solid #2563eb;outline-offset:3px}",
    ".vb-ball video,.vb-ball img{width:100%;height:100%;object-fit:cover;display:block}",
    /* The dot sits on the ring, not inside the picture. */
    ".vb-dot{position:absolute;right:2px;bottom:2px;width:16px;height:16px;",
    "  border-radius:50%;background:#22C55E;border:2px solid #fff;z-index:2}",
    ".vb-pulse .vb-dot{animation:vb-pulse 2.4s ease-out infinite}",
    "@keyframes vb-pulse{0%{box-shadow:0 0 0 0 rgba(34,197,94,.55)}",
    "  70%{box-shadow:0 0 0 10px rgba(34,197,94,0)}",
    "  100%{box-shadow:0 0 0 0 rgba(34,197,94,0)}}",
    /* The tag points at the ball and can be dismissed on its own. */
    ".vb-tag{position:absolute;right:96px;bottom:24px;white-space:nowrap;",
    "  background:#fff;color:#0d1729;font:600 14px/1.2 inherit;padding:10px 32px 10px 14px;",
    "  border-radius:999px;box-shadow:0 8px 24px rgba(13,23,41,.18);",
    "  opacity:0;transform:translateX(6px);transition:opacity .25s,transform .25s}",
    ".vb-tag.on{opacity:1;transform:none}",
    ".vb-x{position:absolute;border:0;background:rgba(13,23,41,.55);color:#fff;",
    "  width:22px;height:22px;border-radius:50%;cursor:pointer;line-height:1;",
    "  font-size:13px;padding:0;display:grid;place-items:center}",
    ".vb-tag .vb-x{right:6px;top:50%;transform:translateY(-50%);",
    "  background:transparent;color:#64748b}",
    ".vb-kill{right:-2px;top:-2px;opacity:0;transition:opacity .15s;z-index:3}",
    ".vb:hover .vb-kill,.vb-kill:focus-visible{opacity:1}",

    /* ---- the player ---- */
    ".vb-wrap{position:fixed;inset:0;z-index:62;display:none}",
    ".vb-wrap.on{display:block}",
    ".vb-scrim{position:absolute;inset:0;background:rgba(13,23,41,.45)}",
    ".vb-card{position:absolute;right:16px;bottom:16px;width:340px;height:604px;",
    "  border-radius:22px;overflow:hidden;background:#0d1729;",
    "  box-shadow:0 24px 60px rgba(13,23,41,.42)}",
    ".vb-card video{width:100%;height:100%;object-fit:cover;display:block}",
    ".vb-bar{position:absolute;left:0;right:0;top:0;display:flex;gap:8px;",
    "  align-items:center;padding:12px;",
    "  background:linear-gradient(rgba(13,23,41,.65),rgba(13,23,41,0))}",
    ".vb-bar .vb-sp{flex:1}",
    ".vb-ic{border:0;background:rgba(255,255,255,.18);color:#fff;width:34px;height:34px;",
    "  border-radius:50%;cursor:pointer;display:grid;place-items:center;font-size:15px}",
    ".vb-ic:hover{background:rgba(255,255,255,.3)}",
    ".vb-ic:focus-visible{outline:2px solid #fff;outline-offset:2px}",
    /* The mid-video button lands at the top, where the arrow points. */
    ".vb-now{position:absolute;left:12px;right:12px;top:58px;display:none;",
    "  justify-content:center}",
    ".vb-now.on{display:flex;animation:vb-in .3s ease-out}",
    "@keyframes vb-in{from{opacity:0;transform:translateY(-6px)}to{opacity:1}}",
    ".vb-btn{display:inline-flex;align-items:center;justify-content:center;",
    "  border:0;cursor:pointer;font:700 15px/1 inherit;padding:13px 20px;",
    "  border-radius:999px;background:#2563eb;color:#fff;text-decoration:none}",
    ".vb-btn:hover{background:#1d4ed8}",
    ".vb-btn.ghost{background:rgba(255,255,255,.16);color:#fff}",
    ".vb-end{position:absolute;inset:0;display:none;flex-direction:column;",
    "  align-items:center;justify-content:center;gap:10px;padding:24px;",
    "  background:rgba(13,23,41,.82);text-align:center}",
    ".vb-end.on{display:flex}",
    ".vb-end a.lnk{color:#cbd5e1;font:600 14px/1 inherit;text-decoration:underline}",
    ".vb-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}",

    "@media (max-width:640px){",
    "  .vb{right:12px;bottom:12px}",
    "  .vb-ball{width:68px;height:68px}",
    "  .vb-kill{opacity:1}",           /* no hover on a phone */
    "  .vb-tag{right:80px;bottom:18px;font-size:13px}",
    "  .vb-card{inset:0;width:auto;height:auto;border-radius:0}",
    "}"
  ].join("\n");

  function el(tag, attrs, html) {
    var n = document.createElement(tag);
    for (var k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    if (html != null) n.innerHTML = html;
    return n;
  }

  function mount() {
    if (document.querySelector(".vb")) return;
    if (stored() > Date.now()) return;          // dismissed, still inside 24h

    var style = el("style"); style.textContent = CSS;
    document.head.appendChild(style);

    /* ---------------------------------------------------------- bubble --- */
    var root = el("div", { class: "vb" + (still ? "" : " vb-pulse") });
    var ball = el("button", {
      type: "button", class: "vb-ball",
      "aria-label": "Play a 23-second intro from Amir, the founder"
    });

    if (still) {
      ball.appendChild(el("img", { src: V.face, alt: "", width: "84", height: "84" }));
    } else {
      var loop = el("video", {
        src: V.loop, poster: V.face, muted: "", loop: "", playsinline: "",
        autoplay: "", preload: "auto", "aria-hidden": "true", tabindex: "-1"
      });
      loop.muted = true;                        // the attribute alone is not enough on iOS
      ball.appendChild(loop);
      var tryPlay = loop.play();
      if (tryPlay && tryPlay.catch) tryPlay.catch(function () {
        /* Autoplay refused: the poster is already behind it and says the same
           thing, so there is nothing to recover from. */
      });
    }
    ball.appendChild(el("span", { class: "vb-dot" }));
    root.appendChild(ball);

    var kill = el("button", {
      type: "button", class: "vb-x vb-kill", "aria-label": "Hide this for a day"
    }, "&times;");
    root.appendChild(kill);

    var tag = el("div", { class: "vb-tag" }, "Hi, I&rsquo;m Amir \uD83D\uDC4B");
    var tagX = el("button", { type: "button", class: "vb-x", "aria-label": "Close this message" }, "&times;");
    tag.appendChild(tagX);
    root.appendChild(tag);
    document.body.appendChild(root);

    /* ---------------------------------------------------------- player --- */
    var wrap = el("div", { class: "vb-wrap" });
    wrap.appendChild(el("div", { class: "vb-scrim" }));
    var card = el("div", {
      class: "vb-card", role: "dialog", "aria-modal": "true",
      "aria-label": "Intro from Amir, the founder"
    });
    var vid = el("video", {
      class: "vb-v", src: V.intro, poster: V.introPoster,
      playsinline: "", preload: "none"
    });
    card.appendChild(vid);

    var bar = el("div", { class: "vb-bar" });
    var bMute = el("button", { type: "button", class: "vb-ic", "aria-label": "Mute" }, "&#128266;");
    var bAgain = el("button", { type: "button", class: "vb-ic", "aria-label": "Start again" }, "&#8634;");
    var bClose = el("button", { type: "button", class: "vb-ic", "aria-label": "Close the video" }, "&times;");
    bar.appendChild(el("span", { class: "vb-sp" }));
    bar.appendChild(bMute); bar.appendChild(bAgain); bar.appendChild(bClose);
    card.appendChild(bar);

    var now = el("div", { class: "vb-now" });
    var nowBtn = el("button", { type: "button", class: "vb-btn" }, "Talk to our AI now");
    now.appendChild(nowBtn);
    card.appendChild(now);

    var end = el("div", { class: "vb-end" });
    var endBtn = el("button", { type: "button", class: "vb-btn" }, "Talk to our AI now");
    var book = el("a", {
      class: "vb-btn ghost", href: BOOK, target: "_blank", rel: "noopener"
    }, "Book a 30-minute chat");
    var again = el("button", { type: "button", class: "vb-btn ghost" }, "Watch again");
    var pricing = el("a", { class: "lnk", href: "/pricing/" }, "See pricing");
    end.appendChild(endBtn); end.appendChild(book); end.appendChild(again);
    end.appendChild(pricing);
    card.appendChild(end);

    /* Tap the picture to pause or play. The controls above are buttons of
       their own, so a tap on one of them is not also a tap on the video. */
    var tapper = el("button", {
      type: "button", class: "vb-sr", "aria-label": "Pause or play"
    });
    card.appendChild(tapper);
    wrap.appendChild(card);
    document.body.appendChild(wrap);

    /* ------------------------------------------------------- behaviour --- */
    var seen = {};                              // 25/50/75/100 fired once each

    function hideLauncher(on) {
      document.documentElement.classList.toggle("vb-on", on);
    }
    hideLauncher(true);                         // this bubble replaces it

    function showTag(on) { tag.classList.toggle("on", on); }
    var tagTimer = setTimeout(function () { showTag(true); }, TAG_DELAY);

    function open() {
      wrap.classList.add("on");
      root.hidden = true;
      showTag(false);
      vid.currentTime = 0;
      vid.muted = false;                        // the click is the gesture
      var p = vid.play();
      if (p && p.catch) p.catch(function () { vid.muted = true; vid.play(); });
      bClose.focus();
      ev("bubble_open");
    }

    function close() {
      wrap.classList.remove("on");
      vid.pause();
      now.classList.remove("on");
      end.classList.remove("on");
      root.hidden = false;
      ball.focus();
    }

    function talkNow(source) {
      ev("talk_now_click", { source: source });
      vid.pause();
      close();
      root.hidden = true;                       // out of the way of the call
      if (typeof window.vcTalk === "function") window.vcTalk(true);
      else { hideLauncher(false); root.hidden = false; }
    }

    ball.addEventListener("click", open);
    tag.addEventListener("click", function (e) { if (e.target !== tagX) open(); });
    tagX.addEventListener("click", function (e) {
      e.stopPropagation(); clearTimeout(tagTimer); showTag(false);
    });
    kill.addEventListener("click", function (e) {
      e.stopPropagation();
      hideFor24h();
      root.remove();
      hideLauncher(false);                      // back to the normal launcher
      ev("bubble_dismiss");
    });

    bClose.addEventListener("click", close);
    function restart() {
      vid.currentTime = 0;
      end.classList.remove("on");
      now.classList.remove("on");
      seen = {};
      vid.play();
    }
    bAgain.addEventListener("click", restart);
    again.addEventListener("click", restart);
    bMute.addEventListener("click", function () {
      vid.muted = !vid.muted;
      bMute.setAttribute("aria-label", vid.muted ? "Unmute" : "Mute");
      bMute.innerHTML = vid.muted ? "&#128263;" : "&#128266;";
    });
    tapper.addEventListener("click", function () {
      if (vid.paused) vid.play(); else vid.pause();
    });
    book.addEventListener("click", function () { ev("book_call_click", { source: "end" }); });
    nowBtn.addEventListener("click", function () { talkNow("mid"); });
    endBtn.addEventListener("click", function () { talkNow("end"); });

    vid.addEventListener("timeupdate", function () {
      if (vid.currentTime >= TALK_CUE) now.classList.add("on");
      var d = vid.duration;
      if (!d) return;
      [25, 50, 75].forEach(function (pc) {
        if (!seen[pc] && vid.currentTime / d >= pc / 100) {
          seen[pc] = 1; ev("video_progress", { percent: pc });
        }
      });
    });
    vid.addEventListener("ended", function () {
      if (!seen[100]) { seen[100] = 1; ev("video_progress", { percent: 100 }); }
      // The overlay carries its own button; two of them on one screen, one of
      // them dimmed behind the other, reads as a mistake.
      now.classList.remove("on");
      end.classList.add("on");
      endBtn.focus();
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && wrap.classList.contains("on")) close();
    });

    /* While talk.js has its panel up there is a call going on, or about to be:
       the bubble gets out of the way and comes back when the panel closes. */
    var panel = document.getElementById("vc-panel");
    if (panel && window.MutationObserver) {
      new MutationObserver(function () {
        if (wrap.classList.contains("on")) return;
        root.hidden = !panel.hidden;
      }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
    }

    /* A page with a sticky bar at the bottom gets the bubble lifted above it.
       The home page has none; built pages do, and this file may land on one. */
    var stick = document.querySelector("[data-sticky-cta],.mob-cta,.sticky-cta");
    if (stick) root.style.bottom = (stick.offsetHeight + 24) + "px";

    ev("bubble_impression");
  }

  /* After the page is done, never before: this is a video in the corner, and
     it has no business in anybody's LCP. */
  function later() {
    if (window.requestIdleCallback) requestIdleCallback(mount, { timeout: 3000 });
    else setTimeout(mount, 1200);
  }
  if (document.readyState === "complete") later();
  else window.addEventListener("load", later);
})();
