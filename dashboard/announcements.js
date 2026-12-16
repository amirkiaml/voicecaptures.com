/* Announcements on the legacy dashboard.
 *
 * Legacy and hand-built lines do not go through self-serve, so their owners
 * see none of the product news that reaches the new dashboard. This reads
 * the announcements the Dashboard sends to the "Legacy and hand-built lines"
 * audience and shows them here: a dismissible banner, and a list of the rest.
 *
 * Loaded only when the ANNOUNCEMENTS build flag is on; the committed page
 * does not reference this file.
 *
 * It uses the page's own api(), which attaches the Supabase access token,
 * adds ?business= for a multi-business login and signs the visitor out on a
 * 401. Nothing here touches the token.
 *
 * Endpoint (Dashboard, Dec 16):
 *   GET  /api/dashboard/v2/announcements        -> { banner, items, unread }
 *   POST /api/dashboard/v2/announcements/:id/read
 *   POST /api/dashboard/v2/announcements/:id/dismiss
 * While the Dashboard's own FEATURE_ANNOUNCEMENTS is off the GET is a 404,
 * which means "nothing to show", not "something is broken": on 404 this
 * renders nothing and says nothing.
 *
 * One GET per page load. No polling: an announcement that arrives while
 * somebody is reading yesterday's calls can wait for their next visit.
 */
(function () {
  "use strict";

  var PATH = "/api/dashboard/v2/announcements";
  // The Dashboard caps these; a longer one means something upstream changed,
  // and a dashboard is not the place to find out by scrolling.
  var MAX_TITLE = 120, MAX_BODY = 2000;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;",
               "'": "&#39;" }[c];
    });
  }
  var clip = function (s, n) {
    s = String(s == null ? "" : s).trim();
    return s.length > n ? s.slice(0, n - 1) + "\u2026" : s;
  };

  /* Only an https link, and only as a link. A body is plain text by
     contract, but a url is still a url: `javascript:` in an href is a
     script running with the reader's session, and a protocol-relative or
     http one is a downgrade. Anything else is dropped, not rendered as
     text that invites a copy-paste. */
  function linkHtml(link) {
    if (!link || typeof link.url !== "string") return "";
    var url;
    try { url = new URL(link.url); } catch (e) { return ""; }
    if (url.protocol !== "https:") return "";
    var label = clip(link.label || url.hostname, 80);
    return '<a class="anc-link" href="' + esc(url.href) + '" target="_blank"' +
           ' rel="noopener noreferrer">' + esc(label) + "</a>";
  }

  function when(iso) {
    var d = new Date(iso);
    if (!iso || isNaN(d)) return "";
    return d.toLocaleDateString(undefined,
      { year: "numeric", month: "short", day: "numeric" });
  }

  var live = function (a) {
    if (!a || !a.id) return false;
    if (!a.expires_at) return true;
    var d = new Date(a.expires_at);
    return isNaN(d) || d.getTime() > Date.now();
  };

  /* The contract says { banner, items, unread } without saying whether
     `banner` is the announcement itself or the id of one in `items`. Both
     are read, so whichever it turns out to be, the banner appears.
     TODO(owner): pin this down with the Dashboard thread and drop the other
     branch. */
  function pickBanner(data) {
    var b = data.banner;
    if (!b) return null;
    if (typeof b === "string")
      return (data.items || []).filter(function (a) { return a.id === b; })[0] || null;
    return typeof b === "object" ? b : null;
  }

  function bodyHtml(body) {
    // Plain text with its line breaks kept. Escaped first, so a body that
    // contains markup is shown as the text it is.
    return esc(clip(body, MAX_BODY));
  }

  function card(a, isBanner) {
    var head = '<div class="anc-top"><h3>' + esc(clip(a.title, MAX_TITLE)) + "</h3>" +
      (a.read || isBanner ? "" : '<span class="anc-new">New</span>') +
      (when(a.published_at) ? '<span class="anc-when">' + esc(when(a.published_at)) +
        "</span>" : "") + "</div>";
    var body = '<p class="anc-body">' + bodyHtml(a.body) + "</p>" + linkHtml(a.link);
    if (isBanner)
      return '<div class="card anc anc-banner" role="status" data-id="' + esc(a.id) + '">' +
        head + body +
        '<button class="anc-x" type="button" data-dismiss="' + esc(a.id) +
        '" aria-label="Dismiss this announcement">\u00d7</button></div>';
    return '<details class="anc-item" data-id="' + esc(a.id) + '"' +
      (a.read ? "" : " data-unread") + "><summary>" + head + "</summary>" +
      body + "</details>";
  }

  function render(mount, data) {
    var items = (data.items || []).filter(live);
    var banner = pickBanner(data);
    if (banner && (banner.dismissed || !live(banner))) banner = null;
    var rest = items.filter(function (a) {
      return !banner || a.id !== banner.id;
    });
    if (!banner && !rest.length) { mount.innerHTML = ""; return; }
    var unread = typeof data.unread === "number"
      ? data.unread
      : rest.filter(function (a) { return !a.read; }).length;
    mount.innerHTML =
      (banner ? card(banner, true) : "") +
      (rest.length
        ? '<div class="card anc anc-list"><h2>What\u2019s new' +
          (unread ? ' <span class="anc-count">' + unread + "</span>" : "") +
          "</h2>" + rest.map(function (a) { return card(a, false); }).join("") +
          "</div>"
        : "");
  }

  function post(id, what) {
    // Best effort. A read receipt that does not arrive is not worth a
    // message to somebody who came here to look at their calls.
    return window.api(PATH + "/" + encodeURIComponent(id) + "/" + what, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }).catch(function () {});
  }

  function wire(mount) {
    mount.addEventListener("click", function (e) {
      var btn = e.target.closest ? e.target.closest("[data-dismiss]") : null;
      if (!btn) return;
      var box = btn.closest(".anc-banner");
      if (box) box.remove();
      post(btn.getAttribute("data-dismiss"), "dismiss");
    });
    // `toggle` does not bubble, so it is caught on the way down.
    mount.addEventListener("toggle", function (e) {
      var d = e.target;
      if (!d.open || !d.hasAttribute("data-unread")) return;
      d.removeAttribute("data-unread");
      var n = mount.querySelector(".anc-count");
      if (n) {
        var left = Math.max(0, (parseInt(n.textContent, 10) || 1) - 1);
        if (left) n.textContent = String(left); else n.remove();
      }
      var tag = d.querySelector(".anc-new");
      if (tag) tag.remove();
      post(d.getAttribute("data-id"), "read");
    }, true);
  }

  window.loadAnnouncements = async function loadAnnouncements() {
    var mount = document.getElementById("ancMount");
    if (!mount || mount.dataset.done) return;
    mount.dataset.done = "1";
    wire(mount);
    var r;
    try {
      r = await window.api(PATH);
    } catch (e) {
      return;            // signed out: api() has already sent them to login
    }
    // 404 is the Dashboard's flag being off. Any other failure is theirs to
    // see in their logs, not the customer's to read on a dashboard.
    if (!r || !r.ok) return;
    var data;
    try { data = await r.json(); } catch (e) { return; }
    if (!data || typeof data !== "object") return;
    render(mount, data);
  };

  // For the test harness, and for anyone wanting to try a payload by hand.
  window.vcAnnouncements = { render: render, card: card, linkHtml: linkHtml,
                             pickBanner: pickBanner, live: live };
})();
