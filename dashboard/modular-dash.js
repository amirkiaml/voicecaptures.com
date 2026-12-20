/* The dashboard a customer on modules sees.
 *
 * Briefs: ops/website-brief-modular-dashboard-2026-12-18.md (items 1, 2, 4, 5)
 * and ops/website-brief-addons-2026-12-18.md (the add-in-place flow).
 *
 * Everything here is reached through a hook the page calls and that answers
 * "not mine" for everyone else:
 *
 *   vcModularPlan(d)              the plan box, when /v2/settings sends `modular`
 *   vcModularWords(d, map)        "On your plan" wording, US email vs CA text
 *   vcModularPremium(last, c, i)  transcript free, Listen as the add-on
 *   vcModularRecipients(m, head)  who an email went to, when there are extras
 *   vcAddOns                      the "Add to your line" list and its flow
 *
 * A legacy tenant, a Lite or Pro customer and CReATe never carry `modular`
 * and never hold a plan key these hooks look at, so each one returns nothing
 * and their page is drawn by exactly the code that drew it yesterday.
 *
 * Loaded only when MODULES_BILLING_VIEW is on; the committed page does not
 * reference this file.
 *
 * Money is never worked out here. The symbol and the amount come from the
 * API in the customer's own currency, because the catalog's CAD price is a
 * price rather than a sum done from the USD one, and a dashboard that
 * invents an exchange rate shows a number that is not on the invoice. Where
 * a price has not arrived, the row goes out without it.
 */
