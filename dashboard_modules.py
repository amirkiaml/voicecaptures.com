"""The Modules card on the dashboard, behind DASHBOARD_MODULES.

The flag has the Dashboard's name on purpose: their modules-dashboard.js
reads DASHBOARD_MODULES too, and both routes 404 while theirs is off. One
name, one switch to think about.

A modular customer can see what is on their line and ask for a change. It is
a request, not a purchase: the Dashboard files it and Amir applies it by
hand, which their own TODO says stays true until self-serve checkout can add
and remove subscription items. The page says so.

Flag off -- the default -- and dashboard/index.html is what it is today: the
card, the stylesheet, the <script> tag and the one call in load() are all
injected at build time, and dashboard/modules.js sits unreferenced.
"""

import os
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent
PAGE = ROOT / "dashboard" / "index.html"
CLIENT = "/dashboard/modules.js"


class PatchProblem(Exception):
    """The page moved. Stop, rather than ship a flag that renders nothing."""


def enabled() -> bool:
    return os.environ.get("DASHBOARD_MODULES", "").strip().lower() in (
        "1", "true", "yes", "on")


CSS = """
.mod-base{margin:0 0 12px;color:#6b7280;font-size:14px}
.mod-list{list-style:none;margin:0;padding:0}
.mod-item{border-top:1px solid var(--line,#dfe3ea)}
.mod-item:first-child{border-top:0}
.mod-l{display:flex;align-items:flex-start;gap:12px;padding:12px 0;
  cursor:pointer}
.mod-item[aria-disabled="true"] .mod-l{cursor:default;opacity:.65}
.mod-l input{margin:3px 0 0;width:18px;height:18px;flex:0 0 auto}
.mod-t{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}
.mod-d,.mod-n{display:block;color:#6b7280;font-size:13px;line-height:1.5;
  margin-top:2px}
.mod-n{font-size:12px}
.mod-p{flex:0 0 auto;font-weight:700;white-space:nowrap}
/* The tags say things like "Not available in your country yet", which is
   wider than a phone: they wrap rather than push the card sideways. */
.mod-tag{display:inline-block;background:#E8EEFB;border-radius:999px;
  padding:1px 8px;font-size:11px;font-weight:700;letter-spacing:.02em;
  text-transform:uppercase}
/* "Coming soon" and "not in your country" are not good news, so they do not
   borrow the tint that says a module is on. */
.mod-no{background:#f1f3f5;color:#6b7280}
.mod-ask{border-top:1px solid var(--line,#dfe3ea);margin-top:8px;
  padding-top:12px}
.mod-sum{margin:0 0 4px}
.mod-note{margin:4px 0 0;color:#6b7280;font-size:13px;line-height:1.5}
@media (max-width:520px){
  .mod-l{flex-wrap:wrap}
  /* 100% plus padding is wider than the row unless the padding counts
     inside it: without this the card scrolls sideways on a phone. */
  .mod-p{width:100%;padding-left:30px;box-sizing:border-box}
}
"""

#: The card goes after Billing: what you pay, then what you are paying for.
AFTER_CARD = """  <div class="card v2" id="v2Bill" hidden>
    <div id="v2BillBody"></div>
  </div>"""

CARD = """
<!--dashboard-modules:card-->
  <div class="card v2" id="modCard" hidden>
    <div id="modMount"></div>
  </div>
<!--/dashboard-modules:card-->"""

#: Beside the other loads that run once there is a session.
CALL_AFTER = "    loadV2();"
CALL = '\n    if (typeof loadModules === "function") loadModules();'

#: Ahead of layout-v2.js, which the page keeps as the LAST script
#: before </body> -- tests/dashboard-layout-v2.test.js holds it to that,
#: and it reads the finished card, so it has to run after this one.
BEFORE = '<script src="/dashboard/layout-v2.js"></script>'

START = "\n<!--dashboard-modules:start-->\n"
END = "\n<!--dashboard-modules:end-->\n"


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
    return src.replace(CARD, "").replace(CALL, "")


def apply(src: str) -> str:
    src = strip(src)
    for what, text in (("the billing card", AFTER_CARD),
                       ("the loadV2() call", CALL_AFTER),
                       ("the layout-v2 script tag", BEFORE)):
        if src.count(text) != 1:
            raise PatchProblem(
                f"expected exactly one {what} in dashboard/index.html, found "
                f"{src.count(text)}. DASHBOARD_MODULES would have shipped a "
                "flag that renders nothing.")
    src = src.replace(AFTER_CARD, AFTER_CARD + CARD, 1)
    src = src.replace(CALL_AFTER, CALL_AFTER + CALL, 1)
    src = src.replace(BEFORE, _block().lstrip("\n") + "\n" + BEFORE, 1)
    return src
