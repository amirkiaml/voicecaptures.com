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
 * Endpoint (docs/review-reward-contract.md -- confirm with the Dashboard
 * thread before the flag goes on):
 *   GET  /api/dashboard/v2/review          -> { shown, state, reward_minutes,
 *                                               consent: { version, text },
 *                                               prefill: {...}, copy: {...} }
 *   POST /api/dashboard/v2/review          { rating, quote, display_name,
 *                                            business_name, city, consent }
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
 * agreement to words nobody saw.
 *
 * TODO(owner): the brief also offers an optional photo or logo. It needs an
 * upload route and a size and type policy, and neither exists yet, so the
 * form does not ask for one.
 */
(function () {
  "use strict";

  var PATH = "/api/dashboard/v2/review";
  var MAX_QUOTE = 1000;

  /* Fallbacks only. Every one of these is overridden by the API's `copy`,
     because what we ask and what we promise is the Dashboard's to word. */
  var COPY = {
    title: "How is your line going?",
    sub: "Tell us in a line or two. We add {minutes} bonus minutes to your " +
      "account for leaving a review, whatever it says.",
    open: "Leave a review",
    later: "Not now",
    submit: "Send review",
    quote_label: "Your review",
    quote_help: "What it does for you, in your own words. Say what is not " +
      "working too, if that is the honest answer.",
    name_label: "Your name, as you want it shown",
    business_label: "Business name",
    city_label: "City (optional)",
    rating_label: "Your rating",
    thanks: "Thank you. {minutes} bonus minutes are on your account.",
  };

  var el, state = null;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;",
               "'": "&#39;" }[c];
    });
  }

  function words(key, minutes) {
    var c = (state && state.copy) || {};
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
      '<p class="rvw-sub">' + esc(words("sub", mins)) + "</p>" +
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
    el.innerHTML =
      '<div class="card rvw" id="rvwCard">' +
      "<h3>" + esc(words("title")) + "</h3>" +
      '<p class="rvw-sub">' + esc(words("sub", mins)) + "</p>" +
      '<form class="rvw-form" id="rvwForm" novalidate>' +

      '<div class="rvw-f"><span id="rvwRateL">' + esc(words("rating_label")) + "</span>" +
      '<div class="rvw-stars" id="rvwStars" role="radiogroup" aria-labelledby="rvwRateL">' +
      stars(0) + '<span class="rvw-rate" id="rvwRateT"></span></div></div>' +

      '<label class="rvw-f"><span>' + esc(words("quote_label")) + "</span>" +
      '<textarea id="rvwQuote" maxlength="' + MAX_QUOTE + '" required></textarea>' +
      '<span class="rvw-note">' + esc(words("quote_help")) + "</span></label>" +

      '<div class="rvw-two">' +
      '<label class="rvw-f"><span>' + esc(words("name_label")) + "</span>" +
      '<input type="text" id="rvwName" value="' + esc(p.display_name || "") + '" required></label>' +
      '<label class="rvw-f"><span>' + esc(words("business_label")) + "</span>" +
      '<input type="text" id="rvwBiz" value="' + esc(p.business_name || "") + '" required></label>' +
      "</div>" +

      '<label class="rvw-f"><span>' + esc(words("city_label")) + "</span>" +
      '<input type="text" id="rvwCity" value="' + esc(p.city || "") + '"></label>' +

      (consent.text
        ? '<label class="rvw-consent"><input type="checkbox" id="rvwConsent">' +
          "<span>" + esc(consent.text) + "</span></label>"
        : "") +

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
    document.getElementById("rvwLater").onclick = dismiss;
    document.getElementById("rvwForm").addEventListener("submit", submit);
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

    /* Said here rather than by the browser's own bubble, which a dashboard
       scrolled past the field never shows. */
    if (!rating) return say("Pick a rating first.", "bad");
    if (!quote) return say("Write a line or two, then send it.", "bad");
    if (!name || !biz) return say("We need a name and a business name to put on it.", "bad");
    if (consent && !consent.checked)
      return say("Tick the box if we may publish it.", "bad");

    var go = document.getElementById("rvwGo");
    go.disabled = true;
    say("Sending\u2026");
    var body = { rating: rating, quote: quote, display_name: name,
                 business_name: biz };
    if (city) body.city = city;
    if (consent && state.consent && state.consent.version)
      body.consent = { version: state.consent.version };

    var res = await send(PATH, body);
    if (!res.ok) {
      go.disabled = false;
      return say(res.data.error ||
        "We could not save that just now. Try again in a moment.", "bad");
    }
    var mins = res.data.minutes_added != null
      ? res.data.minutes_added : state.reward_minutes;
    el.innerHTML = '<div class="card rvw"><h3>' +
      esc(res.data.title || "Thank you") + "</h3>" +
      '<p class="rvw-sub">' +
      esc(res.data.message || words("thanks", mins)) + "</p></div>";
    /* The minutes have landed, so the meter on the page is now behind. */
    if (typeof window.loadV2Bill === "function") window.loadV2Bill();
    if (typeof window.load === "function" && res.data.reload) window.load();
  }

  async function dismiss() {
    el.innerHTML = "";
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
    if (!d || d.shown !== true) return;
    state = d;
    if (d.state === "submitted" || d.state === "dismissed") return;
    banner();
  }

  window.loadReviewAsk = loadReviewAsk;
  window.vcReviewAsk = { banner: banner, form: form, dismiss: dismiss,
                         words: words, set: function (s) { state = s; },
                         mount: function (m) { el = m; } };
})();
