#!/usr/bin/env python3
"""
build.py — generate per-vertical pages from index.html.

One source of truth stays index.html. This emits a folder per vertical with
its own <title>, meta description, canonical and OG tags, so each URL is a
real page to a crawler rather than a JavaScript state.

    python build.py

Writes:
    /personal/index.html
    /home-services/index.html
    /restaurants-cafes/index.html
    /clinics-dental/index.html
    /other-businesses/index.html

Run it before every push. The root index.html is left untouched.
"""

import os, re, pathlib, sys

ROOT = pathlib.Path(__file__).parent
SRC = ROOT / "index.html"
SITE = "https://voicecaptures.com"

# The five sector pages were removed on 2026-10-29: one page now serves every
# trade, and the per-vertical copy lived on in five near-identical URLs that
# split the same search traffic. Nothing is generated from index.html any more
# — the sitemap is the only output left.
PAGES = {}


# Files that live at the site root. From a subfolder, a bare filename would
# resolve to /slug/file — so these are rewritten to absolute paths.
ASSETS = ["logo-mark.png", "sample-call.mp3", "personal-bmo.mp3"]


def build_page(src: str, key: str, meta: dict) -> str:
    out = src

    # assets resolve from the root, not the subfolder
    for a in ASSETS:
        out = out.replace(f'src="{a}"', f'src="/{a}"')
        out = out.replace(f'href="{a}"', f'href="/{a}"')

    # anchors that point within the page must survive the path change
    out = out.replace('href="#', 'href="#')

    url = f"{SITE}/{meta['slug']}/"
    out = re.sub(r"<title>.*?</title>", f"<title>{meta['title']}</title>", out, count=1, flags=re.S)
    out = re.sub(r'<meta name="description" content=".*?">',
                 f'<meta name="description" content="{meta["desc"]}">', out, count=1, flags=re.S)
    out = re.sub(r'<link rel="canonical" href=".*?">',
                 f'<link rel="canonical" href="{url}">', out, count=1)
    out = re.sub(r'<meta property="og:url" content=".*?">',
                 f'<meta property="og:url" content="{url}">', out, count=1)
    out = re.sub(r'<meta property="og:title" content=".*?">',
                 f'<meta property="og:title" content="{meta["title"]}">', out, count=1, flags=re.S)
    out = re.sub(r'<meta property="og:description" content=".*?">',
                 f'<meta property="og:description" content="{meta["desc"]}">', out, count=1, flags=re.S)
    out = re.sub(r'<meta name="twitter:title" content=".*?">',
                 f'<meta name="twitter:title" content="{meta["title"]}">', out, count=1, flags=re.S)
    out = re.sub(r'<meta name="twitter:description" content=".*?">',
                 f'<meta name="twitter:description" content="{meta["desc"]}">', out, count=1, flags=re.S)

    # The page tells its own script which vertical to open with, so the right
    # one is selected on first paint rather than after a redirect.
    # The <html> tag also carries data-theme, so a literal match on
    # '<html lang="en">' silently did nothing and every subpage opened on the
    # default vertical. Insert the attribute instead of rewriting the tag.
    out = re.sub(r"<html lang=\"en\"", f'<html lang="en" data-page="{key}"', out, count=1)
    return out


def sitemap(slugs) -> str:
    today = "2026-09-23"
    urls = "".join(
        f"\n  <url><loc>{SITE}/{s}</loc><lastmod>{today}</lastmod>"
        f"<changefreq>monthly</changefreq><priority>{p}</priority></url>"
        for s, p in [("", "1.0")] + [(f"{x}/", "0.9") for x in slugs]
                     + [("pricing/", "0.9"), ("sectors/", "0.9"), ("clinics-and-dental/", "0.9"),
                        ("home-services/", "0.9"), ("restaurants/", "0.9"),
                        ("salons/", "0.9"), ("professional-services/", "0.9"),
                        ("personal-line/", "0.9"),
                        ("persian/", "0.9"),
                        ("playground/", "0.8"), ("faq/", "0.8"),
                        ("win-back/", "0.8"), ("contact/", "0.8"), ("reviews/", "0.7"),
                        ("about/", "0.7"), ("careers/", "0.7"),
                        ("privacy/", "0.3"), ("terms/", "0.3"),
                        ("caller-texts/", "0.3")]
        # /login is deliberately absent: it carries noindex, and asking a
        # crawler to fetch a page we have told it to ignore is a contradiction
        # that costs crawl budget and earns nothing. /demo/ left for the same
        # reason the day it became a redirect to build.voicecaptures.com.

    )
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}\n</urlset>\n'


