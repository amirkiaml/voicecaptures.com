"""The dashboard in the website's look, behind DASHBOARD_SITE_LOOK (default off).

Flag off -- the default -- and dashboard/index.html is what it is today: the
one <script> tag for dashboard/site-look.js is injected at build time, just
ahead of layout-v2.js (which must stay the last script), and taken out again
by a build with the flag off.

Visual only: see the header of dashboard/site-look.js.
"""

import os
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent
PAGE = ROOT / "dashboard" / "index.html"
TAG = '<script src="/dashboard/site-look.js"></script>\n'
ANCHOR = '<script src="/dashboard/layout-v2.js"></script>'

DEFAULT = False


class PatchProblem(Exception):
    """The page moved. Stop, rather than ship a flag that renders nothing."""


def enabled() -> bool:
    v = os.environ.get("DASHBOARD_SITE_LOOK", "").strip().lower()
    if v in ("0", "false", "no", "off"):
        return False
    if v in ("1", "true", "yes", "on"):
        return True
    return DEFAULT


def apply(html: str) -> str:
    if TAG in html:
        return html
    if html.count(ANCHOR) != 1:
        raise PatchProblem("layout-v2.js script tag not found exactly once")
    return html.replace(ANCHOR, TAG + ANCHOR)


def strip(html: str) -> str:
    return html.replace(TAG, "")
