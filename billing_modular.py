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

START = "\n<!--modular-billing:start-->\n"
END = "\n<!--modular-billing:end-->\n"


def _block() -> str:
    return (START
            + f"<style>{CSS}</style>\n"
            + f'<script src="{CLIENT}"></script>'
            + END)


def strip(src: str) -> str:
    while START in src and END in src:
        a = src.index(START)
        b = src.index(END) + len(END)
        src = src[:a] + src[b:]
    return src.replace(CALL, "")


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
    return src
