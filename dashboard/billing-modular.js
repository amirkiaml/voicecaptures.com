/* The Billing card for a customer on modules.
 *
 * A modular customer does not have a plan: they have a base line, the modules
 * they switched on, and extra email recipients, each with its own price in
 * their own currency. The Personal / Lite / Pro grid means nothing to them,
 * and the Dashboard already makes sure they never see it -- /plans answers
 * 404, so the page draws no grid. What this adds is what belongs there
 * instead: what they are paying for, what it adds up to, minutes to buy, and
 * a way into the Stripe portal.
 *
 * Loaded only when the MODULES_BILLING_VIEW build flag is on; the committed
 * page does not reference this file.
 *
 * It renders from GET /api/dashboard/v2/billing:
 *   modular     { currency, symbol, country, interval, plus_tax, lines[],
 *                 total_month, minutes_month, trial, manage }
 *   minutePacks { packs[{minutes,currency,amount,label,price}], note,
 *                 trialNote, plusTax }         (Dashboard #273)
 * Both are absent for everyone else, and then this adds nothing at all.
 *
 * "Add to your line" (ops/website-brief-addons-2026-12-18.md) is drawn by
 * vcAddOns in dashboard/modular-dash.js, from GET /api/dashboard/v2/modules.
 * That list arrives after this card is built, so the section goes in as an
 * empty mount and fills itself; a customer whose answer never comes, or who
 * is not the owner, simply never sees it.
 *
 * Money comes from the API as a number plus the customer's own symbol. It is
 * never converted here: the catalog's CAD price is a price, not a sum worked
 * out from the USD one, and a dashboard inventing an exchange rate is how a
 * customer ends up reading a number that is not on their invoice.
 */
