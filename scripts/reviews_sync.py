#!/usr/bin/env python3
"""Keep reviews/approved.json in step with the Dashboard's published feed.

The Dashboard owns the review programme end to end: who is asked, what they
agreed to, the bonus minutes, and the approval queue. It publishes the
approved ones at REVIEWS_URL. This script fetches that, checks it is really a
feed, and writes it into the repo. The site builds from the committed copy
and never fetches at page load, so a slow or broken endpoint can leave the
site stale but can never make it wrong.

Two modes:

  --check   validate the committed copy and exit. CI runs this. It does NOT
            compare against the live feed: staleness is the sync job's
            business, and comparing here would turn an unrelated pull request
            red the moment somebody approved a review.
  --fetch   fetch, validate, write if the version moved, and say what
            changed. Exit 0 either way; `changed` in the GitHub output says
            which.

Taking a review DOWN matters more than putting one up. An approved review
has already been through a person -- Amir releases it in the admin queue --
but an unpublish is somebody asking to stop being quoted on a website, and
that should not wait for anything. So this one writes to main rather than
opening a pull request the way the catalog sync does, and the workflow can
be run by hand to make a removal immediate.

A feed that cannot be fetched is not a feed of no reviews: a 404 (the
Dashboard's FEATURE_REVIEWS_FEED is off), a 503, or a timeout leaves the
committed copy exactly as it is. The only thing that empties the section is
the feed itself saying there are no approved reviews.
"""

import argparse
import json
import os
import pathlib
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import testimonials                                    # noqa: E402

COPY = ROOT / "reviews" / "approved.json"
URL = os.environ.get("REVIEWS_URL",
                     "https://api.voicecaptures.com/reviews/approved.json")
TIMEOUT = 20

#: The version of a copy that has never been synced.
UNSYNCED = "0" * 16
VERSION_RE = re.compile(r"^[0-9a-f]{16}$")


class Bad(Exception):
    """The payload is not a feed. Never write, always fail loudly."""


def _read(path):
    if not path.exists():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        raise Bad(f"{path.name} is not valid JSON: {e}")


def validate(feed, where):
    """Everything the page needs, checked before anything is written.

    testimonials.load() is the real judge -- it is what the build runs, and
    it refuses a review missing the parts a reader needs to weigh it. Running
    it here means a feed that would break the build never lands in the repo
    in the first place.
    """
    if not isinstance(feed, dict):
        raise Bad(f"{where} is a {type(feed).__name__}, not an object.")
    if feed.get("schema") != testimonials.SCHEMA:
        raise Bad(f"{where} is schema {feed.get('schema')!r}; this build "
                  f"reads schema {testimonials.SCHEMA}. Update "
                  f"testimonials.py before publishing it.")
    version = feed.get("version")
    if not isinstance(version, str) or not VERSION_RE.match(version):
        raise Bad(f"{where} has version {version!r}; expected 16 hex "
                  f"characters.")
    if not isinstance(feed.get("reviews"), list):
        raise Bad(f"{where} has no reviews list.")

    tmp = ROOT / ".reviews-candidate.json"
    tmp.write_text(json.dumps(feed), encoding="utf-8")
    try:
        return testimonials.load(tmp)
    except testimonials.FeedProblem as e:
        raise Bad(f"{where} would not build: {e}")
    finally:
        tmp.unlink(missing_ok=True)


def fetch(url):
    req = urllib.request.Request(url, headers={
        "User-Agent": "voicecaptures.com reviews-sync",
        "Accept": "application/json",
    })
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            if r.status != 200:
                raise Bad(f"{url} answered {r.status}.")
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise Bad(f"{url} answered {e.code}. "
                  f"{'The feed is switched off (FEATURE_REVIEWS_FEED). ' if e.code == 404 else ''}"
                  f"The committed copy is left as it is.")
    except (urllib.error.URLError, TimeoutError) as e:
        raise Bad(f"{url} could not be reached: {e}. The committed copy is "
                  f"left as it is.")
    except json.JSONDecodeError as e:
        raise Bad(f"{url} did not answer with JSON: {e}")


PHOTO_DIR = ROOT / "reviews" / "photos"
PHOTO_EXT = {"image/jpeg": ".jpg", "image/jpg": ".jpg",
             "image/png": ".png", "image/webp": ".webp"}
PHOTO_MAX = 5 * 1024 * 1024


def _photo_host():
    return urllib.parse.urlsplit(URL).netloc


