"""Announcements on the legacy dashboard, behind the ANNOUNCEMENTS flag.

Legacy and hand-built lines never went through self-serve, so their owners
see none of the product news that reaches the new dashboard. The Dashboard
sends announcements to a "Legacy and hand-built lines" audience; this puts
them on dashboard/index.html.

Flag off -- the default -- and the page is byte for byte what it is today:
the mount point, the stylesheet and the <script> tag are all injected at
build time, and dashboard/announcements.js sits in the repo unreferenced.

The client is a committed file rather than inlined markup because it is a
hundred lines of behaviour (read receipts, dismissal, link rules) that
deserves to be read and tested as a file. This module only puts it on the
page and gives it somewhere to render.
"""

import os
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent
PAGE = ROOT / "dashboard" / "index.html"
CLIENT = "/dashboard/announcements.js"


class PatchProblem(Exception):
    """The page moved under us. Better to stop than to ship a flag that
    silently does nothing."""


def enabled() -> bool:
    return os.environ.get("ANNOUNCEMENTS", "").strip().lower() in (
        "1", "true", "yes", "on")


CSS = """
/* The page's cards are .card; these borrow that and add only what the
   announcement needs. The banner is tinted, not red: it is news, not a
   fault, and the dashboard already uses red for a paused line. */
.anc{position:relative}
.anc-banner{background:var(--tint,#E8EEFB);border:1px solid var(--line,#dfe3ea)}
.anc-top{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.anc-top h3{margin:0;font-size:17px;line-height:1.35}
.anc-when{color:#6b7280;font-size:13px}
.anc-new{background:#1d4ed8;color:#fff;border-radius:999px;padding:1px 8px;
  font-size:11px;font-weight:700;letter-spacing:.02em;text-transform:uppercase}
.anc-body{margin:8px 0 0;white-space:pre-wrap;line-height:1.55}
.anc-link{display:inline-block;margin-top:10px;font-weight:600}
.anc-x{position:absolute;top:10px;right:10px;border:0;background:transparent;
  font-size:22px;line-height:1;cursor:pointer;color:#6b7280;padding:4px 8px}
.anc-x:hover{color:#111827}
.anc-list h2{margin:0 0 4px;font-size:15px;display:flex;align-items:center;
  gap:8px}
.anc-count{background:#1d4ed8;color:#fff;border-radius:999px;min-width:20px;
  text-align:center;padding:0 6px;font-size:12px}
.anc-item{border-top:1px solid var(--line,#dfe3ea);padding:12px 0;
  position:relative}
.anc-item summary{cursor:pointer;list-style:none}
.anc-item summary::-webkit-details-marker{display:none}
/* A row that opens should look like one: the default marker is hidden to
   keep the title line tidy, so the caret is drawn back in at the end. */
.anc-item{position:relative}
.anc-item summary .anc-top{padding-right:22px}
.anc-item summary .anc-top::after{content:"\25be";position:absolute;right:2px;
  top:12px;color:#6b7280;transition:transform .15s}
.anc-item[open] summary .anc-top::after{transform:rotate(180deg)}
.anc-item[data-unread] summary h3{font-weight:800}
@media (max-width:560px){.anc-x{top:6px;right:4px}}
"""

#: Where the mount goes: straight after the dashboard's own header, above
#: every card, so an announcement is the first thing on the page.
MOUNT_AFTER = "  </header>"

#: load() already calls loadCallbacks() and loadV2() once the dashboard has
#: answered and the visitor is known to be signed in. The announcements call
#: belongs in exactly that spot: earlier and it would fire before there is a
#: session, which sends people to the login page.
CALL_AFTER = "    loadV2();"

START = "\n<!--announcements:start-->\n"
END = "\n<!--announcements:end-->\n"


def _block() -> str:
    return (START
            + f"<style>{CSS}</style>\n"
            + '<div id="ancMount"></div>\n'
            + f'<script src="{CLIENT}" defer></script>'
            + END)


def strip(src: str) -> str:
    while START in src and END in src:
        a = src.index(START)
        b = src.index(END) + len(END)
        src = src[:a] + src[b:]
    return src.replace("\n    loadAnnouncements();", "")


def apply(src: str) -> str:
    """Put the mount, the stylesheet and the call into the page.

    Strip first, so building twice replaces rather than stacks, and so a
    preview branch carrying a built page can be rebuilt.
    """
    src = strip(src)
    if src.count(MOUNT_AFTER) != 1:
        raise PatchProblem(
            f"expected exactly one {MOUNT_AFTER!r} in dashboard/index.html, "
            f"found {src.count(MOUNT_AFTER)}. The page's header moved; "
            "ANNOUNCEMENTS would have shipped a flag that renders nothing.")
    if src.count(CALL_AFTER) != 1:
        raise PatchProblem(
            f"expected exactly one {CALL_AFTER!r} in dashboard/index.html, "
            f"found {src.count(CALL_AFTER)}. load() no longer calls loadV2() "
            "where it did; the announcements call needs a new home next to "
            "the other post-sign-in loads.")
    src = src.replace(MOUNT_AFTER, MOUNT_AFTER + _block(), 1)
    src = src.replace(CALL_AFTER, CALL_AFTER + "\n    loadAnnouncements();", 1)
    return src
