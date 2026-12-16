"""The modular pricing page's data, assembled from two files.

  pricing/modules-catalog.json      every figure, and the structural facts:
                                    which modules exist, what they cost in
                                    each currency, which are available, which
                                    countries they are sold in, which pair up
                                    as one-of, and the Stripe lookup keys.
                                    TorontoLeads owns it. The catalog-sync
                                    workflow copies it in byte for byte and
                                    nobody edits it here.

  pricing/modules-presentation.json  wording only. Names, benefits, group
                                    headings, the notes, the enterprise copy.
                                    No figures: a number here would be a
                                    second source of truth and the two would
                                    disagree the first time a price moved.

This module is the adapter between them and build-pages.py, so the page never
reads either file directly and there is one place that knows how the catalog
is shaped.

The field names below are the published ones, read off the catalog the sync
job committed. An earlier version of this file guessed several of them from
the brief, and two guesses were wrong in ways that quietly lost data rather
than failing: bonus minutes are `bonus_minutes`, not `minutes_included`, so
calendar booking lost its +20; and the extra-BCC price is
`price_per_extra_bcc_month`, not a nested `extra` object. Both are read
correctly now, with the old guesses kept as fallbacks so a catalog written
either way still works.

A missing figure raises rather than rendering a page with a hole in it. A
missing *name* does not: it falls back, because a module that TorontoLeads
adds should appear on the page under whatever it is called rather than not
appear at all.
"""

import json
import os
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent
# MODULES_CATALOG points the build at another catalog file. It exists so a
# test can build the page against a catalog shape the committed copy does not
# carry yet -- a module sold from the dashboard, say -- without editing the
# synced file, which nobody edits by hand. Unset in every real build.
CATALOG_PATH = pathlib.Path(
    os.environ.get("MODULES_CATALOG")
    or ROOT / "pricing" / "modules-catalog.json")
PRESENTATION_PATH = ROOT / "pricing" / "modules-presentation.json"


class CatalogProblem(Exception):
    """Say what is wrong with the catalog, rather than build a broken page."""


def _rel(path):
    """The path as it reads in an error message, even when it came from
    MODULES_CATALOG and sits outside the repo."""
    try:
        return path.relative_to(ROOT)
    except ValueError:
        return path


