#!/usr/bin/env python3
"""Keep pricing/modules-catalog.json in step with the published catalog.

TorontoLeads owns every module price. It publishes a projection at
MODULES_URL; this script fetches it, checks it is really that, and writes it
into the repo byte for byte. The site builds from the committed copy and
never fetches at page load, so a slow or broken endpoint can make the site
stale but can never make it wrong.

Three modes:

  --check     validate the committed copy and exit. This is what CI runs.
              It deliberately does NOT compare against the live endpoint:
              staleness is the sync job's business, and comparing here would
              turn every unrelated pull request red the moment a price
              changed in TorontoLeads.
  --fetch     fetch, validate, write if the version differs, and print a
              markdown summary of what changed for the pull request body.
              Exit 0 whether or not anything changed; `changed` in the
              GitHub output says which.
  --diff FILE validate FILE against the committed copy and print the same
              summary without writing anything. For trying it by hand.

A malformed or unreachable endpoint fails the job and writes nothing. That
is the whole point: a bad fetch must never overwrite a good copy.
"""

import argparse
import json
import os
import pathlib
import re
import sys
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
COPY = ROOT / "pricing" / "modules-catalog.json"
URL = os.environ.get("MODULES_URL",
                     "https://api.voicecaptures.com/pricing/modules.json")

# The version of a copy that has never been synced. Not a hash anything could
# produce, so the first run always replaces it.
UNSYNCED = "0" * 16

VERSION_RE = re.compile(r"^[0-9a-f]{16}$")


class Bad(Exception):
    """The payload is not a catalog. Never write, always fail loudly."""


def validate(doc, where: str) -> dict:
    """Everything the site relies on being there.

    Strict about the fields the brief names outright -- schema, a 16-hex
    version, price_month.USD and lookup_key on every module -- and tolerant
    about the rest. That is deliberate. The projection's inner shapes (how a
    pack writes its price, how one_of groups its keys) were not in the brief
    and this sandbox cannot reach the endpoint to look, so anything asserted
    from a guess here would fail a perfectly good catalog and sync nothing at
    all. Better a validator that lets an odd shape through to the adapter,
    which says plainly what it could not read, than one that rejects the real
    thing on a naming hunch.
    """
    def bad(msg):
        raise Bad(f"{where}: {msg}")

    if not isinstance(doc, dict):
        bad("not a JSON object")
    if doc.get("schema") != 1:
        bad(f"schema is {doc.get('schema')!r}, expected 1")
    version = doc.get("version")
    if not isinstance(version, str) or not VERSION_RE.match(version):
        bad(f"version {version!r} is not 16 hex characters")

    base = doc.get("base")
    if not isinstance(base, dict):
        bad("no base")
    if "USD" not in (base.get("price_month") or {}):
        bad("base has no price_month.USD")

    modules = doc.get("modules")
    if not isinstance(modules, list) or not modules:
        bad("no modules")
    seen = set()
    for m in modules:
        key = m.get("key")
        if not key:
            bad("a module has no key")
        if key in seen:
            bad(f"module {key} appears twice")
        seen.add(key)
        if "USD" not in (m.get("price_month") or {}):
            bad(f"module {key} has no price_month.USD")
        if not m.get("lookup_key"):
            bad(f"module {key} has no lookup_key")
        if not isinstance(m.get("available", True), bool):
            bad(f"module {key} has a non-boolean available")

    packs = doc.get("packs")
    if not isinstance(packs, list) or not packs:
        bad("no packs")

    # one_of names real modules, or the page would be hiding a card that is
    # not there. Both plausible shapes are read: a list of key lists, and a
    # list of objects with a keys field.
    for group in (doc.get("one_of") or []):
        for key in one_of_keys(group):
            if key not in seen:
                bad(f"one_of names {key}, which is not a module")

    if not doc.get("countries"):
        bad("no countries")

    return doc


def one_of_keys(group):
    """The keys in a mutually-exclusive group, however it is written."""
    if isinstance(group, dict):
        return group.get("keys") or []
    if isinstance(group, list):
        return group
    return []


