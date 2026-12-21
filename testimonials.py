"""The testimonials section: approved reviews, published from the dashboard.

Behind the TESTIMONIALS build flag, ON since 20 December 2026.
TESTIMONIALS=0 python3 build.py takes the section back out.

The flag is on ahead of the first review rather than because of one: no
review has cleared the approval queue yet, so the committed feed is empty and
this module writes nothing. It is on so that the day a review is published
the section appears with it, instead of waiting on somebody remembering a
build flag.

The default lives here rather than in whoever remembers to set the variable:
the home page is generated, so with the default off the next ordinary build
would quietly take the testimonials down again.

Where the reviews come from
---------------------------
The dashboard runs the whole review programme: it asks a customer once the
line has been live a few days, takes the rating and the words, records the
consent they ticked, credits the bonus minutes, and holds everything in an
approval queue that only Amir can release. None of that is the website's
business. The website reads the far end of it -- the approved ones -- from a
JSON feed, committed here as reviews/approved.json the way the module catalog
is, so a build is reproducible and works with no network.

The disclosure line
-------------------
Every published testimonial carries:

    Received bonus minutes for leaving a review.

A reviewer is given 50 bonus minutes for leaving an honest review of any
rating, and an incentive that is not disclosed is a deceptive testimonial
under the FTC's rule on reviews and endorsements, and under the Competition
Bureau's rules here. It is rendered next to the review, by this module, from
one constant -- not written into each review by whoever approves it, where it
could be edited out one card at a time.

So a review is published with the line or it is not published. There is no
flag for turning it off, and `incentive: false` in the feed is the only thing
that removes it: that is for a future review left with no reward at all, not
a way to drop the disclosure from a rewarded one.

What this module does NOT do
----------------------------
It does not fetch anything, approve anything, or know who left a review. It
renders what the feed says is approved, and it refuses to render a review
missing the parts a reader needs to judge it.
"""

import html
import json
import os
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent
# REVIEWS_FEED points the build at another feed file, for a test that needs a
# feed the committed one does not carry. Unset in every real build.
FEED_PATH = pathlib.Path(
    os.environ.get("REVIEWS_FEED") or ROOT / "reviews" / "approved.json")

#: Rendered under every testimonial. One constant, one place.
DISCLOSURE = "Received bonus minutes for leaving a review."

#: The feed shape this module reads. The dashboard writes it; the brief in
#: ops/ carries the contract.
SCHEMA = 1


class FeedProblem(Exception):
    """Say what is wrong with the feed, rather than publish a broken quote."""


#: On since 20 December 2026, with an empty feed. The environment can force
#: it either way, for a preview and for the way back.
DEFAULT = True


def enabled() -> bool:
    v = os.environ.get("TESTIMONIALS", "").strip().lower()
    if v in ("0", "false", "no", "off"):
        return False
    if v in ("1", "true", "yes", "on"):
        return True
    return DEFAULT


def _rel(path):
    try:
        return path.relative_to(ROOT)
    except ValueError:
        return path


def load(path=None) -> list:
    """The approved reviews, in the order the feed lists them.

    A feed that is missing, empty, or carries no reviews is not an error: it
    is what every build sees until the dashboard publishes the first one, and
    the section simply does not appear. A feed that is malformed IS an error,
    because the alternative is a page quoting a customer wrongly.
    """
    path = pathlib.Path(path) if path else FEED_PATH
    if not path.exists():
        return []
    try:
        feed = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        raise FeedProblem(f"{_rel(path)} is not valid JSON: {e}")
    if not isinstance(feed, dict):
        raise FeedProblem(f"{_rel(path)} should be a JSON object, not a "
                          f"{type(feed).__name__}.")
    schema = feed.get("schema")
    if schema is not None and schema != SCHEMA:
        raise FeedProblem(
            f"{_rel(path)} is schema {schema}; this build reads schema "
            f"{SCHEMA}. Update testimonials.py before publishing it.")
    out = []
    for i, r in enumerate(feed.get("reviews") or []):
        where = f"review {i + 1} in {_rel(path)}"
        if not isinstance(r, dict):
            raise FeedProblem(f"{where} is not an object.")
        quote = (r.get("quote") or "").strip()
        name = (r.get("display_name") or "").strip()
        if not quote:
            raise FeedProblem(f"{where} has no quote.")
        if not name:
            raise FeedProblem(
                f"{where} has no display_name. An unattributed testimonial is "
                "worth less than none: publish it with a name or hold it.")
        rating = r.get("rating")
        if not isinstance(rating, int) or not 1 <= rating <= 5:
            raise FeedProblem(
                f"{where} has rating {rating!r}; it must be a whole number "
                "from 1 to 5.")
        out.append({
            "id": r.get("id") or f"rev-{i + 1}",
            "rating": rating,
            "quote": quote,
            "display_name": name,
            "business_name": (r.get("business_name") or "").strip(),
            "city": (r.get("city") or "").strip(),
            # Absent means rewarded, because every review in the programme is.
            # Only an explicit false drops the line, for a review left with no
            # reward at all.
            "incentive": r.get("incentive", True) is not False,
        })
    return out