# Undefined custom properties. `padding: var(--s5)` where --s5 does not exist
# is not an error anywhere: the declaration is simply dropped, so the element
# renders with NO padding and nothing says why. That shipped once -- the call
# player's header sat flush against the card edge -- and the scale really does
# skip 5 (1,2,3,4,6,8,12,16,24). A var() with a fallback is fine; it has one.
def check_vars() -> None:
    import re as _re
    srcs = {}
    for name in ("index.html", "shell.py", "build-pages.py"):
        f = ROOT / name
        if f.exists():
            srcs[name] = f.read_text(encoding="utf-8")
    defined = set()
    for text in srcs.values():
        defined |= set(_re.findall(r"(--[a-z0-9-]+)\s*:\s*[^;]+;", text))
    bad = []
    for name, text in srcs.items():
        for m in _re.finditer(r"var\((--[a-z0-9-]+)\s*(,?)", text):
            if m.group(2):          # has a fallback, so a miss is harmless
                continue
            if m.group(1) not in defined:
                line = text[: m.start()].count("\n") + 1
                bad.append(f"  {name}:{line}  var({m.group(1)})")
    if bad:
        sys.exit("undefined custom properties (the declaration is silently "
                 "dropped):\n" + "\n".join(sorted(set(bad))))


# Share-card guard. A page whose og:image 404s gets no preview at all on
# LinkedIn, Facebook, Slack or iMessage, and nothing in the build says so --
# the page is valid HTML either way, and the caches hold the miss for days.
# Every referenced card must exist, be a PNG or JPEG, and be the 1200x630 the
# og:image:width/height beside it claims.
def check_cards() -> None:
    import re as _re
    want = {}
    for f in sorted(ROOT.glob("*/index.html")) + [ROOT / "index.html"]:
        if not f.exists():
            continue
        text = f.read_text(encoding="utf-8")
        for m in _re.finditer(r'(?:og:image"|twitter:image")\s+content="'
                              r'https://voicecaptures\.com/([^"]+)"', text):
            want.setdefault(m.group(1), set()).add(f.name if f.parent == ROOT
                                                   else f.parent.name + "/")
    bad = []
    for name, pages in sorted(want.items()):
        p = ROOT / name
        where = ", ".join(sorted(pages))
        if not p.exists():
            bad.append(f"  {name} is referenced by {where} but is not in the repo")
            continue
        try:
            from PIL import Image
            with Image.open(p) as im:
                if im.size != (1200, 630):
                    bad.append(f"  {name} is {im.size[0]}x{im.size[1]}, not 1200x630"
                               f" (referenced by {where})")
        except ImportError:
            pass        # Pillow is optional; the existence check still ran.
        except Exception as e:
            bad.append(f"  {name} will not open as an image ({e})")
    if bad:
        sys.exit("share cards:\n" + "\n".join(bad))


# Review notes must never reach a published page. A phrase like "pending
# lawyer review" in a heading, a meta tag, an alt attribute or even an HTML
# comment is visible to anyone who looks, and on the terms and privacy pages it
# undermines the document it sits in. The build fails rather than publish one.
#
# Whole words only: "Depending on your plan" is not "pending". Attribute NAMES
# are not content, so a form's placeholder="..." is fine while the word
# "placeholder" in the text is not. Bracketed fill-ins like [mailing address]
# are caught separately: a placeholder nobody replaced is the thing this guard
# exists for.
import re as _re

