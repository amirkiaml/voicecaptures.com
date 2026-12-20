"""The modular Billing card on the legacy dashboard, behind MODULES_BILLING_VIEW.

A customer on modules has no plan: a base line, their modules and extra email
recipients, each priced in their own currency. The Dashboard already keeps the
Personal / Lite / Pro grid away from them -- /plans answers 404 and the page
draws no grid -- so what is missing is what belongs in its place. This puts it
there: what they pay for, the total, minutes to buy, and the billing portal.

Flag off -- the default -- and dashboard/index.html is what it is today:
the stylesheet, the <script> tag and the one call into renderV2Bill() are
injected at build time, and dashboard/billing-modular.js sits unreferenced.

Against Dashboard PRs #277 (modular Billing) and #273 (minute packs).
"""

import os
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent
PAGE = ROOT / "dashboard" / "index.html"
CLIENT = "/dashboard/billing-modular.js"
#: The rest of a modular customer's dashboard: the plan box, the "On your
#: plan" wording, transcripts and Listen, and who an email went to.
#: ops/website-brief-modular-dashboard-2026-12-18.md, items 1, 2, 4 and 5.
DASH = "/dashboard/modular-dash.js"


class PatchProblem(Exception):
    """The page moved. Stop, rather than ship a flag that renders nothing."""


#: On since 18 December 2026. The default carries the flip, not just the
#: committed page: every flag here is a BUILD flag, so with the default left
#: off the next ordinary build for an unrelated change would strip the card
#: back out of dashboard/index.html without a word, and modular customers
#: would be back on the Personal package view.
#:
#: MODULES_BILLING_VIEW=0 forces it off: set it, run build.py, commit.
DEFAULT = True


def enabled() -> bool:
    v = os.environ.get("MODULES_BILLING_VIEW", "").strip().lower()
    if v in ("0", "false", "no", "off"):
        return False
    if v in ("1", "true", "yes", "on"):
        return True
    return DEFAULT


CSS = """
/* The card's own .v2-row is a flex row; these only add what a priced list
   needs -- the amount pushed to the right, and a ruled total. */
.v2-sec#v2Modular .v2-row,.v2-sec#v2Manage .v2-row{display:flex;
  justify-content:space-between;align-items:baseline;gap:12px}
.v2-sec#v2Modular .v2-row.muted{justify-content:flex-start}
.v2-sec#v2Modular .v2-total{border-top:1px solid var(--line,#dfe3ea);
  margin-top:6px;padding-top:8px}
.v2-packs{display:flex;flex-wrap:wrap;gap:8px}
.v2-packs .btn-ghost{white-space:nowrap}
@media (max-width:520px){
  .v2-sec#v2Modular .v2-row{align-items:flex-start}
  .v2-packs .btn-ghost{flex:1 1 100%}
}

/* The module names under "Your plan", one per line. */
.v2-plan-mods .v2-mod-line{margin:2px 0}

/* "Add to your line": name and description on the left, price, any picker,
   then the button. The grid keeps the buttons in a column however long the
   names are, which is what makes the list readable at a glance. */
.v2-sec#v2Add .v2-add-row{display:grid;gap:4px 12px;align-items:center;
  grid-template-columns:1fr auto auto;padding:6px 0}
.v2-sec#v2Add .v2-add-row[data-row="owner_email_bcc"]{
  grid-template-columns:1fr auto auto auto}
.v2-add-t{display:flex;flex-direction:column;gap:2px}
.v2-add-d,.v2-add-n{font-size:13px;color:var(--muted)}
.v2-add-p{white-space:nowrap;font-weight:600}
.v2-add-q{min-width:64px}
@media (max-width:520px){
  .v2-sec#v2Add .v2-add-row,
  .v2-sec#v2Add .v2-add-row[data-row="owner_email_bcc"]{
    grid-template-columns:1fr auto}
  .v2-sec#v2Add .v2-add-t{grid-column:1/-1}
}

/* The call detail, when transcripts are free but audio is not. No lock, no
   PREMIUM badge: it is a thing they can add, not a wall. It sits under the
   transcript, which is the thing they came to read. */
.v2-listen{margin-top:10px;display:flex;align-items:center;justify-content:space-between;
  gap:12px;flex-wrap:wrap;margin:6px 0 2px;font-size:14px}

/* Who an email went to, when it went to more than one person. */
.msg-to{font-size:13px;margin-top:2px}
.msg-to summary{cursor:pointer;color:var(--muted)}
.msg-to ul{margin:4px 0 0;padding-left:18px}

/* A module that is with us for review: where it has got to, where the Add
   button would be. */
.v2-add-s{font-size:13px;color:var(--muted);text-align:right;max-width:16em}
.mod-tag.mod-wait{background:var(--warn-bg,#fdf2d7);color:var(--warn-fg,#7a5b00)}

/* One consent line per tick box, the API's words. */
.vc-add-consent{display:flex;gap:8px;align-items:flex-start;margin:10px 0;
  font-size:14px;line-height:1.45}

/* The Add button on a Modules page row sits beside the tick box label. */
.mod-item{display:flex;align-items:center;gap:10px}
.mod-item .mod-l{flex:1 1 auto}
.mod-add{flex:none}
"""

