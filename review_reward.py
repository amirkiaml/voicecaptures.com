"""The review request and its form, behind the REVIEW_REWARD flag.

The dashboard asks a customer for a review once their line has been live a
few days and has answered some real calls, and credits 50 bonus minutes for
leaving one -- whatever it says. The email that asks went out on 20 December
and landed on a dashboard with nothing on it, which is what this fixes.

Flag off -- the default -- and dashboard/index.html is byte for byte what it
is today: the mount, the stylesheet and the <script> tag all go in at build
time, and dashboard/review-reward.js sits in the repo unreferenced.

Both dashboards
---------------
The same page serves a customer on modules and a legacy tenant, and both are
asked for a review on the same terms, so nothing here is scoped by plan. The
banner sits above the tabs, where the announcements banner sits, so it is
the first thing either of them sees.

What this module does NOT decide
--------------------------------
Who is asked, when they are asked again, how many minutes are credited and
what the consent sentence says are all the Dashboard's, and arrive in its
answer. This module puts a form on the page and sends back what was typed.
A build cannot know whether a particular customer is due to be asked, and a
page that guessed would ask the wrong people.
"""

import os
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent
PAGE = ROOT / "dashboard" / "index.html"
CLIENT = "/dashboard/review-reward.js"

#: On since 20 December 2026. The routes are live (TorontoLeads #308) and the
#: client is written against them.
#:
#: The default is here rather than in whoever remembers the variable, for the
#: reason the testimonials flag needed the same: this page is generated, and
#: a build.py run without REVIEW_REWARD=1 strips the ask back out. With the
#: default off, the next ordinary build would quietly take it off the
#: dashboard again.
DEFAULT = True


class PatchProblem(Exception):
    """The page moved under us. Better to stop than to ship a flag that
    silently does nothing."""


def enabled() -> bool:
    v = os.environ.get("REVIEW_REWARD", "").strip().lower()
    if v in ("0", "false", "no", "off"):
        return False
    if v in ("1", "true", "yes", "on"):
        return True
    return DEFAULT


CSS = """
/* The page's own cards are .card; this borrows that and adds only what the
   ask needs. Tinted, never red: it is a favour being asked, not a fault. */
.rvw{position:relative;background:var(--tint,#E8EEFB);border:1px solid var(--line,#dfe3ea)}
.rvw h3{margin:0 0 4px;font-size:17px;line-height:1.35}
.rvw p{margin:0;line-height:1.55}
.rvw-sub{color:#4b5563;font-size:14px}
.rvw-acts{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
.rvw-x{position:absolute;top:10px;right:10px;border:0;background:transparent;
  font-size:22px;line-height:1;cursor:pointer;color:#6b7280;padding:4px 8px}
.rvw-x:hover{color:#111827}

/* The form. One column, because every field is short and a dashboard is
   read on a phone as often as a laptop. */
.rvw-form{display:grid;gap:12px;margin-top:14px}
.rvw-f{display:grid;gap:4px}
.rvw-f span{font-size:13px;font-weight:600}
.rvw-f input,.rvw-f textarea{font:inherit;padding:10px 12px;border-radius:10px;
  border:1px solid var(--line,#dfe3ea);background:var(--card,#fff);color:inherit;
  width:100%;box-sizing:border-box}
.rvw-f textarea{min-height:96px;resize:vertical}
.rvw-two{display:grid;gap:12px;grid-template-columns:1fr 1fr}
@media (max-width:560px){.rvw-two{grid-template-columns:1fr}}

/* The stars are radio buttons: one choice, arrow keys, and a name a screen
   reader can read. The glyph is painted over the input, not in place of it. */
.rvw-stars{display:flex;gap:4px;align-items:center}
.rvw-star{position:relative;width:34px;height:34px;display:inline-grid;place-items:center;
  cursor:pointer;font-size:26px;line-height:1;color:#c7ccd6}
.rvw-star input{position:absolute;inset:0;opacity:0;margin:0;cursor:pointer}
.rvw-star:has(input:focus-visible){outline:2px solid #1d4ed8;outline-offset:2px;border-radius:8px}
.rvw-star.on{color:#1d4ed8}
.rvw-rate{font-size:13px;color:#4b5563;margin-left:6px}

/* The consent line. The Dashboard sends the words; this only lays them out,
   so what somebody agreed to is what was recorded. */
.rvw-consent{display:flex;gap:10px;align-items:flex-start;font-size:14px;line-height:1.5}
.rvw-consent input{margin-top:3px;flex:0 0 auto}
.rvw-note{font-size:13px;color:#4b5563}
.rvw-msg{font-size:14px;margin-top:10px;min-height:1.2em}
.rvw-msg.bad{color:#b42318}
.rvw-msg.good{color:#15803d}

/* In the site look the card is the site's: 24px corners, the soft shadow,
   Manrope, and the blue pill for the one button that submits. */
html.dv2.sl .rvw{border-radius:var(--sl-r,24px);box-shadow:var(--sl-shadow);
  background:var(--sl-fblue);border-color:transparent;
  font-family:Manrope,'DM Sans',system-ui,sans-serif}
html.dv2.sl .rvw .btn{border-radius:var(--sl-pill,999px);border:0;font-weight:700;
  padding:12px 22px}
html.dv2.sl .rvw .btn-ghost{background:transparent;border:2px solid var(--sl-blue,#2563EB);
  color:var(--sl-blue,#2563EB)}
html.dv2.sl .rvw-f input,html.dv2.sl .rvw-f textarea{border-radius:12px}
"""

#: Above every card, where the announcements banner goes: a customer who is
#: being asked for a favour should not have to scroll to find the ask.
MOUNT_AFTER = "  </header>"

#: load() calls loadV2() once the dashboard has answered and the visitor is
#: known to be signed in. Earlier than that and the call fires without a
#: session, which sends people to the login page.
CALL_AFTER = "    loadV2();"

START = "\n<!--review-reward:start-->\n"
END = "\n<!--review-reward:end-->\n"


def _block() -> str:
    return (START
            + f"<style>{CSS}</style>\n"
            + '<div id="rvwMount"></div>\n'
            + f'<script src="{CLIENT}" defer></script>'
            + END)


def strip(src: str) -> str:
    while START in src and END in src:
        a = src.index(START)
        b = src.index(END) + len(END)
        src = src[:a] + src[b:]
    return src.replace("\n    loadReviewAsk();", "")


def apply(src: str) -> str:
    """Put the mount, the stylesheet and the call into the page.

    Strip first, so building twice replaces rather than stacks.
    """
    src = strip(src)
    if src.count(MOUNT_AFTER) != 1:
        raise PatchProblem(
            f"expected exactly one {MOUNT_AFTER!r} in dashboard/index.html, "
            f"found {src.count(MOUNT_AFTER)}")
    if src.count(CALL_AFTER) != 1:
        raise PatchProblem(
            f"expected exactly one {CALL_AFTER!r} in dashboard/index.html, "
            f"found {src.count(CALL_AFTER)}")
    src = src.replace(MOUNT_AFTER, MOUNT_AFTER + _block(), 1)
    return src.replace(CALL_AFTER, CALL_AFTER + "\n    loadReviewAsk();", 1)