BANNED = ["lawyer", "legal review", "draft", "pending", "TODO", "TBD",
          "placeholder", "to be confirmed", "coming shortly", "under review"]
BANNED_PAGES = ["terms", "privacy", "pricing", "caller-texts", "waitlist",
                "win-back", "faq", "home", "demo", "about", "careers",
                "contact", "playground", "install", "persian"]


def _visible_text(html: str) -> str:
    """What a reader or a crawler sees: tags out, attribute values that are
    read aloud (alt, aria-label, title, content) kept in."""
    spoken = " ".join(m.group(1) for m in _re.finditer(
        r'(?:alt|aria-label|title|content)="([^"]*)"', html))
    body = _re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", html, flags=_re.S)
    body = _re.sub(r"<[^>]+>", " ", body)
    return body + " " + spoken


def check_words() -> None:
    bad = []
    for f in sorted(ROOT.glob("*/index.html")) + [ROOT / "index.html"]:
        page = f.parent.name if f.parent != ROOT else "home"
        if page not in BANNED_PAGES:
            continue
        html = f.read_text(encoding="utf-8")
        text = _visible_text(html)
        for word in BANNED:
            if _re.search(r"\b" + _re.escape(word) + r"\b", text, _re.I):
                bad.append(f"  {page}: the word {word!r} is on the published page")
        for m in _re.finditer(r"<!--(.*?)-->", html, _re.S):
            for word in BANNED:
                if _re.search(r"\b" + _re.escape(word) + r"\b", m.group(1), _re.I):
                    bad.append(f"  {page}: {word!r} in an HTML comment "
                               f"(comments ship with the page)")
        for m in _re.finditer(r"\[[a-z][a-z ]{3,40}\]", text):
            bad.append(f"  {page}: unfilled placeholder {m.group(0)!r}")
    if bad:
        sys.exit("review notes on a public page:\n" + "\n".join(sorted(set(bad))))


# Control characters in a built page. The bullet on the minutes notes was
# written as content:"\2022" in a Python string, where \202 is an octal escape
# and the rule rendered U+0082 followed by "2": a tofu box with a stray digit.
# Nothing valid puts a C0 or C1 control character in our HTML or CSS, so the
# build refuses one rather than shipping a glyph nobody can read.
def check_control_chars() -> None:
    bad = []
    for f in sorted(ROOT.glob("*/index.html")) + [ROOT / "index.html"]:
        text = f.read_text(encoding="utf-8")
        for i, ch in enumerate(text):
            o = ord(ch)
            if (o < 0x20 and ch not in "\t\n\r") or 0x80 <= o <= 0x9F:
                where = text[max(0, i - 45):i + 25].replace("\n", " ")
                bad.append(f"  {f.parent.name or 'home'}: U+{o:04X} in ...{where}...")
                break
    if bad:
        sys.exit("control characters in a built page:\n" + "\n".join(bad))


# Mojibake guard. index.html once reached production with every em dash stored
# as "\u00e2\u20ac\u201d" — a UTF-8 em dash that some editor read as cp1252 and
# saved back as UTF-8. It is invisible in most editors and shows up in the
# browser tab, so the build refuses to run rather than copy it into five
# sector pages. If this fires, reopen the file as UTF-8 and save it again.
MOJIBAKE = re.compile(
    "[\u00c2\u00c3\u00e2][\u0080-\u00ff\u20ac\u2122\u2013\u2014"
    "\u2018\u2019\u201c\u201d\u0153\u017e]")


def check_encoding(raw: bytes, src: str) -> None:
    if raw[:3] == b"\xef\xbb\xbf":
        sys.exit("index.html starts with a UTF-8 BOM — save it as UTF-8 "
                 "without BOM and run again.")
    hits = MOJIBAKE.findall(src)
    if hits:
        sys.exit(f"index.html contains {len(hits)} mis-encoded character(s), "
                 f"e.g. {hits[0]!r} — it was saved as cp1252. Reopen it as "
                 "UTF-8, fix those, and run again.")


