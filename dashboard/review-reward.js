/* "How is it going?" -- the review ask, and the form it opens.
 *
 * The Dashboard decides who is asked and when (the line live three days,
 * three real calls, once, with one reminder after a week, never again after
 * a dismiss). This draws what it says to draw, sends back what was typed,
 * and gets out of the way.
 *
 * Loaded only when the REVIEW_REWARD build flag is on; the committed page
 * does not reference this file.
 *
 * It uses the page's own api(), which attaches the Supabase access token,
 * adds ?business= for a multi-business login and signs the visitor out on a
 * 401. Nothing here touches the token.
 *
 * Endpoint (TorontoLeads reviews.js, read on 20 December; the shapes are in
 * docs/review-reward-contract.md):
 *   GET  /api/dashboard/v2/review   -> { show, reward_minutes, disclosure,
 *                                        consent: { version, text },
 *                                        prefill, limits, copy }
 * With the Dashboard's REVIEW_REASK on, the GET also carries { ask, last_ask,
 * reward }: ask is 1, 2 or 3, and reward is { type: "minutes", minutes } or
 * { type: "free_month" } on the third and last ask, where reward_minutes is
 * 0 and the POST answers { reward: "free_month", minutes_credited: 0,
 * message }. All of it is absent while the flag is off, and absent reads
 * here exactly as the single-ask behaviour that came before it.
 *   POST /api/dashboard/v2/review      { rating, testimonial, display_name,
 *                                        business_name, city?, photo?,
 *                                        consent: true, consent_version }
 *   POST /api/dashboard/v2/review/dismiss
 * While the Dashboard's own FEATURE_REVIEW_REWARD is off the GET is a 404,
 * which means "nobody to ask", not "something is broken": on 404 this draws
 * nothing and says nothing.
 *
 * Two things here are deliberate and should survive any redesign.
 *
 * The minutes are never conditioned on what the review says. There is one
 * button, the same for one star and for five, and no wording anywhere that
 * asks for a good review or hints that a bad one is worth less. An incentive
 * that bends what somebody writes buys a testimonial nobody can publish.
 *
 * The consent sentence is the API's, rendered as it arrives, and its version
 * goes back with the submission. A page that wrote its own would record
 * agreement to words nobody saw. When the sentence changes under an open
 * form the server refuses that submit with a 400 and the new wording; this
 * puts the new words on screen, unticks the box and asks again, rather than
 * recording a tick against a sentence that is no longer the one shown.
 *
 * The photo is optional in both directions: the customer need not add one,
 * and the server takes the review without it. Its type and size come from
 * the GET's `limits`, so the rules are checked once on each side and this
 * file does not carry a copy of them.
 */