(function () {
  "use strict";

  var MODULES_PATH = "/api/dashboard/v2/modules";
  var ADD_PATH = "/api/dashboard/v2/modules/add";
  var REQUEST_PATH = "/api/dashboard/v2/modules/request";

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;",
               "'": "&#39;" }[c];
    });
  }

  function num(n) {
    var v = Number(n);
    return Math.round(v) === v ? String(v) : v.toFixed(2);
  }

  /* { currency, amount } as the invoice says it. No price, no price text. */
  function money(p) {
    if (!p || p.amount == null || isNaN(Number(p.amount))) return "";
    var sym = p.currency === "CAD" ? "CA$" : p.currency === "USD" ? "US$" : "";
    return sym + num(p.amount);
  }

  /* ---------------- the /v2/modules payload, fetched once ---------------- */

  /* Three readers want this list: the Add section on Billing, the Modules
     page, and the call detail, which needs the Audio recordings price. It is
     fetched once and shared. The fetch starts only when a caller asks for
     it, so a customer who is not on modules never makes the request. */
  var cache = null;

  function load(force) {
    if (cache && !force) return cache;
    var p = (async function () {
      var r, d;
      try { r = await window.api(MODULES_PATH); } catch (e) { return null; }
      if (!r || !r.ok) return null;          // 404 is DASHBOARD_MODULES off
      try { d = await r.json(); } catch (e) { return null; }
      if (!d || d.v2 === false || d.shown !== true) return null;
      return d;
    })();
    /* The call detail is drawn from a click handler that cannot await, so
       the answer is parked on the promise as well as returned by it. */
    p.then(function (v) { p.__value = v; }, function () { p.__value = null; });
    cache = p;
    return cache;
  }

  function moduleByKey(d, key) {
    var list = (d && d.modules) || [];
    for (var i = 0; i < list.length; i++)
      if (list[i] && list[i].key === key) return list[i];
    return null;
  }

  /* --------------------------- 1. the plan box --------------------------- */

  /* renderV2 writes "Your plan: Personal" and "30 minutes a month · extra 20
     minutes for $20". For a modular customer both are wrong: the minutes are
     the base plus what their modules add, and minutes are bought from the
     packs card, not from a plan package. Returns true when it has written
     the box, and the page then leaves its own two lines alone. */
  function plan(d, title, sub, mount) {
    var m = d && d.modular;
    if (!m || !m.symbol || !title || !sub) return false;
    /* The base product's own name, off the line the API already sends.
       Not p.label: that still says "Personal", which is the plan they are
       not on. */
    var baseLine = (m.lines || []).filter(function (l) {
      return l && l.kind === "base" && l.label;
    })[0];
    title.textContent = "Your plan: " +
      ((baseLine && baseLine.label) || "VoiceCaptures line");
    var bits = [];
    if (m.minutes_month != null) bits.push(m.minutes_month + " minutes a month");
    if (m.total_month != null)
      bits.push(m.symbol + num(m.total_month) + "/month" +
                (m.plus_tax ? " plus applicable tax" : ""));
    sub.textContent = bits.join(" \u00b7 ");
    /* What they are paying for, by name. The prices stay on Billing: this
       box says what is on the line, not what each part costs. */
    if (mount) {
      var held = (m.lines || []).filter(function (l) {
        return l && l.kind === "module" && l.label;
      });
      mount.innerHTML = held.length
        ? held.map(function (l) {
            return '<div class="v2-mod-line">' + esc(l.label) + "</div>";
          }).join("")
        : "";
      mount.hidden = !held.length;
    }
    return true;
  }

  /* ------------- 2. "On your plan": the US gets email, not text ------------- */

  /* V2_ON_PLAN.messages_summary is a fixed "Messages, with a text and email
     summary". A US line is voice and email only, so a US customer is being
     told they get texts nobody sends. The API sends the right sentence for
     their country; this swaps it in without touching the other rows. */
  function words(d, map) {
    var m = d && d.modular;
    if (!m || !m.summary) return map;
    var out = {};
    for (var k in map) if (Object.prototype.hasOwnProperty.call(map, k)) out[k] = map[k];
    out.messages_summary = m.summary;
    return out;
  }

  /* ------------------ 4. transcripts free, Listen is paid ------------------ */

  /* Every line with a plan key reads its transcripts; audio stays behind the
     Audio recordings module. This draws what goes where the player would be
     on a line that has transcripts and not audio, and nothing at all for
     anyone else, so the page's own code runs for them.

     The price comes from `audioAddOn` on /api/dashboard, which the API sends
     only when the add-on is the thing standing between them and the audio.
     Without it there is a line and no button: a customer who cannot add it
     from here is told why the player is missing rather than being sold
     something, and never handed a mailto. */
  function premium(last, c) {
    if (!last || last.canSeeTranscripts !== true) return null;
    if (last.canSeeRecordings) return null;      // the player draws as usual
    if (!c || !c.has_recording) return "";       // nothing to listen to
    var add = last.audioAddOn;
    if (!add || !add.module) {
      return '<div class="v2-listen"><span>Listen to this call: audio ' +
        "recordings are an add-on.</span></div>";
    }
    return '<div class="v2-listen"><span>Listen to this call: ' +
      esc(add.text || add.label || "Audio recordings") + "</span>" +
      '<button type="button" class="btn-ghost" data-add="' + esc(add.module) +
      '">Add</button></div>';
  }

  /* ---------------- 5. who an email actually went to ---------------- */

  /* The log says "To you" or "To your team" for one address. An owner with
     extra recipients cannot see that the others got it. `head` is the page's
     own wording, so the personal-or-team decision stays in one place and
     this only says how many. Returns "" when there is nothing to add. */
  function recipients(m, head) {
    var list = (m && m.recipients) || [];
    if (!Array.isArray(list) || list.length < 2) return "";
    var n = list.length;
    var label = /team/i.test(head)
      ? head + " (" + n + ")"
      : head + " and " + (n - 1) + (n - 1 === 1 ? " other" : " others");
    return "<b>" + esc(label) + "</b>" +
      '<details class="msg-to"><summary>Who</summary><ul>' +
      list.map(function (a) { return "<li>" + esc(a) + "</li>"; }).join("") +
      "</ul></details>";
  }

  /* ------------------------- 3. adding in place ------------------------- */

  /* One dialog, built once and reused: a title, a body, any consent texts
     the API sends with a tick box each, and Add / Cancel. The texts are the
     API's words, shown as they arrive -- consent wording is not something a
     page writes for itself. */
  var dlg = null;

  function dialog() {
    if (dlg) return dlg;
    var el = document.createElement("dialog");
    /* The page's own dialog classes, so this looks like the consent dialog
       beside it rather than something bolted on. */
    el.className = "v2-modal";
    el.setAttribute("aria-labelledby", "vcAddH");
    el.innerHTML =
      '<h3 id="vcAddH" style="margin:0 0 8px"></h3>' +
      '<div class="v2-text" id="vcAddText"></div>' +
      '<div id="vcAddConsents"></div>' +
      '<div class="v2-msg" id="vcAddMsg"></div>' +
      '<div class="set-actions">' +
      '<button type="button" class="btn-ghost" id="vcAddNo">Cancel</button>' +
      '<button type="button" class="btn" id="vcAddYes">Add</button></div>';
    document.body.appendChild(el);
    dlg = el;
    return el;
  }

  function show(el) {
    if (el.showModal) el.showModal(); else el.setAttribute("open", "");
  }

  function hide(el) {
    if (el.close) el.close(); else el.removeAttribute("open");
  }

  /* The consent step. Every box must be ticked before Add comes back, and
     what goes back to the API is the feature and version it sent, never
     wording this page made up. */
  function drawConsents(el, consents) {
    var box = el.querySelector("#vcAddConsents");
    var yes = el.querySelector("#vcAddYes");
    box.innerHTML = (consents || []).map(function (c, i) {
      return '<label class="chk-inline vc-add-consent">' +
        '<input type="checkbox" data-consent="' + i + '"><span>' +
        esc(c.text || "") + "</span></label>";
    }).join("");
    var boxes = [].slice.call(box.querySelectorAll("[data-consent]"));
    function sync() {
      yes.disabled = boxes.some(function (b) { return !b.checked; });
    }
    boxes.forEach(function (b) { b.onchange = sync; });
    sync();
  }

  /* The price sentence under the title. Trial: nothing is charged yet.
     Otherwise the prorated amount lands on the next invoice. Both come from
     the brief word for word, with the price in the customer's currency. */
  function body(price, trial) {
    var head = price ? price + "/month plus applicable tax. " : "";
    return head + (trial
      ? "Nothing is charged until your free trial ends."
      : "The prorated amount for the rest of this billing period is on your " +
        "next invoice.");
  }

  async function post(path, payload) {
    var r, d = {};
    try {
      r = await window.api(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      d = await r.json().catch(function () { return {}; });
    } catch (e) { return { status: 0, data: {} }; }
    return { status: r.status, ok: r.ok, data: d || {} };
  }

  /* Add one module, or a new total of email recipients. `ctx` carries the
     label, the price text and whether the line is in its trial; `done` is
     called after a success so the caller can reload itself. */
  async function add(opts) {
    var el = dialog();
    var h = el.querySelector("#vcAddH"), text = el.querySelector("#vcAddText");
    var msg = el.querySelector("#vcAddMsg"), yes = el.querySelector("#vcAddYes");
    var no = el.querySelector("#vcAddNo");
    var payload = { module: opts.module };
    if (opts.quantity != null) payload.quantity = opts.quantity;

    h.textContent = "Add " + (opts.label || opts.module) + "?";
    text.textContent = body(opts.price, opts.trial);
    el.querySelector("#vcAddConsents").innerHTML = "";
    msg.textContent = "";
    yes.disabled = false; yes.textContent = "Add";
    show(el);

    return await new Promise(function (done) {
      function close(v) { hide(el); done(v); }
      no.onclick = function () { close(false); };
      el.oncancel = function (e) { e.preventDefault(); close(false); };
      yes.onclick = async function () {
        yes.disabled = true; msg.textContent = "Adding\u2026";
        var res = await post(ADD_PATH, payload);

        /* The endpoint is not deployed yet: file the old change request, so
           the button still does something for the customer. */
        if (res.status === 404) {
          var req = await post(REQUEST_PATH, { add: [opts.module] });
          msg.textContent = (req.data && (req.data.message || req.data.error)) ||
            "Thanks. We'll make the change and email you when it's done.";
          yes.disabled = true;
          setTimeout(function () { close(false); }, 2200);
          return;
        }

        /* Consent first. The API sends the text; the owner ticks it; the
           same request goes again carrying feature and version. */
        if (res.status === 409 && res.data && res.data.code === "consent_needed") {
          var consents = res.data.consents || [];
          text.textContent = body(opts.price, opts.trial);
          drawConsents(el, consents);
          payload.consents = consents.map(function (c) {
            return { feature: c.feature, version: c.version };
          });
          msg.textContent = "";
          return;
        }

        if (res.ok && res.data) {
          msg.textContent = res.data.message || "Done.";
          yes.disabled = true;
          setTimeout(function () { close(true); }, 1600);
          return;
        }

        /* Every other answer is written for the customer: already_held,
           exclusive, not_in_country, coming_soon, not_active, kb_pending,
           price_missing, stripe_failed, apply_failed. Shown as it came. */
        msg.textContent = (res.data && res.data.error) ||
          "We couldn't add it. Nothing was charged. Please try again.";
        yes.disabled = false;
      };
    });
  }

  /* -------------------- the "Add to your line" rows -------------------- */

  /* A module is offered when the API says it can be added. `by_request` (the
     knowledge base) is offered too: pressing Add asks for it and charges
     nothing. `coming_soon` and `not_in_country` are left out: a row the
     customer cannot act on is a row that only disappoints. */
  function addable(m) {
    if (!m || m.held) return false;
    if (m.can_add === true) return true;
    /* Asked for and waiting on us: the row stays, with where it has got to
       in place of the button. Dropping it would be worse than useless --
       somebody who asked for a knowledge base at checkout would see the
       thing they asked for simply missing, and ask again. */
    if (pending(m)) return true;
    return m.why_not === "by_request";
  }

  /* The API says it twice, as a status and as a reason, and either one on
     its own is enough to know not to draw a button. */
  function pending(m) {
    return !!m && (m.status === "pending" || m.why_not === "pending");
  }

  function addRow(m) {
    var price = money(m.price);
    var notes = [];
    if (m.bonus_minutes) notes.push("+" + m.bonus_minutes + " minutes a month");
    return '<div class="v2-row v2-add-row" data-row="' + esc(m.key) + '">' +
      '<span class="v2-add-t"><b>' + esc(m.label || m.key) + "</b>" +
      (m.description ? '<span class="v2-add-d">' + esc(m.description) + "</span>" : "") +
      (notes.length ? '<span class="v2-add-n">' + esc(notes.join(" \u00b7 ")) + "</span>" : "") +
      "</span>" +
      '<span class="v2-add-p">' + (price ? esc(price) + "/month" : "") + "</span>" +
      (pending(m)
        /* No button: pressing Add again would open a second request for
           something already in the queue, and the API would refuse it. The
           label is the API's, because how long they have been waiting and
           what we promised them is its business, not this page's. */
        ? '<span class="v2-add-s">' +
          esc(m.status_label || "Pending approval") + "</span>"
        : '<button type="button" class="btn-ghost" data-add="' + esc(m.key) +
          '">Add</button>') +
      "</div>";
  }

  /* Extra email recipients are bought by the new total rather than switched
     on, so the row carries a picker from what they have now plus one, up to
     four, and sends that number. */
  function emailRow(held, unit, max) {
    var opts = [];
    for (var n = held + 1; n <= max; n++)
      opts.push('<option value="' + n + '">' + n + "</option>");
    if (!opts.length) return "";
    return '<div class="v2-row v2-add-row" data-row="owner_email_bcc">' +
      '<span class="v2-add-t"><b>Extra email recipients</b>' +
      '<span class="v2-add-d">Send every message summary to more of your ' +
      "team.</span></span>" +
      '<span class="v2-add-p">' +
      (unit ? esc(unit) + " each a month" : "") + "</span>" +
      '<select class="v2-add-q" aria-label="How many recipients in total">' +
      opts.join("") + "</select>" +
      '<button type="button" class="btn-ghost" data-add="owner_email_bcc">' +
      "Add</button></div>";
  }

  /* `b` is the Billing payload: it says whether this is the owner, whether
     the line is in its trial, and what the extra recipients cost today. */
  function addSection(d, b) {
    var mods = ((d && d.modules) || []).filter(addable);
    var m = (b && b.modular) || {};
    var emails = "";
    var line = (m.lines || []).filter(function (l) {
      return l && l.kind === "extra_emails";
    })[0];
    var holds = moduleByKey(d, "owner_email");
    if (holds && holds.held) {
      /* What they have now: themselves, plus the extras already on the
         line. The per-recipient price is the one being charged for those
         extras; with none yet the API sends no unit price, and the row
         goes out without one rather than with a number from nowhere.
         TODO(owner): neither brief says where the unit price comes from
         before the first extra is bought. */
      var have = 1 + (line && line.quantity ? Number(line.quantity) : 0);
      var unit = line && line.unit_amount != null
        ? (m.symbol || "") + num(line.unit_amount) : "";
      emails = emailRow(have, unit, 4);
    }
    if (!mods.length && !emails) return "";
    return '<div class="v2-sec" id="v2Add"><p class="v2-h">Add to your line</p>' +
      mods.map(addRow).join("") + emails +
      '<div class="v2-row muted" style="font-size:13px">' +
      (m.trial
        ? "Nothing is charged until your free trial ends."
        : "The prorated amount for the rest of this billing period is on " +
          "your next invoice.") + "</div>" +
      '<div class="v2-msg" id="v2AddMsg"></div></div>';
  }

  /* Click handling for every Add button on the page, wherever it was drawn:
     the Billing section, the Modules page, the call detail. One listener on
     the document, so a button that appears later still works and no part of
     the page has to remember to wire itself. */
  var context = function () { return {}; };

  async function clicked(btn) {
    var key = btn.getAttribute("data-add");
    if (!key) return false;
    var ctx = context() || {};
    var d = await load();
    var mod = moduleByKey(d, key);
    var row = btn.closest ? btn.closest("[data-row]") : null;
    var q = row ? row.querySelector(".v2-add-q") : null;
    var ok = await add({
      module: key,
      quantity: q ? Number(q.value) : null,
      label: key === "owner_email_bcc"
        ? "extra email recipients"
        : (mod && mod.label) || key,
      price: key === "owner_email_bcc" ? ctx.unit || "" : money(mod && mod.price),
      trial: !!ctx.trial,
    });
    if (ok && typeof ctx.done === "function") ctx.done();
    return ok;
  }

  function listen() {
    if (document.documentElement.dataset.vcAddWired) return;
    document.documentElement.dataset.vcAddWired = "1";
    document.addEventListener("click", async function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var btn = t.closest("[data-add]");
      if (!btn || btn.disabled) return;
      btn.disabled = true;
      try { await clicked(btn); } finally { btn.disabled = false; }
    });
  }

  window.vcModularDash = {
    plan: plan, words: words, premium: premium, recipients: recipients,
    load: load, moduleByKey: moduleByKey, money: money,
  };
  window.vcModularPlan = plan;
  window.vcModularWords = words;
  window.vcModularPremium = premium;
  window.vcModularRecipients = recipients;
  window.vcAddOns = {
    section: addSection, row: addRow, emailRow: emailRow, addable: addable,
    clicked: clicked, add: add, load: load, listen: listen,
    useContext: function (fn) { if (typeof fn === "function") context = fn; },
    /* Start the one fetch early, so the call detail has an answer to read
       by the time somebody opens a call. */
    warm: load,
  };
  if (document.addEventListener) listen();
})();
