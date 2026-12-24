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

The reward is not shown
-----------------------
Until 24 Dec 2026 every published testimonial carried the line "Received
bonus minutes for leaving a review.", because a reviewer is given 50 bonus
minutes for leaving an honest review of any rating, and an undisclosed
incentive is a deceptive testimonial under the FTC's rule on reviews and
endorsements and under the Competition Bureau's rules here.

The owner asked for that line removed from the cards on 24 Dec 2026, having
been told what it was for. The reward itself is unchanged; it is simply no
longer named on the page. The `incentive` field in the feed is still read
and still reaches the sync's own output, so the Dashboard side keeps whatever
record it keeps, but nothing in this module renders it.

Anyone putting a disclosure back wants `DISCLOSURE` and the `tsr-dsc` span
in `_card`; the git history at this commit has both.

What this module does NOT do
----------------------------
It does not fetch anything, approve anything, or know who left a review. It
renders what the feed says is approved, and it refuses to render a review
missing the parts a reader needs to judge it.
"""

import html
import json
import os
import re
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent
# REVIEWS_FEED points the build at another feed file, for a test that needs a
# feed the committed one does not carry. Unset in every real build.
FEED_PATH = pathlib.Path(
    os.environ.get("REVIEWS_FEED") or ROOT / "reviews" / "approved.json")

#: Rendered under every testimonial. One constant, one place.
#: Kept, unused by the page, so that restoring the line is one edit rather
#: than a rewrite. See the note at the top of this module.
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
        rid = r.get("id") or f"rev-{i + 1}"
        rating = r.get("rating")
        if not isinstance(rating, int) or not 1 <= rating <= 5:
            raise FeedProblem(
                f"{where} has rating {rating!r}; it must be a whole number "
                "from 1 to 5.")
        out.append({
            "id": rid,
            "rating": rating,
            "quote": quote,
            "display_name": name,
            "business_name": (r.get("business_name") or "").strip(),
            "city": (r.get("city") or "").strip(),
            # Absent means rewarded, because every review in the programme is.
            # Only an explicit false drops the line, for a review left with no
            # reward at all.
            "incentive": r.get("incentive", True) is not False,
            # The feed carries no photo today (reviews.js publishes none in
            # v1). This reads one the day it does, under either of the two
            # names it could sensibly arrive as, and renders nothing until
            # then -- so a card never has a hole in it waiting for one.
            # What the page shows: the downloaded copy when the sync has
            # one, else the feed's own URL, so a page built before the photos
            # land still shows them.
            "photo": _local_photo(rid) or _photo_src(r, where),
            # What the sync fetches.
            "photo_src": _photo_src(r, where),
        })
    return out


CSS = """
/* The carousel around the customer story.
 *
 * Slide one is the Over The Vines case study, exactly as it was: this sheet
 * must not restyle it. Everything here either scopes itself to .tsr (a
 * review slide) or to the track that holds the slides, and the one rule that
 * touches .tm-card at all is the flex sizing a track needs.
 *
 * The site's spacing scale is --s1 2 3 4 6 8 12 16 24. There is no --s5 or
 * --s7, and an unresolved var() drops the whole declaration silently. */
.tmc{position:relative}
.tmc-win{overflow:hidden}
.tmc-track{display:flex;transition:transform .45s ease}
.tmc-track > .tm-card{flex:0 0 100%;min-width:0}
@media (prefers-reduced-motion:reduce){.tmc-track{transition:none}}

/* A review slide. The case study is a two-column card; this is one column,
   because a review is three lines and a name, and stretching that across the
   same frame makes it look like it is missing something. */
.tm .tsr,.rvp .tsr{display:flex;align-items:center;justify-content:center;
  padding:var(--s12) var(--s8)}
.tm .tsr-in,.rvp .tsr-in{display:flex;gap:var(--s6);align-items:flex-start;
  max-width:62ch;margin:0 auto}