(function () {
  "use strict";

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;",
               "'": "&#39;" }[c];
    });
  }

  /* `symbol` is what the customer's invoice says: CA$ or US$. A missing one
     means the API changed shape, and a bare number next to a missing symbol
     is worse than no section -- the caller checks this before rendering. */
  function money(m, amount) {
    if (amount == null || isNaN(Number(amount))) return "";
    var n = Number(amount);
    return esc(m.symbol || "") + (Math.round(n) === n ? n : n.toFixed(2));
  }

  function lineRow(m, l) {
    var right = money(m, l.amount);
    var extra = [];
    if (l.kind === "module" && l.bonus_minutes)
      extra.push("+" + l.bonus_minutes + " minutes");
    if (l.kind === "base" && l.minutes)
      extra.push(l.minutes + " minutes");
    if (l.kind === "extra_emails" && l.quantity && l.unit_amount != null)
      extra.push(l.quantity + " \u00d7 " + money(m, l.unit_amount));
    return '<div class="v2-row"><span>' + esc(l.label || l.key || "") +
      (extra.length
        ? ' <span class="muted" style="font-size:13px">' +
          esc(extra.join(" \u00b7 ")) + "</span>"
        : "") +
      "</span><b>" + right + "</b></div>";
  }

  function linesSection(m) {
    var lines = (m.lines || []).filter(function (l) { return l && l.label; });
    if (!lines.length) return "";
    var per = m.interval === "year" ? "year" : "month";
    var tax = m.plus_tax ? ", plus applicable tax" : "";
    return '<div class="v2-sec" id="v2Modular"><p class="v2-h">What you pay for</p>' +
      lines.map(function (l) { return lineRow(m, l); }).join("") +
      '<div class="v2-row v2-total"><span><b>Total</b></span><b>' +
      money(m, m.total_month) + " / " + per + esc(tax) + "</b></div>" +
      (m.minutes_month
        ? '<div class="v2-row muted" style="font-size:13px">' +
          esc(m.minutes_month) + " minutes a month, including the minutes your " +
          "modules add.</div>"
        : "") +
      (m.trial && m.trial.note
        ? '<div class="v2-row muted" style="font-size:13px">' +
          esc(m.trial.note) +
          (m.trial.days_left != null
            ? " " + esc(m.trial.days_left) + " day" +
              (Number(m.trial.days_left) === 1 ? "" : "s") + " left."
            : "") + "</div>"
        : "") + "</div>";
  }

  /* Dashboard #273. Three packs at the catalog's prices in the customer's
     currency; each POSTs { minutes } and the answer carries a Stripe
     Checkout url. The note says unused minutes do not carry over, which is
     the pricing page's own sentence -- it comes from the API rather than
     being retyped here, so the two cannot drift apart. */
  function packsSection(p) {
    var packs = (p.packs || []).filter(function (x) {
      return x && x.minutes && x.price;
    });
    if (!packs.length) return "";
    return '<div class="v2-sec" id="v2Packs"><p class="v2-h">Buy minutes</p>' +
      '<div class="v2-row v2-packs">' + packs.map(function (x) {
        return '<button type="button" class="btn-ghost" data-pack="' +
          esc(x.minutes) + '">' + esc(x.label || (x.minutes + " minutes")) +
          " \u00b7 " + esc(x.price) + (p.plusTax ? " + tax" : "") + "</button>";
      }).join("") + "</div>" +
      (p.note ? '<div class="v2-row muted" style="font-size:13px">' +
        esc(p.note) + "</div>" : "") +
      (p.trialNote ? '<div class="v2-row muted" style="font-size:13px">' +
        esc(p.trialNote) + "</div>" : "") +
      '<div class="v2-msg" id="v2PackMsg"></div></div>';
  }

  function manageSection(m) {
    var g = m.manage;
    if (!g || !g.portal) return "";
    /* g.modules_page says the customer has modules to look at. The link is
       drawn only when this page actually carries the Modules card --
       DASHBOARD_MODULES on, on both sides -- rather than on the payload's
       say-so, because a link to a card that is not there is worse than no
       link. */
    var modules = g.modules_page && document.getElementById("modMount")
      ? '<div class="v2-row"><a class="anc-link" href="#modCard">' +
        "See and change your modules</a></div>"
      : "";
    return '<div class="v2-sec" id="v2Manage"><p class="v2-h">Your plan</p>' +
      '<div class="v2-row"><button type="button" class="btn" id="v2Portal">' +
      esc(g.label || "Manage my plan") + "</button></div>" +
      modules +
      '<div class="v2-row muted" style="font-size:13px">Your card, your ' +
      "invoices and cancelling are all in the billing portal.</div>" +
      '<div class="v2-msg" id="v2ManageMsg"></div></div>';
  }

  async function go(path, body, say) {
    /* Both buttons do the same thing: ask for a Stripe url and follow it.
       The button stays disabled on the way out, because a second press is a
       second Checkout session. */
    var d = {}, r;
    try {
      r = await window.api(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body || {}),
      });
      d = await r.json().catch(function () { return {}; });
    } catch (e) { r = null; }
    if (r && r.ok && d && d.url) { location.href = d.url; return true; }
    say((d && d.error) || "Couldn't open Stripe just now. Try again in a moment.");
    return false;
  }

  var portalPath = null;
  /* The payload the card was last drawn from: the Add flow needs the trial
     state and the per-recipient price, and the page's own `b` is not on
     window. */
  var lastPayload = null;

  function wire(root) {
    if (root.dataset.vcModWired) return;
    root.dataset.vcModWired = "1";
    root.addEventListener("click", async function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var pack = t.closest("[data-pack]");
      if (pack) {
        var msg = root.querySelector("#v2PackMsg");
        var say = function (s) { if (msg) msg.textContent = s || ""; };
        pack.disabled = true; say("Opening Stripe\u2026");
        if (!await go("/api/dashboard/v2/package/checkout",
                      { minutes: Number(pack.getAttribute("data-pack")) }, say))
          pack.disabled = false;
        return;
      }
      var portal = t.closest("#v2Portal");
      if (portal) {
        var pm = root.querySelector("#v2ManageMsg");
        var psay = function (s) { if (pm) pm.textContent = s || ""; };
        portal.disabled = true; psay("Opening Stripe\u2026");
        /* The path the payload gave, remembered when the section was
           built: the page's own v2b is not on window. */
        var path = portalPath || "/api/dashboard/billing-portal";
        if (!await go(path, {}, psay)) portal.disabled = false;
      }
    });
  }

  /* The Add list, once /v2/modules has answered. Called every time the card
     renders; the mount is replaced whole, so there is nothing to clear. */
  async function fillAdd(b) {
    if (!window.vcAddOns) return;
    var d = await window.vcAddOns.load();
    var mount = document.getElementById("v2AddMount");
    if (!mount) return;
    mount.innerHTML = d ? window.vcAddOns.section(d, b) : "";
  }

  /* After something has been added: the price lines, the plan box and the
     Modules page are all now out of date, and each one reloads itself from
     the server rather than being patched here from what we hoped happened. */
  function refresh() {
    if (window.vcAddOns) window.vcAddOns.load(true);
    if (typeof window.loadV2Bill === "function") window.loadV2Bill();
    if (typeof window.loadV2 === "function") window.loadV2();
    var mount = document.getElementById("modMount");
    if (mount && typeof window.loadModules === "function") {
      delete mount.dataset.done;
      window.loadModules();
    }
  }

  /* Called by the Billing card once it has the payload. Returns the sections
     to add; an empty list for everyone who is not on modules, which is what
     keeps this file inert for every other customer. */
  window.vcModularBill = function vcModularBill(b) {
    var out = [];
    if (!b || typeof b !== "object") return out;
    lastPayload = b;
    /* Add buttons are drawn in three places -- here, the Modules page and
       the call detail -- and one listener in modular-dash.js handles them
       all. What it cannot know is this customer's trial state and what
       their extra recipients cost, so the card hands those over, with the
       reload to run once something has been added. */
    if (window.vcAddOns && window.vcAddOns.useContext) {
      window.vcAddOns.useContext(function () {
        var m = (lastPayload && lastPayload.modular) || {};
        var line = (m.lines || []).filter(function (l) {
          return l && l.kind === "extra_emails";
        })[0];
        return {
          trial: !!m.trial,
          unit: line && line.unit_amount != null
            ? (m.symbol || "") + line.unit_amount : "",
          done: refresh,
        };
      });
    }
    var m = b.modular;
    /* Order: what they pay for, then minutes to buy, then the portal. The
       portal is a way out of the card, so it goes last. */
    if (m && typeof m === "object" && m.symbol) {
      var s = linesSection(m);
      if (s) out.push(s);
    }
    if (b.minutePacks && typeof b.minutePacks === "object") {
      var p = packsSection(b.minutePacks);
      if (p) out.push(p);
    }
    /* Between what they pay for and the way out of the card: things to add
       sit next to the lines they would join, not after the portal button. */
    if (m && typeof m === "object" && m.symbol && b.canManage !== false) {
      out.push('<div id="v2AddMount"></div>');
      fillAdd(b);
    }
    if (m && typeof m === "object" && m.symbol) {
      var g = manageSection(m);
      if (g) { portalPath = m.manage.portal; out.push(g); }
    }
    if (out.length) {
      var root = document.getElementById("v2BillBody");
      if (root) wire(root);
    }
    return out;
  };

  /* Back from Stripe with minutes bought: /dashboard/?minutes=added. Said
     once, then taken out of the URL so a refresh does not repeat it. */
  window.vcModularBought = function () {
    var q = new URLSearchParams(location.search);
    if (q.get("minutes") !== "added") return "";
    try {
      var u = new URL(location.href);
      u.searchParams.delete("minutes");
      history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    } catch (e) {}
    return '<div class="v2-banner" id="v2Bought"><b>Your minutes are added.</b>' +
      " They are on your line now.</div>";
  };
})();
