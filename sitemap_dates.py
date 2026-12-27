"""The <lastmod> dates in sitemap.xml, moved only by a real change.

Google uses lastmod only while it is consistently accurate. File dates and
commit dates are not: the header, the footer and the stylesheet are written
into every page, so one new menu item would "change" all twenty of them.

So each page is reduced to what a reader or a crawler would call its content
-- title, description, structured data and the words between the header and
the footer -- and hashed. sitemap-dates.json keeps the hash and the date it
was first seen. Same hash, same date.

/reviews/ has no date on purpose, and approved reviews do not count towards
the home page's. reviews-sync rebuilds both every time a review is approved
or withdrawn, and that job may push only the pages themselves: a sitemap that
moved with them would trip its allow-list and hold up a takedown.
"""
import datetime
import hashlib
import html
import json
import re
from pathlib import Path

import testimonials

ROOT = Path(__file__).resolve().parent
STORE = ROOT / "sitemap-dates.json"
UNDATED = ("reviews/",)


def content(page: str) -> str:
    """What the page says, without the parts every page shares."""
    page = testimonials.strip(page)
    out = []
    for pat in (r"<title>(.*?)</title>",
                r'<meta name="description" content="(.*?)"'):
        m = re.search(pat, page, re.S)
        out.append(m.group(1) if m else "")
    for block in re.findall(
            r'<script type="application/ld\+json">(.*?)</script>', page, re.S):
        out.append(json.dumps(json.loads(block), sort_keys=True))
    body = page[page.index("<body"):]
    if "</header>" in body:
        body = body.split("</header>", 1)[1]
    body = body.split("<footer", 1)[0]
    body = re.sub(r"<!--.*?-->", " ", body, flags=re.S)
    body = re.sub(r"<(script|style)\b.*?</\1>", " ", body, flags=re.S)
    out.append(html.unescape(re.sub(r"<[^>]+>", " ", body)))
    return re.sub(r"\s+", " ", "\n".join(out)).strip()


def digest(page: str) -> str:
    return hashlib.sha256(content(page).encode("utf-8")).hexdigest()[:16]


def update(store: dict, pages: dict, today: str) -> dict:
    """{path: html} against the last known hashes. Pure, so it is testable."""
    out = {}
    for path, page in pages.items():
        d = digest(page)
        old = store.get(path)
        out[path] = old if old and old["hash"] == d else {
            "hash": d, "date": today}
    return out


def dates(paths) -> dict:
    """{path: date} for the sitemap, writing back whatever moved."""
    store = json.loads(STORE.read_text(encoding="utf-8")) if STORE.exists() else {}
    pages = {p: (ROOT / p / "index.html").read_text(encoding="utf-8")
             for p in paths if p not in UNDATED}
    new = update(store, pages, datetime.date.today().isoformat())
    if new != store:
        STORE.write_text(json.dumps(new, indent=2, sort_keys=True) + "\n",
                         encoding="utf-8")
    return {p: v["date"] for p, v in new.items()}