.tm .tsr-face,.rvp .tsr-face{width:96px;height:96px;border-radius:50%;object-fit:cover;
  flex:0 0 96px}
.tm .tsr-txt,.rvp .tsr-txt{min-width:0}
.tm .tsr .tst-stars,.rvp .tsr .tst-stars{display:block;font-size:14px;letter-spacing:2px;
  color:var(--blue);margin:0 0 var(--s3)}
.tm .tsr-q,.rvp .tsr-q{margin:0;padding:0;border:0;font-size:20px;line-height:1.55;
  color:var(--ink);font-style:normal;quotes:none}
.tm .tsr-q::before,.tm .tsr-q::after,.rvp .tsr-q::before,.rvp .tsr-q::after{content:none}
.tm .tsr-by,.rvp .tsr-by{margin:var(--s4) 0 0;font-size:14px;line-height:1.5}
.tm .tsr-nm,.rvp .tsr-nm{display:block;font-weight:700;color:var(--ink)}
.tm .tsr-biz,.rvp .tsr-biz{display:block;color:var(--ink-2)}
/* The disclosure. Quiet, but never lighter than the body text: a disclosure
   nobody can read is the thing the rule exists to stop. */
.tm .tsr-dsc,.rvp .tsr-dsc{display:block;margin-top:var(--s2);font-size:13px;
  line-height:1.5;color:var(--ink-2)}

/* The site has no visually-hidden utility, so this brings its own rather
   than leaving the rating unreadable to a screen reader -- or, as the first
   build of this carousel did, leaving "5 out of 5" and "Slide 2 of 3"
   sitting on the page in plain sight. */
.tm .tst-vh,.rvp .tst-vh,.tmc .tst-vh{position:absolute;width:1px;height:1px;
  margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);
  clip-path:inset(50%);white-space:nowrap;border:0}

/* Controls. They exist only when there is more than one slide. */
.tmc-bar{display:flex;align-items:center;gap:var(--s3);
  margin-top:var(--s4);justify-content:center}
.tmc-arrow{display:grid;place-items:center;width:40px;height:40px;
  border-radius:50%;border:1px solid var(--line);background:var(--bg);
  color:var(--ink);cursor:pointer;padding:0}
.tmc-arrow:hover{background:var(--bg-soft)}
.tmc-arrow:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
.tmc-dots{display:flex;gap:var(--s2);align-items:center}
.tmc-dot{width:9px;height:9px;border-radius:50%;padding:0;cursor:pointer;
  border:0;background:var(--line)}
.tmc-dot[aria-current="true"]{background:var(--blue)}
.tmc-dot:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
.tmc-all{margin-left:var(--s4);font-size:14px}
@media (max-width:640px){
  .tm .tsr{padding:var(--s8) var(--s4)}
  .tm .tsr-in{flex-direction:column;align-items:center;text-align:center}
  .tmc-all{margin-left:0;width:100%;text-align:center;margin-top:var(--s2)}
  .tmc-bar{flex-wrap:wrap}
}

/* /reviews/ -- the same cards, stacked, newest first. Every rule above
   that names .tm also names .rvp: the home page's own sheet styles bare
   blockquote and span under a section, which beats a lone class, so a
   card on a page without .tm around it came out with an indented quote,
   grey stars and the name, business and disclosure run together on one
   line. */
.rvp{padding:var(--s16) 0}
.rvp .wrap > h1{margin:0 0 var(--s2)}
.rvp-lede{color:var(--ink-2);max-width:60ch;margin:0 0 var(--s8)}
.rvp-list{list-style:none;margin:0;padding:0;display:grid;gap:var(--s4)}
.rvp-list > li{margin:0;padding:0}
.rvp .tm-card.tsr{border:1px solid var(--line);border-radius:var(--r-card);
  background:var(--bg);padding:var(--s8)}
.rvp-none{color:var(--ink-2)}
/* Stacked, the centring the carousel needs makes each card start at a
   different place down the page. On the list they all start at the left. */