def _load(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise CatalogProblem(
            f"{_rel(path)} is missing. It is written by the "
            "catalog-sync workflow; run `python3 scripts/catalog_sync.py "
            "--fetch` or restore it from git.")
    except json.JSONDecodeError as e:
        raise CatalogProblem(f"{_rel(path)} is not valid JSON: {e}")


CATALOG = _load(CATALOG_PATH)
PRESENTATION = _load(PRESENTATION_PATH)

#: The catalog's version, for anything that wants to say which one it built.
VERSION = CATALOG.get("version", "unknown")
#: True while nobody has run the sync yet. The seeded copy carries this.
UNSYNCED = VERSION == "0" * 16


#: How a module reaches a customer, read from the catalog's `sold_via`. A
#: module with none is sold on the page, which is every module today. Anything
#: else is not for sale in the calculator, and the note it shows instead is
#: wording, so it lives in the presentation file keyed by the catalog's own
#: value -- a new channel needs copy, not code.
SELF_SERVE = (None, "", "self_serve", "calculator")


def _price(block, currency, what):
    if not isinstance(block, dict) or currency not in block:
        raise CatalogProblem(
            f"{what} has no {currency} price in the catalog. Prices are read "
            f"from a price block like {{'USD': 19, 'CAD': 26}}; this one is "
            f"{block!r}.")
    return block[currency]


def _one_of_keys(group):
    """A mutually-exclusive group's keys, however the catalog writes them."""
    if isinstance(group, dict):
        return list(group.get("keys") or [])
    if isinstance(group, list):
        return list(group)
    return []


def _exclusive_groups():
    """key -> the name of the one-of group it belongs to, or nothing."""
    out = {}
    for i, group in enumerate(CATALOG.get("one_of") or []):
        name = group.get("name") if isinstance(group, dict) else None
        for key in _one_of_keys(group):
            out[key] = name or f"group{i + 1}"
    return out


EXCLUSIVE = _exclusive_groups()
_WORDING = PRESENTATION.get("modules") or {}


def base() -> dict:
    """The always-included line, figures from the catalog, words from the
    presentation file."""
    c = CATALOG.get("base") or {}
    p = PRESENTATION.get("base") or {}
    trial = c.get("trial") or {}
    days = trial.get("days")
    cap = trial.get("minutes")
    if days is None:
        raise CatalogProblem("the catalog's base has no trial days")
    # The trial line is built from the catalog's own numbers rather than
    # written down, so it cannot promise a trial the product does not give.
    if cap:
        trial_line = (f"{days}-day free trial, up to {cap} minutes, "
                      "add-ons included")
    else:
        trial_line = f"{days}-day free trial, add-ons included"
    return {
        "name": c.get("label") or c.get("name") or "Personal line",
        "price": _price(c.get("price_month"), "USD", "the base"),
        "price_cad": _price(c.get("price_month"), "CAD", "the base"),
        "minutes": c.get("minutes"),
        "trial_days": days,
        "trial_minutes_cap": cap,
        "trial_line": trial_line,
        "tagline": p.get("tagline", ""),
        "does": p.get("does") or [],
        "trial_note": p.get("trial_note", ""),
        "cta": p.get("cta") or "Start your free trial",
        "href": p.get("href") or "https://build.voicecaptures.com/",
    }


def modules() -> list:
    """Every module the catalog carries, in catalog order, with its wording.

    A module with no wording still renders, under its catalog name and with
    no blurb. The alternative -- dropping it -- would mean a new module from
    TorontoLeads silently missing from the page until somebody noticed.
    """
    out = []
    for m in CATALOG.get("modules") or []:
        key = m.get("key")
        if not key:
            raise CatalogProblem("a module in the catalog has no key")
        w = _WORDING.get(key, {})
        countries = m.get("countries")
        out.append({
            "key": key,
            # The catalog calls it `label`. Wording first, then the catalog's
            # own label, then the key spelled out -- a module with no copy
            # yet should still read as something.
            "name": (w.get("name") or m.get("label") or m.get("name")
                     or key.replace("_", " ")),
            "price": _price(m.get("price_month"), "USD", f"module {key}"),
            "price_cad": _price(m.get("price_month"), "CAD", f"module {key}"),
            # `bonus_minutes` is what the catalog publishes. `minutes_included`
            # was a guess, kept as a fallback rather than removed.
            "bonus_minutes": m.get("bonus_minutes")
                             or m.get("minutes_included") or 0,
            # Sold in Canada only. Read from the catalog's country list rather
            # than from a flag of our own, so adding the US to a module in
            # TorontoLeads takes the badge off here with no edit.
            "canada_only": countries == ["CA"],
            "countries": countries,
            # The catalog decides what is sellable. "Coming soon" is simply a
            # module that exists and is not available yet.
            "coming_soon": m.get("available", True) is False,
            # Knowledge base is sold from the dashboard and approved by a
            # person, so the calculator must not sell it: the catalog says
            # `sold_via: dashboard_request` and the card goes read-only,
            # showing how to get it instead of a toggle. Driven by the field,
            # so a module that becomes self-serve needs no edit here.
            "sold_via": m.get("sold_via"),
            "self_serve": m.get("sold_via") in SELF_SERVE,
            "sold_note": (PRESENTATION.get("sold_via_notes") or {}).get(
                m.get("sold_via")),
            "lookup_key": m.get("lookup_key"),
            "exclusive_group": EXCLUSIVE.get(key),
            # The catalog carries a one-line description. It is the fallback
            # for a module nobody has written page copy for, so a new module
            # arrives with words rather than a blank card.
            "benefit": w.get("benefit") or m.get("description", ""),
            "blurb": w.get("blurb") or m.get("description", ""),
            "foot": w.get("foot"),
            "extra": _extra(m),
        })
    return out


def _extra(m):
    """A per-unit add-on price: today, each extra BCC address on owner email.

    The catalog publishes this as a flat `price_per_extra_bcc_month` beside a
    `bcc_lookup_key`, not as a nested object. The nested shape was a guess and
    is still read, so a catalog written either way works.
    """
    block = m.get("price_per_extra_bcc_month")
    lookup, per = m.get("bcc_lookup_key"), "each extra address"
    if block is None:
        e = m.get("extra")
        if not e:
            return None
        block = e.get("price_month") or e.get("price")
        lookup, per = e.get("lookup_key"), e.get("per", per)
    return {
        "price": _price(block, "USD", f"module {m.get('key')} extra"),
        "price_cad": _price(block, "CAD", f"module {m.get('key')} extra"),
        "per": per,
        "lookup_key": lookup,
    }


def packs() -> list:
    out = []
    for p in CATALOG.get("packs") or []:
        minutes = p.get("minutes")
        if not minutes:
            raise CatalogProblem("a minute pack in the catalog has no minutes")
        block = p.get("price") or p.get("price_once")
        out.append({
            "minutes": minutes,
            "price": _price(block, "USD", f"the {minutes}-minute pack"),
            "price_cad": _price(block, "CAD", f"the {minutes}-minute pack"),
            "lookup_key": p.get("lookup_key"),
        })
    return out


def groups() -> list:
    """The three rows on the page, with any module the presentation file does
    not place appended to the last one -- so a module added in TorontoLeads
    shows up somewhere rather than nowhere."""
    listed = modules()
    by_key = {m["key"]: m for m in listed}
    out, placed = [], set()
    for g in PRESENTATION.get("groups") or []:
        members = [k for k in g.get("members", []) if k in by_key]
        placed.update(members)
        out.append({"key": g.get("key", ""), "name": g.get("name", ""),
                    "members": members})
    missing = [m["key"] for m in listed if m["key"] not in placed]
    if missing:
        if not out:
            out.append({"key": "more", "name": "More", "members": []})
        out[-1]["members"].extend(missing)
    return out


def notes() -> list:
    return PRESENTATION.get("notes") or []


def enterprise() -> dict:
    return PRESENTATION.get("enterprise") or {}


def check() -> None:
    """Build every view once, so a catalog the page cannot read fails the
    build with a sentence instead of a traceback halfway down a page."""
    base(); modules(); packs(); groups(); notes(); enterprise()
    keys = {m["key"] for m in modules()}
    unknown = sorted(set(_WORDING) - keys)
    if unknown:
        raise CatalogProblem(
            "pricing/modules-presentation.json has wording for "
            + ", ".join(unknown)
            + " , which the catalog does not carry. Remove it, or it is "
              "copy nobody will ever see.")


if __name__ == "__main__":
    check()
    b = base()
    print(f"catalog {VERSION}{' (never synced)' if UNSYNCED else ''}")
    print(f"  base {b['name']}: ${b['price']} / CA${b['price_cad']}, "
          f"{b['minutes']} min, {b['trial_line']}")
    for m in modules():
        flags = [f for f, on in (("Canada only", m["canada_only"]),
                                 ("coming soon", m["coming_soon"]),
                                 (f"sold via {m['sold_via']}",
                                  not m["self_serve"]),
                                 (f"+{m['bonus_minutes']} min", m["bonus_minutes"]))
                 if on]
        print(f"  {m['key']:<24} ${m['price']:>3} / CA${m['price_cad']:>3}"
              + ("   " + ", ".join(flags) if flags else ""))
    for p in packs():
        print(f"  pack {p['minutes']:>3} min            ${p['price']:>3} / CA${p['price_cad']:>3}")