def _grab(url, where):
    """One photo, or None and a line saying why not.

    A photo is never worth failing the sync over. A takedown has to reach the
    site whether or not somebody's avatar can be fetched, so every failure
    here is reported and stepped over, and the page falls back to the feed's
    own URL for that review.
    """
    host = urllib.parse.urlsplit(url).netloc
    # The feed is data, and this job has push rights to main. It fetches from
    # the host the feed itself came from, and from nowhere else.
    if host != _photo_host():
        return None, f"{where}: photo is on {host}, not {_photo_host()}. Skipped."
    req = urllib.request.Request(url, headers={
        "User-Agent": "voicecaptures.com reviews-sync",
    })
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            if r.status != 200:
                return None, f"{where}: photo answered {r.status}. Skipped."
            kind = (r.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            if kind not in PHOTO_EXT:
                return None, f"{where}: photo is {kind or 'of no stated type'}. Skipped."
            data = r.read(PHOTO_MAX + 1)
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError) as e:
        return None, f"{where}: photo could not be fetched ({e}). Skipped."
    if len(data) > PHOTO_MAX:
        return None, f"{where}: photo is over {PHOTO_MAX // 1048576} MB. Skipped."
    if not data:
        return None, f"{where}: photo came back empty. Skipped."
    return (PHOTO_EXT[kind], data), ""


def sync_photos(reviews):
    """Download what the feed points at; delete what it no longer does.

    Returns the lines to print. Photos are keyed by review id, so a review
    that loses its photo, or leaves the feed, loses its file on the next run.
    """
    notes, keep = [], set()
    PHOTO_DIR.mkdir(parents=True, exist_ok=True)
    for r in reviews:
        rid = str(r.get("id") or "")
        url = r.get("photo_src") or ""
        if not url or not testimonials.SAFE_ID.match(rid):
            continue
        where = f"{r.get('display_name') or rid}"
        got, why = _grab(url, where)
        if not got:
            notes.append(why)
            continue
        ext, data = got
        target = PHOTO_DIR / (rid + ext)
        keep.add(target.name)
        if target.exists() and target.read_bytes() == data:
            continue
        # A review that swapped a png for a jpg would otherwise leave both.
        for stale in PHOTO_DIR.glob(rid + ".*"):
            if stale.name != target.name:
                stale.unlink()
        target.write_bytes(data)
        notes.append(f"{where}: photo saved as {target.name}.")

    for f in sorted(PHOTO_DIR.iterdir()):
        if f.is_file() and f.name not in keep:
            f.unlink()
            notes.append(f"{f.name}: no longer in the feed, deleted.")
    return notes


def out(key, value):
    """A line for GITHUB_OUTPUT, or for a person running this by hand."""
    path = os.environ.get("GITHUB_OUTPUT")
    if path:
        with open(path, "a", encoding="utf-8") as fh:
            fh.write(f"{key}={value}\n")
    else:
        print(f"{key}={value}")


def summary(before, after):
    """What moved, named, so the commit says what it did."""
    was = {r["id"]: r for r in before}
    now = {r["id"]: r for r in after}
    added = [now[i] for i in now if i not in was]
    gone = [was[i] for i in was if i not in now]
    who = lambda r: r["display_name"] + (f", {r['business_name']}" if r["business_name"] else "")
    bits = []
    if added:
        bits.append("published " + "; ".join(who(r) for r in added))
    if gone:
        bits.append("took down " + "; ".join(who(r) for r in gone))
    if not bits:
        bits.append("the same reviews, changed")
    return f"{len(after)} published review(s): " + ", ".join(bits)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--check", action="store_true",
                   help="validate the committed copy and exit")
    g.add_argument("--fetch", action="store_true",
                   help="fetch, validate, and write if it moved")
    args = ap.parse_args()

    if args.check:
        have = _read(COPY)
        if not have:
            print(f"{COPY.name}: nothing committed yet.")
            return 0
        reviews = validate(have, COPY.name)
        print(f"{COPY.name}: version {have['version']}, "
              f"{len(reviews)} review(s). OK.")
        return 0

    have = _read(COPY)
    feed = fetch(URL)
    reviews = validate(feed, URL)
    old_version = have.get("version", UNSYNCED)
    if feed["version"] == old_version and have.get("reviews") == feed.get("reviews"):
        print(f"No change: version {old_version}, {len(reviews)} review(s).")
        out("changed", "false")
        out("version", old_version)
        return 0

    before = testimonials.load(COPY) if have else []
    COPY.parent.mkdir(parents=True, exist_ok=True)
    COPY.write_text(json.dumps(feed, indent=2, ensure_ascii=False) + "\n",
                    encoding="utf-8")
    for note in sync_photos(reviews):
        print(f"  {note}")
    line = summary(before, reviews)
    print(f"{old_version} -> {feed['version']}: {line}")
    out("changed", "true")
    out("version", feed["version"])
    out("summary", line)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Bad as e:
        print(f"reviews-sync: {e}", file=sys.stderr)
        sys.exit(1)
