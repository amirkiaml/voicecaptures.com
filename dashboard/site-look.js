/* The dashboard in the website's look: the palette, type, cards and buttons
 * of /pricing and the home page.
 *
 * Behind the DASHBOARD_SITE_LOOK build flag, on since 20 Dec 2026
 * (DASHBOARD_SITE_LOOK=0 python3 build.py takes the tag out again).
 *
 * Visual only. Nothing here calls the API, changes what a button does, or
 * writes a word: every label, price and sentence on the page is the one the
 * page and the API already put there. The one structural thing it does is
 * gather the "Add to your line" rows into the groups /pricing uses; the rows
 * are moved whole, inside the same section, so the Add buttons (wired by one
 * listener on the document) and their pickers work exactly as before.
 *
 * One page per change. Billing came first, and only for a customer on
 * modules: everything there is scoped to #dv2-billing when it holds
 * #v2Modular. A legacy client, a Lite or Pro customer and CReATe never get
 * #v2Modular, so their Billing tab is drawn exactly as it was.
 *
 * Overview came next, and it is scoped to #dv2-overview for everybody on the
 * V2 layout. Unlike Billing, that tab is the same page whoever is looking at
 * it: the same cards, the same numbers, the same words. There is nothing on
 * it that is true for a modular customer and false for a legacy one, so
 * splitting the look by plan would only mean two dashboards to keep in step.
 */