.rvp .tsr{justify-content:flex-start;padding:var(--s8)}
.rvp .tsr-in{margin:0}
"""


PHOTOS = pathlib.Path(__file__).resolve().parent / "reviews" / "photos"
SAFE_ID = re.compile(r"^[A-Za-z0-9_-]+$")


def _local_photo(rid: str) -> str:
    """The downloaded copy of a review's photo, if the sync has one.

    reviews-sync downloads each photo next to the feed, so the published page
    serves its own bytes. That matters twice over: the API's URL 404s the
    moment a review is unpublished, which would leave a broken image on the
    page until the next sync, and a page that hotlinks the API tells every
    visitor's browser to call it.

    The id comes out of the feed, so it is checked before it is ever used as
    a path: a feed is data, and "../../index" is not an id.
    """
    if not rid or not SAFE_ID.match(str(rid)):
        return ""
    for f in sorted(PHOTOS.glob(f"{rid}.*")):
        if f.is_file():
            return "/reviews/photos/" + f.name
    return ""


def _photo_src(r: dict, where: str) -> str:
    """The https URL the feed points at, checked, or nothing at all.

    This is what reviews-sync downloads. It is kept apart from what the page
    renders, because once the photo is downloaded the page renders the local
    copy, and a sync that read that back would try to fetch a path off disk
    as though it were a URL.

    A relative path or a data: blob would be the feed telling this page where
    to fetch bytes from, which a published projection has no business doing;
    it is refused rather than rendered.
    """
    url = (r.get("photo_url") or r.get("photo") or "")
    if not isinstance(url, str):
        raise FeedProblem(f"{where} has a photo that is not a URL.")
    url = url.strip()
    if not url:
        return ""
    if not url.startswith("https://"):
        raise FeedProblem(f"{where} has photo {url!r}; a photo must be an "
                          f"https URL.")
    return url


def _stars(n: int) -> str:
    """Stars a sighted reader sees, and a sentence a screen reader hears.

    The glyphs are aria-hidden: read out, five stars become "black star black
    star black star..." which is nobody's idea of a rating.
    """
    return (f'<span class="tst-stars" aria-hidden="true">'
            f'{"&#9733;" * n}{"&#9734;" * (5 - n)}</span>'
            f'<span class="tst-vh">{n} out of 5</span>')


def _card(r: dict, *, tag="div") -> str:
    """One review. The same card in the carousel and on /reviews/, because a
    reader who follows the link should find what they just saw."""
    e = html.escape
    by = [f'<span class="tsr-nm">{e(r["display_name"])}</span>']
    tail = ", ".join(x for x in (r["business_name"], r["city"]) if x)
    if tail:
        by.append(f'<span class="tsr-biz">{e(tail)}</span>')
    face = (f'<img class="tsr-face" src="{e(r["photo"])}" alt="" width="96" '
            f'height="96" loading="lazy" decoding="async">'
            if r["photo"] else "")
    return (f'<{tag} class="tm-card tsr">'
            + f'<div class="tsr-in">{face}'
            + '<div class="tsr-txt">'
            + _stars(r["rating"])
            + f'<blockquote class="tsr-q">{e(r["quote"])}</blockquote>'
            + '<p class="tsr-by">' + "".join(by) + '</p>'
            + f'</div></div></{tag}>')


#: The Over The Vines case study, as a card for /reviews/.
#:
#: It is the first thing on the page for the same reason it is slide one of
#: the carousel: it is the fullest thing a customer has said about the line,
#: and a reader who followed "All reviews" off that slide should find it
#: here rather than wonder where it went. It is not a feed review and must
#: not be dressed as one: no stars, because nobody rated anything, and no
#: bonus-minutes line, because nothing was given for it.
STORY = {
    "photo": "/img/slava-otv.webp",
    "name": "Slava",
    "title": "Director of Technology",
    "business": "Over The Vines",
    "city": "Wisconsin",
    "quote": ("Couples can now get information, check available wedding "
              "dates and book an actual tour, in the evenings and on "
              "weekends."),
}


def _story_card() -> str:
    """STORY in the review card's clothes, minus what it has not earned."""
    e = html.escape
    by = [f'<span class="tsr-nm">{e(STORY["name"])}</span>',
          f'<span class="tsr-biz">{e(STORY["title"])}, '
          f'{e(STORY["business"])}</span>',
          f'<span class="tsr-biz">{e(STORY["city"])}</span>']
    return ('<div class="tm-card tsr">'
            f'<div class="tsr-in"><img class="tsr-face" '
            f'src="{e(STORY["photo"])}" alt="" width="96" height="96" '
            f'loading="lazy" decoding="async">'
            '<div class="tsr-txt">'
            f'<blockquote class="tsr-q">{e(STORY["quote"])}</blockquote>'
            '<p class="tsr-by">' + "".join(by) + '</p>'
            '</div></div></div>')