def stamp_assets() -> None:
    """Write each long-cached script's content hash into every page that loads it.

    They are served with a long max-age, so without a version in the URL a
    browser will keep an old copy beside new HTML. That shipped once: the voice
    panel the hero was meant to replace came back on a live screen.

    The search thumbnails go the same way. They are written into the search
    index as IMG+"name.webp", never as a src= attribute, so correcting one is
    invisible to anyone holding a cached copy unless the URL moves with it.
    """
    import stamp

    pages = sorted(ROOT.glob("**/*.html"))
    for asset in stamp.ASSETS:
        stamp.stamp(ROOT / asset, pages)
    stamp.stamp_search_images(pages)


# --------------------------------------------------- modular schema ----
# index.html is hand-maintained, so its Organization schema cannot branch on
# a build flag the way the generated pages do. These two rewrites do it at
# build time, and only with MODULAR_PRICING on: with it off nothing here
# runs and index.html is left exactly as committed.
#
# They are exact-match replacements that assert they matched once. If someone
# reformats that JSON-LD, this fails loudly at build time rather than
# silently leaving the home page saying Canada while the pricing page, the
# sector pages and the waitlist all say Canada and the United States.
import demo_gate
import announcements
import review_reward
import billing_modular
import dashboard_look
import dashboard_modules
import testimonials

# The self-serve origin, the same one build-pages.py writes into links. Read
# from there rather than repeated, so there is still one place it is written.
DEMO_HOST = re.search(
    r'^DEMO = "([^"]+)"',
    (ROOT / "build-pages.py").read_text(encoding="utf-8"),
    re.M).group(1)

MODULAR_PRICING_ON = os.environ.get("MODULAR_PRICING", "").strip().lower() in (
    "1", "true", "yes", "on")

AREA_SWAPS = [
    # the Organization
    ('"areaServed": {"@type": "Country", "name": "Canada"},',
     '"areaServed": [{"@type": "Country", "name": "Canada"}, '
     '{"@type": "Country", "name": "United States"}],'),
    # the sales contact point, which takes bare country codes
    ('"areaServed": "CA",', '"areaServed": ["CA", "US"],'),
]


def apply_modular_schema(src: str) -> str:
    """Widen the home page's areaServed to both countries. Flag-on only.

    Idempotent: building twice with the flag on is an ordinary thing to do
    (a preview branch carries the widened index.html and gets rebuilt), so a
    value that is already widened is a success, not a failure. What stays an
    error is finding neither form -- that means the JSON-LD was reformatted
    and the swap would quietly do nothing, leaving the home page saying
    Canada while every other surface says both countries.
    """
    for old, new in AREA_SWAPS:
        if src.count(new) and not src.count(old):
            continue                       # already widened by an earlier run
        n = src.count(old)
        if n != 1:
            sys.exit(f"MODULAR_PRICING: expected exactly one {old!r} in "
                     f"index.html, found {n}, and no widened form either. "
                     "The schema was reformatted; update AREA_SWAPS in "
                     "build.py to match.")
        src = src.replace(old, new)
    return src