(function () {
  "use strict";

  var root = document.documentElement;

  /* The groups on /pricing, in its order, with its names. Must match
     pricing/modules-presentation.json `groups` (tests/dashboard-site-look
     checks it). A module that is in no group goes in a last, untitled one,
     so a new module from the catalog still shows. */
  var GROUPS = [
    { key: "talk", name: "Talk to callers", tint: "cyan",
      members: ["caller_confirmation", "live_transfer", "missed_call_textback", "knowledge_base"] },
    { key: "organize", name: "Organize", tint: "blue",
      members: ["calendar_booking", "owner_email", "owner_email_bcc"] },
    { key: "keep", name: "Keep and analyse", tint: "wb",
      members: ["history_90", "history_365", "audio_recordings", "caller_sentiment", "backup_voice", "backup_assistant"] },
  ];

  var B = "html.dv2.sl #dv2-billing:has(#v2Modular)";
  var O = "html.dv2.sl #dv2-overview";
  var C = "html.dv2.sl #dv2-calls";
  /* Only the block list so far: the rest of Settings has not been restyled,
     and a card that arrived in the site look while its neighbours are still in
     the old one would look like a mistake rather than a new card. This gives
     it the frame and the controls the other restyled tabs use, and nothing
     that would set it apart from the cards beside it. */
  var S = "html.dv2.sl #dv2-settings .bn";
  /* "Your account" gets the same treatment as the block list, which is the
     only other Settings card restyled so far. The rest of the tab is still
     the old look, so these stay scoped rather than reaching for .card. */
  var A = "html.dv2.sl #dv2-settings .ac";
  var CSS = [
    /* Site tokens, light and dark. Dark reuses the dashboard's own dark
       surfaces with the same three tints, darkened. */
    "html.dv2.sl{--sl-blue:#2563EB;--sl-blue-dk:#1D4ED8;--sl-cyan:#E2F1F5;--sl-fblue:#E8EEFB;--sl-wb:#EFE9FB;--sl-r:24px;--sl-pill:999px;" +
      "--sl-cyan-ink:#0A6A86;--sl-blue-ink:#1D4ED8;--sl-wb-ink:#5B21B6;--sl-shadow:0 10px 34px rgba(13,23,41,.08)}",
    "html.dv2.sl[data-theme=dark]{--sl-cyan:#0f2733;--sl-fblue:#15233f;--sl-wb:#1f1a3a;--sl-cyan-ink:#7fd3ea;--sl-blue-ink:#9db8ff;--sl-wb-ink:#c4b2ff;--sl-shadow:0 10px 34px rgba(0,0,0,.35)}",

    /* Type: Manrope throughout, as on the site. */
    B + "{font-family:Manrope,'DM Sans',system-ui,sans-serif}",

    /* Section labels: the site's pill, not a grey uppercase line. */
    B + " #v2Bill .v2-h{display:inline-block;font-size:11px;font-weight:800;letter-spacing:.08em;padding:5px 11px;border-radius:var(--sl-pill);" +
      "background:color-mix(in srgb,var(--ink) 8%,transparent);color:var(--ink2);margin:0 0 12px}",

    /* Two columns on a wide screen, like /pricing: everything on the left,
       "What you pay for" as the summary panel on the right, kept in view. */
    "@media (min-width:1100px){" + B + " #v2BillBody{display:grid;grid-template-columns:minmax(0,1fr) 340px;column-gap:28px;align-items:start}" +
      B + " #v2BillBody>*{grid-column:1}" +
      B + " #v2BillBody>#v2Modular{grid-column:2;grid-row:1/span 20;position:sticky;top:20px}}",
    B + " #v2BillBody>.v2-sec{border-top:0}",

    /* "What you pay for" reads like the /pricing summary panel. */
    B + " #v2Modular{background:var(--card);border:1px solid var(--line);border-radius:var(--sl-r);padding:24px;box-shadow:var(--sl-shadow);margin:0 0 20px}",
    B + " #v2Modular .v2-row{padding:9px 0;border-bottom:1px solid var(--line);font-size:14.5px;margin:0}",
    B + " #v2Modular .v2-row:first-of-type{font-weight:700}",
    B + " #v2Modular .v2-row b{font-weight:700}",
    B + " #v2Modular .v2-row.muted{border-bottom:0;padding:4px 0}",
    B + " #v2Modular .v2-total{border-top:0;border-bottom:0;margin-top:6px;padding:14px 0 4px;flex-wrap:wrap;row-gap:2px}",
    B + " #v2Modular .v2-total>b{margin-left:auto;font-size:14px;font-weight:600;color:var(--muted);text-align:right}",
    B + " #v2Modular .v2-total .sl-amt{display:block;font-size:34px;font-weight:800;letter-spacing:-.03em;line-height:1.1;font-variant-numeric:tabular-nums;color:var(--ink)}",
    B + " #v2Modular .v2-total>span{font-size:14px;color:var(--muted)}",
    B + " #v2Modular .v2-total>span b{font-weight:600}",

    /* Buy minutes: the packs as the site's pill buttons. */
    B + " #v2Packs .v2-packs{gap:10px}",
    B + " #v2Packs .btn-ghost{border-radius:var(--sl-pill);border:2px solid var(--sl-blue);color:var(--sl-blue);background:transparent;font-weight:700;padding:11px 20px}",
    B + " #v2Packs .btn-ghost:hover:not(:disabled){background:var(--sl-fblue)}",

    /* Add to your line: grouped cards, tinted by group, the price and the
       Add button on each card. */
    B + " .sl-group{margin:6px 0 22px}",
    B + " .sl-gh{display:inline-block;margin:0 0 12px;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;padding:5px 11px;border-radius:var(--sl-pill);" +
      "background:color-mix(in srgb,var(--ink) 8%,transparent);color:var(--ink2)}",
    B + " .sl-g-cyan .sl-gh{background:color-mix(in srgb,var(--sl-cyan-ink) 16%,transparent);color:var(--sl-cyan-ink)}",
    B + " .sl-g-blue .sl-gh{background:color-mix(in srgb,var(--sl-blue-ink) 14%,transparent);color:var(--sl-blue-ink)}",
    B + " .sl-g-wb .sl-gh{background:color-mix(in srgb,var(--sl-wb-ink) 14%,transparent);color:var(--sl-wb-ink)}",
    B + " .sl-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px}",
    B + " .sl-grid>.v2-add-row{display:grid;grid-template-columns:1fr auto auto;grid-template-areas:'t t t' 'p q b';align-items:center;gap:14px 10px;" +
      "margin:0;padding:22px;border:0;border-radius:var(--sl-r);background:var(--sl-fblue);transition:box-shadow .14s,transform .14s}",
    B + " .sl-g-cyan .sl-grid>.v2-add-row{background:var(--sl-cyan)}",
    B + " .sl-g-wb .sl-grid>.v2-add-row{background:var(--sl-wb)}",
    B + " .sl-grid>.v2-add-row:hover{box-shadow:0 6px 20px rgba(13,23,41,.09);transform:translateY(-2px)}",
    B + " .sl-grid .v2-add-t{grid-area:t;display:flex;flex-direction:column;gap:6px;align-self:start}",
    B + " .sl-grid .v2-add-t b{font-size:18px;font-weight:700;letter-spacing:-.015em;line-height:1.2;color:var(--ink)}",
    B + " .sl-grid .v2-add-d{font-size:14px;line-height:1.5;color:var(--ink2)}",
    B + " .sl-grid .v2-add-n{align-self:flex-start;font-size:10.5px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;padding:4px 9px;border-radius:var(--sl-pill);" +
      "background:color-mix(in srgb,var(--card) 72%,transparent);color:var(--sl-blue-ink)}",
    B + " .sl-grid .v2-add-p{grid-area:p;font-size:17px;font-weight:800;letter-spacing:-.02em;color:var(--ink);white-space:nowrap;align-self:end}",
    B + " .sl-grid .v2-add-q{grid-area:q;align-self:end}",
    B + " .sl-grid .v2-add-row>button,.sl-grid .v2-add-s{grid-area:b;align-self:end}",
    B + " .sl-grid .v2-add-row>button{border-radius:var(--sl-pill);border:0;background:var(--sl-blue);color:#fff;font-weight:700;padding:10px 22px;min-height:40px}",
    B + " .sl-grid .v2-add-row>button:hover:not(:disabled){background:var(--sl-blue-dk)}",
    B + " .sl-grid .v2-add-s{font-size:12.5px;font-weight:700;color:var(--sl-wb-ink);text-align:right;max-width:170px;line-height:1.35}",

    /* The one Manage my plan: the button at the top, in the site's blue.
       "Your plan" below repeated it, so it goes while the top one shows. */
    B + " .dv2-manage{border-radius:var(--sl-pill);border:0;color:#fff;font-weight:700;padding:13px 24px;" +
      "background:linear-gradient(100deg,var(--sl-blue) 0%,#5B9BFF 48%,var(--sl-blue) 100%);background-size:220% 100%}",
    B + " .dv2-manage:hover:not(:disabled){background:var(--sl-blue-dk)}",
    "html.dv2.sl #dv2-billing:has(#v2Modular):has(#dv2BillBar:not([hidden])) #v2Manage{display:none}",
    /* When the top bar is not drawn (admin view), "Your plan" keeps its
       button: the same pill. */
    B + " #v2Portal{border-radius:var(--sl-pill);border:0;color:#fff;font-weight:700;padding:13px 24px;" +
      "background:linear-gradient(100deg,var(--sl-blue) 0%,#5B9BFF 48%,var(--sl-blue) 100%);background-size:220% 100%}",
    B + " #v2Portal:hover:not(:disabled){background:var(--sl-blue-dk)}",

    /* Receipts ("Billing"): a ruled list, View as a small pill link. */
    B + " .sl-receipts .v2-row{padding:10px 0;margin:0;border-bottom:1px solid var(--line);font-size:14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}",
    B + " .sl-receipts .v2-row:last-child{border-bottom:0}",
    B + " .sl-receipts .v2-row a{margin-left:auto;font-size:13px;font-weight:700;text-decoration:none;color:var(--sl-blue);border:2px solid var(--sl-blue);" +
      "border-radius:var(--sl-pill);padding:5px 14px}",
    B + " .sl-receipts .v2-row a:hover{background:var(--sl-fblue)}",

    /* The same sentence twice: kept in the summary panel, not repeated
       under the cards. Only hidden when the panel really carries it. */
    B + " .sl-dup{display:none}",

    /* ----------------------------------------------------- Overview ---
       The same cards and the same numbers, in the site's geometry: 24px
       corners, the soft shadow, Manrope, and figures set large with
       tabular numerals so a column of them lines up. Nothing is reordered,
       renamed or recoloured where the colour means something -- the
       booking-rate green and the after-hours amber say how the week went,
       and a decorative tint over them would cost the reader that. */
    O + "{font-family:Manrope,'DM Sans',system-ui,sans-serif}",
    O + " .card{border-radius:var(--sl-r);box-shadow:var(--sl-shadow);padding:24px}",
    O + " .panel-title{font-weight:800;letter-spacing:-.01em;font-size:17px}",
    O + " .panel-sub{color:var(--muted);font-size:13.5px}",

    /* The assistant's number: the first thing on the page, in the site's
       own pale blue, the way /pricing opens with its line card. */
    O + " .dv2-assist{background:var(--sl-fblue);border-color:transparent}",
    O + " .dv2-assist-v{font-weight:800;letter-spacing:-.02em;font-variant-numeric:tabular-nums}",
    O + " .dv2-assist-k{font-size:11px;font-weight:800;letter-spacing:.08em}",

    /* The figures. Weight and tabular numerals, not a new colour. */
    O + " .kpi .val{font-weight:800;letter-spacing:-.03em;font-variant-numeric:tabular-nums}",
    O + " .kpi .label{font-size:12.5px;font-weight:700;color:var(--muted);letter-spacing:.01em}",
    O + " .kpi .note{color:var(--muted);font-size:12.5px}",
    O + " .hero{border-radius:var(--sl-r);box-shadow:var(--sl-shadow)}",

    /* Highlights: the site's tinted rows, in its three tints, rather than
       five identical grey boxes. */
    O + " .insights>*{border-radius:14px;border:0;background:var(--sl-fblue)}",
    O + " .insights>*:nth-child(3n+2){background:var(--sl-cyan)}",
    O + " .insights>*:nth-child(3n+3){background:var(--sl-wb)}",

    /* Top callers: the column heads read as the site's pills. */
    O + " .tc-h{display:inline-block;font-size:11px;font-weight:800;letter-spacing:.08em;padding:5px 11px;border-radius:var(--sl-pill);" +
      "background:color-mix(in srgb,var(--ink) 8%,transparent);color:var(--ink2);border-bottom:0}",
    /* and its Most calls / Most talk time switch is the site's pill pair. */
    O + " .tc-switch button{border-radius:var(--sl-pill);font-weight:700}",
    O + " .tc-switch button.on{background:var(--sl-blue);border-color:var(--sl-blue);color:#fff}",

    "@media (max-width:640px){" + O + " .card{padding:18px;border-radius:18px}}",

    /* -------------------------------------------------------- Calls ---
       The log is the page people come back to, so it changes least: the
       same rows in the same order, in the site's frame. The status pills
       keep their colours -- booked green, waiting amber, missed red say
       what happened, and a tint of ours over them would cost the reader
       the one thing that column is for. */
    C + "{font-family:Manrope,'DM Sans',system-ui,sans-serif}",
    C + " .card{border-radius:var(--sl-r);box-shadow:var(--sl-shadow);padding:24px}",
    C + " .panel-title{font-weight:800;letter-spacing:-.01em;font-size:17px}",
    C + " .panel-sub{color:var(--muted);font-size:13.5px}",

    /* The column heads read as the site's pills, the way Top callers' do. */
    C + " thead th{font-size:11px;font-weight:800;letter-spacing:.08em;" +
      "text-transform:uppercase;color:var(--ink2)}",
    /* Times and lengths line up when the figures are tabular. */
    C + " td{font-variant-numeric:tabular-nums}",
    C + " .pill{border-radius:var(--sl-pill);font-weight:700;font-size:13px}",

    /* Two buttons on this tab, both the site's ghost pill. */
    C + " .more," + C + " .cb-toggle{border-radius:var(--sl-pill);font-weight:700;" +
      "border:2px solid var(--sl-blue);color:var(--sl-blue);background:transparent;" +
      "padding:9px 18px}",
    C + " .cb-count{border-radius:var(--sl-pill);font-weight:800}",

    "@media (max-width:640px){" + C + " .card{padding:18px;border-radius:18px}}",

    /* ----------------------------------------------- blocked numbers --- */
    S + "{border-radius:var(--sl-r);box-shadow:var(--sl-shadow);padding:24px;" +
      "font-family:Manrope,'DM Sans',system-ui,sans-serif}",
    S + " .panel-title{font-weight:800;letter-spacing:-.01em;font-size:17px}",
    S + " .panel-sub{color:var(--muted);font-size:13.5px}",
    S + " .bn-num{font-variant-numeric:tabular-nums;font-weight:600}",
    S + " .bn-in{border-radius:var(--sl-pill);padding:10px 16px}",
    S + " .bn-in:focus{outline:2px solid var(--sl-blue);outline-offset:1px}",
    S + " .btn,"  + S + " .btn-ghost{border-radius:var(--sl-pill);font-weight:700}",
    S + " .btn-ghost{border:2px solid var(--sl-blue);color:var(--sl-blue);background:transparent}",
    /* Add is the thing being done here. A Remove on every row, in the same
       outline as Add, reads like a column of buttons rather than a list of
       numbers with a way out of each. */
    S + " .bn-row .btn-ghost{border:0;color:var(--muted);font-weight:600;" +
      "font-size:13px;padding:4px 8px}",
    S + " .bn-row .btn-ghost:hover{color:var(--bad);text-decoration:underline}",
    A + "{border-radius:var(--sl-r);box-shadow:var(--sl-shadow);padding:24px;" +
      "font-family:Manrope,ui-sans-serif,system-ui,sans-serif}",
    A + " .panel-title{font-weight:800;letter-spacing:-.01em;font-size:17px}",
    A + " .panel-sub{color:var(--muted);font-size:13.5px}",
    A + " .ac-k{font-weight:600}",
    A + " .ac-v{font-weight:600}",
    /* A phone and a 6-digit code both read better with even digits. */
    A + " .ac-v,"  + A + " .ac-in{font-variant-numeric:tabular-nums}",
    A + " .ac-in{border-radius:var(--sl-pill);padding:10px 16px}",
    A + " .ac-in:focus{outline:2px solid var(--sl-blue);outline-offset:1px}",
    A + " .btn,"  + A + " .btn-ghost{border-radius:var(--sl-pill);font-weight:700}",
    A + " .btn-ghost{border:2px solid var(--sl-blue);color:var(--sl-blue);background:transparent}",
    A + " .ac-warn{border-radius:14px}",
    "@media (max-width:640px){" + S + "{padding:18px;border-radius:18px}}",
    "@media (max-width:640px){" + A + "{padding:18px;border-radius:18px}}",

    "@media (max-width:640px){" + B + " .sl-grid{grid-template-columns:1fr}" + B + " #v2Modular{padding:18px}" + B + " #v2Modular .v2-total .sl-amt{font-size:28px}}",
    "@media (prefers-reduced-motion:reduce){" + B + " .sl-grid>.v2-add-row,.sl-grid>.v2-add-row:hover{transform:none;transition:none}}",
  ].join("\n");

  function style() {
    if (document.getElementById("slStyle")) return;
    var s = document.createElement("style");
    s.id = "slStyle";
    s.textContent = CSS;
    (document.head || root).appendChild(s);
  }

  /* Gather the Add rows into the /pricing groups. Rows move whole, in their
     own section; anything that is not a row (the trial sentence, the
     message line) stays where it was, after the groups. */
  function group() {
    var add = document.getElementById("v2Add");
    if (!add || add.getAttribute("data-sl") === "1") return;
    if (!document.getElementById("v2Modular")) return;
    var rows = [].slice.call(add.querySelectorAll(":scope > .v2-add-row[data-row]"));
    if (!rows.length) return;
    add.setAttribute("data-sl", "1");
    var used = {};
    var sets = GROUPS.map(function (g) {
      var mine = [];
      g.members.forEach(function (k) {
        rows.forEach(function (r) { if (r.getAttribute("data-row") === k) { mine.push(r); used[k] = 1; } });
      });
      return { g: g, rows: mine };
    });
    var rest = rows.filter(function (r) { return !used[r.getAttribute("data-row")]; });
    if (rest.length) sets.push({ g: { key: "more", name: "", tint: "" }, rows: rest });
    var frag = document.createDocumentFragment();
    sets.forEach(function (s) {
      if (!s.rows.length) return;
      var box = document.createElement("div");
      box.className = "sl-group" + (s.g.tint ? " sl-g-" + s.g.tint : "");
      box.setAttribute("data-group", s.g.key);
      if (s.g.name) {
        var h = document.createElement("p");
        h.className = "sl-gh";
        h.textContent = s.g.name;
        box.appendChild(h);
      }
      var grid = document.createElement("div");
      grid.className = "sl-grid";
      s.rows.forEach(function (r) { grid.appendChild(r); });
      box.appendChild(grid);
      frag.appendChild(box);
    });
    /* Right after the section heading, where the first row was. */
    var head = add.querySelector(":scope > .v2-h");
    add.insertBefore(frag, head ? head.nextSibling : add.firstChild);
  }

  /* The total is one string, "CA$68 / month, plus applicable tax". The
     amount is set apart so it can be drawn as large as on /pricing; the
     words are the same, in the same order. */
  function total() {
    var b = document.querySelector("#v2Modular .v2-total > b");
    if (!b || b.querySelector(".sl-amt") || b.children.length) return;
    var m = /^(\S+)(\s[\s\S]*)?$/.exec(b.textContent);
    if (!m) return;
    var amt = document.createElement("span");
    amt.className = "sl-amt";
    amt.textContent = m[1];
    b.textContent = m[2] || "";
    b.insertBefore(amt, b.firstChild);
  }

  /* The class goes on only once the V2 layout is on (html.dv2), so a page
     that is not V2 keeps exactly the classes it had. */
  /* Classes only: which section is the receipts list, and which sentence
     under the cards repeats one in the summary panel. No words change. */
  function marks() {
    var body = document.getElementById("v2BillBody");
    var mod = document.getElementById("v2Modular");
    if (!body || !mod) return;
    [].forEach.call(body.querySelectorAll(":scope > .v2-sec"), function (sec) {
      var h = sec.querySelector(":scope > .v2-h");
      if (h && h.textContent.trim() === "Billing" && !sec.classList.contains("sl-receipts"))
        sec.classList.add("sl-receipts");
    });
    var said = mod.textContent.replace(/\s+/g, " ");
    [].forEach.call(document.querySelectorAll("#v2Add > .v2-row.muted"), function (r) {
      var t = r.textContent.replace(/\s+/g, " ").trim();
      var dup = !!t && said.indexOf(t) !== -1;
      if (dup !== r.classList.contains("sl-dup")) r.classList.toggle("sl-dup", dup);
    });
  }

  function each() {
    if (!root.classList.contains("dv2")) return;
    if (!root.classList.contains("sl")) root.classList.add("sl");
    group(); total(); marks();
  }

  function start() {
    style();
    each();
    if (!window.MutationObserver) return;
    new MutationObserver(function () { each(); })
      .observe(document.body, { childList: true, subtree: true });
  }

  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);

  window.vcSiteLook = { GROUPS: GROUPS, group: group, total: total, marks: marks };
})();