HEADING = "What customers say"
# "customers", not "businesses": the business name became optional on the
# review form on 24 Dec 2026, because plenty of reviewers are a person rather
# than a company.
INTRO = ("Reviews from customers running a VoiceCaptures line, published "
         "with their permission.")

PAGE_PATH = "/reviews/"
ALL_LABEL = "All reviews"

# Markers, so a rebuild REPLACES what was injected rather than stacking a
# second copy. Everything this module puts into index.html sits inside a
# pair, and strip() takes out exactly what block() put in: a file built twice
# is byte-identical, and a file built with no reviews is the file as it was
# written by hand.
START = "<!--testimonials:start-->"
END = "<!--testimonials:end-->"

#: ~8 seconds a slide.
DWELL_MS = 8000

SCRIPT = """
(function(){
  var root=document.getElementById('tmc'); if(!root) return;
  var track=root.querySelector('.tmc-track');
  var slides=[].slice.call(track.children);
  if(slides.length<2) return;
  var dots=[].slice.call(root.querySelectorAll('.tmc-dot'));
  var live=root.querySelector('.tmc-live');
  var i=0,timer=null;
  /* Reduced motion: the slides still move when somebody asks for the next
     one, but nothing moves on its own. */
  var calm=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)');
  var still=!!(calm&&calm.matches);
  function show(n,said){
    i=(n+slides.length)%slides.length;
    track.style.transform='translateX('+(-i*100)+'%)';
    slides.forEach(function(s,k){
      /* Off-screen slides are out of the tab order and out of the
         accessibility tree: a carousel that hides a slide visually and
         leaves it focusable is a keyboard trap. */
      s.setAttribute('aria-hidden',k===i?'false':'true');
      s.inert=k!==i;
    });
    dots.forEach(function(d,k){d.setAttribute('aria-current',k===i?'true':'false');});
    if(said&&live) live.textContent='Slide '+(i+1)+' of '+slides.length;
  }
  function stop(){ if(timer){clearInterval(timer);timer=null;} }
  function play(){ if(still||timer) return; timer=setInterval(function(){show(i+1);},__DWELL__); }
  root.addEventListener('mouseenter',stop);
  root.addEventListener('mouseleave',play);
  root.addEventListener('focusin',stop);
  root.addEventListener('focusout',function(e){
    if(!root.contains(e.relatedTarget)) play();
  });
  /* A tap stops it for good: somebody reading is not somebody who wants the
     page moving under them. */
  root.addEventListener('pointerdown',function(e){ if(e.pointerType!=='mouse') stop(); });
  document.addEventListener('visibilitychange',function(){
    if(document.hidden) stop(); else play();
  });
  root.querySelector('.tmc-prev').onclick=function(){stop();show(i-1,1);};
  root.querySelector('.tmc-next').onclick=function(){stop();show(i+1,1);};
  dots.forEach(function(d,k){d.onclick=function(){stop();show(k,1);};});
  root.addEventListener('keydown',function(e){
    if(e.key==='ArrowLeft'){stop();show(i-1,1);}
    if(e.key==='ArrowRight'){stop();show(i+1,1);}
  });
  /* Swipe. Horizontal only, and far enough to be meant. */
  var x0=null,y0=null;
  root.addEventListener('touchstart',function(e){
    var t=e.changedTouches[0]; x0=t.clientX; y0=t.clientY; stop();
  },{passive:true});
  root.addEventListener('touchend',function(e){
    if(x0===null) return;
    var t=e.changedTouches[0],dx=t.clientX-x0,dy=t.clientY-y0;
    if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy)) show(i+(dx<0?1:-1),1);
    x0=y0=null;
  },{passive:true});
  show(0); play();
})();
""".replace("__DWELL__", str(DWELL_MS))