(function () {
  "use strict";

  var PATH = "/api/dashboard/v2/review";

  /* Kept on this browser, per line.
   *
   * The draft, because the form can sit open long enough for a session to
   * lapse, and the page's api() answers that by sending the visitor to the
   * login screen -- taking a paragraph somebody has just written with it.
   * Nothing here can keep a session alive that Supabase has let go, so the
   * next best thing is that the words survive it: they are written down as
   * they are typed, and put back when the form opens.
   *
   * The done flag, because once a line has reviewed or said no, asking again
   * is a bug whatever the server answers. The server is still the first
   * gate -- this is the second.
   *
   * That flag used to be a flat "this line is finished", which was right
   * while there was one ask and wrong the moment there were three: a dismiss
   * on this browser hid every later ask the server made, for good. A submit
   * still ends it for good, because the server ends it too. A dismiss now
   * records WHICH ask was waved away, and the banner comes back when the
   * server has moved on to a later one. */
  var DRAFT_KEY = "vc-review-draft";
  var DONE_KEY = "vc-review-done";

  function lineId() {
    try { return String(window.business || localStorage.getItem("vc_business") || "default"); }
    catch (e) { return "default"; }
  }
  function readStore(key) {
    try { return JSON.parse(localStorage.getItem(key) || "{}") || {}; }
    catch (e) { return {}; }
  }
  function writeStore(key, obj) {
    try { localStorage.setItem(key, JSON.stringify(obj)); } catch (e) {}
  }
  /* Browsers in the wild hold the old shape -- the bare strings "submitted"
     and "dismissed" -- so it is read as well as the new one. An old
     "dismissed" was necessarily a dismiss of ask 1, since nothing else
     existed when it was written, and it is read as exactly that: the next
     ask gets through rather than being swallowed by a flag from December. */
  function doneState() {
    var v = readStore(DONE_KEY)[lineId()];
    if (!v) return null;
    if (typeof v === "string")
      return v === "submitted" ? { submitted: true } : { dismissed_ask: 1 };
    return v;
  }
  /* `ask` is the server's ask number, absent when REVIEW_REASK is off. With
     it absent this behaves as it always did: anything recorded here hides
     the banner. */
  function isDone(ask) {
    var d = doneState();
    if (!d) return false;
    if (d.submitted) return true;
    if (ask == null || d.dismissed_ask == null) return true;
    return !(Number(ask) > Number(d.dismissed_ask));
  }
  function markDone(how, ask) {
    var all = readStore(DONE_KEY);
    all[lineId()] = how === "submitted"
      ? { submitted: true }
      : { dismissed_ask: ask == null ? 1 : Number(ask) };
    writeStore(DONE_KEY, all);
    forgetDraft();
  }
  function saveDraft(d) {
    var all = readStore(DRAFT_KEY);
    all[lineId()] = d;
    writeStore(DRAFT_KEY, all);
  }
  function readDraft() { return readStore(DRAFT_KEY)[lineId()] || null; }
  function forgetDraft() {
    var all = readStore(DRAFT_KEY);
    delete all[lineId()];
    writeStore(DRAFT_KEY, all);
  }
  /* Only a fallback: the server sends its own in `limits`. */
  var MAX_QUOTE = 1000;

  /* Fallbacks only. Every one of these is overridden by the API's `copy`,
     because what we ask and what we promise is the Dashboard's to word. */
  var COPY = {
    title: "How is your line going?",
    body: "Tell us in a line or two. We add {minutes} bonus minutes to your " +
      "account for leaving a review, whatever it says.",
    open: "Leave a review",
    later: "Not now",
    submit: "Send review",
    draft_back: "We kept what you had typed.",
    signed_out: "Your sign-in expired while this was open. Sign in again \u2014 what you typed is kept.",
    quote_label: "Your review",
    photo_label: "Photo or logo (optional)",
    quote_help: "What it does for you, in your own words. Say what is not " +
      "working too, if that is the honest answer.",
    name_label: "Your name, as you want it shown",
    business_label: "Business name (optional)",
    city_label: "City (optional)",
    rating_label: "Your rating",
    thanks: "Thank you. {minutes} bonus minutes are on your account.",
    consent_changed: "We have changed what you are agreeing to since you " +
      "opened this. Please read it and tick the box again. Nothing else you " +
      "typed is lost.",
    /* Used only when the reward is a free month, which is the third and last
       ask. The month lands once the review is approved, not on send, so this
       does not say it is already there. */
    body_free_month: "Tell us in a line or two. We give you a free month, " +
      "plus applicable tax, once we approve it.",
    thanks_free_month: "Thank you. We will add a free month, plus applicable " +
      "tax, once we approve your review.",
  };

  var el, state = null;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;",
               "'": "&#39;" }[c];
    });
  }

  /* The reward the server is offering for this ask: 50 minutes on asks 1 and
     2, a free month on ask 3. Absent means minutes, which is every line
     until REVIEW_REASK is turned on. */
  function freeMonth() {
    return !!(state && state.reward && state.reward.type === "free_month");
  }

  function words(key, minutes) {
    var c = (state && state.copy) || {};
    /* The server's own copy always wins: what we ask for and what we promise
       in return is the Dashboard's to word, and on a free-month ask it has
       already said so. These fallbacks only matter when it sends none, and
       then the minutes wording would be a promise we do not keep. */
    if (freeMonth() && c[key] == null && COPY[key + "_free_month"] != null)
      key = key + "_free_month";
    var s = c[key] != null ? c[key] : COPY[key];
    return String(s).replace("{minutes}", minutes == null ? "" : minutes);
  }

  async function send(path, body) {
    try {
      var r = await window.api(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body || {}),
      });
      var d = await r.json().catch(function () { return {}; });
      return { ok: r.ok, status: r.status, data: d || {} };
    } catch (e) {
      return { ok: false, status: 0, data: {} };
    }
  }

  /* ------------------------------------------------------------ the ask -- */

  function banner() {
    var mins = state.reward_minutes;
    el.innerHTML =
      '<div class="card rvw" id="rvwCard">' +
      '<button type="button" class="rvw-x" id="rvwNo" aria-label="Not now">\u00d7</button>' +
      "<h3>" + esc(words("title")) + "</h3>" +
      '<p class="rvw-sub">' + esc(words("body", mins)) + "</p>" +
      '<div class="rvw-acts">' +
      '<button type="button" class="btn" id="rvwOpen">' + esc(words("open")) + "</button>" +
      '<button type="button" class="btn-ghost" id="rvwLater">' + esc(words("later")) + "</button>" +
      "</div></div>";
    document.getElementById("rvwOpen").onclick = form;
    document.getElementById("rvwNo").onclick = dismiss;
    document.getElementById("rvwLater").onclick = dismiss;
  }

  /* ----------------------------------------------------------- the form -- */

  function stars(current) {
    var out = "";
    for (var n = 1; n <= 5; n++) {
      out += '<label class="rvw-star' + (n <= current ? " on" : "") + '">' +
        '<input type="radio" name="rvw-rating" value="' + n + '"' +
        (n === current ? " checked" : "") +
        ' aria-label="' + n + (n === 1 ? " star" : " stars") + '">' +
        "\u2605</label>";
    }
    return out;
  }

  function form() {
    var p = state.prefill || {};
    var mins = state.reward_minutes;
    var consent = state.consent || {};
    var lim = state.limits || {};
    if (!lim.testimonial) lim.testimonial = MAX_QUOTE;
    var types = lim.photo_types || [];
    el.innerHTML =
      '<div class="card rvw" id="rvwCard">' +
      "<h3>" + esc(words("title")) + "</h3>" +
      '<p class="rvw-sub">' + esc(words("body", mins)) + "</p>" +
      '<form class="rvw-form" id="rvwForm" novalidate>' +

      '<div class="rvw-f"><span id="rvwRateL">' + esc(words("rating_label")) + "</span>" +
      '<div class="rvw-stars" id="rvwStars" role="radiogroup" aria-labelledby="rvwRateL">' +
      stars(0) + '<span class="rvw-rate" id="rvwRateT"></span></div></div>' +

      '<label class="rvw-f"><span>' + esc(words("quote_label")) + "</span>" +
      '<textarea id="rvwQuote" maxlength="' + lim.testimonial + '" required></textarea>' +
      '<span class="rvw-note">' + esc(words("quote_help")) + "</span></label>" +

      '<div class="rvw-two">' +
      '<label class="rvw-f"><span>' + esc(words("name_label")) + "</span>" +
      '<input type="text" id="rvwName" value="' + esc(p.display_name || "") + '" required></label>' +
      '<label class="rvw-f"><span>' + esc(words("business_label")) + "</span>" +
      /* Optional since 24 Dec 2026: plenty of reviewers are a person
         rather than a business, and the published card already leaves the
         line out when it is blank. */
      '<input type="text" id="rvwBiz" value="' + esc(p.business_name || "") + '"></label>' +
      "</div>" +

      '<label class="rvw-f"><span>' + esc(words("city_label")) + "</span>" +
      '<input type="text" id="rvwCity" value="' + esc(p.city || "") + '"></label>' +

      /* Optional on both sides: the server takes the review without one.
         The types and the size are the server's, out of `limits`. */
      (types.length
        ? '<label class="rvw-f"><span>' + esc(words("photo_label")) + "</span>" +
          '<input type="file" id="rvwPhoto" accept="' + esc(types.join(",")) + '">' +
          '<span class="rvw-note" id="rvwPhotoNote"></span></label>'
        : "") +

      (consent.text
        ? '<label class="rvw-consent"><input type="checkbox" id="rvwConsent">' +
          "<span>" + esc(consent.text) + "</span></label>"
        : "") +
      /* This used to show the reviewer what a published card would carry,
         before they agreed to it. The cards stopped carrying it on 24 Dec
         2026, so the line was promising a sentence that no longer appears
         anywhere. `state.disclosure` is still read from the API and still
         ignored here. */

      '<div class="rvw-acts">' +
      '<button type="submit" class="btn" id="rvwGo">' + esc(words("submit")) + "</button>" +
      '<button type="button" class="btn-ghost" id="rvwLater">' + esc(words("later")) + "</button>" +
      "</div>" +
      '<div class="rvw-msg" id="rvwMsg" role="status"></div>' +
      "</form></div>";

    var box = document.getElementById("rvwStars");
    box.addEventListener("change", function () {
      var v = Number((box.querySelector("input:checked") || {}).value || 0);
      [].forEach.call(box.querySelectorAll(".rvw-star"), function (s, i) {
        s.classList.toggle("on", i < v);
      });
      document.getElementById("rvwRateT").textContent = v ? v + " out of 5" : "";
    });
    var ph = document.getElementById("rvwPhoto");
    if (ph) ph.addEventListener("change", function () {
      var f = ph.files && ph.files[0];
      document.getElementById("rvwPhotoNote").textContent = f
        ? f.name + " \u00b7 " + Math.max(1, Math.round(f.size / 1024)) + " kB"
        : "";
    });
    document.getElementById("rvwLater").onclick = dismiss;
    document.getElementById("rvwForm").addEventListener("submit", submit);

    /* Put back whatever was typed last time, then keep writing it down. The
       cost of this is one small write per keystroke batch; the cost of not
       having it is somebody's paragraph. */
    var fields = ["rvwQuote", "rvwName", "rvwBiz", "rvwCity"];
    var d = readDraft();
    if (d) {
      fields.forEach(function (id) {
        var n = document.getElementById(id);
        if (n && d[id] != null && d[id] !== "") n.value = d[id];
      });
      if (d.rating) {
        var r = box.querySelector('input[value="' + d.rating + '"]');
        if (r) { r.checked = true; box.dispatchEvent(new Event("change")); }
      }
      if (d.rvwQuote || d.rating) say(words("draft_back"), "");
    }
    var keep = function () {
      var out = { rating: Number((box.querySelector("input:checked") || {}).value || 0) };
      fields.forEach(function (id) {
        var n = document.getElementById(id);
        if (n) out[id] = n.value;
      });
      saveDraft(out);
    };
    fields.forEach(function (id) {
      var n = document.getElementById(id);
      if (n) n.addEventListener("input", keep);
    });
    box.addEventListener("change", keep);
  }

  function say(text, cls) {
    var m = document.getElementById("rvwMsg");
    if (!m) return;
    m.textContent = text;
    m.className = "rvw-msg" + (cls ? " " + cls : "");
  }

  async function submit(e) {
    e.preventDefault();
    var box = document.getElementById("rvwStars");
    var rating = Number((box.querySelector("input:checked") || {}).value || 0);
    var quote = document.getElementById("rvwQuote").value.trim();
    var name = document.getElementById("rvwName").value.trim();
    var biz = document.getElementById("rvwBiz").value.trim();
    var city = document.getElementById("rvwCity").value.trim();
    var consent = document.getElementById("rvwConsent");
    var file = document.getElementById("rvwPhoto");

    /* Said here rather than by the browser's own bubble, which a dashboard
       scrolled past the field never shows. */
    if (!rating) return say("Pick a rating first.", "bad");
    if (!quote) return say("Write a line or two, then send it.", "bad");
    if (!name) return say("We need a name to put on it.", "bad");
    if (consent && !consent.checked)
      return say("Tick the box if we may publish it.", "bad");

    var go = document.getElementById("rvwGo");
    go.disabled = true;
    say("Sending\u2026");
    var body = { rating: rating, testimonial: quote, display_name: name,
                 business_name: biz };
    if (city) body.city = city;
    /* The tick and the version of the words that were ticked. The server
       refuses a version it did not send, which is the point: it records
       agreement to the sentence this page actually showed. */
    if (consent && consent.checked) {
      body.consent = true;
      if (state.consent) body.consent_version = state.consent.version;
    }

    if (file && file.files && file.files[0]) {
      var photo = await readPhoto(file.files[0]);
      if (photo.error) { go.disabled = false; return say(photo.error, "bad"); }
      body.photo = photo.value;
    }

    var res = await send(PATH, body);
    if (!res.ok) {
      go.disabled = false;
      /* status 0 is send() catching the page's api() throwing "Signed out":
         the visitor is about to land on the login screen, and the useful
         thing to say is that their words are not lost. */
      if (res.status === 0 || res.status === 401) return say(words("signed_out"), "bad");
      /* The consent wording moved while this form was open. The server sends
         the new sentence with the refusal; it goes on screen and the tick
         comes off, because the tick we would otherwise send back is against
         words this person never read. Everything else they typed stays where
         it is. */
      if (res.status === 400 && res.data && res.data.consent &&
          res.data.consent.text) {
        state.consent = res.data.consent;
        var lab = el.querySelector(".rvw-consent span");
        if (lab) {
          lab.textContent = res.data.consent.text;
          if (consent) consent.checked = false;
        } else {
          /* No box on screen to update: the form was drawn before there was
             any consent sentence to show. Redrawing puts one there, and the
             draft is written as it is typed, so the words come back with it. */
          form();
        }
        return say(words("consent_changed"), "bad");
      }
      return say(res.data.error ||
        "We could not save that just now. Try again in a moment.", "bad");
    }
    var mins = res.data.minutes_credited != null
      ? res.data.minutes_credited : state.reward_minutes;
    /* No minutes were credited, so nothing here may say any were. On the
       last ask the reward is a month and the server sends the sentence for
       it; if it sends none, the fallback is the month, never "0 bonus
       minutes are on your account". */
    var thanks = res.data.message;
    if (!thanks) {
      thanks = (res.data.reward === "free_month" || freeMonth() || !mins)
        ? words("thanks_free_month")
        : words("thanks", mins);
    }
    el.innerHTML = '<div class="card rvw"><h3>' +
      esc(res.data.title || "Thank you") + "</h3>" +
      '<p class="rvw-sub">' + esc(thanks) + "</p></div>";
    markDone("submitted");
    /* The minutes have landed, so the meter on the page is now behind. */
    if (typeof window.loadV2Bill === "function") window.loadV2Bill();
    if (typeof window.load === "function" && res.data.reload) window.load();
  }

  /* The photo, as the server wants it: { type, data } with data base64 and
     no data: prefix. Checked against the server's own limits before it is
     read, so somebody is told about a 4 MB photo here rather than after the
     upload. */
  /* A photo off a phone is three or four megabytes and the server takes one,
     so this used to tell people their own photo was too big -- which, for a
     headshot that will be shown at a couple of hundred pixels, is a limit
     about our plumbing rather than about their picture. It is shrunk here
     instead: a long edge of 1200 and JPEG quality 0.8, which is far more
     than a published review ever displays.

     The browser is asked first; if it cannot (an unusual format, a canvas
     that will not export) the original is sent and the size is checked as
     before, so this never turns a photo that used to work into an error. */
  var MAX_EDGE = 1200, JPEG_Q = 0.8;

  function shrink(f) {
    return new Promise(function (done) {
      if (!window.createImageBitmap || !window.HTMLCanvasElement) return done(null);
      createImageBitmap(f).then(function (bmp) {
        var scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
        var w = Math.max(1, Math.round(bmp.width * scale));
        var h = Math.max(1, Math.round(bmp.height * scale));
        var c = document.createElement("canvas");
        c.width = w; c.height = h;
        var ctx = c.getContext("2d");
        if (!ctx) return done(null);
        ctx.drawImage(bmp, 0, 0, w, h);
        bmp.close && bmp.close();
        c.toBlob(function (b) {
          /* Only worth it if it actually came down. */
          done(b && b.size < f.size ? b : null);
        }, "image/jpeg", JPEG_Q);
      }).catch(function () { done(null); });
    });
  }

  function readPhoto(f) {
    var lim = state.limits || {};
    var types = lim.photo_types || [];
    var maxMb = lim.photo_mb;
    if (types.length && types.indexOf(f.type) === -1)
      return Promise.resolve({ error: "That file type is not one we can use." });

    return shrink(f).then(function (small) {
      /* JPEG is what the canvas gives back; if the server would not take one,
         keep the original and let the size rule decide. */
      var use = small && (!types.length || types.indexOf("image/jpeg") !== -1) ? small : f;
      var type = use === f ? f.type : "image/jpeg";
      if (maxMb && use.size > maxMb * 1048576)
        return { error: "That photo is still over " + maxMb + " MB after resizing. " +
                        "Try a smaller one." };
      return new Promise(function (done) {
        var r = new FileReader();
        r.onerror = function () { done({ error: "That file could not be read." }); };
        r.onload = function () {
          var out = String(r.result || "");
          var comma = out.indexOf(",");
          done({ value: { type: type, data: comma === -1 ? out : out.slice(comma + 1) } });
        };
        r.readAsDataURL(use);
      });
    });
  }

  async function dismiss() {
    el.innerHTML = "";
    markDone("dismissed", state && state.ask);
    await send(PATH + "/dismiss", {});
  }

  /* ------------------------------------------------------------- start -- */

  async function loadReviewAsk() {
    el = document.getElementById("rvwMount");
    if (!el || typeof window.api !== "function") return;
    var r, d;
    try { r = await window.api(PATH); } catch (e) { return; }
    /* 404: the Dashboard's flag is off, or this customer is not being asked.
       Both mean nothing to draw, and neither is worth a word on the page. */
    if (!r || !r.ok) return;
    try { d = await r.json(); } catch (e) { return; }
    /* `show` is the whole answer. The server already knows whether this
       customer has reviewed, dismissed, or is not eligible yet, and says
       show: false to all three; it is not the page's business which. */
    if (!d || d.show !== true) return;
    /* Answered on this browser already. Said so plainly rather than quietly:
       a banner that comes back after somebody has reviewed reads as the
       review having been lost. */
    if (isDone(d.ask)) return;
    state = d;
    banner();
  }

  window.loadReviewAsk = loadReviewAsk;
  window.vcReviewAsk = { banner: banner, form: form, dismiss: dismiss,
                         words: words, set: function (s) { state = s; },
                         mount: function (m) { el = m; } };
})();
