/* The Modules page: what a customer has on their line, and asking to change it.
 *
 * Built against the Dashboard's modules-dashboard.js (their modules PR 4),
 * behind DASHBOARD_MODULES on both sides. With their flag off both routes
 * 404 and this renders nothing.
 *
 *   GET  /api/dashboard/v2/modules
 *     { shown, country, currency, base, modules[], packs[] }
 *     { shown: false } -- not a modular customer.  { v2: false } -- legacy.
 *   POST /api/dashboard/v2/modules/request  { add: [keys], remove: [keys] }
 *
 * Adding one module is done in place (TorontoLeads #295): each addable row
 * carries an Add button, handled by vcAddOns in dashboard/modular-dash.js,
 * which confirms the price, collects any consent the API asks for, and
 * reloads this card from the server afterwards. With MODULES_ADD_IN_PLACE
 * off that endpoint 404s and the flow falls back to the change request
 * below, so the button keeps working either way.
 *
 * The tick boxes stay for everything else -- removing a module, or several
 * changes at once. They file a change request that Amir applies by hand: the
 * answer says somebody will do it and email, and the card goes back to
 * showing what is actually on the line. A page that showed a module as on
 * the moment it was asked for would be lying for however long the request
 * sits in the queue.
 *
 * Nothing here decides what can be added either. `can_add`, `why_not`,
 * `exclusive_with` and `needs_consent` are the Dashboard's answers, which it
 * works out from the catalog; this draws them. The server validates the
 * request again anyway, which is the only check that counts.
 */