def _arrow(which: str) -> str:
    d = "m15 18-6-6 6-6" if which == "prev" else "m9 18 6-6-6-6"
    return (f'<button type="button" class="tmc-arrow tmc-{which}" '
            f'aria-label="{"Previous" if which == "prev" else "Next"} review">'
            f'<svg viewBox="0 0 24 24" width="18" height="18" fill="none" '
            f'stroke="currentColor" stroke-width="2.4" stroke-linecap="round" '
            f'stroke-linejoin="round" aria-hidden="true"><path d="{d}"/></svg>'
            f"</button>")


def carousel(reviews=None):
    """What goes into index.html, as (before the case study, after it).

    Nothing at all when there is nothing approved: with no reviews the
    section is left exactly as it was written by hand, which is also what
    makes this safe to inject on every build.
    """
    reviews = load() if reviews is None else reviews
    if not reviews:
        return "", ""
    e = html.escape
    slides = "".join(_card(r) for r in reviews)
    dots = "".join(
        f'<button type="button" class="tmc-dot" aria-current="'
        f'{"true" if k == 0 else "false"}" aria-label="Review {k + 1} of '
        f'{len(reviews) + 1}"></button>'
        for k in range(len(reviews) + 1))
    before = (f"{START}<style>{CSS}</style>"
              '<div class="tmc" id="tmc" role="group" aria-roledescription="carousel"'
              ' aria-label="What customers say">'
              '<div class="tmc-win"><div class="tmc-track">'
              f"{END}")
    after = (f"{START}{slides}</div></div>"
             '<div class="tmc-bar">'
             + _arrow("prev")
             + f'<div class="tmc-dots">{dots}</div>'
             + _arrow("next")
             + f'<a class="tmc-all" href="{PAGE_PATH}">{e(ALL_LABEL)}</a>'
             '</div><p class="tst-vh tmc-live" role="status" aria-live="polite"></p>'
             "</div>"
             f"<script>{SCRIPT}</script>{END}")
    return before, after


def page_body(reviews=None) -> str:
    """The body of /reviews/: every approved review, newest first."""
    reviews = load() if reviews is None else reviews
    e = html.escape
    # The case study leads, then the approved reviews, newest first. So the
    # page is never empty, and the old "nothing yet" copy would now be a
    # heading over a card: it says instead that more are coming.
    items = [f"<li>{_story_card()}</li>"]
    items += [f"<li>{_card(r)}</li>" for r in reviews]
    inner = '<ul class="rvp-list">' + "".join(items) + "</ul>"
    if not reviews:
        inner += ('<p class="rvp-none">More reviews appear here as customers '
                  "leave them and we approve them.</p>")
    return (f"<style>{CSS}</style>\n"
            '<section class="rvp">\n  <div class="wrap">\n'
            f'    <h1>{e(HEADING)}</h1>\n'
            f'    <p class="rvp-lede">{e(INTRO)}</p>\n'
            f"    {inner}\n"
            "  </div>\n</section>")


def strip(src: str) -> str:
    """Take out every run this module injected, leaving the file as written."""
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