CSS = """
/* The site's spacing scale is --s1 2 3 4 6 8 12 16 24. There is no --s5 or
   --s7, and an unresolved var() drops the whole declaration without a word:
   the first build had cards with no padding at all because of it.

   The home page's own sheet styles bare `figure`, `blockquote` and `li` at
   (0,0,1) under a `section` at (0,1,1), which beats a bare `.tst-card` at
   (0,1,0): the first build came out with no padding and the stars sitting
   outside the card. Every rule here that has to win says `.tst` out loud. */
.tst{padding:var(--s24) 0;background:var(--bg-soft)}
.tst .tst-h{max-width:var(--rail);margin:0 auto;padding:0 var(--s4)}
.tst .tst-h h2{margin:0 0 var(--s2)}
.tst .tst-h p{margin:0;color:var(--ink-2);max-width:56ch}
.tst .tst-grid{max-width:var(--rail);margin:var(--s6) auto 0;padding:0 var(--s4);
  display:grid;gap:var(--s4);grid-template-columns:repeat(3,1fr);
  list-style:none}
.tst .tst-grid > li{margin:0;padding:0;display:flex}
.tst .tst-card{background:#fff;border:1px solid var(--line);
  border-radius:var(--r-card);padding:var(--s6);margin:0;
  display:flex;flex-direction:column;flex:1}
.tst .tst-stars{display:block;font-size:14px;letter-spacing:2px;
  color:var(--blue);margin:0 0 var(--s3)}
.tst .tst-q{margin:0;padding:0;border:0;font-size:17px;line-height:1.6;
  color:var(--ink);font-style:normal;quotes:none}
.tst .tst-q::before,.tst .tst-q::after{content:none}
.tst .tst-by{margin-top:auto;padding-top:var(--s4);font-size:14px;
  line-height:1.5}
.tst .tst-nm{display:block;font-weight:700;color:var(--ink)}
.tst .tst-biz{display:block;color:var(--ink-2)}
/* The disclosure. Quiet, but the same weight as the attribution beside it
   and never lighter than the body text -- a disclosure nobody can read is
   the thing the rule exists to stop. */
.tst .tst-dsc{display:block;margin-top:var(--s2);font-size:13px;
  line-height:1.5;color:var(--ink-2)}
/* The site has no visually-hidden utility, so this section brings its own
   rather than leaving the rating unreadable to a screen reader. */
.tst .tst-vh{position:absolute;width:1px;height:1px;margin:-1px;padding:0;
  overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;
  border:0}
@media (max-width:900px){.tst .tst-grid{grid-template-columns:1fr}}
"""


def _stars(n: int) -> str:
    """Stars a sighted reader sees, and a sentence a screen reader hears.

    The glyphs are aria-hidden: read out, five stars become "black star black
    star black star..." which is nobody's idea of a rating.
    """
    return (f'<span class="tst-stars" aria-hidden="true">'
            f'{"&#9733;" * n}{"&#9734;" * (5 - n)}</span>'
            f'<span class="tst-vh">{n} out of 5</span>')


def _card(r: dict) -> str:
    e = html.escape
    by = [f'<span class="tst-nm">{e(r["display_name"])}</span>']
    tail = ", ".join(x for x in (r["business_name"], r["city"]) if x)
    if tail:
        by.append(f'<span class="tst-biz">{e(tail)}</span>')
    if r["incentive"]:
        by.append(f'<span class="tst-dsc">{e(DISCLOSURE)}</span>')
    return ('<li><figure class="tst-card">'
            + _stars(r["rating"])
            + f'<blockquote class="tst-q">{e(r["quote"])}</blockquote>'
            + '<figcaption class="tst-by">' + "".join(by) + '</figcaption>'
            + '</figure></li>')


HEADING = "What customers say"
INTRO = ("Reviews from businesses running a VoiceCaptures line, published "
         "with their permission.")


def block(reviews=None) -> str:
    """The whole section, or an empty string when there is nothing approved.

    An empty section with a heading and no quotes reads as a business nobody
    has reviewed, which is worse than not asking the question.
    """
    reviews = load() if reviews is None else reviews
    if not reviews:
        return ""
    cards = "".join(_card(r) for r in reviews)
    return (START
            + f"<style>{CSS}</style>\n"
            + '<section class="tst" id="testimonials" aria-labelledby="tst-h">\n'
            + f'  <div class="tst-h"><h2 id="tst-h">{HEADING}</h2>'
            + f'<p>{INTRO}</p></div>\n'
            + f'  <ul class="tst-grid">{cards}</ul>\n'
            + '</section>'
            + END)


# Markers, so a rebuild REPLACES the section rather than appending a second
# one. They own the whitespace around the block, so what strip() takes out is
# exactly what block() put in and a file rebuilt twice is byte-identical.
START = "\n<!--testimonials:start-->\n"
END = "\n<!--testimonials:end-->\n"


def strip(src: str) -> str:
    while START in src and END in src:
        a = src.index(START)
        b = src.index(END) + len(END)
        src = src[:a] + src[b:]
    return src


if __name__ == "__main__":
    rs = load()
    print(f"{_rel(FEED_PATH)}: {len(rs)} approved review(s)"
          + (" — the section is not emitted" if not rs else ""))
    for r in rs:
        print(f"  {r['rating']}/5  {r['display_name']}"
              + (f" ({r['business_name']})" if r["business_name"] else "")
              + ("" if r["incentive"] else "   no reward, no disclosure"))