(function () {
  "use strict";

  var PATH = "/api/dashboard/v2/modules";

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;",
               "'": "&#39;" }[c];
    });
  }

  /* { currency, amount } as the customer's invoice says it. A module whose
     CAD amount is not set yet comes through as null: it is shown without a
     price rather than with a US price a Canadian would never be charged. */
  function money(p) {
    if (!p || p.amount == null || isNaN(Number(p.amount))) return "";
    var n = Number(p.amount);
    return (p.currency === "CAD" ? "CA$" : p.currency === "USD" ? "US$" : "")
      + (Math.round(n) === n ? n : n.toFixed(2));
  }

  var WHY = {
    coming_soon: "Coming soon",
    not_in_country: "Not available in your country yet",
    by_request: "Added from its own card, after a review",
    /* Only a fallback: a pending row carries the API's own status_label,
       which says how long we told them it would take. */
    pending: "Pending approval",
  };

  var isPending = function (m) {
    return !!m && (m.status === "pending" || m.why_not === "pending");
  };

  function moduleRow(m, chosen) {
    var price = money(m.price);
    var on = chosen.indexOf(m.key) !== -1;
    var can = (m.held || m.can_add) && !isPending(m);
    var why = !m.held && m.why_not ? (WHY[m.why_not] || m.why_not) : "";
    var notes = [];
    if (m.bonus_minutes) notes.push("+" + m.bonus_minutes + " minutes");
    if (m.exclusive_with && m.exclusive_with.length)
      notes.push("replaces " + m.exclusive_with.length +
                 (m.exclusive_with.length === 1 ? " other module" : " other modules"));
    if (m.needs_consent)
      notes.push("needs a word from you before we switch it on");
    return '<li class="mod-item' + (m.held ? " mod-on" : "") + '"' +
      (can ? "" : " aria-disabled=\"true\"") + ' data-key="' + esc(m.key) + '">' +
      '<label class="mod-l">' +
      '<input type="checkbox" data-mod="' + esc(m.key) + '"' +
      (on ? " checked" : "") + (can ? "" : " disabled") + ">" +
      '<span class="mod-t"><b>' + esc(m.label) + "</b>" +
      (m.held ? ' <span class="mod-tag">On your line</span>' : "") +
      (why ? ' <span class="mod-tag' + (isPending(m) ? " mod-wait" : " mod-no") +
        '">' + esc(isPending(m) ? (m.status_label || why) : why) + "</span>" : "") +
      (m.description ? '<span class="mod-d">' + esc(m.description) + "</span>" : "") +
      (notes.length ? '<span class="mod-n">' + esc(notes.join(" \u00b7 ")) + "</span>" : "") +
      "</span>" +
      '<span class="mod-p">' + (price ? "+" + price + "/mo" : "") + "</span>" +
      "</label>" +
      /* Added in place, one at a time, with its price and consent step.
         The tick box beside it is for the slower route: removals and
         several changes in one request. */
      (!m.held && !isPending(m) && window.vcAddOns && window.vcAddOns.addable(m)
        ? '<button type="button" class="btn-ghost mod-add" data-add="' +
          esc(m.key) + '">Add</button>'
        : "") +
      "</li>";
  }

  /* What the customer has asked for, against what they have. Nothing is
     "pending": this is the body of a request that has not been sent. */
  function diff(mods, chosen) {
    var held = mods.filter(function (m) { return m.held; })
                   .map(function (m) { return m.key; });
    return {
      add: chosen.filter(function (k) { return held.indexOf(k) === -1; }),
      remove: held.filter(function (k) { return chosen.indexOf(k) === -1; }),
    };
  }

  function names(mods, keys) {
    return keys.map(function (k) {
      var m = mods.filter(function (x) { return x.key === k; })[0];
      return m ? m.label : k;
    });
  }

  function render(mount, d, state) {
    var mods = d.modules || [];
    var chosen = state.chosen;
    var ch = diff(mods, chosen);
    var any = ch.add.length || ch.remove.length;
    var base = d.base || {};
    mount.innerHTML =
      '<p class="panel-title">Your modules</p>' +
      '<p class="mod-base">' + esc(base.label || "Your line") +
      (money(base.price) ? " \u00b7 " + money(base.price) + "/mo" : "") +
      (base.minutes ? " \u00b7 " + esc(base.minutes) + " minutes" : "") +
      "</p>" +
      '<ul class="mod-list">' +
      mods.map(function (m) { return moduleRow(m, chosen); }).join("") +
      "</ul>" +
      (any
        ? '<div class="mod-ask"><p class="mod-sum">' +
          (ch.add.length ? "Add: <b>" + esc(names(mods, ch.add).join(", ")) + "</b>. " : "") +
          (ch.remove.length ? "Remove: <b>" + esc(names(mods, ch.remove).join(", ")) + "</b>." : "") +
          "</p>" +
          '<p class="mod-note">We make the change by hand and email you when it is ' +
          "done. Nothing is charged or switched on until then.</p>" +
          '<div class="set-actions"><button type="button" class="btn-ghost" id="modReset">' +
          "Start over</button>" +
          '<button type="button" class="btn" id="modAsk">Ask for these changes</button>' +
          "</div></div>"
        : '<p class="mod-note">Tick a module to ask for it, or untick one to ask ' +
          "us to take it off. Nothing changes until we have made it.</p>") +
      '<div class="v2-msg" id="modMsg">' + esc(state.msg || "") + "</div>";
  }

  async function send(mount, d, state) {
    var ch = diff(d.modules || [], state.chosen);
    var btn = mount.querySelector("#modAsk");
    var msg = mount.querySelector("#modMsg");
    var say = function (s) { if (msg) msg.textContent = s || ""; };
    if (btn) btn.disabled = true;
    say("Sending\u2026");
    var r, body = {};
    try {
      r = await window.api(PATH + "/request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(ch),
      });
      body = await r.json().catch(function () { return {}; });
    } catch (e) { r = null; }
    if (r && r.ok) {
      /* Back to what is actually on the line, with their answer above it.
         The request is in a queue; the line has not changed. */
      state.chosen = (d.modules || []).filter(function (m) { return m.held; })
                                      .map(function (m) { return m.key; });
      state.msg = body.message ||
        "Thanks. We'll make the change and email you when it's done.";
      render(mount, d, state);
      return;
    }
    if (btn) btn.disabled = false;
    say((body && body.error) ||
        "Couldn't send that just now. Please try again in a moment.");
  }

  function wire(mount, d, state) {
    mount.addEventListener("change", function (e) {
      var box = e.target.closest ? e.target.closest("[data-mod]") : null;
      if (!box) return;
      var key = box.getAttribute("data-mod");
      var mod = (d.modules || []).filter(function (m) { return m.key === key; })[0];
      if (box.checked) {
        /* Two modules that replace each other cannot both be asked for:
           the Dashboard would refuse the pair, so the page does not offer
           it -- the other one comes off as this one goes on. */
        var ex = (mod && mod.exclusive_with) || [];
        state.chosen = state.chosen.filter(function (k) { return ex.indexOf(k) === -1; });
        if (state.chosen.indexOf(key) === -1) state.chosen.push(key);
      } else {
        state.chosen = state.chosen.filter(function (k) { return k !== key; });
      }
      state.msg = "";
      render(mount, d, state);
    });
    mount.addEventListener("click", function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest("#modReset")) {
        state.chosen = (d.modules || []).filter(function (m) { return m.held; })
                                        .map(function (m) { return m.key; });
        state.msg = "";
        render(mount, d, state);
        return;
      }
      if (t.closest("#modAsk")) send(mount, d, state);
    });
  }

  window.loadModules = async function loadModules() {
    var mount = document.getElementById("modMount");
    var card = document.getElementById("modCard");
    if (!mount || mount.dataset.done) return;
    mount.dataset.done = "1";
    var r;
    try { r = await window.api(PATH); } catch (e) { return; }
    // 404 is the Dashboard's flag being off; 401/403/500 are theirs to see
    // in their logs. Either way the card stays hidden rather than saying
    // something is wrong with a line that is working.
    if (!r || !r.ok) return;
    var d;
    try { d = await r.json(); } catch (e) { return; }
    // { v2: false } legacy, { shown: false } not on modules: no card.
    if (!d || d.v2 === false || d.shown !== true) return;
    if (!(d.modules || []).length) return;
    var state = {
      chosen: d.modules.filter(function (m) { return m.held; })
                       .map(function (m) { return m.key; }),
      msg: "",
    };
    render(mount, d, state);
    wire(mount, d, state);
    if (card) card.hidden = false;
  };

  window.vcModulesPage = { render: render, diff: diff, money: money,
                           moduleRow: moduleRow };
})();