#: Where the sections go: straight after the minutes section renderV2Bill
#: builds, before the plan section it skips for these customers anyway.
AFTER_MINUTES = '    <div class="v2-msg" id="v2BuyMsg"></div></div>`);'

CALL = (
    '\n  /* Modules: the base, the modules and the extra emails in the'
    "\n     customer's own currency, the packs, and the portal. Empty for"
    "\n     everyone else. */"
    "\n  if (typeof vcModularBill === \"function\") sec.push(...vcModularBill(b));"
    "\n  if (typeof vcModularBought === \"function\") {"
    "\n    const bought = vcModularBought();"
    "\n    if (bought) sec.unshift(bought);"
    "\n  }"
)

#: The script tag goes at the end of the body, with the page's own scripts.
#: Ahead of layout-v2.js, which the page keeps as the LAST script
#: before </body> -- tests/dashboard-layout-v2.test.js holds it to that,
#: and it reads the finished card, so it has to run after this one.
BEFORE = '<script src="/dashboard/layout-v2.js"></script>'

#: The rest of the modular dashboard is four seams in hand-maintained code,
#: each a one-line guard that hands the decision to modular-dash.js and falls
#: back to the line that is there today. They are written as (what the page
#: says now, what it says with the flag on) so that strip() puts every one of
#: them back exactly as it was: a customer who is not on modules must get a
#: byte-for-byte identical page, and with MODULES_BILLING_VIEW=0 so must
#: everybody.
SEAMS = (
    # 1. The plan box: a modular line has no plan package, and its minutes
    #    are the base plus what its modules add.
    (
        '  $("v2Title").textContent = `Your plan: ${p.label}`;\n'
        '  $("v2Sub").textContent = `${p.minutes} minutes a month`'
        ' + (p.package ? ` \u00b7 extra ${p.package.minutes} minutes for'
        ' $${p.package.price_cad}` : "");',

        '  if (!(typeof vcModularPlan === "function"'
        ' && vcModularPlan(d, $("v2Title"), $("v2Sub"), $("v2PlanMods")))) {\n'
        '    $("v2Title").textContent = `Your plan: ${p.label}`;\n'
        '    $("v2Sub").textContent = `${p.minutes} minutes a month`'
        ' + (p.package ? ` \u00b7 extra ${p.package.minutes} minutes for'
        ' $${p.package.price_cad}` : "");\n'
        '  }',
    ),
    # 1b. Where the module names go, under the two lines above.
    (
        '    <p class="panel-sub" id="v2Sub"></p>',
        '    <p class="panel-sub" id="v2Sub"></p>\n'
        '    <div class="panel-sub v2-plan-mods" id="v2PlanMods" hidden></div>',
    ),
    # 2. "Messages, with a text and email summary" is a Canadian sentence.
    #    A US line is voice and email, and the API sends its own wording.
    (
        '  const onPlan = Object.entries(f).filter(([k, x]) =>'
        ' V2_ON_PLAN[k] && v2Usable(x) && !withControl.has(k));\n'
        '  if (onPlan.length) sec.push(`<div class="v2-sec">'
        '<p class="v2-h">On your plan</p>\n'
        '    ${onPlan.map(([k]) => `<div class="v2-row">'
        '${esc(V2_ON_PLAN[k])}</div>`).join("")}</div>`);',

        '  const onPlanWords = typeof vcModularWords === "function"'
        ' ? vcModularWords(d, V2_ON_PLAN) : V2_ON_PLAN;\n'
        '  const onPlan = Object.entries(f).filter(([k, x]) =>'
        ' onPlanWords[k] && v2Usable(x) && !withControl.has(k));\n'
        '  if (onPlan.length) sec.push(`<div class="v2-sec">'
        '<p class="v2-h">On your plan</p>\n'
        '    ${onPlan.map(([k]) => `<div class="v2-row">'
        '${esc(onPlanWords[k])}</div>`).join("")}</div>`);',
    ),
    # 4. Transcripts are free on every plan-key line; Listen is the add-on.
    #    A line with transcripts and no audio takes the UNLOCKED path below,
    #    so the transcript button is drawn for it; only the player is
    #    replaced. Returning early here instead, as this seam first did,
    #    swallowed the transcript along with the player.
    (
        '  if (!last.canSeeRecordings) {',

        '  if (!last.canSeeRecordings && last.canSeeTranscripts !== true) {',
    ),
    # 4b. and in its place, the add-on at its price, or nothing to anyone the
    #     hook does not recognise.
    (
        '  const audio = c.has_recording && c.vapi_call_id\n'
        '    ? `<div class="k">Recording</div>${playerHtml(c, i)}'
        '<div class="admin-note" id="aue${i}"></div>` : "";',

        '  const modListen = typeof vcModularPremium === "function"'
        ' ? vcModularPremium(last, c, i) : null;\n'
        '  const audio = modListen !== null ? ""\n'
        '    : c.has_recording && c.vapi_call_id\n'
        '    ? `<div class="k">Recording</div>${playerHtml(c, i)}'
        '<div class="admin-note" id="aue${i}"></div>` : "";',
    ),
    # 4c. The offer goes under the transcript, not where the player was:
    #     the transcript is the thing they came to read and now get for
    #     free, and ops/website-fix-transcript-button-2026-12-19.md asks
    #     for it in that order.
    (
        '  return note + audio + tx;',

        '  return note + audio + tx + (modListen || "");',
    ),
    # 5. One email row said "To you" however many people it went to.
    (
        '        <b>${who(m)}</b>',
        '        ${(typeof vcModularRecipients === "function"'
        ' && vcModularRecipients(m, who(m))) || `<b>${who(m)}</b>`}',
    ),
)