def main():
    if not SRC.exists():
        sys.exit("index.html not found — run this from the site repo root.")
    raw = SRC.read_bytes()
    src = SRC.read_text(encoding="utf-8")
    check_encoding(raw, src)
    check_vars()
    check_cards()
    check_words()
    check_control_chars()

    # With the flag on the home page serves both countries, so index.html is
    # rewritten on disk as well as in the pages built from it. Throw the
    # preview away afterwards with `git checkout -- index.html`.
    if MODULAR_PRICING_ON:
        src = apply_modular_schema(src)
        SRC.write_text(src, encoding="utf-8")
        print("  index.html  (areaServed widened: MODULAR_PRICING on)")

    # The demo gate, same arrangement: index.html is hand-maintained, so the
    # block goes in at build time and only with the flag on. Idempotent, for
    # the same reason the schema swap is -- a preview branch carries the
    # patched file and gets rebuilt.
    if demo_gate.enabled():
        # Strip first: the block is replaced on every build, never appended
        # to and never skipped because an older one is already sitting there.
        src = demo_gate.strip(src)
        marker = "</body>"
        if src.count(marker) != 1:
            sys.exit(f"DEMO_GATE: expected exactly one {marker} in "
                     f"index.html, found {src.count(marker)}.")
        src = src.replace(
            marker,
            demo_gate.block("en", DEMO_HOST, "home") + marker)
        SRC.write_text(src, encoding="utf-8")
        print("  index.html  (demo gate written: DEMO_GATE on)")
    else:
        # Same again: DEMO_GATE=0 is the documented way to take the gate
        # down, so it has to remove what a previous build put in.
        out = demo_gate.strip(src)
        if out != src:
            SRC.write_text(out, encoding="utf-8")
            print("  index.html  (DEMO_GATE off: gate removed)")

    # Testimonials, same arrangement again: approved reviews come from the
    # dashboard's feed, committed as reviews/approved.json, and the section
    # goes into the hand-maintained home page at build time. Strip first, so
    # a rebuild replaces the section instead of stacking a second one.
    # Off is a way back, not just "do nothing": once a section has been
    # committed, a build that skips this block would leave it on the page and
    # TESTIMONIALS=0 would quietly do nothing at all.
    if not testimonials.enabled():
        bare = testimonials.strip(src)
        if bare != src:
            SRC.write_text(bare, encoding="utf-8")
            print("  index.html  (TESTIMONIALS off: the section taken out)")
            src = bare
    if testimonials.enabled():
        src = testimonials.strip(src)
        reviews = testimonials.load()
        before, after = testimonials.carousel(reviews)
        if before:
            # The reviews join the customer story rather than starting a
            # section of their own: slide one is the Over The Vines case
            # study, untouched, and each approved review follows it. The
            # wrapper is opened before that card and closed at the end of the
            # section, so with nothing approved not a byte of this page moves.
            open_at = '<div class="tm-card">'
            # After the case study card closes, not inside it: this is the
            # wrap's own close, the last one before </section>.
            shut_at = "\n  </div>\n</section>"
            story = src.index('<section class="tm" id="story">')
            tail = src.index("</section>", story) + len("</section>")
            chunk = src[story:tail]
            if chunk.count(open_at) != 1 or chunk.count(shut_at) != 1:
                sys.exit("TESTIMONIALS: the customer story in index.html is "
                         "not the shape this expects (one .tm-card, one "
                         "close). Carousel not written.")
            chunk = chunk.replace(open_at, before + open_at, 1)
            # No whitespace of its own on either side: strip() takes the
            # markers and what is between them, so a build with reviews and
            # a build without leave index.html byte-identical. The first cut
            # added a newline here and every rebuild left another blank line
            # behind in the source page.
            chunk = chunk.replace(shut_at, after + shut_at, 1)
            src = src[:story] + chunk + src[tail:]
            print(f"  index.html  ({len(reviews)} review(s) in the customer "
                  "story carousel: TESTIMONIALS on)")
        else:
            # Nothing approved yet. Not an error: it is every build until the
            # first review clears the queue, and the story reads exactly as
            # it was written by hand.
            print("  index.html  (TESTIMONIALS on, but no approved reviews "
                  "in the feed — the story is left as it is)")
        SRC.write_text(src, encoding="utf-8")

    # Announcements on the legacy dashboard. Same arrangement again: the
    # page is hand-maintained, so the mount, the stylesheet and the script
    # tag go in at build time and the committed page stays as it is with the
    # flag off.
    if announcements.enabled():
        page = announcements.PAGE
        before = page.read_text(encoding="utf-8")
        try:
            after = announcements.apply(before)
        except announcements.PatchProblem as e:
            sys.exit(f"ANNOUNCEMENTS: {e}")
        if after != before:
            page.write_text(after, encoding="utf-8")
        print("  dashboard/index.html  (ANNOUNCEMENTS on)")

    # The review ask, same arrangement again. Off by default until the
    # Dashboard's FEATURE_REVIEW_REWARD and the endpoints are live; with it
    # off the page is byte for byte what it is today.
    page = review_reward.PAGE
    before = page.read_text(encoding="utf-8")
    try:
        after = (review_reward.apply(before) if review_reward.enabled()
                 else review_reward.strip(before))
    except review_reward.PatchProblem as e:
        sys.exit(f"REVIEW_REWARD: {e}")
    if after != before:
        page.write_text(after, encoding="utf-8")
        print("  dashboard/index.html  (REVIEW_REWARD "
              + ("on" if review_reward.enabled() else "off: the ask taken out") + ")")

    # The modular Billing card, same arrangement, same page.
    page = billing_modular.PAGE
    before = page.read_text(encoding="utf-8")
    if billing_modular.enabled():
        try:
            after = billing_modular.apply(before)
        except billing_modular.PatchProblem as e:
            sys.exit(f"MODULES_BILLING_VIEW: {e}")
        if after != before:
            page.write_text(after, encoding="utf-8")
        print("  dashboard/index.html  (MODULES_BILLING_VIEW on)")
    else:
        # Off means OFF, not "skipped". The card is in the committed page
        # now, so a build with the flag off has to take it out again --
        # otherwise MODULES_BILLING_VIEW=0 would quietly leave it there and
        # the documented way down would not work.
        after = billing_modular.strip(before)
        if after != before:
            page.write_text(after, encoding="utf-8")
            print("  dashboard/index.html  (MODULES_BILLING_VIEW off: card removed)")

    # The Modules card, same page again: what is on the line, and asking for
    # a change. Behind the Dashboard's own flag name.
    if dashboard_modules.enabled():
        page = dashboard_modules.PAGE
        before = page.read_text(encoding="utf-8")
        try:
            after = dashboard_modules.apply(before)
        except dashboard_modules.PatchProblem as e:
            sys.exit(f"DASHBOARD_MODULES: {e}")
        if after != before:
            page.write_text(after, encoding="utf-8")
        print("  dashboard/index.html  (DASHBOARD_MODULES on)")

    # The website's look on the dashboard (one page at a time). Off removes
    # the tag again, like MODULES_BILLING_VIEW.
    page = dashboard_look.PAGE
    before = page.read_text(encoding="utf-8")
    if dashboard_look.enabled():
        try:
            after = dashboard_look.apply(before)
        except dashboard_look.PatchProblem as e:
            sys.exit(f"DASHBOARD_SITE_LOOK: {e}")
        print("  dashboard/index.html  (DASHBOARD_SITE_LOOK on)")
    else:
        after = dashboard_look.strip(before)
    if after != before:
        page.write_text(after, encoding="utf-8")

    for key, meta in PAGES.items():
        folder = ROOT / meta["slug"]
        folder.mkdir(exist_ok=True)
        (folder / "index.html").write_text(build_page(src, key, meta), encoding="utf-8")
        print(f"  {meta['slug']}/index.html")

    (ROOT / "sitemap.xml").write_text(
        sitemap([m["slug"] for m in PAGES.values()]), encoding="utf-8")
    print("  sitemap.xml")

    # The ChatGPT product feed, from the same pricing_data the pages render
    # from, so a price change cannot leave the feed disagreeing with /pricing/.
    import build_feed
    build_feed.write()
    # Last, so every page just written gets the current hash.
    stamp_assets()
    print(f"\n{len(PAGES)} pages built from index.html.")


if __name__ == "__main__":
    main()