def read_copy() -> dict:
    if not COPY.exists():
        raise Bad(f"{COPY.relative_to(ROOT)} is missing")
    try:
        return json.loads(COPY.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        raise Bad(f"{COPY.relative_to(ROOT)} is not valid JSON: {e}")


def fetch(url: str) -> tuple[dict, str]:
    req = urllib.request.Request(url, headers={
        "accept": "application/json",
        "user-agent": "voicecaptures.com catalog-sync",
    })
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        raise Bad(f"{url} answered {e.code}")
    except Exception as e:                     # DNS, TLS, timeout, anything
        raise Bad(f"{url} could not be reached: {e}")
    try:
        return json.loads(raw), raw
    except json.JSONDecodeError as e:
        raise Bad(f"{url} did not return JSON: {e}")


def _money(block) -> str:
    if not isinstance(block, dict):
        return "?"
    bits = []
    for cur in ("USD", "CAD"):
        if cur in block:
            bits.append(f"{'$' if cur == 'USD' else 'CA$'}{block[cur]}")
    return " / ".join(bits) or "?"


def summarise(old: dict, new: dict) -> str:
    """The pull request body: what actually moved, in a line each.

    Written for someone deciding whether to merge before or after the live
    reprice, so prices come first and the structural flags are named rather
    than left to a JSON diff.
    """
    lines = [f"Catalog `{old.get('version', '?')}` → `{new['version']}`.", ""]

    ob, nb = old.get("base") or {}, new["base"]
    base_bits = []
    if ob.get("price_month") != nb.get("price_month"):
        base_bits.append(f"{_money(ob.get('price_month'))} → {_money(nb.get('price_month'))}")
    if ob.get("minutes") != nb.get("minutes"):
        base_bits.append(f"{ob.get('minutes')} → {nb.get('minutes')} minutes")
    if ob.get("trial") != nb.get("trial"):
        base_bits.append(f"trial {ob.get('trial')} → {nb.get('trial')}")
    if base_bits:
        lines += ["**Base**", "", "- " + "; ".join(base_bits), ""]

    om = {m["key"]: m for m in (old.get("modules") or [])}
    nm = {m["key"]: m for m in new["modules"]}
    rows = []
    for key, m in nm.items():
        was = om.get(key)
        if was is None:
            rows.append(f"- **{key}** is new — {_money(m.get('price_month'))}")
            continue
        bits = []
        if was.get("price_month") != m.get("price_month"):
            bits.append(f"{_money(was.get('price_month'))} → {_money(m.get('price_month'))}")
        if was.get("available", True) != m.get("available", True):
            bits.append("now available" if m.get("available", True) else "**no longer available**")
        if was.get("countries") != m.get("countries"):
            bits.append(f"countries {was.get('countries')} → {m.get('countries')}")
        if was.get("minutes_included") != m.get("minutes_included"):
            bits.append(f"bonus minutes {was.get('minutes_included')} → {m.get('minutes_included')}")
        if was.get("lookup_key") != m.get("lookup_key"):
            bits.append(f"lookup key `{was.get('lookup_key')}` → `{m.get('lookup_key')}`")
        if bits:
            rows.append(f"- **{key}** — " + "; ".join(bits))
    for key in om:
        if key not in nm:
            rows.append(f"- **{key}** is gone from the catalog")
    if rows:
        lines += ["**Modules**", ""] + rows + [""]

    op = {p["minutes"]: p for p in (old.get("packs") or [])}
    np_ = {p["minutes"]: p for p in new["packs"]}
    prows = []
    for mins, p in np_.items():
        was = op.get(mins)
        if was is None:
            prows.append(f"- **{mins} minutes** is new — {_money(p.get('price'))}")
        elif was.get("price") != p.get("price"):
            prows.append(f"- **{mins} minutes** — {_money(was.get('price'))} → {_money(p.get('price'))}")
    for mins in op:
        if mins not in np_:
            prows.append(f"- **{mins} minutes** is gone")
    if prows:
        lines += ["**Minute packs**", ""] + prows + [""]

    if (old.get("one_of") or []) != (new.get("one_of") or []):
        lines += ["**Mutually exclusive groups changed.**", ""]
    if (old.get("countries") or {}) != (new.get("countries") or {}):
        lines += ["**Countries changed.**", ""]

    if len(lines) <= 2:
        lines += ["The version moved but nothing the site reads changed.", ""]

    lines += ["---", "",
              "Merge this **after** the live `--reprice`, not before, or the "
              "page will show a price Stripe is not charging yet.", ""]
    return "\n".join(lines)


def gh_output(**kw) -> None:
    """Hand values to the workflow. Multi-line values use the heredoc form,
    because a body with a newline in it silently truncates otherwise."""
    path = os.environ.get("GITHUB_OUTPUT")
    if not path:
        return
    with open(path, "a", encoding="utf-8") as fh:
        for k, v in kw.items():
            if "\n" in str(v):
                fh.write(f"{k}<<__EOF__\n{v}\n__EOF__\n")
            else:
                fh.write(f"{k}={v}\n")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--check", action="store_true",
                   help="validate the committed copy and exit (what CI runs)")
    g.add_argument("--fetch", action="store_true",
                   help="fetch, validate, write when the version differs")
    g.add_argument("--diff", metavar="FILE",
                   help="compare FILE with the committed copy, write nothing")
    ap.add_argument("--url", default=URL, help=f"default {URL}")
    args = ap.parse_args()

    try:
        if args.check:
            doc = validate(read_copy(), str(COPY.relative_to(ROOT)))
            where = ("never synced — the first sync run will replace it"
                     if doc["version"] == UNSYNCED else doc["version"])
            print(f"catalog-sync: the committed copy is valid ({len(doc['modules'])} "
                  f"modules, version {where})")
            return 0

        old = read_copy() if COPY.exists() else {}

        if args.diff:
            try:
                doc = json.loads(pathlib.Path(args.diff).read_text(encoding="utf-8"))
            except json.JSONDecodeError as e:
                raise Bad(f"{args.diff} is not valid JSON: {e}")
            except OSError as e:
                raise Bad(f"{args.diff} could not be read: {e}")
            new = validate(doc, args.diff)
            print(summarise(old, new))
            return 0

        new, raw = fetch(args.url)
        validate(new, args.url)
        if old.get("version") == new["version"]:
            print(f"catalog-sync: already at {new['version']}, nothing to do")
            gh_output(changed="false", version=new["version"])
            return 0

        body = summarise(old, new)
        # Written exactly as served, so the copy and the endpoint are the same
        # bytes and a diff of them is empty rather than a reformatting.
        COPY.write_text(raw if raw.endswith("\n") else raw + "\n", encoding="utf-8")
        print(f"catalog-sync: {old.get('version', 'none')} -> {new['version']}")
        print(body)
        gh_output(changed="true", version=new["version"], body=body)
        return 0

    except Bad as e:
        print(f"catalog-sync: {e}", file=sys.stderr)
        print("catalog-sync: nothing written.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