START = "\n<!--modular-billing:start-->\n"
END = "\n<!--modular-billing:end-->\n"


def _block() -> str:
    return (START
            + f"<style>{CSS}</style>\n"
            + f'<script src="{DASH}"></script>\n'
            + f'<script src="{CLIENT}"></script>'
            + END)


#: Seams that earlier builds applied and this one no longer writes. strip()
#: has to undo them too: the committed page carries whatever the last build
#: put there, and a seam nobody can strip is a seam that survives
#: MODULES_BILLING_VIEW=0 and sits in the page calling a function that is no
#: longer loaded.
#: Each entry is (what an earlier build wrote, what the page said before it),
#: so strip() can put the page back whether it is carrying this build's seams
#: or an older build's.
RETIRED = (
    # The first version of seam 4 returned early, which swallowed the
    # transcript button along with the player. It added these lines.
    ('  const modLock = typeof vcModularPremium === "function"'
     ' ? vcModularPremium(last, c, i) : null;\n'
     '  if (modLock !== null) return reviewBtn + modLock;\n',
     ''),
    # The second drew the offer where the player had been. It now goes under
    # the transcript instead, so these are the lines that build left behind,
    # mapped back to the page's own.
    ('  const modListen = typeof vcModularPremium === "function"'
     ' ? vcModularPremium(last, c, i) : null;\n'
     '  const audio = modListen !== null ? modListen\n'
     '    : c.has_recording && c.vapi_call_id\n',
     '  const audio = c.has_recording && c.vapi_call_id\n'),
)


def strip(src: str) -> str:
    while START in src and END in src:
        a = src.index(START)
        b = src.index(END) + len(END)
        src = src[:a] + src[b:]
    src = src.replace(CALL, "")
    for plain, patched in SEAMS:
        src = src.replace(patched, plain)
    for was, now in RETIRED:
        src = src.replace(was, now)
    return src


def apply(src: str) -> str:
    src = strip(src)
    for what, text in (("the minutes section", AFTER_MINUTES),
                       ("the layout-v2 script tag", BEFORE)):
        if src.count(text) != 1:
            raise PatchProblem(
                f"expected exactly one {what} in dashboard/index.html, found "
                f"{src.count(text)}. MODULES_BILLING_VIEW would have shipped "
                "a flag that renders nothing.")
    # The call first: it sits inside renderV2Bill, which the script tag at
    # the end of the body has nothing to do with.
    src = src.replace(AFTER_MINUTES, AFTER_MINUTES + CALL, 1)
    src = src.replace(BEFORE, _block().lstrip("\n") + "\n" + BEFORE, 1)
    for i, (plain, patched) in enumerate(SEAMS, start=1):
        if src.count(plain) != 1:
            raise PatchProblem(
                f"seam {i} expected exactly one match in dashboard/index.html, "
                f"found {src.count(plain)}. MODULES_BILLING_VIEW would have "
                "shipped a dashboard that is half modular.")
        src = src.replace(plain, patched, 1)
    return src
