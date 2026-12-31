#!/usr/bin/env python3
"""
build-pages.py — emit the standalone pages: /about/, /careers/, /privacy/, /terms/.

These are NOT generated from index.html. index.html is a single-page app whose
script expects its own markup; running it on a page that has none of it would
throw on first paint. They carry the same shell instead — fonts, palette,
header, theme toggle, footer — so they read as part of the same site.

Replaces the older build-legal.py. Delete that file; deploy.ps1 calls this one.

    python build-pages.py
"""

import html
import json
import os

import demo_gate
import modules_data
import guide_content as guides
import testimonials
import pathlib
import re

import pricing_data
import pricing_flag

# ---- image dimensions -------------------------------------------------------
# width and height on an <img> are what the browser uses to reserve the right
# box before the file arrives. Hard-coded, they drift: every *-in image on the
# sector pages claimed 1000x667 while the file was 1400x787, so the browser
# held open a 3:2 gap and the page jumped when a 16:9 photograph landed in it.
# Reading the real size off the file makes that impossible. Parsed from the
# WebP header rather than with Pillow, to keep this build dependency-free.
def img_size(name):
    """(width, height) of img/<name>.webp, read from its RIFF header."""
    b = (pathlib.Path("img") / f"{name}.webp").read_bytes()
    if b[:4] != b"RIFF" or b[8:12] != b"WEBP":
        raise ValueError(f"img/{name}.webp is not a WebP file")
    kind = b[12:16]
    if kind == b"VP8X":                       # extended: 24-bit canvas size
        w = int.from_bytes(b[24:27], "little") + 1
        h = int.from_bytes(b[27:30], "little") + 1
    elif kind == b"VP8 ":                     # lossy: 14 bits each, after the
        w = int.from_bytes(b[26:28], "little") & 0x3FFF   # 0x9d012a sync code
        h = int.from_bytes(b[28:30], "little") & 0x3FFF
    elif kind == b"VP8L":                     # lossless: 14+14 bits, minus one
        bits = int.from_bytes(b[21:25], "little")
        w = (bits & 0x3FFF) + 1
        h = ((bits >> 14) & 0x3FFF) + 1
    else:
        raise ValueError(f"img/{name}.webp: unknown chunk {kind!r}")
    return w, h


def img_wh(name):
    """The width=".." height=".." attributes for img/<name>.webp."""
    w, h = img_size(name)
    return f'width="{w}" height="{h}"'


import shell

def _package_phrases() -> str:
    """"20 minutes for $20 on Personal Line, 50 for $75 on Business Lite ..."
    built from the catalog so the FAQ cannot drift from the pricing page."""
    parts = []
    for key in pricing_data.ORDER:
        pkg = pricing_data.package_for(key)
        if not pkg:
            continue
        parts.append(f"{pkg['minutes']} minutes for "
                     f"{pricing_data.money(pkg['price'])} on "
                     f"{pricing_data.PLANS[key]['name']}")
    return ", ".join(parts[:-1]) + " and " + parts[-1]


def _trial_phrases() -> str:
    """"7 days and 15 minutes on Personal Line, 14 days and 60 minutes on
    Business" -- the terms page states the trial the catalog sells.

    Enterprise is stated separately, and last, because its trial carries a
    condition the others do not ("one location"). It used to have no minutes
    cap at all; TorontoLeads #126 gave it 60, which is why it is now excluded
    from the loop by key rather than by having no cap to print."""
    seen, parts = set(), []
    for key in pricing_data.ORDER:
        if key == "enterprise":
            continue
        p = pricing_data.PLANS[key]
        t = p.get("trial") or {}
        if not t.get("minutes_cap"):
            continue
        shape = (t["days"], t["minutes_cap"])
        name = p["name"] if key == "personal" else "Business"
        if shape in seen:
            continue
        seen.add(shape)
        parts.append(f"{t['days']} days and {t['minutes_cap']} minutes on {name}")
    ent = pricing_data.PLANS["enterprise"]["trial"]
    cap = f" and {ent['minutes_cap']} minutes" if ent.get("minutes_cap") else ""
    parts.append(f"{ent['days']} days{cap} on Enterprise, at {ent['note']}")
    return ", ".join(parts[:-1]) + " and " + parts[-1]


# 14 days is where every line starts: the admin retention control takes 14, 90
# and 365 days and nothing else. The longer windows are not written out here --
# they come from the history modules in the catalog, so a module that changes or
# goes away cannot leave this page promising a window nobody can buy.
BASE_RETENTION_DAYS = 14

# The trial, as the catalog sells it, and the minutes the line includes.
_TRIAL = modules_data.CATALOG["base"]["trial"]
_BASE_MIN = modules_data.CATALOG["base"]["minutes"]


def _retention_phrase() -> str:
    """"14 days, or 90 days or a year with a history module" -- the window on a
    VoiceCaptures line, from the catalog."""
    longer = []
    for m in modules_data.CATALOG["modules"]:
        if m["key"].startswith("history_") and m.get("available"):
            days = int(m["key"].split("_")[1])
            longer.append("a year" if days >= 365 else f"{days} days")
    if not longer:
        return f"{BASE_RETENTION_DAYS} days"
    tail = " or ".join([", ".join(longer[:-1]), longer[-1]] if len(longer) > 2
                       else longer)
    return f"{BASE_RETENTION_DAYS} days, or {tail} with a history module"


def _legacy_retention_phrase() -> str:
    """"14 days on Personal Line and Business Lite, and 90 days on Business
    Pro". The earlier plans are closed to new customers but the lines on them
    are still answering calls, and this page is their privacy policy too, so
    their windows are stated beside the modular one rather than replaced by it.
    Built from the same plan data the old pricing page used."""
    by_days = {}
    for key in pricing_data.ORDER:
        pl = pricing_data.PLANS[key]
        if pl.get("retention_days"):
            by_days.setdefault(pl["retention_days"], []).append(pl["name"])
    parts = []
    for days, names in sorted(by_days.items()):
        who = " and ".join([", ".join(names[:-1]), names[-1]] if len(names) > 1
                           else names)
        parts.append(f"{days} days on {who}")
    return ", and ".join(parts)


def _annual_phrase() -> str:
    a = pricing_data.CATALOG["annual"]
    return (f"twelve months for the price of "
            f"{12 - a['months_free']} ({a['label']})")


def _promo_phrases() -> str:
    pr = pricing_data.CATALOG["promos"]
    ra, pt = pr["referral_affiliate"], pr["personal_tester"]
    return (f"a referral or affiliate code gives up to {ra['days']} days and "
            f"{ra['minutes_cap']} minutes, and a tester code gives "
            f"{pricing_data.PLANS['personal']['name']} free for "
            f"{pt['free_months']} months at {pt['monthly_minutes']} minutes a "
            f"month")


# The plain-language billing rules, read from the catalog so the terms page
# and the pricing page cannot state different ones.
TERMS_RULES = pricing_data.CATALOG["rules"]

ROOT = pathlib.Path(__file__).parent
PRIVACY_UPDATED = "27 December 2026"
TERMS_UPDATED = "2 December 2026"
# Its own date, because this page borrowed the terms' one and so moved whenever the terms
# did. A "last updated" that changes while the words do not is the one thing a date like
# this is for, and on a consent page it is worth being exact about. The consent VERSION
# below is already separate, and neither moves unless this page's own wording does.
CALLER_TEXTS_UPDATED = "25 November 2026"

# The version the in-product caller-texts consent is keyed to: TorontoLeads
# consent-texts.js CALLER_SMS_CONSENT_VERSION. Bump it here and there together
# when that consent changes. 2026-11-24.1: the receptionist offers a text after a
# message or a booking and sends one only on a yes (TorontoLeads#164).
# 2026-11-25.1: missed-call text-back is sent only to a caller who said yes on the
# call (TorontoLeads#174); the page's wording changed, so the version moves.
CONSENT_VERSION = "2026-11-25.1"

# Share cards. A page gets its own when the default card would misdescribe it;
# everything else uses the default. The filenames are versioned because
# LinkedIn, Facebook, Slack and iMessage each cache a preview by URL -- swapping
# an image in place leaves every link already in the wild on the old one.
# "Sent", not "texted": the line texts in Canada and emails in the US, and
# this one string is the alt text on every page's share card.
OG_DEFAULT = ("og-image-2.png",
              "VoiceCaptures \u2014 every call answered, every job booked, "
              "details sent to you.")
OG_BY_SLUG = {
    "win-back": ("og-win-back.png",
                 "VoiceCaptures \u2014 send us the customers you haven\u2019t seen "
                 "in a year; we call them and book them back in."),
}
EMAIL = "hello@voicecaptures.com"
ADDR = "Toronto, Ontario, Canada"
# The legal owner's name is deliberately not published. Carriers and
# regulators get it from the registration record; the site shows the
# trading name only.
BRAND = "VoiceCaptures"
API = "https://api.voicecaptures.com"
CAL = "https://calendly.com/hello-voicecaptures"
# The 30-minute event, for pages that should skip the chooser.
CAL30 = CAL + "/30min"
# The self-serve builder's real host. This is the ONE place it is written.
# It was demo.voicecaptures.com until build.voicecaptures.com went live on
# Dec 15; demo now redirects there, but the site points at the real host so
# that nothing depends on a redirect -- a form POST through one is not
# reliably still a POST on the other side.
DEMO = "https://build.voicecaptures.com"
# Every other link on the site goes through our own page, which forwards the
# query string on to DEMO. Keeps ?src= tags working and the host swappable.
DEMO_PAGE = "/demo/"

# ---------------------------------------------------------------- shell ----

# The shell is no longer written here. It is assembled from index.html at build
# time by shell.py — one nav, one footer, one stylesheet for the whole site —
# and the bodies below, which predate the redesign, are carried inside a
# .ported wrapper with this file's previous stylesheet scoped under it.
OLD_BODY_CSS = """
:root{
  --bg:#0b0d13; --bg2:#12151d; --bg3:#191d27;
  --text:#f0f0ec; --muted:#9a9a90; --faint:#555;
  --line:rgba(255,255,255,0.08); --line2:rgba(255,255,255,0.15);
  --blue:#2563EB; --blue-dk:#1D4ED8; --blue-glow:rgba(37,99,235,0.15);
  --cyan:#22D3EE; --cyan-lt:#67E8F9;
  --wb:#A78BFA; --wb-dk:#C4B5FD; --wb-glow:rgba(167,139,250,.14);
  --red:#E24B4A;
  --display:'Manrope',sans-serif; --body:'DM Sans',sans-serif;
}
html[data-theme="light"]{
  --bg:#f6f8fc; --bg2:#ffffff; --bg3:#ffffff;
  --text:#0d1729; --muted:#5a6b82; --faint:#8496ab;
  --line:rgba(13,23,41,.10); --line2:rgba(13,23,41,.18);
  --blue:#2563EB; --blue-dk:#1D4ED8; --blue-glow:rgba(37,99,235,.12);
  --cyan:#0E93B8; --cyan-lt:#0B7C9C;
  --wb:#7C3AED; --wb-dk:#6D28D9; --wb-glow:rgba(124,58,237,.10);
  --red:#D13B3A;
}
*{margin:0;padding:0;box-sizing:border-box;min-width:0}
html{overflow-x:clip}
body{background:var(--bg);color:var(--text);font-family:var(--body);
  line-height:1.7;-webkit-font-smoothing:antialiased;overflow-x:clip;max-width:100%}
img{display:block;max-width:100%}
a{color:var(--blue);text-decoration:none}
a:hover{color:var(--blue-dk)}
:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
.wrap{width:100%;max-width:1060px;margin:0 auto;padding:0 clamp(18px,4vw,24px)}
.alt{background:var(--bg2)}
html[data-theme="light"] .alt{background:#eef2f9}

/* header */
header{position:sticky;top:0;z-index:50;background:rgba(11,13,19,.76);
  -webkit-backdrop-filter:blur(22px) saturate(150%);backdrop-filter:blur(22px) saturate(150%);
  border-bottom:1px solid var(--line)}
html[data-theme="light"] header{background:rgba(246,248,252,.85)}
@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){
  header{background:rgba(11,13,19,.94)}
  html[data-theme="light"] header{background:#f6f8fc}
}
.bar{max-width:1060px;margin:0 auto;padding:14px 24px;display:flex;align-items:center;gap:14px}
.brand{display:flex;align-items:center;gap:10px;text-decoration:none;color:inherit}
.brand:hover{color:inherit;opacity:.85}
.brand img{height:32px;width:auto}
.brand span{font-family:var(--display);font-weight:700;font-size:18px;letter-spacing:-.01em}
.nav{display:flex;align-items:center;gap:4px;margin-left:auto;margin-right:12px}
.nav-a{font-family:var(--body);font-size:13.5px;font-weight:500;color:var(--muted);
  background:none;border:0;cursor:pointer;padding:8px 12px;border-radius:8px;
  text-decoration:none;white-space:nowrap;transition:color .18s,background .18s}
.nav-a:hover{color:var(--text);background:rgba(255,255,255,.06)}
.nav-a[aria-current="page"]{color:var(--text);font-weight:700}
html[data-theme="light"] .nav-a:hover{background:rgba(13,23,41,.05)}

/* ---- "Book a call" is the highest-intent action in the nav, and as plain
   text it read as one more link. Amber keeps it clear of the blue primary
   CTA and the cyan demo-line dot, so the three don't compete. ---- */
.theme-btn{flex:0 0 auto;width:38px;height:38px;border-radius:10px;cursor:pointer;
  background:none;border:1px solid var(--line2);color:var(--muted);
  display:flex;align-items:center;justify-content:center;margin-left:0;
  transition:color .18s,border-color .18s}
.theme-btn:hover{color:var(--text)}
.theme-btn svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.8;
  stroke-linecap:round;stroke-linejoin:round}
.t-moon{display:none}
html[data-theme="light"] .t-sun{display:none}
html[data-theme="light"] .t-moon{display:block}

/* type */
h1{font-family:var(--display);font-weight:700;font-size:clamp(30px,4.6vw,46px);
  letter-spacing:-.02em;line-height:1.1;margin-bottom:16px}
h2{font-family:var(--display);font-weight:700;font-size:clamp(22px,3.2vw,30px);
  letter-spacing:-.02em;line-height:1.2;margin-bottom:10px;scroll-margin-top:86px}
h3{font-family:var(--display);font-size:16.5px;font-weight:700;line-height:1.4;margin-bottom:6px}
h1 .hl,h2 .hl{color:var(--blue)}
.eyebrow{font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;
  color:var(--muted);margin-bottom:18px}
.lede{font-size:17.5px;color:var(--muted);max-width:640px;margin-bottom:22px}
section{padding:clamp(44px,6vw,72px) 0}
.prose p{font-size:16px;margin-bottom:16px;max-width:680px}
.fine{font-size:12.5px;color:var(--muted);line-height:1.6}

/* buttons */
.btn{font-family:var(--body);font-size:15px;font-weight:700;padding:14px 30px;border-radius:8px;
  display:inline-block;border:0;cursor:pointer;text-align:center;
  transition:background .2s,transform .1s,border-color .2s}
.btn-primary{background:var(--cyan);color:var(--bg)}
.btn-primary:hover{background:var(--cyan-lt);color:var(--bg);transform:translateY(-1px)}
html[data-theme="light"] .btn-primary{background:var(--blue);color:#fff;
  box-shadow:0 8px 26px rgba(37,99,235,.22)}
html[data-theme="light"] .btn-primary:hover{background:var(--blue-dk);color:#fff}
.btn-ghost{background:transparent;border:1px solid var(--line2);color:var(--text)}
.btn-ghost:hover{background:var(--bg3);color:var(--text)}
.btn[disabled]{opacity:.55;cursor:not-allowed;transform:none}

/* cards */
.cards{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));margin-top:28px}
.card{background:var(--bg2);border:1px solid var(--line);border-radius:14px;padding:22px}
html[data-theme="light"] .card{box-shadow:0 6px 20px rgba(13,23,41,.06)}
.card p{font-size:14.5px;color:var(--muted);margin:0}
.card .ic{width:34px;height:34px;border-radius:9px;display:flex;align-items:center;
  justify-content:center;background:var(--blue-glow);color:var(--blue);margin-bottom:14px;
  font-family:var(--display);font-weight:700;font-size:15px}

/* badge strip */
.badges{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:24px}
.badge{font-size:12.5px;font-weight:700;padding:6px 13px;border-radius:999px;
  border:1px solid var(--line2);color:var(--muted)}
.badge-live{border-color:color-mix(in srgb,var(--cyan) 55%,transparent);color:var(--cyan)}

/* callout box (legal pages) */
.box{background:var(--bg2);border:1px solid var(--line);border-left:3px solid var(--cyan);
  border-radius:10px;padding:16px 18px;margin:18px 0;max-width:680px}
html[data-theme="light"] .box{box-shadow:0 6px 20px rgba(13,23,41,.06)}
.box p:last-child{margin-bottom:0}

/* document pages */
.doc{padding:clamp(44px,6vw,72px) 0 clamp(56px,7vw,88px);max-width:760px}
.doc .updated{font-size:13px;color:var(--muted);margin-bottom:8px}
.doc .intro{font-size:17px;color:var(--muted);margin:22px 0 8px}
/* The one line under the date. Same size as the body, the ink of a
   heading, so it reads as a statement rather than fine print. */
.doc .intro-note{font-size:15.5px;color:var(--ink);font-weight:600;
  margin:14px 0 0;max-width:62ch}
.doc h2{font-size:21px;margin:40px 0 10px;padding-top:26px;border-top:1px solid var(--line)}
.doc h3{font-size:15.5px;margin:22px 0 4px;scroll-margin-top:86px}
.doc p{font-size:15.5px;margin-bottom:14px}
.doc ul{margin:0 0 16px 20px}
.doc li{font-size:15.5px;margin-bottom:7px}
.doc dt{font-weight:700;font-size:15.5px;margin-top:12px}
.doc dd{font-size:15.5px;color:var(--muted);margin-left:0}

/* roles */
.role{background:var(--bg2);border:1px solid var(--line);border-radius:16px;
  margin-bottom:16px;overflow:hidden}
html[data-theme="light"] .role{box-shadow:0 6px 20px rgba(13,23,41,.06)}
.role summary{list-style:none;cursor:pointer;padding:24px;display:block}
.role summary::-webkit-details-marker{display:none}
.role summary:hover{background:rgba(127,127,127,.04)}
.role-top{display:flex;align-items:flex-start;gap:16px}
.role-top h3{font-size:19px;margin-bottom:6px}
.role-sum{font-size:14.5px;color:var(--muted);margin:0}
.role-toggle{margin-left:auto;flex:0 0 auto;font-size:13px;font-weight:700;color:var(--blue);
  display:flex;align-items:center;gap:6px;white-space:nowrap}
.role-toggle svg{width:12px;height:12px;transition:transform .2s}
.role[open] .role-toggle svg{transform:rotate(180deg)}
.role[open] .role-toggle .lbl-more{display:none}
.role:not([open]) .role-toggle .lbl-less{display:none}
.role-meta{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.role-body{padding:0 24px 26px;border-top:1px solid var(--line);margin-top:4px;padding-top:22px}
.role-body h4{font-family:var(--display);font-size:13px;font-weight:700;letter-spacing:.09em;
  text-transform:uppercase;color:var(--muted);margin:22px 0 8px}
.role-body h4:first-child{margin-top:0}
.role-body ul{margin:0 0 4px 20px}
.role-body li{font-size:14.5px;margin-bottom:6px}
.role-body .apply{margin-top:22px}

/* forms */
.formwrap{background:var(--bg2);border:1px solid var(--line);border-radius:16px;
  padding:clamp(22px,3vw,30px);max-width:760px}
html[data-theme="light"] .formwrap{box-shadow:0 6px 20px rgba(13,23,41,.06)}
.grid2{display:grid;gap:16px;grid-template-columns:1fr 1fr}
@media (max-width:620px){ .grid2{grid-template-columns:1fr} }
.f{margin-bottom:16px}
.f label{display:block;font-size:13px;font-weight:700;margin-bottom:6px}
.f .opt{font-weight:400;color:var(--muted)}
.f input,.f select,.f textarea{width:100%;font-family:var(--body);font-size:15px;
  color:var(--text);background:var(--bg3);border:1px solid var(--line2);border-radius:9px;
  padding:11px 13px;transition:border-color .18s}
html[data-theme="light"] .f input,html[data-theme="light"] .f select,
html[data-theme="light"] .f textarea{background:#fbfcfe}
.f textarea{min-height:104px;resize:vertical;line-height:1.6}
.f input:focus,.f select:focus,.f textarea:focus{border-color:var(--blue);outline:none}
.f .hint{font-size:12.5px;color:var(--muted);margin-top:6px}
.f input[type=file]{padding:9px;cursor:pointer}
.f input[type=file]::file-selector-button{font-family:var(--body);font-size:13px;font-weight:700;
  margin-right:12px;padding:7px 14px;border-radius:7px;border:1px solid var(--line2);
  background:var(--bg2);color:var(--text);cursor:pointer}
.check{display:flex;gap:11px;align-items:flex-start;font-size:14px;margin:4px 0 20px;
  line-height:1.55}
.check input{width:17px;height:17px;flex:0 0 auto;margin-top:3px;accent-color:var(--blue)}
.f-msg{font-size:14px;margin-top:14px;padding:12px 14px;border-radius:9px;display:none}
.f-msg.err{display:block;background:rgba(226,75,74,.12);color:#E24B4A;
  border:1px solid rgba(226,75,74,.3)}
.f-ok{display:none;text-align:center;padding:12px 0}
.f-ok h3{font-size:19px;margin-bottom:8px}
.f-ok p{color:var(--muted);font-size:15px;max-width:440px;margin:0 auto}
.f-ok .tick{width:46px;height:46px;border-radius:50%;background:var(--blue-glow);
  color:var(--blue);display:flex;align-items:center;justify-content:center;margin:0 auto 14px}
.f-ok .tick svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:2.4;
  stroke-linecap:round;stroke-linejoin:round}

/* footer */
footer{padding:36px 0;border-top:1px solid var(--line);background:var(--bg2)}
html[data-theme="light"] footer{background:#eef2f9}
.foot{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:20px}
.foot img{height:28px;width:auto}
.foot .tl{font-size:10px;text-transform:uppercase;letter-spacing:.15em;color:var(--muted);margin-top:8px}
.foot a,.foot .desc{font-size:13px;color:var(--muted)}
.foot a:hover{color:var(--blue)}
.foot-legal{display:flex;gap:16px;flex-wrap:wrap}

/* ---- "Book a call" is the highest-intent action in the nav, and as plain
   text it read as one more link. Amber keeps it clear of the blue primary
   CTA and the cyan demo-line dot, so the three don't compete. The themed
   selectors are deliberate: the generic .nav-a rules are themed too. ---- */
html .nav-a.nav-cal,
html[data-theme="light"] .nav-a.nav-cal,
html[data-theme="dark"] .nav-a.nav-cal{
  background:#F59E0B;color:#1a1205;font-weight:700;border-color:#F59E0B}
html .nav-a.nav-cal:hover,
html[data-theme="light"] .nav-a.nav-cal:hover,
html[data-theme="dark"] .nav-a.nav-cal:hover{
  background:#FBBF24;color:#1a1205;border-color:#FBBF24}
html[data-theme="light"] .nav-a.nav-cal{box-shadow:0 4px 14px rgba(245,158,11,.28)}

/* ---- Client dashboard link. Red because it is the one nav item aimed at
   existing customers rather than prospects, so it should not read as part of
   the sales path. The dot pulses once the page settles; it is a "this is new"
   marker, not a live-status indicator. ---- */
html .nav-a.nav-dash,
html[data-theme="light"] .nav-a.nav-dash,
html[data-theme="dark"] .nav-a.nav-dash{
  background:none;color:var(--text);font-weight:600;
  border:1px solid color-mix(in srgb,var(--blue) 42%,transparent);
  display:inline-flex;align-items:center;gap:7px}
html .nav-a.nav-dash:hover,
html[data-theme="light"] .nav-a.nav-dash:hover,
html[data-theme="dark"] .nav-a.nav-dash:hover{
  background:var(--blue-glow);color:var(--text);
  border-color:color-mix(in srgb,var(--blue) 70%,transparent)}
.nav-dash .dot{width:8px;height:8px;border-radius:50%;background:#38BDF8;flex:0 0 auto;
  box-shadow:0 0 0 0 rgba(56,189,248,.8);animation:dashblip 1.9s ease-out infinite}
@keyframes dashblip{
  0%  {box-shadow:0 0 0 0 rgba(56,189,248,.85);opacity:1}
  70% {box-shadow:0 0 0 7px rgba(56,189,248,0);opacity:.55}
  100%{box-shadow:0 0 0 0 rgba(56,189,248,0);opacity:1}
}
.nav-dash .tag{display:none}
@media (prefers-reduced-motion:reduce){ .nav-dash .dot{animation:none} }

/* Between the nav's hide breakpoint and ~1180px the bar is now one item
   longer than it used to be and spills past the logo. Tighten the spacing
   through that band rather than hiding the whole nav on a laptop. */
@media (max-width:1180px){
  .nav{gap:1px;margin-right:8px}
  .nav-a{padding:8px 9px;font-size:13px}
  .nav-dash .tag{display:none}
}

/* ---- Compact nav: same burger as the main site, so a phone visitor can
   still reach Members, Careers and the rest. ---- */
.bar > *{flex:0 0 auto}
.nav > *{flex:0 0 auto}
/* The auto margin goes on the nav, not the brand: on the brand it collects
   the bar's slack right after the logo and opens a hole there. */
.brand{margin-right:0}
.nav{margin-left:0;margin-right:0}
.burger{display:none;flex:0 0 auto;width:40px;height:40px;border-radius:10px;cursor:pointer;
  background:none;border:1px solid var(--line2);
  align-items:center;justify-content:center;flex-direction:column;gap:4px;margin-left:auto}
.burger span{display:block;width:17px;height:2px;border-radius:2px;background:var(--text);
  transition:transform .22s,opacity .18s}
.burger[aria-expanded="true"] span:nth-child(1){transform:translateY(6px) rotate(45deg)}
.burger[aria-expanded="true"] span:nth-child(2){opacity:0}
.burger[aria-expanded="true"] span:nth-child(3){transform:translateY(-6px) rotate(-45deg)}
.mnav{border-top:1px solid var(--line);background:var(--bg2);
  /* The old calc(100vh - 68px) was a stale guess at the header height: the bar
     is taller now and the announcement bar sits above it on phones, so the last
     button in .mnav-foot fell below the fold. JS measures the panel's real top
     and writes --mnav-max; these are the no-JS fallback, and dvh so mobile
     browser chrome counts. */
  max-height:var(--mnav-max,calc(100vh - 124px));overflow-y:auto;
  -webkit-overflow-scrolling:touch;overscroll-behavior:contain}
@supports (height:100dvh){
  .mnav{max-height:var(--mnav-max,calc(100dvh - 124px))}
}
.mnav[hidden]{display:none}
.mnav-in{max-width:1060px;margin:0 auto;
  padding:14px clamp(18px,4vw,24px) calc(26px + env(safe-area-inset-bottom,0px))}
.mnav-a{display:block;width:100%;text-align:left;font-family:var(--body);font-size:16px;
  font-weight:600;color:var(--text);background:none;border:0;cursor:pointer;margin:0;
  padding:11px 12px;border-radius:10px;text-decoration:none;line-height:1.4}
.mnav-a:hover{background:rgba(127,127,127,.09);color:var(--text)}
.mnav-dash{display:flex;align-items:center;gap:10px;font-size:15.5px;font-weight:700;
  color:var(--text);background:var(--bg3);
  border:1px solid color-mix(in srgb,var(--blue) 40%,transparent);
  border-radius:12px;padding:13px 14px;margin-bottom:10px;text-decoration:none}
.mnav-dash:hover{background:var(--blue-glow);color:var(--text)}
.mnav-dash .mnav-dash-t{display:block;line-height:1.3}
.mnav-dash .mnav-dash-s{display:block;font-size:12.5px;font-weight:500;color:var(--muted);
  line-height:1.35;margin-top:1px}
.mnav-dash .dot{width:8px;height:8px;border-radius:50%;background:#38BDF8;flex:0 0 auto;
  animation:dashblip 1.9s ease-out infinite}
.mnav-dash .tag{margin-left:auto;align-self:flex-start;font-style:normal;font-size:9.5px;
  font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--blue);
  background:var(--blue-glow);border-radius:4px;padding:2px 5px}
.mnav-top{margin:0 0 14px;padding-bottom:14px;border-bottom:1px solid var(--line)}
.mnav-top .btn{width:100%;font-size:14.5px;padding:12px 18px;
  display:inline-flex;align-items:center;justify-content:center}
.mnav-top .demo-cta-t{align-items:center;text-align:center}
.mnav-foot{display:flex;flex-direction:column;gap:9px;margin-top:16px;
  padding-top:16px;border-top:1px solid var(--line)}
.mnav-foot .btn{width:100%;font-size:14.5px;padding:12px 18px}
@media (max-width:900px){
  .nav{display:none}
  .burger{display:flex}
  .theme-btn{margin-left:0}
}
@media (min-width:901px){ .mnav{display:none} }

/* One shared height for every control in the bar. */
.bar{align-items:center}
.nav .nav-a{height:38px;display:inline-flex;align-items:center;padding:0 11px;
  font-size:14px;line-height:1}
.theme-btn{width:38px;height:38px}

.mnav .btn-amber,header .mnav .btn-amber{background:#F59E0B;color:#1a1205;
  border:1px solid #F59E0B;box-shadow:none}
.mnav .btn-amber:hover,header .mnav .btn-amber:hover{background:#FBBF24;color:#1a1205;
  border-color:#FBBF24}

/* ---- Win-back accent -----------------------------------------------------
   Outbound is a different product from the receptionist, sold to a different
   moment, so it carries its own colour wherever it shows up. Violet is the one
   hue nothing else in the palette uses: links are blue, the primary CTA is
   cyan, Book a call is amber. ---- */
html .nav-a.nav-wb,
html[data-theme="light"] .nav-a.nav-wb{color:var(--wb);font-weight:600}
html .nav-a.nav-wb:hover,
html[data-theme="light"] .nav-a.nav-wb:hover{color:var(--wb-dk);background:var(--wb-glow)}
html .nav-a.nav-wb[aria-current="page"]{color:var(--wb);font-weight:700}
.mnav-a.mnav-wb{display:flex;align-items:center;gap:9px;color:var(--wb);font-weight:600}
.mnav-a.mnav-wb:hover{background:var(--wb-glow);color:var(--wb)}
.mnav-wb .wbdot{width:7px;height:7px;border-radius:50%;background:var(--wb);flex:0 0 auto}
.foot-legal a.f-wb{color:var(--wb)}
.foot-legal a.f-wb:hover{color:var(--wb-dk)}

/* Panel headings and the indented sector rows, matching the main site. */
.mnav-h{font-size:10.5px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;
  color:var(--faint);margin:14px 0 4px;padding:0 12px}
.mnav-a.sub{font-weight:500;font-size:15px;color:var(--muted);padding-left:20px}
.mnav-a.sub:hover{color:var(--text)}

/* The outbound page itself runs on the accent -- links, highlights and primary
   buttons -- so landing there feels like a different room of the same house. */
body[data-page="win-back"]{--blue:var(--wb);--blue-dk:var(--wb-dk);
  --blue-glow:var(--wb-glow);--cyan:var(--wb);--cyan-lt:var(--wb-dk)}
/* Members keeps its blue there: it belongs to the receptionist product. */
body[data-page="win-back"] .nav-a.nav-dash,
body[data-page="win-back"] .mnav-dash{border-color:rgba(59,130,246,.42)}
body[data-page="win-back"] .nav-a.nav-dash:hover,
body[data-page="win-back"] .mnav-dash:hover{background:rgba(59,130,246,.14);
  border-color:rgba(59,130,246,.7)}
body[data-page="win-back"] .mnav-dash .tag{color:#3B82F6;background:rgba(59,130,246,.14)}
body[data-page="win-back"] .eyebrow{color:var(--wb)}

/* ---- The one contact form. Lifted from the home page, where it used to sit
   inside the sector flow; the markup and class names are unchanged so the two
   do not drift apart. ---- */
.in-card{max-width:640px;margin:0 auto;background:var(--bg3);border:1px solid var(--line);
  border-radius:16px;padding:clamp(24px,4vw,36px)}
html[data-theme="light"] .in-card{box-shadow:0 6px 20px rgba(13,23,41,.06)}
.in-leg{font-size:10px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;
  color:var(--cyan);margin:0 0 14px;padding-bottom:9px;border-bottom:1px solid var(--line)}
.in-leg + .in-row{margin-top:0}
.in-card .in-leg:not(:first-child){margin-top:26px}
.in-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));
  gap:14px;margin-bottom:14px}
.in-f{display:block}
.in-f > span{display:block;font-size:12px;color:var(--muted);margin-bottom:6px}
.in-f > span em{font-style:normal;color:var(--faint)}
.in-f input,.in-f select,.in-f textarea{width:100%;background:var(--bg2);
  border:1px solid var(--line2);border-radius:9px;padding:12px 14px;color:var(--text);
  font-family:var(--body);font-size:14.5px}
.in-f textarea{resize:vertical;line-height:1.55}
.in-f input:focus,.in-f select:focus,.in-f textarea:focus{outline:2px solid var(--cyan);
  outline-offset:1px}
.in-f select{appearance:none;cursor:pointer;
  background-image:linear-gradient(45deg,transparent 50%,var(--muted) 50%),
                   linear-gradient(135deg,var(--muted) 50%,transparent 50%);
  background-position:calc(100% - 18px) 50%,calc(100% - 13px) 50%;
  background-size:5px 5px,5px 5px;background-repeat:no-repeat;padding-right:36px}
.in-note{font-size:11.5px;color:var(--faint);margin:18px 0 14px;line-height:1.6}
.in-go{width:100%;padding:15px}
.in-msg{font-size:13px;color:var(--muted);margin-top:14px;text-align:center;min-height:18px}
.in-msg.err{color:var(--red)}
.in-msg.ok{color:var(--cyan)}
.in-alt{text-align:center;margin-top:26px;font-size:14px;color:var(--muted)}

/* ---- Sector dropdown, so the bar is the same one the home page has ---- */
.nav-drop{position:relative;display:flex;align-items:center}
.nav-trigger{display:inline-flex;align-items:center;gap:7px;cursor:pointer;
  background:none;border:1px solid var(--line2);border-radius:9px}
.nav-trigger:hover{border-color:color-mix(in srgb,var(--cyan) 50%,transparent)}
.nav-trigger[aria-expanded="true"]{border-color:var(--cyan);color:var(--cyan)}
html[data-theme="light"] .nav-trigger{border-color:rgba(18,35,63,.22);color:#12233f}
html[data-theme="light"] .nav-trigger:hover{border-color:#2563EB;color:#1D4ED8}
.nav-car{width:12px;height:12px;opacity:.75;transition:transform .2s}
.nav-trigger[aria-expanded="true"] .nav-car{transform:rotate(180deg);opacity:1}
.nav-menu{position:absolute;left:0;top:calc(100% + 12px);min-width:292px;padding:8px;
  border-radius:14px;background:var(--bg2);border:1px solid var(--line);
  box-shadow:0 22px 52px rgba(0,0,0,.45);z-index:60}
html[data-theme="light"] .nav-menu{box-shadow:0 22px 52px rgba(13,23,41,.14)}
.nav-menu[hidden]{display:none}
.nav-menu a{display:grid;grid-template-columns:auto 1fr;column-gap:12px;row-gap:1px;
  align-items:center;padding:11px 13px;border-radius:11px;text-decoration:none}
.nav-menu a:hover{background:rgba(127,127,127,.09)}
.nav-menu a i{grid-row:1/span 2;width:4px;height:26px;border-radius:2px;display:block;
  background:var(--line2);transition:background .16s}
.nav-menu a:hover i{background:var(--cyan)}
.nav-menu a b{font-size:14px;font-weight:700;color:var(--text);line-height:1.3}
.nav-menu a em{font-style:normal;font-size:12px;color:var(--muted);line-height:1.35}
.nav-menu .nm-h{font-size:10px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;
  color:var(--faint);margin:10px 0 2px;padding:10px 13px 0;border-top:1px solid var(--line)}

/* A fixed height with the button's own padding still in play pushed the label
   off centre; the flex centring is what actually holds it. */
header .btn.nav-cta{height:auto;min-height:44px;padding:5px 16px;font-size:13.5px;
  margin-left:4px;display:inline-flex;align-items:center;justify-content:center;
  line-height:1.15}

/* ---- Self-serve demo CTA, same treatment as the home page ---- */
.demo-cta .spark{width:7px;height:7px;border-radius:50%;background:currentColor;
  flex:0 0 auto;display:inline-block;margin-right:9px;vertical-align:middle;
  animation:demopulse 1.9s ease-in-out infinite}
@keyframes demopulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.35;transform:scale(.72)}}
@keyframes demoring{
  0%  {box-shadow:0 0 0 0 color-mix(in srgb,var(--cyan) 50%,transparent)}
  70% {box-shadow:0 0 0 9px color-mix(in srgb,var(--cyan) 0%,transparent)}
  100%{box-shadow:0 0 0 0 color-mix(in srgb,var(--cyan) 0%,transparent)}
}
header .btn.nav-cta.demo-cta{animation:demoring 2.8s ease-out infinite}
.mnav-foot .btn.demo-cta{display:inline-flex;align-items:center;justify-content:center}
@media (prefers-reduced-motion:reduce){
  .demo-cta .spark,header .btn.nav-cta.demo-cta{animation:none}
}
.demo-cta-t{display:inline-flex;flex-direction:column;align-items:flex-start;
  line-height:1.15;text-align:left;white-space:nowrap}
.demo-cta-t em{font-style:normal;opacity:.75;font-weight:700}
/* Two labels, one shown at a time. display:none keeps the hidden one out of
   the accessibility tree, so the button has exactly one name. */
.dc-min{display:none}
.demo-cta-t small{font-size:10.5px;font-weight:600;letter-spacing:.04em;
  text-transform:uppercase;opacity:.72;margin-top:2px}
.mnav-foot .demo-cta-t{align-items:center;text-align:center}
.foot-legal a.f-dash{display:inline-flex;align-items:center;gap:7px;
  color:var(--text);font-weight:700;
  border:1px solid color-mix(in srgb,var(--blue) 45%,transparent);
  border-radius:999px;padding:6px 14px;margin:-6px 4px -6px 0}
.foot-legal a.f-dash:hover{background:var(--blue-glow);border-color:var(--blue)}
.foot-legal a.f-dash .dot{width:7px;height:7px;border-radius:50%;background:#38BDF8;
  flex:0 0 auto;box-shadow:0 0 8px #38BDF8}
.foot-demo{flex-basis:100%;font-size:13px;color:var(--muted);margin-top:4px}
.foot-demo a{color:var(--cyan);font-weight:600}

/* The demo line belongs to home services, so it is signposted there rather
   than sold as a separate button in the bar. */
.nm-demo{display:inline-flex;align-items:center;gap:6px;vertical-align:middle;
  font-family:var(--body);font-style:normal;font-size:10px;font-weight:700;
  letter-spacing:.07em;text-transform:uppercase;white-space:nowrap;
  color:var(--cyan);background:color-mix(in srgb,var(--cyan) 15%,transparent);
  border-radius:999px;padding:3px 9px;margin-left:8px}
.nm-demo .pulse{width:6px;height:6px;border-radius:50%;background:var(--cyan);
  box-shadow:0 0 8px var(--cyan);animation:nmblip 1.7s ease-in-out infinite}
@keyframes nmblip{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.3;transform:scale(.8)}}
@media (prefers-reduced-motion:reduce){ .nm-demo .pulse{animation:none} }
@media (max-width:1020px){
  .nav{display:none}
  /* Was display:none. The two-line pill ran off a phone, but the bar is
     mostly empty on mobile and hiding the main CTA behind the burger defeats
     the point, so it shows compacted: short label, one line, no (beta). */
  header .bar .btn.nav-cta{min-height:38px;padding:0 12px;font-size:12.5px;
    margin-left:0;letter-spacing:-.01em}
  header .bar .btn.nav-cta .spark{margin-right:7px}
  header .bar .btn.nav-cta .demo-cta-t{flex-direction:row;align-items:center}
  header .bar .btn.nav-cta .dc-full,
  header .bar .btn.nav-cta em,
  header .bar .btn.nav-cta small{display:none}
  header .bar .btn.nav-cta .dc-min{display:inline}
  .burger{display:flex}
}
@media (min-width:1021px){ .mnav{display:none} }

/* Measured bar budgets at the narrow end, with the compact CTA now in the
   bar. At 390 the wordmark alone is 204px on the standalone pages, which
   pushed the pill 93px past the right edge; the mark carries the brand
   instead, and .brand keeps aria-label="VoiceCaptures home" so a screen
   reader still gets the full name. Below 380 that is still not enough, so
   the bar tightens and the label drops to "Build assistant". */
@media (max-width:480px){
  header .bar .brand span{display:none}
}
@media (max-width:379px){
  header .bar{padding-left:12px;padding-right:12px;gap:8px}
  header .bar .btn.nav-cta{padding:0 9px;font-size:12px}
  header .bar .btn.nav-cta .spark{margin-right:6px}
  header .bar .btn.nav-cta .dc-y{display:none}
}


/* ---- /demo/ ----
   One job per screen: headline, one button, one phone number. Narrower rail
   than .wrap so the lede does not run long on a wide monitor. */
.demo-in{max-width:620px}
.demo-go{min-height:48px;display:inline-flex;align-items:center;justify-content:center;
  font-size:16px;padding:14px 32px;line-height:1.2}
.demo-call{margin-top:20px}
/* Padding, not just colour: the tel: link has to be a 44px target on a phone. */
.demo-call a{color:var(--blue);font-weight:700;display:inline-block;
  min-height:44px;padding:10px 0;line-height:24px}
.demo-call a:hover{text-decoration:underline}
/* --blue on near-black does not clear AA; the cyan ramp does. */
html[data-theme="dark"] .demo-call a{color:var(--cyan)}
/* .demo-steps and .demo-try had no CSS here at all, so both arrived with
   browser defaults: a bare numbered list, and four divs whose <b> and <span>
   ran together on one line each, because both are inline by default. The
   markup was always a three-step list and a grid of four cards. */
.demo-steps{list-style:none;padding:0;margin:26px 0 0;display:grid;gap:14px;
  counter-reset:dstep}
.demo-steps li{position:relative;padding:18px 20px 18px 56px;background:var(--bg3);
  border:1px solid var(--line);border-radius:14px}
.demo-steps li::before{counter-increment:dstep;content:counter(dstep);
  position:absolute;left:18px;top:18px;width:26px;height:26px;border-radius:50%;
  background:var(--blue-glow);color:var(--blue);font-size:13px;font-weight:700;
  display:flex;align-items:center;justify-content:center}
.demo-try{display:grid;gap:14px;grid-template-columns:1fr;margin-top:26px}
.demo-try > div{background:var(--bg3);border:1px solid var(--line);
  border-radius:14px;padding:18px 20px}
.demo-steps li b, .demo-try b{display:block;margin-bottom:6px;font-size:16px}
.demo-steps li span, .demo-try span{display:block;color:var(--muted);
  font-size:15px;line-height:23px}
@media (min-width:760px){
  .demo-steps{grid-template-columns:repeat(3,1fr)}
  .demo-try{grid-template-columns:1fr 1fr}
}

/* ---- /pricing/ ----
   Mobile-first: one column of plan cards, and the prepaid table scrolls
   sideways inside its own box rather than widening the page. */
.pr-hero{padding-bottom:18px}
.pr-jump{display:flex;flex-wrap:wrap;gap:8px;margin-top:22px}
.pr-jump a{font-size:13px;font-weight:700;color:var(--text);text-decoration:none;
  border:1px solid var(--line2);border-radius:999px;padding:8px 14px;
  min-height:38px;display:inline-flex;align-items:center}
.pr-jump a:hover{background:var(--bg3);border-color:var(--blue);color:var(--blue)}
.pr-trial{padding:0}
.pr-trial p{max-width:1060px;margin:0 auto;background:var(--blue-glow);
  border:1px solid color-mix(in srgb,var(--blue) 28%,transparent);
  border-radius:12px;padding:16px 20px;font-size:14.5px;line-height:1.6}
.pr-sub{color:var(--muted);font-size:15px;margin:-6px 0 22px}
.pr-grid{display:grid;gap:16px;grid-template-columns:1fr}
.pr-card{background:var(--bg3);border:1px solid var(--line);border-radius:14px;
  padding:22px;display:flex;flex-direction:column}
.pr-card.is-rec{border-color:var(--blue);box-shadow:0 10px 34px var(--blue-glow)}
.pr-top{display:flex;align-items:center;gap:10px;margin-bottom:10px}
.pr-top h3{margin:0}
/* .pop is styled in index.html but not in this shell, so the badge arrived as
   bare text. Same pill, defined here for the pages this file generates. */
.pr-top .pop{background:var(--blue-glow);color:var(--blue);font-size:9px;
  font-weight:700;letter-spacing:.1em;text-transform:uppercase;padding:4px 9px;
  border-radius:100px;white-space:nowrap}
.pr-price{font-family:var(--display);font-weight:800;font-size:34px;
  letter-spacing:-.03em;line-height:1.1;margin:0}
.pr-price em{font-style:normal;font-size:14px;font-weight:600;color:var(--muted);
  letter-spacing:0;margin-left:4px}
.pr-price-q{font-size:22px}
.pr-min{color:var(--muted);font-size:14px;margin:6px 0 14px}
.pr-feat{list-style:none;padding:0;margin:0 0 18px;flex:1 1 auto}
.pr-feat li{position:relative;padding-left:22px;font-size:14.5px;line-height:1.55;
  margin-bottom:8px}
.pr-feat li::before{content:"";position:absolute;left:0;top:7px;width:11px;height:7px;
  border-left:2px solid var(--blue);border-bottom:2px solid var(--blue);
  transform:rotate(-45deg)}
.pr-note{font-size:13px;color:var(--muted);line-height:1.55;margin:0 0 16px}
.pr-card .btn{width:100%}
.pr-vnote{margin-top:18px;max-width:760px}
.pr-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}
/* The table is 560px wide at minimum, so on a phone the 12-month column — the
   one with the best price — starts off screen. Say so rather than hope. */
.pr-swipe{font-size:12.5px;color:var(--muted);margin:0 0 10px}
@media (min-width:760px){ .pr-swipe{display:none} }
.pr-tbl{width:100%;border-collapse:collapse;font-size:14px;min-width:560px}
.pr-tbl th,.pr-tbl td{text-align:left;padding:12px 14px;border-bottom:1px solid var(--line)}
.pr-tbl thead th{font-size:12.5px;text-transform:uppercase;letter-spacing:.08em;
  color:var(--muted);font-weight:700;white-space:nowrap}
.pr-tbl thead th span{display:block;text-transform:none;letter-spacing:0;
  font-weight:600;font-size:12px;color:var(--cyan)}
.pr-tbl tbody th{font-weight:700;white-space:nowrap}
.pr-tbl td b{font-weight:800}
.pr-tbl td span{display:block;font-size:12.5px;color:var(--muted)}
.pr-cols{display:grid;gap:22px;grid-template-columns:1fr}
.pr-col h3{margin-bottom:10px}
.pr-col h3 + ul,.pr-col ul{list-style:none;padding:0;margin:0 0 14px}
.pr-col li{position:relative;padding-left:16px;font-size:14.5px;line-height:1.6;
  margin-bottom:9px}
.pr-col li::before{content:"";position:absolute;left:0;top:9px;width:5px;height:5px;
  border-radius:50%;background:var(--muted)}
.pr-col .pr-price{font-size:26px;margin-bottom:8px}
.pr-col p{font-size:14.5px;line-height:1.6}
.pr-end{text-align:center}
.pr-end .lede{margin-left:auto;margin-right:auto}
.pr-cta{display:flex;flex-wrap:wrap;gap:12px;justify-content:center;margin:24px 0 16px}
@media (min-width:760px){
  .pr-grid{grid-template-columns:repeat(3,1fr)}
  .pr-grid-1{grid-template-columns:minmax(0,380px)}
  .pr-cols{grid-template-columns:repeat(3,1fr);gap:30px}
}

/* ---- Win-back ---- */
.wb-hero,.cl-hero{padding-top:clamp(40px,5vw,62px)}
/* The limits list and the questions. Both are plain blocks: the point of this
   page is that it reads like a document, not a brochure. */
/* Photographs, used sparingly and with nobody in them. A page whose argument
   is "we tell you the truth about your data" cannot afford a smiling model:
   the rooms are the subject, and an empty front desk is the problem this page
   is about. */
/* Every photograph on these pages is the same shape and the same width as
   the hero. Two sizes read as two decisions; one reads as a format. */
.cl-art, .cl-inline{display:block; width:100%; height:auto;
  border-radius:16px; border:1px solid var(--line)}
.cl-art{margin-top:clamp(28px,4vw,44px)}
.cl-inline{margin:0 0 clamp(24px,3.4vw,36px)}
.cl-nots{margin:18px 0 0; padding:0; list-style:none; max-width:70ch}
.cl-nots li{position:relative; padding-left:18px; margin-bottom:12px;
  font-size:15.5px; line-height:1.55; color:var(--ink-2)}
.cl-nots li::before{content:""; position:absolute; left:0; top:9px;
  width:7px; height:7px; border-radius:50%; background:var(--blue)}
.cl-nots strong{color:var(--ink)}
.sx-inc-h{margin:40px 0 8px; font-size:22px; line-height:1.3; color:var(--ink)}
.sx-inc-p{max-width:70ch}
.eyebrow a{color:inherit; text-decoration:none}
.eyebrow a:hover{text-decoration:underline}
.gd-by{margin-top:14px}
.gd-sec{padding-top:0}
.gd{max-width:44rem; margin:0 auto; font-size:17.5px; line-height:1.7; color:var(--ink-2)}
.sx-page .gd h2{margin:44px 0 12px; font-size:clamp(24px,2.6vw,30px); line-height:1.25; color:var(--ink)}
.gd p{margin:0 0 16px}
.gd ul, .gd ol{margin:0 0 16px; padding-left:22px}
.gd li{margin:0 0 10px}
.gd strong{color:var(--ink)}
.gd a:not(.btn){color:var(--blue); text-decoration:underline; text-underline-offset:3px}
.gd .gd-lead{font-size:20px; line-height:1.6; color:var(--ink)}
.gd-table{overflow-x:auto; margin:22px 0 14px; border:1px solid var(--line); border-radius:14px}
.gd-table table{width:100%; border-collapse:collapse; font-size:16px; line-height:1.4}
.gd-table th, .gd-table td{padding:14px 16px; text-align:left; vertical-align:top;
  border-bottom:1px solid var(--line); color:var(--ink)}
.gd-table td{font-weight:700; white-space:nowrap}
.gd-table .gd-dates td{font-weight:400; white-space:normal}
.gd-table .gd-dates tbody th{white-space:nowrap}
.gd-table .gd-codes td{font-weight:400; white-space:normal}
.gd-codes code{white-space:nowrap}
.fw-box label{display:block; font-weight:600; margin-bottom:6px}
.fw-box input{width:100%; max-width:280px; padding:12px 14px; font:inherit;
  border:1px solid #c9d3ea; border-radius:10px; background:#fff; color:inherit}
.fw-box .fine{display:block; min-height:1.5em; margin-top:6px}
.gd-table thead th{background:var(--bg-soft)}
.gd-table tbody tr:last-child > *{border-bottom:0}
.gd-table small{display:block; margin-top:2px; font-size:13px; font-weight:400; color:var(--muted)}
.gd-table .gd-us > *{background:var(--f-blue)}
@media(max-width:560px){
  .sx-page .gd-table table{min-width:0; table-layout:fixed; font-size:13px}
  .sx-page .gd-table th, .sx-page .gd-table td{padding:11px 4px}
  .sx-page .gd-table tr > :first-child{width:33%; padding-left:10px}
  .sx-page .gd-table small{font-size:11px}
  .sx-page .gd-table .gd-dates tr > :first-child{width:27%}
  .sx-page .gd-table .gd-codes tr > :first-child{width:23%}
  .sx-page .gd-table .gd-codes tr > :nth-child(2){width:41%}
  .sx-page .gd-codes code{font-size:12px}
}
.gd-end{margin-top:44px; padding:26px; border-radius:18px; background:var(--f-blue)}
.gd-cards{display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr));
  gap:28px; margin-top:36px}
.gd-card{display:block; text-decoration:none; color:var(--ink)}
.gd-card img{display:block; width:100%; height:auto; border-radius:16px}
.sx-page .gd-card h2{margin:16px 0 6px; font-size:21px; line-height:1.3}
.gd-card p{margin:0; color:var(--ink-2)}
.gd-card:hover h2{color:var(--blue)}
.vn-photos{display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:clamp(8px,1.6vw,20px)}
.vn-photos img{display:block; width:100%; height:auto; border-radius:16px}
.pl-rule{max-width:70ch; margin:16px 0; padding:18px 20px; white-space:pre-wrap;
  font:inherit; font-size:15px; line-height:1.6; color:var(--ink);
  background:#fff; border:1px solid var(--line); border-radius:12px}
#pl-said{margin-left:10px}
/* The built pages cap h1 at 46px and h2 at 30px, which suits a terms page
   and makes a landing page look like a memo. The home page runs to 60 and 40.
   These pages are landing pages, so they get the home page's scale back --
   scoped to .sx-page so the documents keep theirs. */
.sx-page h1{font-size:clamp(32px, 4.6vw + 14px, 60px); line-height:1.08;
  letter-spacing:-.02em}
.sx-page h2{font-size:clamp(28px, 3.4vw, 40px); line-height:1.12;
  letter-spacing:-.015em; margin-bottom:var(--s3)}
.sx-page h3{font-size:17px; line-height:1.3}
/* The card paragraphs are set in index.html, at .sx-card p and .sx-ink p.
   Both lose here: this file's CSS is emitted with a .ported prefix and
   appended AFTER index.html's, and ".ported p, .ported li" carries the same
   specificity, so the later rule wins on both the size and the colour. On the
   five light cards that is invisible -- the colour it forces is the one they
   wanted. On the dark card it is not: the pale blue meant for navy was being
   replaced by the dark slate meant for white, at a contrast ratio of 1.60
   against its own background, which is unreadable. Restated with the card
   class in the selector so these outrank the blanket paragraph rule. */
.sx-card p{font-size:15px; line-height:23px; color:var(--ink-2)}
.sx-ink p{color:#C3D0E4}
/* --blue reads at 4.36 to 4.46 against the pale tints -- under AA by a hair,
   on a link, which is the one thing on the card a person has to find. The
   palette already carries a darker step for exactly this; it clears 5.6
   everywhere. The dark card keeps white, restated after so it still wins. */
.sx-card .sx-more a{color:var(--blue-dk)}
.sx-ink .sx-more a{color:#fff}
.sx-page .lede{font-size:clamp(16px,1.2vw,18px); line-height:1.6;
  max-width:62ch}
.sx-more{margin:10px 0 0}
.sx-more a{font-size:14px; font-weight:700; text-decoration:none}
.sx-more a::after{content:" \u2192"}
.cl-qa{max-width:74ch; margin-top:18px}
.cl-q{border-bottom:1px solid var(--line); padding:14px 0}
.cl-q summary{cursor:pointer; font-weight:700; font-size:15.5px;
  color:var(--ink); list-style:none}
.cl-q summary::-webkit-details-marker{display:none}
.cl-q p{margin:10px 0 2px; font-size:15.5px; line-height:1.6;
  color:var(--ink-2)}
.wb-art{display:block;margin-top:38px}
.wb-art img{width:100%;height:auto;border-radius:16px;border:1px solid var(--line)}
html[data-theme="light"] .wb-art img{box-shadow:0 18px 44px rgba(13,23,41,.10)}
.th-dark{display:none}
html[data-theme="dark"] .th-light{display:none}
html[data-theme="dark"] .th-dark{display:block}
.btns-l{display:flex;gap:12px;flex-wrap:wrap}
.wb-list{margin:0;padding-left:20px}
.wb-list li{font-size:15.5px;margin-bottom:10px;line-height:1.6}
.wb-list li:last-child{margin-bottom:0}
.wb-faq .role summary h3{font-size:17px;margin:0}
.wb-faq .role-body p{font-size:15.5px;margin:0}
.center .badges{justify-content:center}

/* ---- Pay options -------------------------------------------------------
   Three cards of unequal length, so they stretch to a shared height and the
   CTA pins to the bottom; otherwise the buttons stagger and the row reads as
   broken rather than as three choices. ---- */
.pays{display:grid;gap:16px;grid-template-columns:repeat(2,1fr);margin-top:30px;
  max-width:760px}
@media (max-width:900px){ .pays{grid-template-columns:1fr} }
.pay{display:flex;flex-direction:column;background:var(--bg2);border:1px solid var(--line);
  border-radius:16px;padding:24px}
html[data-theme="light"] .pay{box-shadow:0 6px 20px rgba(13,23,41,.06)}
.pay h3{font-size:19px;margin-bottom:6px}
.pay h3 em{display:block;font-style:normal;font-family:var(--body);font-size:13px;
  font-weight:500;color:var(--muted);margin-top:3px}
.pay-d{font-size:14.5px;color:var(--muted);margin-bottom:18px}
.pay-h{font-size:11px;font-weight:700;letter-spacing:.11em;text-transform:uppercase;
  color:var(--faint);margin-bottom:8px}
.pay-l{margin:0 0 18px 18px;padding:0}
.pay-l li{font-size:14.5px;margin-bottom:7px;line-height:1.5}
.pay-b{font-size:14.5px;margin:0 0 20px;padding-top:16px;border-top:1px solid var(--line)}
.pay-b span{display:block;font-size:11px;font-weight:700;letter-spacing:.11em;
  text-transform:uppercase;color:var(--faint);margin-bottom:4px}
.pay .btn{margin-top:auto;width:100%}

/* Pros and cons, side by side where there is room. */
.procon{display:grid;gap:26px;grid-template-columns:1fr 1fr}
@media (max-width:720px){ .procon{grid-template-columns:1fr} }
.procon h4{margin-top:0}
.procon ul{margin:0 0 0 18px;padding:0}
.procon li{font-size:14.5px;margin-bottom:8px;line-height:1.55}

/* A one-word badge per card, so the three options can be told apart before
   reading them. */
.pay-badge{align-self:flex-start;font-size:10px;font-weight:700;letter-spacing:.1em;
  text-transform:uppercase;color:var(--blue);background:var(--blue-glow);
  border-radius:5px;padding:4px 8px;margin-bottom:12px}

/* ---- Price line on the pay cards ---- */
.pay-p{font-family:var(--display);font-size:30px;font-weight:700;letter-spacing:-.02em;
  line-height:1.1;margin:0 0 6px}
.pay-p em{display:block;font-style:normal;font-family:var(--body);font-size:13px;
  font-weight:500;color:var(--muted);letter-spacing:0;margin-top:4px}
.pay-p-q{font-size:20px;color:var(--text)}

/* ---- Campaign cost calculator -------------------------------------------
   Two columns on desktop: the inputs stay put while the numbers to their
   right change, so the cause and the effect are visible at once. ---- */

/* ---- Add-ons: a price list, not a card grid ---- */
.addons{margin:28px 0 0;max-width:860px}
.addons > div{display:flex;justify-content:space-between;align-items:baseline;gap:24px;
  padding:13px 0;border-bottom:1px solid var(--line)}
.addons > div:first-child{border-top:1px solid var(--line)}
.addons dt{font-size:15px;line-height:1.5}
.addons dd{margin:0;flex:0 0 auto;font-size:15px;font-weight:700;white-space:nowrap;
  color:var(--text)}
@media (max-width:600px){
  .addons > div{flex-direction:column;gap:3px}
  .addons dd{font-size:14.5px;color:var(--blue)}
}
"""

SHELL = shell.build(OLD_BODY_CSS)

# ---------------------------------------------------------------- about ----

ABOUT_BODY = f"""
<section>
  <div class="wrap">
    <p class="eyebrow"><svg class="spark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5 9.8 12.2 3.5 10l6.3-1.7z"/></svg>About us</p>
    <h1>Every call answered. <span class="hl">Every lead captured.</span></h1>
    <p class="lede">VoiceCaptures builds AI voice assistants that answer the phone
    for small and mid-sized businesses, wherever they are &mdash; so the calls
    that arrive while you are on a job, mid-service or closed for the night still
    turn into booked work.</p>
  </div>
</section>

<section class="alt">
  <div class="wrap prose">
    <h2>What we do</h2>
    <p>Most small businesses still run on the phone. A caller who reaches
    voicemail rarely leaves a message &mdash; they call the next name on the list.
    For a trade, a clinic or a restaurant, that is revenue walking out the door
    several times a week, and it usually goes uncounted because a missed call
    leaves no trace.</p>

    <p>We put a voice assistant on the line instead. It answers in your
    business's name, sounds like a person rather than a phone tree, and handles
    the call the way your front desk would: it works out what the caller needs,
    asks the qualifying questions that matter for your trade, books the
    appointment straight into your real calendar, and sends you a summary of who
    called and what they wanted. If the caller asks for details by text, it sends
    them before hanging up.</p>

    <h2>How we build</h2>
    <p>We do not ship a generic bot with your name swapped into the greeting.
    Each assistant is configured around one business &mdash; its services, its
    pricing questions, its booking rules, its calendar, the objections its
    callers actually raise. A dental office needs to separate a new patient from
    an emergency; a plumber needs to know whether water is currently on the
    floor. Those are different assistants, not different greetings.</p>

    <p>That extends to the systems you already run. Where a business has a CRM,
    a booking tool or a scheduling system, we integrate with it rather than
    asking anyone to work somewhere new. Custom integration work is quoted
    separately, because it is real work and pretending otherwise leads to a
    worse product.</p>

    <h2>Where we are</h2>
    <p>We are headquartered in {ADDR}, and we work with businesses wherever they
    are. The assistant answers on your existing number, so nothing about the
    setup depends on where you or we happen to be: numbers, time zones, hours,
    currency and the way the assistant speaks are configured per business.</p>
  </div>
</section>

<section>
  <div class="wrap">
    <h2>What we care about</h2>
    <p class="lede">Three things shape most of the decisions we make about the
    product.</p>
    <div class="cards">
      <div class="card">
        <div class="ic">01</div>
        <h3>It has to sound human</h3>
        <p>If a caller realises they are talking to a machine and hangs up, the
        assistant has failed no matter how good the transcript looks. Natural
        speech is the product, not a feature of it.</p>
      </div>
      <div class="card">
        <div class="ic">02</div>
        <h3>Booked work, not call volume</h3>
        <p>Answering a call is easy. We measure whether the call turned into an
        appointment on a calendar, because that is the only number that shows up
        in a business owner's month.</p>
      </div>
      <div class="card">
        <div class="ic">03</div>
        <h3>Careful with what callers say</h3>
        <p>Recordings and transcripts are kept 14 days and then deleted unless
        a business chooses longer, and for clinics, call recording is off by
        default. A clinic line hears things that should not sit on a server
        indefinitely.</p>
      </div>
    </div>
  </div>
</section>

<section class="alt" id="contact">
  <div class="wrap">
    <h2>Get in touch</h2>
    <p class="lede">Questions about the product, pricing, or whether it fits how
    your calls actually work &mdash; send us the details and we will come back to
    you within a day. If you would rather talk it through,
    <a href="{CAL30}" target="_blank" rel="noopener">book a 30-minute call</a>.</p>
    <div class="pcta" style="margin-top:22px">
      <a class="btn btn-primary" href="/contact/">Contact us</a>
      <a class="btn btn-ghost" href="mailto:{EMAIL}">{EMAIL}</a>
    </div>
  </div>
</section>
"""

ABOUT_SCRIPT = ""

# -------------------------------------------------------------- careers ----

def role_block(rid, title, summary, location, commitment, comp,
               responsibilities, looking, why):
    def li(items):
        return "\n".join(f"      <li>{x}</li>" for x in items)
    # Pay is discussed with the candidate, not posted. Passing a falsy comp
    # drops the badge rather than leaving an empty one in the row.
    comp_badge = f'\n      <span class="badge">{comp}</span>' if comp else ""
    return f"""
<details class="role" id="role-{rid}">
  <summary>
    <div class="role-top">
      <div>
        <h3>{title}</h3>
        <p class="role-sum">{summary}</p>
      </div>
      <span class="role-toggle">
        <span class="lbl-more">Details</span><span class="lbl-less">Close</span>
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"
          fill="none" stroke="currentColor" stroke-width="1.7"
          stroke-linecap="round" stroke-linejoin="round"/></svg>
      </span>
    </div>
    <div class="role-meta">
      <span class="badge">{location}</span>
      <span class="badge">{commitment}</span>{comp_badge}
      <span class="badge badge-live">Rolling applications</span>
    </div>
  </summary>
  <div class="role-body">
    <h4>What you'd do</h4>
    <ul>
{li(responsibilities)}
    </ul>
    <h4>Who we're looking for</h4>
    <ul>
{li(looking)}
    </ul>
    <h4>Why consider it</h4>
    <ul>
{li(why)}
    </ul>
    <div class="apply">
      <a class="btn btn-primary" href="#apply" data-role="{rid}">Apply for this role</a>
    </div>
  </div>
</details>
"""


# The SDR posting's own facts, so the page and its JSON-LD are built from one
# source. role_block returns HTML, which is no use to the markup.
SDR_FACTS = dict(
    title="Part-Time Sales Development Representative",
    summary=("Help us reach local business owners, introduce VoiceCaptures, "
             "qualify interest, and book product demos."),
    location="GTA preferred &middot; primarily remote",
    commitment="~6&ndash;10 hrs/week",
    does=[
        "Call local businesses from lead lists we provide",
        "Speak with owners and decision-makers",
        "Give a short, conversational introduction to VoiceCaptures",
        "Ask basic qualifying questions",
        "Book qualified product demos",
        "Track call outcomes, notes, and follow-ups",
        "Share objections and customer feedback so we can improve the sales process",
    ],
)

# Which postings are live. MKT is written and ready; it is not being
# advertised yet, so it is left out of this list rather than deleted.
SDR = role_block(
    "sdr",
    "Part-Time Sales Development Representative",
    "Help us reach local business owners, introduce VoiceCaptures, qualify interest, and book product demos.",
    "GTA preferred &middot; primarily remote",
    "~6&ndash;10 hrs/week",
    "",
    [
        "Call local businesses from lead lists we provide",
        "Speak with owners and decision-makers",
        "Give a short, conversational introduction to VoiceCaptures",
        "Ask basic qualifying questions",
        "Book qualified product demos",
        "Track call outcomes, notes, and follow-ups",
        "Share objections and customer feedback so we can improve the sales process",
    ],
    [
        "Comfortable speaking with strangers on the phone",
        "Clear and professional communicator",
        "Reliable and consistent",
        "Able to handle rejection without losing momentum",
        "Comfortable working independently",
        "Interested in sales, startups, entrepreneurship, or AI",
        "Previous sales, customer service, retail, fundraising, or call-centre experience is helpful but not required",
        "Students and recent graduates are encouraged to apply",
    ],
    [
        "Real B2B sales experience",
        "Direct exposure to startup customer acquisition",
        "Practice with cold calling, qualification, and objection handling",
        "Work directly with the founder",
        "Flexible schedule",
        "Performance bonuses",
        "Opportunity to take on more responsibility if there is mutual fit",
    ],
)

MKT = role_block(
    "marketing",
    "Part-Time Digital Marketing Associate",
    "Help test and improve our digital customer-acquisition channels, especially Meta advertising and landing-page conversion.",
    "Toronto / GTA preferred &middot; remote-friendly",
    "~5&ndash;10 hrs/week",
    "",
    [
        "Help create and launch small-budget Meta/Facebook/Instagram ad campaigns",
        "Create or adapt simple ad creatives and copy",
        "Test different verticals, offers, hooks, and audiences",
        "Monitor campaign metrics",
        "Track qualified leads, booked demos, and conversions rather than vanity metrics",
        "Suggest landing-page and funnel improvements",
        "Help organize campaign results and learnings",
        "Work directly with the founder on short marketing experiments",
    ],
    [
        "Some practical familiarity with Meta Ads Manager or paid social",
        "Good written communication and basic visual judgment",
        "Comfortable working with small budgets and testing quickly",
        "Analytical enough to distinguish clicks from actual business outcomes",
        "Interested in startups, growth, AI, or performance marketing",
        "Student, recent grad, junior marketer, or freelancer is fine",
        "A portfolio or examples of campaigns/creative are useful but not mandatory",
    ],
    [
        "Run real campaigns rather than classroom exercises",
        "Direct responsibility for measurable acquisition experiments",
        "Exposure to AI/startup go-to-market work",
        "Flexible hours",
        "Direct founder collaboration",
        "Potential for a larger role if the channel works",
    ],
)

OPEN_ROLES = SDR

CAREERS_BODY = f"""
<section>
  <div class="wrap">
    <p class="eyebrow"><svg class="spark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5 9.8 12.2 3.5 10l6.3-1.7z"/></svg>Careers</p>
    <h1>Build with <span class="hl">VoiceCaptures</span></h1>
    <p class="lede">We're building AI voice systems that help businesses answer
    every call, qualify customers, and capture more opportunities.</p>
    <p class="lede">We're a small team looking for people who want
    real ownership, direct exposure to customers, and the chance to help shape
    how the company grows.</p>
    <div class="badges">
      <span class="badge">Toronto-based</span>
      <span class="badge">Remote-friendly</span>
      <span class="badge badge-live">Rolling applications</span>
    </div>
    <a class="btn btn-primary" href="#roles">View open roles</a>
  </div>
</section>

<section class="alt">
  <div class="wrap">
    <h2>Why join</h2>
    <div class="cards">
      <div class="card">
        <div class="ic">01</div>
        <h3>Real ownership</h3>
        <p>You'll own a channel or a process outright. The work you do in a
        week is visible in the numbers the same week &mdash; there is nowhere
        for it to disappear.</p>
      </div>
      <div class="card">
        <div class="ic">02</div>
        <h3>Direct founder access</h3>
        <p>You work directly with the founder. Decisions take hours rather than
        sprints, and feedback comes from the person who sees every customer
        conversation.</p>
      </div>
      <div class="card">
        <div class="ic">03</div>
        <h3>AI and startup experience</h3>
        <p>This is a real commercial AI product with paying customers, not a
        prototype. You'll see how one gets sold, priced and supported.</p>
      </div>
      <div class="card">
        <div class="ic">04</div>
        <h3>Flexible work</h3>
        <p>Part-time and remote-friendly. We care about the hours landing, not
        about when in the week you put them in.</p>
      </div>
    </div>
  </div>
</section>

<section id="roles">
  <div class="wrap">
    <h2>Open roles</h2>
    <p class="lede">We review applications on an ongoing basis. There's no
    closing date &mdash; if the fit is right, we'll be in touch.</p>
    {OPEN_ROLES}
  </div>
</section>

<section class="alt" id="apply">
  <div class="wrap">
    <h2>Apply</h2>
    <p class="lede">One form. A resume is required; a cover letter is
    optional but read.</p>

    <div class="formwrap">
      <form id="apply-form" novalidate>
        <div class="grid2">
          <div class="f">
            <label for="a-name">Full name</label>
            <input id="a-name" name="full_name" type="text" autocomplete="name" required>
          </div>
          <div class="f">
            <label for="a-email">Email</label>
            <input id="a-email" name="email" type="email" autocomplete="email" required>
          </div>
        </div>

        <div class="grid2">
          <div class="f">
            <label for="a-phone">Phone <span class="opt">optional</span></label>
            <input id="a-phone" name="phone" type="tel" autocomplete="tel">
          </div>
          <div class="f">
            <label for="a-city">City / location</label>
            <input id="a-city" name="city" type="text" autocomplete="address-level2"
                   placeholder="e.g. Toronto, ON">
          </div>
        </div>

        <div class="grid2">
          <div class="f">
            <label for="a-role">Role you're applying for</label>
            <select id="a-role" name="role" required>
              <option value="">Choose a role</option>
              <option value="sdr">Part-Time Sales Development Representative</option>
              <option value="general">Something else / future opportunities</option>
            </select>
          </div>
          <div class="f">
            <label for="a-avail">Availability per week</label>
            <input id="a-avail" name="availability" type="text" placeholder="e.g. 8 hours, weekday evenings">
          </div>
        </div>

        <div class="grid2">
          <div class="f">
            <label for="a-bg">School / program or current role <span class="opt">optional</span></label>
            <input id="a-bg" name="background" type="text">
          </div>
          <div class="f">
            <label for="a-li">LinkedIn <span class="opt">optional</span></label>
            <input id="a-li" name="linkedin" type="url" placeholder="https://">
          </div>
        </div>

        <div class="f" id="f-portfolio" hidden>
          <label for="a-port">Portfolio or campaign examples <span class="opt">optional</span></label>
          <input id="a-port" name="portfolio" type="url" placeholder="https://">
        </div>

        <div class="grid2">
          <div class="f">
            <label for="a-resume">Resume</label>
            <input id="a-resume" name="resume" type="file" accept=".pdf,.doc,.docx,.txt" required>
            <div class="hint">PDF, Word or plain text. Up to 5 MB.</div>
          </div>
          <div class="f">
            <label for="a-cover">Cover letter <span class="opt">optional</span></label>
            <input id="a-cover" name="cover" type="file" accept=".pdf,.doc,.docx,.txt">
            <div class="hint">If you'd rather write it in the box below, skip this.</div>
          </div>
        </div>

        <div class="f">
          <label for="a-standout">What makes you a standout for this role?</label>
          <textarea id="a-standout" name="standout" required
            placeholder="The thing about you we wouldn't work out from a resume."></textarea>
        </div>

        <div class="f">
          <label for="a-why">Why are you interested in this role? <span class="opt">optional</span></label>
          <textarea id="a-why" name="why"></textarea>
        </div>

        <div class="f" id="f-q-sdr" hidden>
          <label for="a-q-sdr">A business owner says, &ldquo;We already answer our phones.&rdquo;
            In 2&ndash;4 sentences, how would you respond?</label>
          <textarea id="a-q-sdr"></textarea>
        </div>

        <div class="f" id="f-q-mkt" hidden>
          <label for="a-q-mkt">Briefly describe a paid social campaign you would test
            first for VoiceCaptures.</label>
          <textarea id="a-q-mkt"></textarea>
        </div>

        <label class="check">
          <input type="checkbox" id="a-consent" required>
          <span>I agree that VoiceCaptures may use the information I provide to
          evaluate my application and contact me about current or future
          opportunities.</span>
        </label>

        <button class="btn btn-primary" type="submit" id="a-submit" style="width:100%">Submit application</button>
        <div class="f-msg" id="a-msg" role="alert"></div>
      </form>

      <div class="f-ok" id="a-ok">
        <div class="tick"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4.5 12.5 5 5 10-11"/></svg></div>
        <h3>Application received</h3>
        <p>We review applications on a rolling basis and will contact candidates
        whose experience matches a current need.</p>
      </div>
    </div>

    <p class="fine" style="margin-top:18px;max-width:760px">What you send is stored
    securely and used only to assess your application. See our
    <a href="/privacy/">privacy policy</a>, or email
    <a href="mailto:{EMAIL}">{EMAIL}</a> to have it deleted.</p>
  </div>
</section>
"""

CAREERS_SCRIPT = f"""
<script>
(function(){{
  var API = "{API}";
  var MAX = 5 * 1024 * 1024;

  var form = document.getElementById("apply-form"),
      msg  = document.getElementById("a-msg"),
      ok   = document.getElementById("a-ok"),
      btn  = document.getElementById("a-submit"),
      role = document.getElementById("a-role");
  if (!form) return;

  function fail(t){{
    msg.textContent = t; msg.className = "f-msg err";
    btn.disabled = false; btn.textContent = "Submit application";
  }}

  /* Show only the question that belongs to the chosen role. A blank box for a
     role someone isn't applying to reads as a form that wasn't finished. */
  function syncRole(){{
    var v = role.value;
    document.getElementById("f-q-sdr").hidden = v !== "sdr";
    document.getElementById("f-q-mkt").hidden = v !== "marketing";
    document.getElementById("f-portfolio").hidden = v !== "marketing";
  }}
  role.addEventListener("change", syncRole);
  syncRole();

  /* "Apply for this role" inside a role card preselects it, so nobody has to
     scroll back up to remember which one they opened. */
  document.querySelectorAll('.apply a[data-role]').forEach(function(a){{
    a.addEventListener("click", function(){{
      role.value = a.getAttribute("data-role");
      syncRole();
    }});
  }});

  function readFile(input, label){{
    return new Promise(function(resolve, reject){{
      var f = input.files && input.files[0];
      if (!f) return resolve(null);
      if (f.size > MAX) return reject(new Error(label + " is larger than 5 MB."));
      var fr = new FileReader();
      fr.onerror = function(){{ reject(new Error("Couldn't read your " + label.toLowerCase() + ".")); }};
      fr.onload = function(){{
        // Strip the "data:...;base64," prefix; the server wants the payload.
        var s = String(fr.result);
        resolve({{ name: f.name, type: f.type || "application/octet-stream",
                  data: s.slice(s.indexOf(",") + 1) }});
      }};
      fr.readAsDataURL(f);
    }});
  }}

  form.addEventListener("submit", function(e){{
    e.preventDefault();
    msg.className = "f-msg";

    var name = form.full_name.value.trim(),
        email = form.email.value.trim();

    if (!name || !email) return fail("Name and email are needed.");
    if (!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(email)) return fail("That email doesn't look right.");
    if (!role.value) return fail("Pick the role you're applying for.");
    if (!form.standout.value.trim()) return fail("Tell us what makes you a standout.");
    if (!document.getElementById("a-resume").files[0]) return fail("A resume is needed.");
    if (!document.getElementById("a-consent").checked) return fail("Please tick the consent box.");

    btn.disabled = true;
    btn.textContent = "Uploading...";

    var answer = role.value === "sdr"       ? document.getElementById("a-q-sdr").value.trim()
               : role.value === "marketing" ? document.getElementById("a-q-mkt").value.trim()
               : "";

    Promise.all([
      readFile(document.getElementById("a-resume"), "Resume"),
      readFile(document.getElementById("a-cover"), "Cover letter")
    ]).then(function(files){{
      btn.textContent = "Submitting...";
      return fetch(API + "/apply", {{
        method: "POST",
        headers: {{ "Content-Type": "application/json" }},
        body: JSON.stringify({{
          full_name: name,
          email: email,
          phone: form.phone.value.trim(),
          city: form.city.value.trim(),
          role: role.value,
          background: form.background.value.trim(),
          linkedin: form.linkedin.value.trim(),
          portfolio: document.getElementById("a-port").value.trim(),
          availability: form.availability.value.trim(),
          standout: form.standout.value.trim(),
          why: form.why.value.trim(),
          role_answer: answer,
          consent: true,
          source: "careers",
          resume: files[0],
          cover: files[1]
        }})
      }});
    }})
    .then(function(r){{ return r.json().catch(function(){{ return {{ ok:false }}; }}); }})
    .then(function(d){{
      if (d && d.ok) {{ form.style.display = "none"; ok.style.display = "block"; return; }}
      fail((d && d.error) || "Couldn't submit that. Try again, or email {EMAIL}.");
    }})
    .catch(function(err){{
      fail(err && err.message ? err.message
           : "Couldn't reach the server. Try again, or email {EMAIL}.");
    }});
  }});
}})();
</script>
"""


# -------------------------------------------------------------- win-back ----

# Note to ourselves, deliberately not an HTML comment: the win-back page
# has no proof or case-study block. Nothing goes there until there is a
# real campaign with real numbers and the client's permission to quote
# them.
WINBACK_BODY = f"""

<section class="wb-hero">
  <div class="wrap">
    <p class="eyebrow"><svg class="spark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5 9.8 12.2 3.5 10l6.3-1.7z"/></svg>Outbound campaigns</p>
    <h1>Send us the customers you haven&rsquo;t seen in a year.<br>
    <span class="hl">We call them and book them back in.</span></h1>
    <p class="lede">One flat price per campaign, or own the system outright.</p>
    <p class="lede">You already have the list. Every business does &mdash; the
    clients who were regulars and then quietly stopped coming, the ones due for a
    seasonal service, the renewals nobody chased. We work through it and book the
    ones who are ready.</p>
    <div class="btns-l">
      <a class="btn btn-primary" href="{CAL}" target="_blank" rel="noopener">Book a 30-minute chat</a>
    </div>
    <div class="badges" style="margin-top:22px">
      <span class="badge">Bookings on your calendar</span>
      <span class="badge">Results report after every campaign</span>
      <span class="badge badge-live">One price, or own it</span>
    </div>
    <!-- The week-view artwork the home page band uses, so the two places this
         campaign is described show the same picture. The pair it replaced was a
         light/dark set with a blank calendar grid and the wordmark baked in;
         there is no dark theme to switch to any more. -->
    <img class="wb-art" src="/img/winback.svg" width="1400" height="579" loading="lazy" decoding="async"
         alt="A stack of past-customer records on the left, connected by call icons to a week of booked callbacks and follow-ups on the right.">
  </div>
</section>

<section class="alt">
  <div class="wrap">
    <h2>Where it fits</h2>
    <p class="lede">Anywhere the work comes back round on a cycle.</p>
    <div class="cards">
      <div class="card">
        <h3>HVAC</h3>
        <p>Fall furnace maintenance callbacks, before the first cold snap fills
        your schedule with emergencies instead.</p>
      </div>
      <div class="card">
        <h3>Home services</h3>
        <p>Check in with past clients for repeat work &mdash; the jobs that only
        happen because somebody remembered to ask.</p>
      </div>
      <div class="card">
        <h3>Real estate &amp; staging</h3>
        <p>Follow up with past clients who have moved on and would come back
        if prompted.</p>
      </div>
      <div class="card">
        <h3>Mortgage &amp; finance</h3>
        <p>Renewal and check-in calls, made before the renewal date rather
        than after someone else has called.</p>
      </div>
    </div>
  </div>
</section>

<section>
  <div class="wrap">
    <h2>How it works</h2>
    <p class="lede">Four steps. The only work on your side is the first one.</p>
    <div class="cards">
      <div class="card">
        <div class="ic">01</div>
        <h3>You send a list</h3>
        <p>A CSV export from your booking or practice software: name, phone,
        and the date you last saw them. Most systems export this in a couple of
        clicks.</p>
      </div>
      <div class="card">
        <div class="ic">02</div>
        <h3>We reach out</h3>
        <p>We reach out on your behalf, under your business name. Every contact
        is logged, so you can see exactly who was approached and when.</p>
      </div>
      <div class="card">
        <div class="ic">03</div>
        <h3>The agent books them</h3>
        <p>It talks through what they&rsquo;re due for, finds a slot that works,
        and puts the appointment straight on your real calendar.</p>
      </div>
      <div class="card">
        <div class="ic">04</div>
        <h3>You see all of it</h3>
        <p>Every call, recording and booking shows up in your dashboard, with a
        results report at the end of the campaign.</p>
      </div>
    </div>
  </div>
</section>

<section class="alt" id="pay">
  <div class="wrap">
    <h2>What it costs</h2>
    <p class="lede">Quoted on the call. A campaign is priced to your list, your
    industry and how much you want handled &mdash; the script, the software it
    connects to, extra languages, live transfer, whether it runs once or keeps
    running &mdash; so we quote it on a 30-minute call and put it in writing
    before any work starts.</p>

    <p class="fine" style="margin-top:16px">Every campaign includes a CSV
    upload, basic list cleanup, one call script, booking into Google Calendar,
    a dashboard with recordings and a results report. Software connections are
    a fixed price agreed in writing before work starts. Some software only
    opens its connections to approved partners; if yours doesn&rsquo;t, we use
    a CSV export and Google Calendar instead, and we&rsquo;ll tell you before
    you pay. All amounts in CAD, plus HST.</p>

    <p class="fine" style="margin-top:10px">The free pilot is the first 25 names
    on your list.</p>

    <p class="pay-cta" style="margin-top:22px">
      <a class="btn btn-primary" href="{CAL}" target="_blank" rel="noopener">Book a 30-minute chat</a>
    </p>
  </div>
</section>

<section id="booking">
  <div class="wrap">
    <h2>What counts as a booking</h2>
    <p class="lede">Worth being precise about, since it is what the results
    report counts.</p>
    <div class="formwrap" style="max-width:720px">
      <ul class="wb-list">
        <li>An appointment our agent creates on your calendar, for someone on
            the list you sent.</li>
        <li>Cancelled within 48 hours of being booked &mdash; <strong>not
            billed</strong>.</li>
        <li>A reschedule counts once. The same person booked twice counts
            once.</li>
        <li>Anyone who already had an upcoming appointment is not billed.</li>
        <li>Every billed booking is itemized, and each one matches a call
            recording you can listen to.</li>
      </ul>
    </div>
  </div>
</section>


<section>
  <div class="wrap center">
    <h2>Start with a free pilot</h2>
    <p class="sub">The first 25 names on your list, free. If it books people, you
    continue at the rates above. If it doesn&rsquo;t, you&rsquo;ve lost nothing but
    the export.</p>
    <a class="btn btn-primary" href="{CAL}" target="_blank" rel="noopener">Book a 30-minute chat</a>
  </div>
</section>

<section class="alt">
  <div class="wrap">
    <h2>Questions</h2>
    <div class="wb-faq">
      <details class="role">
        <summary><div class="role-top"><div><h3>Will it sound robotic?</h3></div>
          <span class="role-toggle"><span class="lbl-more">Answer</span><span class="lbl-less">Close</span>
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none"
            stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </span></div></summary>
        <div class="role-body"><p>Judge it yourself rather than taking our word for it &mdash; the demo line is live on <a href="tel:+16476921081">+1 (647) 692-1081</a>. It answers as a real business and books a real slot.</p></div>
      </details>
      <details class="role">
        <summary><div class="role-top"><div><h3>What do you need from me?</h3></div>
          <span class="role-toggle"><span class="lbl-more">Answer</span><span class="lbl-less">Close</span>
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none"
            stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </span></div></summary>
        <div class="role-body"><p>A CSV with name, phone number and last visit date, plus access to the calendar you want appointments to land on. That is the whole setup.</p></div>
      </details>
      <details class="role">
        <summary><div class="role-top"><div><h3>Will my customers know it&rsquo;s an AI?</h3></div>
          <span class="role-toggle"><span class="lbl-more">Answer</span><span class="lbl-less">Close</span>
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none"
            stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </span></div></summary>
        <div class="role-body"><p>Yes. Every call opens by saying it&rsquo;s an AI assistant calling on behalf of your business. Anyone can ask not to be called again, and we remove them right away.</p></div>
      </details>
      <details class="role">
        <summary><div class="role-top"><div><h3>How often do you contact each customer?</h3></div>
          <span class="role-toggle"><span class="lbl-more">Answer</span><span class="lbl-less">Close</span>
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none"
            stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </span></div></summary>
        <div class="role-body"><p>Up to 3 calls and 1 text per customer per campaign, on weekdays 9am&ndash;9:30pm and weekends 10am&ndash;6pm, in your customer&rsquo;s local time.</p></div>
      </details>
      <details class="role">
        <summary><div class="role-top"><div><h3>Can I include customers I haven&rsquo;t seen in years?</h3></div>
          <span class="role-toggle"><span class="lbl-more">Answer</span><span class="lbl-less">Close</span>
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none"
            stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </span></div></summary>
        <div class="role-body"><p>Yes. We check them against the National Do Not Call List first, and any registry fees are passed through at cost.</p></div>
      </details>
      <details class="role">
        <summary><div class="role-top"><div><h3>Do you need access to my practice or business software?</h3></div>
          <span class="role-toggle"><span class="lbl-more">Answer</span><span class="lbl-less">Close</span>
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none"
            stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </span></div></summary>
        <div class="role-body"><p>No. A CSV export is enough. If you&rsquo;d rather we connect directly, we can &mdash; ask on the call. For clinics, we only take name, phone number and last visit date, and a privacy agreement is signed before anything connects.</p></div>
      </details>
      <details class="role">
        <summary><div class="role-top"><div><h3>Who pays for the calling and AI costs?</h3></div>
          <span class="role-toggle"><span class="lbl-more">Answer</span><span class="lbl-less">Close</span>
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none"
            stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </span></div></summary>
        <div class="role-body"><p>Per campaign: included &mdash; all calling and AI usage is covered.</p><p>Custom: you pay the providers directly, at cost. We put no markup on usage.</p></div>
      </details>
      <details class="role">
        <summary><div class="role-top"><div><h3>Do you provide support?</h3></div>
          <span class="role-toggle"><span class="lbl-more">Answer</span><span class="lbl-less">Close</span>
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none"
            stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </span></div></summary>
        <div class="role-body"><p>Included for Per campaign.</p><p>Custom: optional. Either a monthly maintenance plan &mdash; updates when providers change their platforms, script changes, fixes &mdash; or hourly.</p></div>
      </details>
      <details class="role">
        <summary><div class="role-top"><div><h3>What about no-shows?</h3></div>
          <span class="role-toggle"><span class="lbl-more">Answer</span><span class="lbl-less">Close</span>
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none"
            stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </span></div></summary>
        <div class="role-body"><p>A no-show is billed &mdash; the booking was made, and confirming it is your front desk&rsquo;s job as it would be for any other appointment. If you would rather pay only on attendance, a show-based price is available; ask on the call.</p></div>
      </details>
      <details class="role">
        <summary><div class="role-top"><div><h3>What happens to my customers&rsquo; data?</h3></div>
          <span class="role-toggle"><span class="lbl-more">Answer</span><span class="lbl-less">Close</span>
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none"
            stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </span></div></summary>
        <div class="role-body"><p>The list is used for your campaign and nothing else. We never store health details &mdash; the agent works from &ldquo;due for a visit&rdquo;, not from anyone&rsquo;s record. Call recordings and transcripts follow the same retention as the rest of the service; see the <a href="/privacy/">privacy policy</a>. On Custom, none of it touches our systems at all.</p></div>
      </details>
      <details class="role">
        <summary><div class="role-top"><div><h3>Can it answer my inbound calls too?</h3></div>
          <span class="role-toggle"><span class="lbl-more">Answer</span><span class="lbl-less">Close</span>
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none"
            stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </span></div></summary>
        <div class="role-body"><p>Yes &mdash; that is the main product. An AI receptionist answers every incoming call, qualifies it and books it. <a href="/">See how inbound works</a>.</p></div>
      </details>
    </div>
  </div>
</section>

<section>
  <div class="wrap center">
    <h2>Also fits</h2>
    <p class="sub">Anything with a &ldquo;you&rsquo;re due&rdquo; cycle.</p>
    <div class="badges" style="justify-content:center">
      <span class="badge">Dental hygiene recall</span>
      <span class="badge">Physio and chiro lapsed patients</span>
      <span class="badge">Vet annual exams</span>
      <span class="badge">Pest control</span>
      <span class="badge">Auto service</span>
      <span class="badge">Seasonal maintenance plans</span>
    </div>
    <div style="margin-top:30px">
      <a class="btn btn-primary" href="{CAL}" target="_blank" rel="noopener">Book a 30-minute chat</a>
    </div>
  </div>
</section>
"""


WINBACK_SCRIPT = ""


# ------------------------------------------------------------ legal text ----

# The demo gate's own retention sentence, Amir's wording, Dec 15. Behind the
# same flag as the gate: with the gate off nothing is collected from the demo,
# and a privacy page that describes collection that is not happening is wrong
# in its own way. It appears when the thing it describes does.
# The demo gate's own paragraph. NOT behind DEMO_GATE: a policy has to be
# published before the collecting starts, not in the same breath, and the
# sentence is conditional -- "If you try our demo" -- so it is true on a day
# when the gate is off and nobody has tried it. It also means the flag moves
# two files instead of three, and nobody has to remember that the privacy
# page is built by build-pages.py rather than build.py.
_DEMO_GATE_PRIVACY = (
    "\n<p><strong>If you try our demo</strong>, we keep your email, optional "
    "phone number and a summary of the demo conversation for 12 months, then "
    "delete them. If you ticked to receive updates, we keep your email until "
    "you unsubscribe.</p>"
)

PRIVACY_BODY = f"""<main class="wrap doc">
<p class="eyebrow"><svg class="spark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5 9.8 12.2 3.5 10l6.3-1.7z"/></svg>Legal</p>
<h1>Privacy <span class="pay">policy.</span></h1>
<p class="updated">Last updated: {PRIVACY_UPDATED}</p>

<p class="intro"><strong>{BRAND}</strong> is a registered business based in
{ADDR}. This policy explains what we collect when our AI voice assistant answers
a call on behalf of one of our business clients, what we do with it, and how to
have it deleted.</p>

<h2>Who we are</h2>
<p>The registered business behind this service is <strong>{BRAND}</strong>,
{ADDR}. You can reach us at <a href="mailto:{EMAIL}">{EMAIL}</a>.</p>
<p>We provide an AI voice assistant that answers inbound phone calls for small
businesses. When you call one of our clients, you may be speaking to our
assistant rather than a person.</p>

<h2>What we collect</h2>
<ul>
  <li><strong>Caller phone numbers</strong> &mdash; the number you are calling from.</li>
  <li><strong>Call recordings and transcripts</strong> &mdash; audio of the call and a
      written record of what was said.</li>
  <li><strong>Names and details given during a call</strong> &mdash; anything you tell
      the assistant, such as your name, address, the service you need or the time
      you would like to book.</li>
  <li><strong>Contact form submissions</strong> &mdash; the name, email address, phone
      number and message you send us through a form on this website.</li>
  <li><strong>How you reached our website</strong> &mdash; if you come to us from
      another website, we record which site it was, which of our pages you landed on,
      and any campaign tags in the link.</li>
  <li><strong>Job applications</strong> &mdash; if you apply through our careers page,
      the details, resume and cover letter you submit.</li>
  <li><strong>Customer lists for win-back campaigns</strong> &mdash; names, phone
      numbers and last visit dates that a business client gives us, so we can
      contact their past customers on their behalf.</li>
  <li><strong>Billing details for our business clients</strong> &mdash; handled by
      Stripe. We never see or store full card numbers.</li>
  <li><strong>Self-serve sign-up</strong> &mdash; if you build a line yourself on this
      website: your email address and mobile number, the answers used to build your demo
      assistant (your name, what you do, your priorities, your screening choices and your
      website), the consent you gave with the wording you agreed to and the time you
      agreed to it, and your sign-in details. We use these to run the demo, start your
      trial, text you about your line and email you about your account. If you never
      start a trial, the demo and the answers behind it are deleted.</li>
</ul>

<h2>How we use it</h2>
<ul>
  <li>To run the answering service for the business you called.</li>
  <li>To text you the information you asked for during the call.</li>
  <li>To give the business owner a summary of the call, so they can follow up.</li>
  <li>To assess a job application and contact you about it.</li>
  <li>If you build a demo or talk to our assistant on our website and give us
  your email, we may send you a few emails about setting up your receptionist.
  Every email has an unsubscribe link, and we stop as soon as you use it.</li>
</ul>

<div class="box">
  <p><strong>We do not sell or share your SMS opt-in data or personal information
  with third parties for marketing purposes.</strong></p>
</div>

<h2>SMS Messaging and Consent</h2>

<div class="box">
  <p><strong>No mobile information will be shared with third parties or affiliates
  for marketing or promotional purposes. All other categories exclude text
  messaging originator opt-in data and consent; this information will not be
  shared with any third parties.</strong></p>
</div>

<p>Texts to callers are sent as part of handling their call: confirmations,
information they asked for, missed-call text-backs and appointment reminders.
Before a missed-call text-back, our receptionist asks the caller during the call
whether it may text them at that number, and the text is sent only if they say
yes. Their answer is kept with the call record.
Promotional texts, such as review requests or win-back messages, are sent only on
behalf of a business the person has bought from, and always allow opting out. We
do not sell or share mobile numbers or SMS consent with third parties for their
marketing.</p>
<p>Message and data rates may apply. Reply <strong>STOP</strong> to opt out, or
<strong>HELP</strong> for help. Our terms of service are at
<a href="/terms/">voicecaptures.com/terms</a> and this privacy policy is at
<a href="/privacy/">voicecaptures.com/privacy</a>.</p>

<h2>Call recording</h2>
<p>Callers are told at the start of the call that it may be recorded. For most
businesses, calls are recorded and transcribed; for clinics, recording is off by
default and only a transcript is kept. Recordings and transcripts are used to
produce the summary for the business, to show it in their dashboard, and to
improve how the assistant handles their calls.</p>

<h2>Clinics</h2>
<p>When we answer calls for a clinic, the assistant collects only contact details
and the general reason for the call, such as booking a cleaning or a billing
question. It does not ask for symptoms, diagnoses or health card numbers. We
handle this information only on the clinic&rsquo;s instructions and for the
clinic&rsquo;s purposes.</p>

<h2>How long we keep it</h2>
<p>Recordings, transcripts and call details are kept for
<strong>{_retention_phrase()}</strong>, and then deleted.</p>
<p>Customers who joined before we moved to one line and modules keep the window
their plan sets: {_legacy_retention_phrase()}. A line we built to order keeps
the window we agreed with that business, which is {BASE_RETENTION_DAYS}, 90 or
365 days. Whichever applies to you, your dashboard states it above your call
log, and you can ask us to change it.</p>
<p><strong>For clinics we recommend staying at {BASE_RETENTION_DAYS} days</strong>
&mdash; on a patient-facing line, keeping less is the safer setting, not a worse
one.</p>
<p><strong>Trial accounts that never convert are deleted after 7 days</strong>,
along with anything recorded during the trial. Win-back lists are used only for that business&rsquo;s campaigns and are
deleted when the business asks, or when they stop working with us. To have your
own record deleted sooner, email <a href="mailto:{EMAIL}">{EMAIL}</a>.</p>
<p>Job applications are kept while we consider them and for future opportunities,
until you ask us to delete them.</p>{_DEMO_GATE_PRIVACY}

<h2>Where your information is stored and processed</h2>
<p>The call records we keep &mdash; recordings, transcripts and call details
&mdash; are stored in Canada. The live call runs on providers in the United
States. We do not ask Twilio to record calls, so the only recording we keep is
the copy made while the call runs, stored in Canada. Vapi and Twilio each keep
their own records of what they carry, for as long as their own retention
policies say: those windows are theirs to set and to change, not ours, and
deleting something on our side does not clear a provider&rsquo;s backups the
same day. While information is with a provider it may be subject to US law. We use service providers only to run the service, and each one receives
only what it needs to do its part.</p>
<p>The providers we rely on, and what each one handles:</p>
<ul>
  <li><strong>Vapi</strong> &mdash; runs the live call (United States)</li>
  <li><strong>OpenAI</strong> &mdash; the language model the assistant speaks with
  (United States)</li>
  <li><strong>Twilio</strong> &mdash; carries calls and text messages (United
  States)</li>
  <li><strong>Stripe</strong> &mdash; payments and billing (United States; we
  never see or store your card number)</li>
  <li><strong>Resend</strong> &mdash; the emails we send you (United States)</li>
  <li><strong>Supabase</strong> &mdash; the database holding your call records
  (Canada)</li>
</ul>
<p><strong>If you turn on the caller-sentiment add-on</strong>, the transcript of
each call is sent to OpenAI to be scored. With the add-on off, no transcript is
sent for scoring. For clinics we recommend leaving it off.</p>
<p>VoiceCaptures is live in Canada. We are rolling out to more countries, and
the service is built around Canadian numbers, carriers and law.</p>

<h2>Google Calendar data</h2>
<p>If you connect a Google Calendar to {BRAND}, we access it only to run the
booking feature you switched on:</p>
<ul>
  <li>we read <strong>free/busy times</strong> on your primary calendar, so your
      receptionist only offers open times;</li>
  <li>we <strong>create events</strong> for appointments your callers book, with the
      caller&rsquo;s name, reason and callback number in the event;</li>
  <li>we read your <strong>upcoming events</strong> to show your bookings in your
      dashboard.</li>
</ul>
<p>We store your Google access and refresh tokens (encrypted at rest by our
database provider), the name of your primary calendar, and the Google account
email shown in your dashboard. We do not store copies of your calendar
events.</p>
<p>During a call, the open times for the day the caller asks about are passed to
our voice and AI providers only to answer that caller. They are used for nothing
else, and nothing else from your calendar is sent at all.</p>
<p><strong>Who else sees it.</strong> Google data reaches only the processors
that run this feature, and each receives only the part it needs:</p>
<ul>
  <li><strong>Vapi</strong> &mdash; runs the live call, and carries the open
  times your receptionist offers;</li>
  <li><strong>our AI provider, OpenAI</strong> &mdash; the language model your
  receptionist speaks with, which sees those times in order to say them;</li>
  <li><strong>Twilio</strong> &mdash; carries any text this feature sends, such
  as a booking confirmation to a caller who asks for one, or an appointment
  reminder if you switch reminders on;</li>
  <li><strong>Resend</strong> &mdash; sends the emails, including your call
  summary and monthly report, which say what was booked.</li>
</ul>
<p>None of them receives your calendar itself.</p>
<p><strong>How long they keep it, and how it is protected.</strong> What we
keep ourselves &mdash; the call record, and the times discussed on the call if
they are in the transcript &mdash; follows your line&rsquo;s call history
window, above. Vapi, OpenAI and Twilio each keep their own records under their
own retention policies, which they set and can change. We do not ask Twilio to
record calls. Your Google tokens never leave us: they are not sent to any of
these processors. Information moves between us and each provider over encrypted
connections.</p>
<p>We never sell Google user data, never use it for advertising, and never use
it to train AI models.</p>
<p>{BRAND}&rsquo; use and transfer to any other app of information received from
Google APIs will adhere to <a href="https://developers.google.com/terms/api-services-user-data-policy">Google
API Services User Data Policy</a>, including the Limited Use requirements.</p>
<p>The use of raw or derived user data received from Workspace APIs will adhere
to the Google User Data Policy, including the Limited Use requirements.</p>
<p>You can disconnect at any time from your dashboard (Calendar &rarr;
Disconnect), which revokes the tokens with Google and deletes them. You can also
remove access at
<a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.</p>

<h2>The international waitlist</h2>
<p>If the service is not yet available where you are, you can ask us to tell you
when it opens.</p>
<p><strong>What we collect:</strong> your email address and your country, which are
required, and your business type and website if you choose to give them. We also
record that you ticked the consent box, when you ticked it, and which version of
the wording you were shown.</p>
<p><strong>What we do with it.</strong> We use it for one thing: to email you when
VoiceCaptures opens in your country. That is a single notice per country. We do not
sell it, we do not add you to a marketing list, and we do not promise a date.</p>
<p><strong>Unsubscribing.</strong> Every email we send from the waitlist has an
unsubscribe link. Unsubscribing deletes your entry rather than merely flagging it,
and you can also ask us to delete it at any time by emailing
<a href="mailto:{EMAIL}">{EMAIL}</a>.</p>
<p><strong>How long we keep it: 12 months</strong> from the day you consented, and
then it is deleted automatically. Sooner, if you unsubscribe or ask us to delete
it.</p>
<p>Waitlist entries are held with the same providers listed above, which means
outside Canada.</p>

<h2>If there is a security incident</h2>
<p>If we find that information we hold about you or your callers may have been
accessed by someone who should not have it &mdash; whether the failure is ours or
one of the providers we rely on &mdash; <strong>we will tell affected clients
without undue delay</strong>, and tell the people whose information is involved
where the law requires it. We will say what we know, what we are doing about it,
and what you can do.</p>
<p>Canadian privacy law requires us to report a breach to the Office of the
Privacy Commissioner of Canada, and to notify the individuals affected, when it
creates a real risk of significant harm. We keep a record of every breach,
whether or not it is reportable, and we can show that record to the Commissioner
on request.</p>

<h2>Your rights</h2>
<p>You can ask to see, correct or delete the information we hold about you. Email
<a href="mailto:{EMAIL}">{EMAIL}</a> with the number you called from and roughly
when you called. We will reply within 30 days.</p>

<h2>Contact</h2>
<p><strong>{BRAND}</strong><br>
{ADDR}<br>
<a href="mailto:{EMAIL}">{EMAIL}</a></p>
</main>
"""

# TODO(owner) items that used to sit as HTML comments inside the pages.
# They are here instead: an HTML comment ships to the public with the
# page, and a note about pending legal review is not something to
# publish in the markup of the terms it is about.
# TODO(owner): lawyer review of the consent wording shown to visitors outsid
#   e Canada. CASL governs the Canadian side; other countries have their own r
#   egimes (GDPR consent and the ePrivacy rules in the EU and UK, CAN-SPAM in 
#   the US, the Privacy Act and Spam Act in Australia) and the single tick-box
#    has to be defensible under the ones we actually collect from.
#
# TODO(owner): link "international waitlist" once the hosted waitlist page h
#   as an address. It is deliberately unlinked rather than pointed at a page t
#   hat is not the waitlist.
#
# TODO(owner): lawyer review of this wording, in particular the suspension r
#   emedy and whether the representation should be a warranty, a condition, or
#    simply a factual statement.
#
# TODO(owner): the closing window is 7 days on this page now, and matches the
#   prepaid-term window below it. It is still not in the catalog, so the number
#   lives only here -- a second place that says it would be a second place for it
#   to go stale.
#
# TODO(owner): who qualifies as an affiliate, and what they are paid, is not
#    stated here because it has not been decided.
#
TERMS_BODY = f"""<main class="wrap doc">
<p class="eyebrow"><svg class="spark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5 9.8 12.2 3.5 10l6.3-1.7z"/></svg>Legal</p>
<h1>Terms <span class="pay">of service.</span></h1>
<p class="updated">Last updated: {TERMS_UPDATED}</p>

<p class="intro-note">Built for PHIPA: Canadian record storage, zero data
retention for clinic calls, and a signed data processing agreement for every
clinic.</p>

<p class="intro">These terms cover your <strong>{BRAND}</strong> subscription and
any campaign you run with us. By starting your free trial, adding a payment
method, or signing a quote with us, you agree to them. {BRAND} is operated by VoiceCaptures AI Inc.,
an Ontario corporation.</p>

<h2>The service</h2>
<p>We provide an AI phone assistant that answers calls your business forwards to
it. Depending on your plan, it answers questions, takes callers&rsquo; details,
books appointments into your calendar, transfers calls to you, and sends text
messages to you and to your callers. We set it up for you. AI can mishear or
misunderstand a caller, so check your bookings and messages. It is not an
emergency service; callers with emergencies are told to call 911.</p>
<p><strong>How messages reach you.</strong> Summaries and alerts are delivered by
text and by email. If a delivery fails, we follow up within one business day,
through another channel if we need to. Carriers and inboxes sometimes delay or
filter messages for reasons no sender controls, so your dashboard holds every
call and message and is the record to check if something has not arrived.</p>

<h2>Where the service is available</h2>
<p><strong>VoiceCaptures is sold to customers in Canada.</strong> The service is
built around Canadian phone numbers, carriers and law, and we do not currently
offer it elsewhere.</p>
<p><strong>You tell us you are in Canada when you sign up.</strong> On a business
plan you confirm that the business is located in Canada and that you are
authorised to sign it up; on a personal line you confirm that you live in Canada.
That confirmation is part of your agreement with us, and we keep a record of it
with the wording you were shown and the date.</p>
<p><strong>If it is not true, we may suspend or end the account.</strong> Where we
can we will ask you first and give you a chance to put it right. If an account is
ended for this reason, unused prepaid or annual time is handled under the billing
terms above.</p>
<p>If you are outside Canada, you can join our international waitlist and we will
email you when VoiceCaptures opens in your country. We do not promise a date.</p>

<h2>Plans and locations</h2>
<p>Each plan covers one business location, with the minutes, lines and calendars
shown on our pricing page. Two or more locations need a plan for each location,
or a quote from us.</p>
<p>When locations go live on different dates, each one is billed from the day its
line goes live, prorated to a single billing date for the account. Your quote
names the planned go-live date for each location.</p>

<h2>Free trial</h2>
<p>Every plan starts with a free trial on your real number, with a card on file.
The length and the minute cap depend on the plan:
{_trial_phrases()}. We take a card when you sign up and charge nothing during the
trial.</p>
<p><strong>The trial converts automatically.</strong> If you do not cancel before
it ends, your plan starts the next day and we charge the card on file at the price
shown on our pricing page. We email you a reminder before that happens. Cancel
during the trial and you pay nothing.</p>
<p><strong>The days start when your line goes live</strong> &mdash; the day calls
begin reaching the assistant &mdash; not the day you sign up. Setup time does not
come out of your trial.</p>
<p><strong>If you reach the trial&rsquo;s minute cap before it ends</strong>, the
line keeps answering. We contact you and start your plan early rather than letting
calls go unanswered.</p>
<p><strong>More than one location:</strong> the trial covers one location, which
is enough to show you how the assistant handles your calls. Your remaining
locations go live on the paid plan. Multi-location trials run 21 days, since more
people are usually involved in the decision.</p>

<h2>Billing and taxes</h2>
<p>Plans are billed monthly in Canadian dollars, in advance, on the same date each
month, to the card you gave us, unless you have bought a prepaid term. Prices are in
Canadian dollars and exclude tax. HST is added to your bill at the applicable rate
and shown as a separate line on every invoice, with our HST number on it. Add-ons are billed with your plan. One-time setup
and integration work is quoted in writing and billed separately. You can update
your card or download invoices at any time from your billing portal.</p>

<h2>Minutes</h2>
<p>A minute is time our assistant spends on a live call, including transfers.
<strong>Calls our system marks as spam, and calls shorter than 10 seconds, are
not billable minutes.</strong> Unused minutes don&rsquo;t carry over. We text you when you reach 80% of your
monthly minutes, and again at 100%. Your line keeps answering either way &mdash;
we never cut it off for going over.</p>
<p><strong>Extra minutes.</strong> Extra minutes come in packages, bought from
your dashboard: {_package_phrases()}. Minutes you buy during your free trial carry
into your first paid period; after that a package applies to the billing period you
buy it in and does not carry over. There is no per-minute overage.
{TERMS_RULES["business_never_stops"]}
{TERMS_RULES["personal_out_of_minutes"]} The texts above are how we tell you
before that happens.</p>

<h2>Automatic minute packages</h2>
<p><strong>On a business plan, you authorise us to charge your saved card for one
extra-minute package when your plan&rsquo;s minutes run out</strong>, at the price
shown on our pricing page, so your line keeps answering. You agree to this when you
sign up, and it is the only charge we make without asking you first.</p>
<p><strong>At most {TERMS_RULES["auto_package_cap"]} automatic packages in a
billing period.</strong> After the second one we stop adding them, tell you, and
talk to you about a plan that fits your call volume instead.</p>
<p><strong>We tell you every time</strong>, by text and by email, naming the
package and the amount, when it is added.</p>
<p><strong>Turning it off.</strong> You can switch automatic packages off in your
dashboard at any time. With it off, your line still answers and we will contact you
when the minutes run out, but no package is added and no charge is made.</p>
<p><strong>If the charge fails</strong>, we do not add the package. We tell you and
ask you to update your card. Your line keeps answering while we sort it out; the
missed-payment terms below apply if the card stays unpaid.</p>
<p>A Personal Line is never charged automatically.
{TERMS_RULES["personal_out_of_minutes"]}</p>

<h2>Annual plans</h2>
<p>You can pay for a year instead of by the month. An annual plan is
{_annual_phrase()}, charged once, with your rate locked for the term.</p>
<p><strong>Cancelling an annual plan takes effect at the end of the term.</strong>
Your line keeps answering until then and the plan does not renew. Unused months
are not refunded and do not become account credit.</p>
<p><strong>Refunds.</strong> An annual charge is not automatically refundable and
there is no refund window. If something has gone wrong, email us at
<a href="mailto:{EMAIL}">{EMAIL}</a>: we read every request and look at it by
hand. We do refund occasionally, at our discretion. Nothing here promises one.</p>
<p><strong>Minutes stay monthly</strong> on an annual plan. Paying for a year does
not pool a year of minutes: your allowance is per month and does not carry over.</p>

<h2>Prepaid terms</h2>
<p class="note">These terms apply to prepaid 3, 6 and 12-month terms bought before
annual plans replaced them. They are unchanged for every client already on one.
New plans are monthly or annual.</p>
<p>You can pay for 3, 6 or 12 months up front instead of monthly, at a discount that
rises with the term. The prices are on our pricing page. A prepaid term begins after
your free trial ends, not instead of it. The whole term is charged once, on day 15,
the day your 14-day trial ends.</p>
<p><strong>Your rate is fixed for the term.</strong> If our prices change while your
term is running, yours does not. The new price applies only when you renew, and we
tell you before that happens.</p>
<p><strong>Minutes stay monthly.</strong> Your allowance is per month and unused
minutes do not carry over. Prepaying does not pool them: twelve months of a 300-minute
plan is 300 minutes each month, not 3,600 to spend at will.</p>
<p><strong>Extra minutes are billed as described above</strong>, at $1.50 per minute,
and are not taken out of your prepayment. As with any plan, we tell you before adding
them.</p>
<p><strong>A term renews automatically.</strong> When it ends, it renews for
another term of the same length &mdash; 3, 6 or 12 months &mdash; charged in one
payment at our price at that time, which may be higher than what you paid for the
term that just finished.</p>
<p><strong>We email you a reminder at least 30 days before every renewal</strong>,
with the date and the amount, so you can decide before you are charged.</p>
<p><strong>To stop it renewing</strong>, open <strong>Manage billing</strong> in your
dashboard and cancel. That takes effect at the end of the term you are in: the line
keeps answering until then, and nothing further is charged.</p>
<p><strong>You have 7 days to change your mind.</strong> Ask within 7 days of
the day we charge a term and we refund that payment in full and pause your line. To
ask, email <a href="mailto:{EMAIL}">{EMAIL}</a> within those 7 days.</p>
<p><strong>After those 7 days we do not refund unused months.</strong> Cancelling
stops the next renewal rather than ending the term you have paid for, and the service
runs to the end of it.</p>
<p><strong>If we cannot provide the service</strong>, we refund the full months you
have not used.</p>

<h2>Missed payments</h2>
<p>If a payment fails, we retry it and email you. If it still hasn&rsquo;t gone
through after about two weeks, your subscription is cancelled and the line stops
answering.</p>

<h2>Cancelling</h2>
<p>Cancel anytime from <strong>Manage billing</strong> in your dashboard, or by
emailing
<a href="mailto:{EMAIL}">{EMAIL}</a>. After the trial, your service runs to the end
of the month you&rsquo;ve paid for, and we don&rsquo;t refund partial months. If you
are on an annual plan or a prepaid term, cancelling takes effect at the end of
that term, and the rule under Annual plans or Prepaid terms applies instead. When
you leave, turn off call forwarding on your phone so calls ring through to you
again.</p>

<h2>Text messages</h2>
<p>Our assistant sends texts that are part of handling a call: a summary to you; a
confirmation, booking details or information to a caller who asks for it; a
text-back to a caller who, during the call, said we may text them; and appointment
reminders. We also
text you about your account, such as usage alerts.</p>
<h3>Texts to your callers</h3>
<p><strong>Texts to your callers are off by default.</strong> Confirmation texts,
missed-call text-back, appointment reminders and review requests are each switched
on by you, in your dashboard. We send nothing to your callers until you turn them
on.</p>
<p><strong>Missed-call text-back is sent only with the caller&rsquo;s permission.</strong>
Before texting back a caller who did not leave a message, our receptionist asks them
during the call whether it may text them at that number. We text only callers who
say yes, and we keep their answer with the call record.</p>
<p><strong>We send them on your behalf, under your business name.</strong> Every
message identifies your business and tells the person how to stop. Anyone can reply
STOP to any message, and we honour it for every message type without asking
you.</p>
<p><strong>You are responsible for having the right to message them.</strong>
Canada&rsquo;s anti-spam law applies to these messages. For a message that promotes
your business &mdash; a review request above all &mdash; that generally means
express consent, or an existing business relationship such as a purchase in the
last two years. A confirmation a caller asked for on the call is a different thing
from a marketing message, and you are responsible for knowing which you are
sending.</p>
<p>By switching these on you confirm you have that right, and you agree to cover us
for claims, penalties and costs arising from messages sent to people you did not
have the right to contact. Our <a href="/caller-texts/">Caller texts</a> notice
sets out each message type and how to stop it.</p>
<p>Anyone can reply <strong>STOP</strong> to any text to opt out, or
<strong>HELP</strong> for help.</p>

<div class="box">
  <p><strong>Message and data rates may apply.</strong></p>
</div>

<p>Carriers are not liable for delayed or undelivered messages.</p>

<h2>Win-back calls and campaigns</h2>
<p>We only contact your own past customers, people who have already bought from
you, from a list you give us. We never use cold lists or purchased leads. Every
call opens by saying it&rsquo;s an AI assistant calling for your business. We check
numbers against Canada&rsquo;s National Do Not Call List where the law requires it,
call only during permitted hours, and remove anyone who asks not to be contacted.
You confirm that you collected the list lawfully and may contact the people on it.
Campaign prices and what counts as a booking are set out in your quote.</p>

<h2>Recording and telling callers it is an AI</h2>
<p>Our assistant&rsquo;s greeting says the call is recorded. <strong>You are
responsible for recording your calls lawfully</strong> and for any further
disclosure your province, your profession or your regulator requires, including
telling callers they are speaking to an automated assistant where that is
required of you.</p>
<p>You can ask us to change the greeting, to turn recording off, or both.
<strong>For clinics, recording is off by default</strong>, and our assistant is
built not to ask for health information: it collects contact details and the
general reason for the call.</p>

<h2>Referral, affiliate and tester codes</h2>
<p>We sometimes issue codes that give a longer trial or a free period:
{_promo_phrases()}. A code applies to a new account only, one per business, and
cannot be combined with another code or applied to a plan you are already paying
for. When the free period ends, the plan bills normally at the price on our pricing
page unless you cancel first.</p>
<p>We may end, change or withdraw any code programme at any time. Codes already in
use keep their stated term.
</p>

<h2>Your responsibilities</h2>
<p>Give us accurate information for your assistant&rsquo;s script, use the service
lawfully, and hold any licence your own business needs. Don&rsquo;t use the service
to harass anyone, impersonate another business, or collect information we
haven&rsquo;t agreed to handle.</p>

<h2>Call records</h2>
<p>We keep call transcripts and call details for 14 days, then delete them, unless
your plan or agreement sets a different period. Call recording is off by default;
where it is turned on, recordings are kept only as long as your plan or agreement
allows. For clinics, our assistant asks only for contact details and the general
reason for the call; it does not ask for symptoms, diagnoses or health card
numbers. Anything a caller volunteers is treated as personal health information
and protected the same way. We sign a data processing agreement with every clinic
before going live. Our <a href="/privacy/">Privacy Policy</a> explains how we
handle this information.</p>

<h2>No warranty</h2>
<p>The service is provided as is. We don&rsquo;t promise the assistant will be
error-free or always available; it depends on phone, AI and internet providers we
don&rsquo;t control.</p>
<p><strong>What the assistant says is generated by an AI model, and it can be
wrong.</strong> It can mishear a caller, take down a name or a number
incorrectly, answer a question inaccurately, or miss something that was said. We
do not warrant that anything it says, books, records or summarises is accurate or
complete.</p>
<p><strong>Check your bookings and messages.</strong> The dashboard holds every
call, and it is the record to rely on. Decisions you or your callers make on
what the assistant said are yours: we are not responsible for a booking taken
wrongly, a message passed on incorrectly, or an answer it gave about your
business.</p>
<p>Do not rely on the assistant for anything urgent or safety-related. It is not
an emergency service, and callers with emergencies are told to call 911.</p>

<h2>Availability and outages</h2>
<p>The assistant only works while the telephony, AI and hosting providers behind
it are working. We do not control them, we do not promise any level of uptime
during one of their outages, and we are not liable for calls, bookings or
messages that are lost, delayed or undelivered because of one.</p>
<p><strong>What an outage is worth.</strong> If the assistant cannot answer your
calls for more than <strong>4 consecutive hours</strong>, you can ask for a
service credit: one day of your monthly plan fee for each 24 hours of the outage
or part of one, up to that month's fee in total. Ask within 30 days of the
outage. Credits are applied to a future invoice; they are not cash refunds, and
they are the only compensation we offer for downtime.</p>
<p>Credits do not apply to maintenance we told you about in advance, to anything
caused by your own number, call forwarding, carrier, calendar or integrations,
or to time while your account is suspended for non-payment.</p>

<h2>Events outside our control</h2>
<p>Neither of us is responsible for failing to meet an obligation under these
terms because of something outside our reasonable control. That includes natural
events, war, civil unrest, labour action, epidemics, failures of power or the
public internet, acts of government, and the failure, suspension or
<strong>security compromise of a provider we rely on</strong> &mdash; telephony,
AI, email or hosting. Our obligations are suspended while it lasts, we tell you
as soon as we reasonably can, and if it runs longer than 30 days either of us may
cancel for the affected service with no further charge.</p>
<p>This does not touch what we owe you if information is exposed. If a provider
is breached and your data may be involved, we notify you as set out in our
<a href="/privacy/">Privacy Policy</a>.</p>

<h2 id="privacy-and-health-information">Privacy and health information</h2>
<p>{BRAND} is built for Canadian healthcare and professional services. For
clinics, we act as the clinic&rsquo;s agent under Ontario&rsquo;s Personal Health
Information Protection Act (PHIPA), and we sign a data processing agreement with
every clinic before go-live.</p>
<ul>
  <li>Call records and transcripts are stored in Canada.</li>
  <li>For clinics, live calls run with zero data retention at our voice provider,
  and clinic call data is not used to train AI models. All call data and logs can
  be deleted on request, or automatically on a schedule the clinic sets.</li>
  <li>We never sell your data, use it for marketing, or train our own models on
  it.</li>
  <li>Audio recording is off by default; retention is set by the client, then data
  is deleted automatically.</li>
  <li>Data is encrypted in transit and at rest, with logged access.</li>
  <li>Our <a href="/privacy/">Privacy Policy</a> lists the providers we use and
  where they operate.</li>
  <li>Privacy questions: <a href="mailto:{EMAIL}">{EMAIL}</a></li>
</ul>

<h2>Limitation of liability</h2>
<p>To the extent the law allows, <strong>our total liability for any claim is
limited to the fees you paid us in the twelve months before the claim</strong>.
We are not liable for indirect or consequential loss, including lost business,
lost bookings, lost revenue or lost data.</p>
<p>Nothing in these terms limits liability that cannot be limited by law.</p>

<h2>Changes</h2>
<p>We will email you at least 30 days before we change these terms or your price.
That applies whether you pay monthly or by prepaid term. If you don&rsquo;t agree,
you can cancel before the change takes effect.</p>
<p>A price change never applies to a prepaid term that is already running: your rate
holds until that term ends. Because a term renews automatically at the price then in
force, we email you the renewal date and amount at least 30 days before each renewal,
so you can let it run or cancel with the numbers in front of you.</p>

<h2>Governing law</h2>
<p>These terms are governed by the laws of Ontario and the federal laws of Canada
that apply there.</p>

<h2>Contact</h2>
<p><strong>{BRAND}</strong> &middot;
<a href="mailto:{EMAIL}">{EMAIL}</a></p>
</main>
"""

# ---------------------------------------------------------------- build ----

CONTACT_BODY = f"""
<section class="hero">
  <div class="wrap">
    <p class="eyebrow"><svg class="spark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5 9.8 12.2 3.5 10l6.3-1.7z"/></svg>Contact</p>
    <h1>Tell us what you <span class="hl">need.</span></h1>
    <p class="lede">One form for everything &mdash; a receptionist, a win-back
    campaign, or a question. A few details and we will come back within a day.
    No obligation.</p>
  </div>
</section>

<section class="alt">
  <div class="wrap">
    <form class="in-card" id="in-form">
      <p class="in-leg">Contact</p>
      <div class="in-row">
        <label class="in-f"><span>First name</span><input id="in-first" required autocomplete="given-name"></label>
        <label class="in-f"><span>Last name</span><input id="in-last" autocomplete="family-name"></label>
      </div>
      <div class="in-row">
        <label class="in-f"><span>Email</span><input id="in-email" type="email" required autocomplete="email"></label>
        <label class="in-f"><span>Phone</span><input id="in-phone" type="tel" required autocomplete="tel"></label>
      </div>

      <p class="in-leg">About you</p>
      <div class="in-row">
        <label class="in-f"><span>Business name</span><input id="in-business" required autocomplete="organization" placeholder="Or your own name"></label>
        <label class="in-f"><span>What you do</span><select id="in-type"></select></label>
      </div>
      <div class="in-row">
        <label class="in-f"><span>Software you use</span><select id="in-system"></select></label>
        <label class="in-f"><span>What you&rsquo;re after</span><select id="in-plan"></select></label>
      </div>

      <label class="in-f"><span>Anything else <em>optional</em></span>
        <textarea id="in-comments" rows="3" placeholder="How calls reach you today, what you&rsquo;d want it to handle, anything unusual."></textarea>
      </label>

      <p class="in-note">Whatever you pick here shapes the onboarding. Nothing is locked in.</p>
      <button class="btn btn-primary in-go" type="submit" id="in-go">Send it over</button>
      <p class="in-msg" id="in-msg"></p>
    </form>

    <p class="in-alt">Would rather talk it through?
      <a href="{CAL}" target="_blank" rel="noopener">Book a 30-minute call</a>,
      or email <a href="mailto:{EMAIL}">{EMAIL}</a>.</p>
  </div>
</section>
"""

CONTACT_SCRIPT = f"""
<script>
(function(){{
  var API = "{API}";
  var TYPES = ["Home services & trades","Restaurant, caf\u00e9 or bar",
    "Clinic, dental or medical","Health, wellness or veterinary",
    "Salon, spa or fitness","Professional services \u2014 legal, real estate, consulting",
    "A personal line, not a business","Something else"];
  var SYSTEMS = ["None \u2014 phone and calendar","Google Calendar",
    "Outlook or Microsoft 365","Calendly","Jobber","Housecall Pro","ServiceTitan",
    "Square","Acuity or Squarespace Scheduling","Mindbody","Jane",
    "Dentrix, Open Dental or Eaglesoft","OpenTable, Resy or Toast",
    "HubSpot or another CRM","Something else","Not sure"];
  /* One line, sold to a business and to a person, so one option. Two of
     them sent the same enquiry down two branches and told us nothing. */
  var PLANS = ["VoiceCaptures line (for a business or for you)",
    "Win-back campaign","A custom build we own","Not sure yet"];

  function $(id){{ return document.getElementById(id); }}
  function esc(t){{ return String(t).replace(/[&<>"]/g, function(c){{
    return {{ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }}[c]; }}); }}
  function fill(el, opts){{
    el.innerHTML = '<option value="">Select\u2026</option>' + opts.map(function(o){{
      return '<option value="' + esc(o) + '">' + esc(o) + "</option>"; }}).join("");
  }}
  fill($("in-type"), TYPES); fill($("in-system"), SYSTEMS); fill($("in-plan"), PLANS);

  var form = $("in-form");
  form.addEventListener("submit", function(e){{
    e.preventDefault();
    var btn = $("in-go"), m = $("in-msg");
    var payload = {{
      first_name:    $("in-first").value.trim(),
      last_name:     $("in-last").value.trim(),
      email:         $("in-email").value.trim(),
      phone:         $("in-phone").value.trim(),
      business_name: $("in-business").value.trim(),
      business_type: $("in-type").value,
      system:        $("in-system").value,
      plan:          $("in-plan").value,
      comments:      $("in-comments").value.trim(),
      vertical:      "contact",
      source:        "site"
    }};
    if (!payload.first_name || !payload.email || !payload.business_name) {{
      m.className = "in-msg err";
      m.textContent = "Name, email and business name, and we can take it from there.";
      return;
    }}
    // This is a phone product; a number is how the conversation starts.
    if (payload.phone.replace(/\\D/g, "").length < 10) {{
      m.className = "in-msg err";
      m.textContent = "A phone number too \u2014 it's the quickest way to sort the setup.";
      return;
    }}
    m.className = "in-msg"; m.textContent = "Sending\u2026"; btn.disabled = true;

    fetch(API + "/intake-form", {{
      method: "POST", headers: {{ "Content-Type": "application/json" }},
      body: JSON.stringify(payload)
    }})
    .then(function(r){{ return r.json(); }})
    .then(function(d){{
      if (!d || !d.ok) throw new Error((d && d.error) || "Couldn't send that.");
      m.className = "in-msg ok";
      m.textContent = "Got it \u2014 we'll come back to you within a day.";
      form.reset();
      fill($("in-type"), TYPES); fill($("in-system"), SYSTEMS); fill($("in-plan"), PLANS);
    }})
    .catch(function(err){{
      m.className = "in-msg err";
      m.textContent = (err.message || "Couldn't send that.") + " Or email {EMAIL}.";
    }})
    .then(function(){{ btn.disabled = false; }});
  }});
}})();
</script>
"""

# ----------------------------------------------------------------- demo ----

# DEAD as of 18 December 2026. /demo/ is a redirect to
# build.voicecaptures.com (see DEMO_REDIRECT, near main()), and this body is
# not written to any page. It is kept for one release in case the redirect has
# to be rolled back in a hurry; delete it, DEMO_SCRIPT and the .demo-* rules
# in OLD_BODY_CSS once that stops being a worry. Editing it does nothing.
DEMO_BODY = f"""
<section class="demo-hero">
  <div class="wrap demo-in">
    <p class="eyebrow"><svg class="spark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5 9.8 12.2 3.5 10l6.3-1.7z"/></svg>Live demo</p>
    <h1>Hear it answer <span class="pay">as your own business.</span></h1>
    <p class="lede">Answer a few questions about your business, and talk to the
    assistant it builds &mdash; in your browser, on this page, about thirty
    seconds from now. No call, no signup, no card.</p>
    <p class="demo-cta-row">
      <a class="btn btn-primary btn-shine demo-go" id="demo-go" href="{DEMO}">Build your assistant</a>
    </p>
    <p class="fine demo-call">The line on <a href="tel:+16476921081">(647)&nbsp;692-1081</a>
    is a real plumbing assistant, answering right now.</p>
  </div>
</section>

<section class="alt">
  <div class="wrap">
    <h2 class="center">What happens in those thirty seconds</h2>
    <ol class="demo-steps">
      <li>
        <b>You tell it where to look</b>
        <span>Your website address, or six short answers if you do not have one.
        It reads the pages, not just the home page.</span>
      </li>
      <li>
        <b>It writes itself around your business</b>
        <span>Your services, your hours, how you word things, what you do not
        do. You see every fact it picked up and can correct any of them.</span>
      </li>
      <li>
        <b>You talk to it</b>
        <span>Straight away, in the browser. Ask it something awkward &mdash;
        a price it should not quote, a job you do not take.</span>
      </li>
    </ol>
  </div>
</section>

<section>
  <div class="wrap">
    <h2 class="center">What to try</h2>
    <p class="sub">The demo is the sales pitch, so push it rather than being
    polite to it.</p>
    <div class="demo-try">
      <div><b>Interrupt it</b><span>Talk over the greeting. It should stop and
      listen rather than finish its sentence.</span></div>
      <div><b>Ask for something you do not offer</b><span>It should say so
      plainly instead of inventing a service.</span></div>
      <div><b>Give it an emergency</b><span>Water on the floor, a burst pipe. It
      should treat that differently from a routine booking.</span></div>
      <div><b>Change your mind mid-sentence</b><span>"Tuesday &mdash; no, make it
      Thursday." It should follow the correction, not the first answer.</span></div>
    </div>
    <img class="cl-art rv" src="/img/dm-try.webp" width="1400" height="787"
         loading="lazy" decoding="async"
         alt="Someone at a desk listening on the phone, mid-call.">
  </div>
</section>

<section class="alt">
  <div class="wrap demo-after">
    <h2>What the demo is not</h2>
    <p>It is built from your public website in half a minute, so it knows what
    that page says and nothing else. A real line is configured with you: your
    calendar, your booking rules, your transfer numbers, the things customers
    ask that the website never mentions. Setup for that takes about ten minutes
    and we do it with you.</p>
    <p>The demo does not book anything, does not text anyone, and is deleted
    after 24 hours unless you carry on.</p>
    <img class="cl-art rv" src="/img/dm-setup.webp" width="1400" height="787"
         loading="lazy" decoding="async"
         alt="Two people working through something together at a laptop.">
    <p class="demo-cta-row">
      <a class="btn btn-primary" href="/#contact">Tell us about your line</a>
      <a class="btn btn-ghost" href="/pricing/">See the plans</a>
    </p>
  </div>
</section>

"""

DEMO_SCRIPT = f"""
<script>
(function(){{
  "use strict";
  // The builder's host, written once, from the DEMO constant in
  // build-pages.py. The href in the markup is the no-JS fallback and comes
  // from the same constant, so the two cannot drift apart.
  var DEMO_URL = "{DEMO}";
  var a = document.getElementById("demo-go");
  if (!a) return;
  // Forward whatever brought the visitor here, so /demo/?src=tradeshow hands
  // DEMO_URL?src=tradeshow to the builder and the source survives the hop.
  // Same tab on purpose: the builder is the destination, not a side trip.
  a.setAttribute("href", DEMO_URL + window.location.search);
}})();

</script>
"""

# ---------------------------------------------------------------- pricing ----
# Every figure below is read from pricing/catalog.json through pricing_data.
# Nothing here writes a price, a minute count or a trial term of its own: a
# price that is not in the catalog cannot reach the page, and the price test
# asserts it.

# Which features carry a sparkle instead of a tick. Presentation only, so it
# lives here and not in the catalog: the catalog is a byte-identical copy
# shared with the other repos and carries no styling. Keyed by plan and the
# exact feature label; _check_sparkles() fails the build if one stops matching,
# so a reworded feature cannot silently lose its sparkle.
SPARKLE = {
    "business_lite": [
        "Custom-tailored to your business: services, hours, FAQs, area",
        "Live booking into your calendar (Google now; Outlook and Apple coming soon)",
        "Confirmation texts to your callers",
    ],
    "business_pro": [
        "Up to 3 calendars",
        "Appointment reminders (text + email)",
        "Automatic backup assistant and speech providers, so calls survive an outage",
    ],
    "enterprise": [
        "Multi-location and multi-team setup",
        "Custom integrations: CRM, EMR, POS, field service",
    ],
    "personal": [],
}

TICK_SVG = ('<svg class="pr-ico" viewBox="0 0 16 16" aria-hidden="true" '
            'focusable="false"><path d="M6.2 11.4 3 8.2l1.1-1.1 2.1 2.1 5.7-5.7 '
            '1.1 1.1z" fill="currentColor"/></svg>')

def _sparkle_svg(i: int) -> str:
    """A four-point sparkle. Decorative, so it is hidden from assistive tech;
    --i staggers the twinkle so the three on a card do not pulse in unison."""
    return (f'<svg class="pr-ico pr-spark" style="--i:{i}" viewBox="0 0 16 16" '
            f'aria-hidden="true" focusable="false"><path d="M8 0.8 9.5 6.5 '
            f'15.2 8 9.5 9.5 8 15.2 6.5 9.5 0.8 8 6.5 6.5z" '
            f'fill="currentColor"/></svg>')


def _check_sparkles() -> None:
    for key, labels in SPARKLE.items():
        have = [f["label"] for f in pricing_data.PLANS[key]["features"]]
        for label in labels:
            if have.count(label) != 1:
                sys.exit(f"sparkle: {key!r} has {have.count(label)} features "
                         f"labelled {label!r}; the list in build-pages.py has "
                         f"drifted from the catalog")


# A plan that cannot be bought on the site sends you to the same booking link
# as Enterprise. Never to a waitlist: on this site the waitlist means one
# thing, the list for countries we have not opened in yet, and a plan card
# offering to put a Canadian customer on it would say something untrue. The
# word does not belong anywhere on these cards.
# Two labels across the four cards, and each says which of the two things
# happens next. "Get Started" was on the two cards you can buy AND it is what
# every SaaS says immediately before a sales form, so it named neither.
#
#   Build it now  -- you open the builder and make the thing, now, yourself.
#   Book a Call   -- a scheduler opens.
#
# Pro and Enterprise already pointed at the SAME booking link and only differed
# in wording, so "Talk to us" was a second name for one action, and a vaguer
# one than the calendar it opens.
CTA_SELF_SERVE = "Build it now"
CTA_CALL = "Book a Call"

# A plan that cannot be bought yet says so, in the card's own vocabulary: the
# same sparkle the feature rows use for what has not shipped. It sits with the
# button because that is where the question gets asked -- why can this one not
# be built like the others?
CTA_SOON = {"business_pro": "Self-serve rolling out soon"}


def _plan_cta(p):
    """Build it now, or a call. checkout_enabled decides."""
    key = p["key"]
    primary = "btn-primary" if p.get("badge") else "btn-ghost"
    if p["cta"] == "book_a_call" or not p["checkout_enabled"]:
        soon = CTA_SOON.get(key, "")
        note = (f'<p class="pr-soon">{_sparkle_svg(0)}<span>{soon}</span></p>'
                if soon else "")
        return (note + f'<a class="btn {primary} pr-cta-btn" href="{CAL30}" '
                f'target="_blank" rel="noopener">{CTA_CALL}</a>')
    # The one card we are steering people to gets the same shine as the
    # builder's own button. One shiny button per page: the badge marks which
    # plan, this marks the thing to press.
    shine = " btn-shine" if p.get("badge") else ""
    # data-plan lets the billing switch rewrite ?billing= without a reload.
    return (f'<a class="btn {primary}{shine} pr-cta-btn" data-plan="{key}" '
            f'href="{DEMO}/?plan={key}&amp;billing=month">{CTA_SELF_SERVE}</a>')


# Past six features the cards outgrow the fold on a wide screen, where four
# narrow columns wrap every other line. The rest go behind a disclosure:
# nothing is removed, it stays in the DOM for search and for assistive tech, it
# opens without JavaScript, and the CSS opens it for narrow screens where the
# height does not matter. A browser that ignores that CSS still shows the
# summary, which works on its own.
FEATURES_SHOWN = 6


def _plan_features(p) -> str:
    """The feature list. Icons are inline rather than a ::before, so a sparkle
    and a tick sit on the same baseline and reserve the same box: swapping one
    for the other shifts nothing.

    No status tag is rendered. The catalog still carries a status for every
    feature and the tests still check it, but it is internal tracking: Amir
    decided on 17 November that the page should not caveat itself.
    """
    marked, n, rows = SPARKLE.get(p["key"], []), 0, []
    for f in p["features"]:
        if f["label"] in marked:
            icon, cls = _sparkle_svg(n), ' class="pr-star"'
            n += 1
        else:
            icon, cls = TICK_SVG, ""
        rows.append(f'<li{cls}>{icon}<span>{f["label"]}</span></li>')

    if len(rows) <= FEATURES_SHOWN:
        return f'<ul class="pr-feat">{"".join(rows)}</ul>'
    rest = len(rows) - FEATURES_SHOWN
    return (f'<ul class="pr-feat">{"".join(rows[:FEATURES_SHOWN])}</ul>'
            f'<details class="pr-more"><summary>See all features'
            f'<span class="pr-more-n">+{rest}</span></summary>'
            f'<ul class="pr-feat pr-feat-rest">{"".join(rows[FEATURES_SHOWN:])}'
            f'</ul></details>')


def _plan_card(p):
    cat = pricing_data.CATALOG
    quoted = p["monthly"] is None
    badge = (f'<span class="pr-badge">{p["badge"]}</span>' if p.get("badge") else "")

    if quoted:
        price = ('<p class="pr-price pr-quoted">Custom pricing</p>'
                 f'<p class="pr-min">{p["quote_line"]}</p>'
                 '<p class="pr-annual">Quoted on a call</p>')
    else:
        # Both figures ship in the HTML. Monthly shows by default, so the page
        # is right with JavaScript switched off, and the annual numbers are in
        # the document for the price test to check.
        price = (
            f'<p class="pr-price" data-month="{pricing_data.money(p["monthly"])}"'
            f' data-year="{pricing_data.money(p["annual"])}">'
            f'<span class="pr-n">{pricing_data.money(p["monthly"])}</span>'
            f'<span class="pr-per">/mo</span></p>'
            f'<p class="pr-min">{p["minutes"]} minutes &middot; about {p["calls"]} calls</p>'
            f'<p class="pr-annual">or {pricing_data.money(p["annual"])}/yr '
            f'&mdash; {cat["annual"]["label"]}</p>')

    inherit = pricing_data.PLANS[p["inherits"]]["name"] if p.get("inherits") else None
    head = (f'<p class="pr-feat-head">Everything in {inherit}, plus:</p>'
            if inherit else '<p class="pr-feat-head">Includes:</p>')
    feats = _plan_features(p)

    pkg = pricing_data.package_for(p["key"])
    if pkg:
        rate = pricing_data.per_minute(pkg)
        extra = (f'<p class="pr-extra"><b>Extra minutes:</b> {pkg["minutes"]}-min '
                 f'package, {pricing_data.money(pkg["price"])} '
                 f'(${rate:.2f}/min)</p>')
    else:
        extra = ""

    cls = "pr-card pr-pop" if p.get("badge") else "pr-card"
    if quoted:
        cls = "pr-card pr-dark"
    return (f'<div class="{cls}">{badge}'
            f'<div class="pr-top"><h3>{p["name"]}</h3>'
            f'<p class="pr-tag">{p["tagline"]}</p></div>'
            f'{price}<div class="pr-feats">{head}{feats}</div>'
            f'{extra}{_plan_cta(p)}</div>')


# Small decorative icons for the minutes/add-ons/setup cards. Inline so there
# is no extra request and no third-party sprite; aria-hidden because each one
# sits beside a heading that already says what it is.
_MICONS = {
    "minutes":  "M8 1a7 7 0 100 14A7 7 0 008 1zm.75 3.5v3.69l2.53 1.5-.75 1.26L7.25 9V4.5z",
    "addons":   "M8 1.5 14 5v6l-6 3.5L2 11V5zm0 1.7L3.5 5.9v4.2L8 12.8l4.5-2.7V5.9z",
    "setup":    "M6.8 1.5h2.4l.3 1.7 1.3.75 1.6-.6 1.2 2.1-1.3 1.1v1.5l1.3 1.1-1.2 2.1-1.6-.6-1.3.75-.3 1.7H6.8l-.3-1.7-1.3-.75-1.6.6-1.2-2.1 1.3-1.1V6.55l-1.3-1.1 1.2-2.1 1.6.6 1.3-.75zM8 6a2 2 0 100 4 2 2 0 000-4z",
    "tick":     "M6.2 11.4 3 8.2l1.1-1.1 2.1 2.1 5.7-5.7 1.1 1.1z",
    "clock":    "M8 1a7 7 0 100 14A7 7 0 008 1zm.75 3.5v3.69l2.53 1.5-.75 1.26L7.25 9V4.5z",
    "calendar": "M5 1v1.5h6V1h1.5v1.5H14V15H2V2.5h1.5V1zm7.5 5h-9v7.5h9zm-7 1.5h2V10h-2z",
}


def _mi(name: str) -> str:
    return (f'<svg class="mi" viewBox="0 0 16 16" aria-hidden="true" '
            f'focusable="false"><path d="{_MICONS[name]}" fill="currentColor"/></svg>')


def _packages_table():
    rows = ""
    for key in pricing_data.ORDER:
        pkg = pricing_data.package_for(key)
        if not pkg:
            continue
        p = pricing_data.PLANS[key]
        rate = pricing_data.per_minute(pkg)
        rows += (f'<tr><th>{p["name"]}</th>'
                 f'<td>{pkg["minutes"]} min for {pricing_data.money(pkg["price"])}</td>'
                 f'<td>${rate:.2f}/min</td></tr>')
    return rows


def _annual_table():
    rows = ""
    for key in pricing_data.ORDER:
        p = pricing_data.PLANS[key]
        if not p["annual"]:
            continue
        rows += (f'<tr><th>{p["name"]}</th>'
                 f'<td>{pricing_data.money(p["annual"])}</td>'
                 f'<td>{pricing_data.per_month(p["annual"])}</td></tr>')
    return rows


def _addons_list():
    """One row per add-on: name and its one-line note on the left, the price as
    a pill on the right. Same words as before, laid out so a price can be found
    by scanning down the right edge rather than reading every line."""
    cat = pricing_data.CATALOG
    out = ""
    for a in cat["addons"]:
        out += (f'<li><span class="ad-t"><b>{a["label"]}</b>'
                f'<span class="ad-n">{a["note"]}</span></span>'
                f'<span class="ad-p">{pricing_data.money(a["price"])}'
                f'/{a["per"]}</span></li>')
    i = cat["integration"]
    out += (f'<li class="ad-stack"><span class="ad-t"><b>{i["label"]}</b>'
            f'<span class="ad-n">{i["note"]}</span></span>'
            f'<span class="ad-p ad-p-wide">from {pricing_data.money(i["one_time_from"])} '
            f'one-time<br>+ {pricing_data.money(i["monthly"])}/mo</span></li>')
    return out


def _path_diagram():
    """Page 4's path, as cards and connector pills rather than a picture of a
    PDF: it has to reflow to one column on a phone and stay readable."""
    m = pricing_data.move_up()
    steps = []
    for key in pricing_data.ORDER:
        p = pricing_data.PLANS[key]
        if p["monthly"]:
            line = (f'{pricing_data.money(p["monthly"])}/mo &middot; '
                    f'{p["minutes"]} min')
        else:
            line = "Custom pricing"
        steps.append((key, p["name"], line))
    blurbs = {
        "personal": "Screens, takes messages",
        "business_lite": "Answers, books, transfers",
        "business_pro": "Reminders, reviews, routing",
        "enterprise": "Locations, integrations",
    }
    links = {
        "business_lite": f'+{pricing_data.money(m["lite_step"])}/mo',
        "business_pro": f'+{pricing_data.money(m["pro_step"])}/mo',
        "enterprise": "quoted",
    }
    out = ""
    for key, name, line in steps:
        if key in links:
            out += f'<div class="pth-link" aria-hidden="true">{links[key]}</div>'
        cls = "pth-card pth-dark" if key == "enterprise" else "pth-card"
        out += (f'<div class="{cls}"><h4>{name}</h4>'
                f'<p class="pth-price">{line}</p>'
                f'<p class="pth-blurb">{blurbs[key]}</p></div>')
    return out


def _triggers():
    """The three 'time to move up' cards. Every number is computed from the
    catalog, so a price change cannot leave a stale comparison behind."""
    m = pricing_data.move_up()
    pm, l1, l2 = m["personal_match"], m["lite_one"], m["lite_two"]
    lite = pricing_data.PLANS["business_lite"]
    pro = pricing_data.PLANS["business_pro"]
    pkg_p = pricing_data.package_for("personal")

    cards = [
        ("Time for Business Lite if&hellip;", [
            "Callers ask about your services, prices or service area &mdash; and "
            "you want them answered, not just a message taken",
            "You want callers to book themselves into your calendar",
            "You want callers to get a confirmation text, or urgent calls put "
            "straight through to you",
            f"You&rsquo;re buying a {pkg_p['minutes']}-minute package most months "
            f"&mdash; at about {pm['minutes']} minutes, {lite['name']} costs the "
            f"same ({pricing_data.money(pm['cost'])}) and does far more",
        ]),
        ("Time for Business Pro if&hellip;", [
            f"You&rsquo;re regularly past {l1['minutes']} minutes a month &mdash; "
            f"{pro['name']} gives you {pro['minutes']} for "
            f"{pricing_data.money(pro['monthly'])}, where {lite['name']} plus "
            f"packages is {pricing_data.money(l2['cost'])} for {l2['minutes']}",
            f"You want to book into more than one calendar &mdash; "
            f"{pro['name']} takes up to {pro['calendars']}",
            "You want appointment reminders and review requests sent for you",
            "You want calls routed by service, team or urgency, and sentiment on "
            "every call",
        ]),
        ("Talk to us about Enterprise if&hellip;", [
            "You&rsquo;re opening a second location or team",
            f"You&rsquo;re past {pro['minutes'] + lite['minutes'] + 50} minutes most months",
            "You want it connected to your practice software, CRM, field-service "
            "or POS system",
            "You need guaranteed response times or one dedicated contact",
        ]),
    ]
    out = ""
    for title, items in cards:
        lis = "".join(f"<li>{t}</li>" for t in items)
        out += f'<div class="trg"><h4>{title}</h4><ul>{lis}</ul></div>'
    return out


# ----------------------------------------------------- modular pricing ----
# One base product plus paid modules, replacing the Personal / Lite / Pro
# grid. Spec: ops/modular-pricing-decisions-2026-12-14.md.
#
# OFF until the backend exists. With it off, nothing about this page changes:
# the committed HTML is the plan grid that is live today, and none of the
# figures from the published catalog reach a reader. Flipping it is Amir's call,
# after Stripe and the dashboard carry the modules.
#
# The default below is the flag. The environment variable only exists so the
# page can be rendered and tested without editing code:
#
#     MODULAR_PRICING=1 python3 build.py     # preview, do not commit
#
# products.csv (the ChatGPT feed) moves with the same flag: both read
# pricing_flag.py. The structured data does not: it says Canada and the
# United States either way.
#
# So does the waitlist: it says Canada and the United States, and
# offers neither in its country list, whatever this flag says. Where the
# product is sold is not the same question as which pricing page is up, and
# tying them together is what put "not available in your country" in front of
# American visitors on 18 December.
# ------------------------------------------------------------- the flip ---
# The modular pricing page. OFF until Amir flips it at launch.
#
# The default lives in pricing_flag.py, because build_feed.py turns on it too.
#
# The default is what carries it, not the committed HTML. This page is
# GENERATED: an ordinary build with the default off rewrites pricing/index.html
# back to the old plan grid, so committing a flag-on build and leaving the
# default alone would last exactly until the next build of any kind.
MODULAR_PRICING = {"enabled": pricing_flag.enabled()}


# Figures from TorontoLeads' published catalog (copied in by catalog-sync),
# wording from pricing/modules-presentation.json, joined by modules_data.
# Nothing on this page writes a price down any more.
modules_data.check()

MODULES = {
    "base": modules_data.base(),
    "modules": modules_data.modules(),
    "packs": modules_data.packs(),
    "groups": modules_data.groups(),
    "notes": modules_data.notes(),
    "enterprise": modules_data.enterprise(),
}


# The modular pricing page's own styles. Held apart from OLD_BODY_CSS and
# appended only when MODULAR_PRICING is on: that sheet is emitted into every
# page this file builds, so leaving these inside it would ship a thousand
# lines of dead CSS to all 18 pages for a feature nobody can see yet.
MODULAR_CSS = """
/* ------------------------------------------------- modular pricing ----
   Only rendered with MODULAR_PRICING on. Every class is prefixed mp-:
   a short class name risks colliding with one of index.html's.

   This sheet is emitted into the page's own <style>, NOT under the .ported
   prefix -- so it does not automatically outrank the ported sheet. A bare
   `.mp-group` is (0,1,0) and loses to `.ported section` at (0,1,1), which is
   how 178px of section padding got between the groups. Anywhere this sheet
   has to beat a ported rule, the selector says `.ported` out loud.

   Tokens only from index.html's :root -- --bg, --bg-soft, --ink, --ink-2,
   --muted, --line, --blue, --blue-dk, --f-blue, --f-wb, --wb, --r-card,
   --r-sm, --r-pill. An undefined custom property drops the whole
   declaration, so a card would silently lose its fill. There is one body
   face (Manrope) and no --display token: headings here get weight and
   letter-spacing, not a font-family. */

.mp-hero h1{max-width:22ch;margin-inline:auto}

/* ---- the base, always in ---- */
/* The line over the headline. Deliberately not the site's .eyebrow: that one
   is a small-caps purple label with a spark, and this is the product's name
   set in its own two weights beside the mark. Manrope 300 is loaded for this
   (the sheet asked for 400 upwards before), so "Modular" is genuinely light
   rather than a browser's synthetic thinning of 400. */
/* .mp-hero .mp-brow, not .mp-brow: the page body is .ported, whose
   `.ported p` rule is one class and one element and so outranks a lone
   class. A bare .mp-brow set 16px and --muted and got 17px and --ink-2. */
.mp-hero .mp-brow{display:flex;align-items:center;justify-content:center;gap:9px;
  /* --ink-2, not --muted: inside .ported the page runs its own palette and
     --muted is not defined there at all, so it fell through to the inherited
     --text and came out full strength. --ink-2 is this page's muted ink, the
     same one the lede under the headline uses. */
  margin:0 0 14px;font-size:16px;line-height:1.25;color:var(--ink-2);
  letter-spacing:normal;text-transform:none}
.mp-hero .mp-brow img{height:22px;width:auto;display:block;flex:none}
.mp-hero .mp-brow-l{font-weight:300}
.mp-hero .mp-brow-b{font-weight:700}

.mp-base{margin:var(--s8) auto 0;background:var(--f-blue);border:0;
  border-radius:var(--r-card);padding:var(--s8);max-width:460px;
  text-align:left}
.mp-base .mp-base-price{font-weight:800;font-size:46px;letter-spacing:-.03em;
  line-height:1;margin:0;color:var(--ink)}
.mp-base .mp-base-price small{font-size:15px;font-weight:600;
  color:var(--muted);letter-spacing:0;margin-left:5px}
.mp-base .mp-base-name{margin:6px 0 16px;color:var(--muted);font-size:15px}
.mp-base .mp-does{list-style:none;padding:0;margin:0 0 4px}
.mp-base .mp-does li{position:relative;padding-left:22px;font-size:14.5px;
  line-height:1.55;margin-bottom:8px;color:var(--ink-2)}
.mp-base .mp-does li::before{content:"";position:absolute;left:0;top:7px;
  width:12px;height:7px;border-left:2px solid var(--blue);
  border-bottom:2px solid var(--blue);transform:rotate(-45deg)}
.mp-base .mp-in{display:inline-block;margin-top:var(--s3);font-size:11px;
  font-weight:800;letter-spacing:.08em;text-transform:uppercase;
  color:#0A6A86;background:rgba(14,147,184,.16);border-radius:var(--r-pill);
  padding:5px 11px}

.ported .mp-sec{padding:56px 0}
.mp-sec h2{margin-bottom:8px}

/* ---- calculator: card column + summary ---- */
.ported .mp-calc{padding:8px 0 56px}
/* A <section> picks up the ported sheet's `section{padding:72px 0}`, which
   put 178px of nothing between one group and the next. Spacing here is
   the margin and only the margin. */
.ported .mp-group{margin-top:36px;padding:0}
/* The site labels a block with a pill, not a grey uppercase line. Same shape
   and weight as .badge on the home page. */
.mp-group h3{display:inline-block;margin:0 0 var(--s2);font-size:11px;
  font-weight:800;letter-spacing:.08em;text-transform:uppercase;
  padding:5px 11px;border-radius:var(--r-pill);
  background:rgba(13,23,41,.08);color:var(--ink-2)}
.mp-group-cyan h3{background:rgba(14,147,184,.16);color:#0A6A86}
.mp-group-blue h3{background:rgba(37,99,235,.14);color:var(--blue-dk)}
.mp-group-wb h3{background:rgba(124,58,237,.14);color:#5B21B6}
.mp-grid{list-style:none;padding:0;margin:14px 0 0;display:grid;gap:12px;
  grid-template-columns:1fr}

/* The toggle itself is a real button: tap, Enter and Space all work, it
   takes focus in order, and aria-pressed is what a screen reader reads.
   Drag was ruled out -- it fails on phones and for keyboard users. */
/* The li stretches, the button fills it and the benefit line absorbs the
   slack, so the prices sit on one line across a row however long the blurbs
   and the footnote run. */
.mp-grid>li{display:flex}

/* Not a module card: no tint, a quiet outline instead, so it reads as the
   thing you ask about rather than the thing you tap. */
.mp-custom-card{border:1px solid var(--line);border-radius:var(--r-card);
  padding:var(--s6);margin-top:14px}
.mp-custom-p{margin:0 0 10px;color:var(--ink-2)}
.mp-custom-p:last-of-type{margin-bottom:var(--s4)}
.mp-custom-cta{display:inline-flex}
/* The home page's tinted card: var(--r-card) corners, generous padding, no
   border. The tint comes from the group, the way the sector cards take theirs
   from the subject, so the three rows read as three kinds of thing before a
   word is read. */
.mp-card{appearance:none;-webkit-appearance:none;width:100%;text-align:left;
  font:inherit;color:var(--ink);cursor:pointer;position:relative;border:0;
  border-radius:var(--r-card);padding:var(--s6) 56px var(--s6) var(--s6);
  display:flex;flex-direction:column;flex:1;
  transition:box-shadow .14s,transform .14s}
.mp-tint-cyan{background:var(--f-cyan)}
.mp-tint-blue{background:var(--f-blue)}
.mp-tint-wb{background:var(--f-wb)}
.mp-card:hover{box-shadow:0 6px 20px rgba(13,23,41,.09);
  transform:translateY(-2px)}
/* A press you can feel. 60ms, so it reads as the button going down rather
   than as an animation playing. */
.mp-card:active{transform:translateY(0) scale(.988);transition-duration:.06s}
.mp-card:focus-visible{outline:2px solid var(--blue);outline-offset:3px}
/* Chosen: a ring, not a colour change. The tint already belongs to the group,
   so re-tinting on select would say two things with one signal. */
.mp-card[aria-pressed="true"]{box-shadow:0 0 0 2px var(--blue),
  0 8px 24px rgba(37,99,235,.18)}
.mp-card .mp-name{display:block;font-size:19px;font-weight:700;
  letter-spacing:-.015em;line-height:1.2}
.mp-card .mp-ben{display:block;margin-top:var(--s2);font-size:15px;
  line-height:23px;color:var(--ink-2)}
/* Last in the card and pushed to the bottom: the price is the thing people
   compare across a row, so it must not drift with the length of the blurb. */
.mp-card .mp-meta{display:flex;flex-direction:column;align-items:flex-start;
  gap:6px;margin-top:auto;padding-top:10px}
/* The badges sit in their own row ABOVE the price. They used to share the
   price's line and wrap when a module carried two of them, which pushed the
   price up by a line and left the row's prices out of step -- the one thing
   the price is pinned to the bottom to avoid. */
.mp-card .mp-tags{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.mp-card .mp-tags:empty{display:none}
.mp-card .mp-p{font-size:17px;font-weight:800;letter-spacing:-.02em;
  color:var(--ink)}
.mp-card .mp-bonus,.mp-card .mp-only,.mp-card .mp-soon{font-size:10.5px;font-weight:700;
  letter-spacing:.07em;text-transform:uppercase;padding:4px 9px;
  border-radius:var(--r-pill);white-space:nowrap}
.mp-card .mp-bonus{background:rgba(255,255,255,.72);color:var(--blue-dk)}
.mp-card .mp-only{background:rgba(255,255,255,.72);color:#5B21B6}
.mp-card .mp-soon{background:rgba(124,58,237,.14);color:#5B21B6}
/* Priced and readable, but plainly not on offer yet. Still focusable. */
.mp-card[aria-disabled="true"]{cursor:default}
.mp-card[aria-disabled="true"] .mp-name,
.mp-card[aria-disabled="true"] .mp-ben,
.mp-card[aria-disabled="true"] .mp-p{opacity:.62}
.mp-card[aria-disabled="true"]:hover{border-color:var(--line);
  background:var(--bg)}
.mp-card[aria-disabled="true"] .mp-box{opacity:.4}
.mp-card .mp-foot{display:block;margin-top:var(--s3);font-size:13px;
  line-height:1.5;color:var(--ink-2);opacity:.85}
/* A module's own note -- how it is set up, when it is charged. Same size as
   the foot, a shade darker, because it carries a price and a promise. */
.mp-card .mp-note{display:block;margin-top:var(--s2);font-size:13px;
  line-height:1.5;color:var(--ink-2)}
.mp-card .mp-np{font-weight:700;white-space:nowrap}
/* Under the total, not in it. Same quiet weight as the minutes line. */
.mp-appr{margin:10px 0 0;padding-top:10px;border-top:1px solid var(--line);
  font-size:13px;line-height:1.5;color:var(--ink-2)}
/* The box on the right. Empty until chosen, a blue tick once it is -- the
   state is never colour alone. */
.mp-card .mp-box{position:absolute;top:var(--s6);right:var(--s6);
  width:26px;height:26px;border:1.5px solid rgba(13,23,41,.18);
  border-radius:50%;background:rgba(255,255,255,.75)}
.mp-card[aria-pressed="true"] .mp-box{border-color:var(--blue);
  background:var(--blue)}
.mp-card .mp-box{transition:background .14s,border-color .14s}
.mp-card[aria-pressed="true"] .mp-box::after{content:"";position:absolute;
  left:7px;top:8px;width:11px;height:6px;border-left:2px solid #fff;
  border-bottom:2px solid #fff;transform:rotate(-45deg);
  animation:mp-tick .22s cubic-bezier(.2,1.5,.4,1)}
@keyframes mp-tick{
  from{transform:rotate(-45deg) scale(.1);opacity:0}
  to{transform:rotate(-45deg) scale(1);opacity:1}
}

/* A line sliding into the summary is the feedback that the tap landed, for
   anyone whose eyes were on the card rather than on the panel. */
@keyframes mp-line-in{
  from{opacity:0;transform:translateY(-5px)}
  to{opacity:1;transform:none}
}
.mp-lines .mp-l-mod{animation:mp-line-in .22s ease-out}
/* The total is the number people are watching, so it gets a beat when it
   moves, and the digits are tabular so it does not jitter on the way. */
@keyframes mp-bump{
  0%{transform:scale(1)} 42%{transform:scale(1.06)} 100%{transform:scale(1)}
}
.mp-total b{display:inline-block;transform-origin:right center;
  font-variant-numeric:tabular-nums}
.mp-total b.is-bump{animation:mp-bump .26s ease-out}
.mp-step-n{transition:transform .12s ease-out}
.mp-step-n.is-bump{transform:scale(1.22)}

/* All of the above is motion, and some people have asked their system not
   to move. The reveal has its own reduced-motion rule in index.html. */
@media (prefers-reduced-motion:reduce){
  .mp-card,.mp-card:hover,.mp-card:active{transform:none;transition:none}
  .mp-card[aria-pressed="true"] .mp-box::after,
  .mp-lines .mp-l-mod,.mp-total b.is-bump{animation:none}
  .mp-step-n,.mp-step-n.is-bump{transition:none;transform:none}
}

/* ---- summary ---- */
.mp-sum{margin-top:34px}
.mp-sum-in{background:var(--bg);border:1px solid var(--line);
  border-radius:var(--r-card);padding:var(--s6);
  box-shadow:0 10px 34px rgba(13,23,41,.08)}
/* The switch beside the headline price. Same control as the one in the
   summary panel: the price a visitor reads first is the one they most need
   to know the currency of, and asking them to scroll to the bottom bar to
   find out is how a Canadian reads $19 and budgets for the wrong number. */
.mp-cur-top{margin:0 0 10px}
.mp-base .mp-base-price{margin-top:0}
.mp-cur{display:inline-flex;gap:0;border:1px solid var(--line);
  border-radius:var(--r-pill);padding:3px;margin-bottom:14px}
.mp-cur-b{appearance:none;-webkit-appearance:none;font:inherit;font-size:13px;
  font-weight:700;cursor:pointer;border:0;background:none;color:var(--muted);
  padding:5px 14px;border-radius:var(--r-pill)}
.mp-cur-b[aria-pressed="true"]{background:var(--blue);color:#fff}
.mp-cur-b:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
.mp-lines{list-style:none;padding:0;margin:0 0 12px}
.mp-lines li{display:flex;gap:10px;align-items:baseline;font-size:14px;
  line-height:1.5;padding:5px 0;color:var(--ink-2)}
.mp-lines li b{margin-left:auto;font-weight:700;white-space:nowrap;
  color:var(--ink)}
.mp-lines .mp-l-base{border-bottom:1px solid var(--line);padding-bottom:9px;
  margin-bottom:4px;color:var(--ink);font-weight:600}
.mp-total{display:flex;align-items:baseline;gap:8px;margin:12px 0 2px;
  padding-top:12px;border-top:1px solid var(--line)}
.mp-total span{font-size:14px;color:var(--muted)}
.mp-total b{margin-left:auto;font-size:34px;font-weight:800;
  letter-spacing:-.03em;line-height:1;color:var(--ink)}
.mp-total small{font-size:13px;font-weight:600;color:var(--muted)}
.mp-mins{margin:0 0 16px;font-size:13.5px;color:var(--muted)}
/* Only shown once a pack is in the total, which is the moment the
   carry-over rule starts to matter to what they are about to pay. */
.mp-packnote{margin:-10px 0 14px;font-size:12.5px;line-height:1.5;
  color:var(--muted)}
.mp-packnote[hidden]{display:none}
.mp-once{margin:-8px 0 14px;font-size:13.5px;line-height:1.5;color:var(--ink)}
.mp-once[hidden]{display:none}
.mp-sum .mp-go{width:100%;justify-content:center}
.mp-go-short{display:none}
.mp-sum .mp-trial{margin:12px 0 0;font-size:13px;line-height:1.55;
  color:var(--muted)}
/* Only ever shown on the mobile bar, where the list is folded away. */
.mp-peek{display:none}
.mp-spacer{display:none}

/* ---- minute packs ---- */
.mp-packs-lede{margin:0 0 4px;font-size:14px;line-height:1.6;
  color:var(--ink-2);max-width:62ch}
.mp-packs{list-style:none;padding:0;margin:14px 0 0;display:grid;gap:12px;
  grid-template-columns:1fr}
.mp-pack{background:var(--f-sand);border:0;border-radius:var(--r-card);
  padding:var(--s4) var(--s6);display:flex;align-items:center;gap:var(--s3)}
.mp-pack .mp-pack-n{display:flex;flex-direction:column;gap:2px}
.mp-pack b{font-size:15.5px;letter-spacing:-.01em}
.mp-pack .mp-pack-u{color:var(--muted);font-size:12.5px}
.mp-pack .mp-pack-p{font-weight:800;font-size:17px;letter-spacing:-.02em;
  margin-left:auto;color:var(--blue);white-space:nowrap}
/* A stepper, not a toggle: packs are bought by the number, not the yes/no.
   Two buttons and an <output>, so both ends work from the keyboard and the
   count is announced when it changes. */
.mp-step{display:inline-flex;align-items:center;gap:2px;flex:0 0 auto;
  background:rgba(255,255,255,.8);border-radius:var(--r-pill);padding:3px}
.mp-step-b{appearance:none;-webkit-appearance:none;font:inherit;font-size:17px;
  font-weight:700;line-height:1;width:30px;height:30px;cursor:pointer;
  border:0;border-radius:50%;background:none;color:var(--blue)}
.mp-step-b:hover:not(:disabled){background:var(--f-blue)}
.mp-step-b:disabled{color:var(--line);cursor:default}
.mp-step-b:focus-visible{outline:2px solid var(--blue);outline-offset:1px}
.mp-step-n{min-width:20px;text-align:center;font-size:15px;font-weight:700;
  font-variant-numeric:tabular-nums;color:var(--ink)}
.mp-step[data-count="0"] .mp-step-n{color:var(--muted)}
.ported .mp-packs-group{margin-top:36px;padding:0;
  border-top:1px solid var(--line);padding-top:28px}

.mp-notes{list-style:none;padding:0;margin:26px 0 0;max-width:72ch}
.mp-notes li{color:var(--muted);font-size:13.5px;line-height:1.7;
  margin-bottom:6px}

@media (min-width:720px){
  .mp-grid{grid-template-columns:repeat(2,1fr)}
  .mp-packs{grid-template-columns:repeat(3,1fr)}
  .mp-pack{display:block}
  .mp-pack .mp-pack-p{display:block;margin:6px 0 2px}
}

/* Desktop: the summary rides alongside and sticks. Mobile gets the pinned
   bar below instead -- a sticky side rail has nowhere to sit at 390px. */
@media (min-width:980px){
  .mp-calc-grid{display:grid;grid-template-columns:1fr 320px;gap:28px;
    align-items:start}
  .mp-sum{margin-top:0;position:sticky;top:96px}
}
@media (min-width:1180px){
  .mp-grid{grid-template-columns:repeat(2,1fr)}
}

/* Mobile: pinned to the bottom. The line items fold behind the toggle so the
   bar stays one row high until it is asked for; .mp-spacer keeps the bar off
   the last of the page. */
@media (max-width:979px){
  .mp-sum{position:fixed;left:0;right:0;bottom:0;z-index:35;margin:0}
  .mp-sum-in{border-radius:var(--r-card) var(--r-card) 0 0;border-left:0;
    border-right:0;border-bottom:0;
    padding:10px 14px calc(10px + env(safe-area-inset-bottom));
    box-shadow:0 -8px 28px rgba(13,23,41,.14)}
  /* Collapsed, the bar is ONE row: the total on the left, the button on the
     right. It was taking a third of a phone screen before anything had been
     chosen, which is a lot of screen to spend saying $19. Everything else --
     the itemised lines, the currency switch, the trial sentence -- lives
     behind the toggle. */
  .mp-sum .mp-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
  .mp-cur{margin-bottom:0;order:2}
  .mp-sum[data-open="false"] .mp-cur{display:none}
  .mp-sum[data-open="false"] .mp-sum-in{display:flex;align-items:center;
    gap:12px}
  .mp-sum[data-open="false"] .mp-head{order:1;flex:0 0 auto}
  /* Collapsed, the toggle is the chevron alone -- the label costs ~70px of a
     390px row that also has to hold the total and the button. Its accessible
     name comes from aria-label on the button, so nothing is lost to a screen
     reader. */
  .mp-sum[data-open="false"] .mp-peek{gap:0}
  .mp-sum[data-open="false"] .mp-peek #mp-peek-t{position:absolute;
    width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  .mp-sum[data-open="false"] .mp-total{order:2;margin:0;padding:0;border:0;
    flex:1 1 auto;justify-content:flex-start;gap:4px}
  .mp-sum[data-open="false"] .mp-total span{display:none}
  .mp-sum[data-open="false"] .mp-total b{margin-left:0;font-size:24px}
  .mp-sum[data-open="false"] .mp-mins{display:none}
  .mp-sum[data-open="false"] .mp-packnote{display:none}
  .mp-sum[data-open="false"] .mp-once{display:none}
  .mp-sum[data-open="false"] .mp-go{order:3;flex:0 0 auto;width:auto;
    margin:0;padding:11px 18px;font-size:14.5px;white-space:nowrap}
  /* The full wording is in the hero and in the opened panel; the collapsed
     row cannot hold it next to the total at 390px. */
  .mp-sum[data-open="false"] .mp-go-long{display:none}
  .mp-sum[data-open="false"] .mp-go-short{display:inline}
  .mp-sum[data-open="false"] .mp-trial{display:none}
  .mp-peek{display:inline-flex;align-items:center;gap:6px;appearance:none;
    -webkit-appearance:none;font:inherit;font-size:13px;font-weight:700;
    color:var(--blue);background:none;border:0;padding:4px 0;cursor:pointer}
  .mp-peek:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
  .mp-peek::after{content:"";width:7px;height:7px;border-right:2px solid
    currentColor;border-bottom:2px solid currentColor;transform:rotate(-135deg);
    margin-top:3px}
  .mp-peek[aria-expanded="true"]::after{transform:rotate(45deg);margin-top:-2px}
  .mp-lines{margin:0;max-height:32vh;overflow:auto}
  .mp-lines[hidden]{display:none}
  .mp-total{margin:8px 0 0;padding-top:8px}
  .mp-total b{font-size:26px}
  .mp-mins{margin:2px 0 10px}
  .mp-sum .mp-trial{display:none}
  .mp-spacer{display:block;height:96px}

  /* The "Hear it" bubble sits bottom-right, where this bar also lives, so it
     has to clear it. This used to be a hard 84px -- the height of the bar
     CLOSED -- which meant that the moment somebody opened it the bubble was
     sitting on top of the panel, covering the total. The bar now publishes
     its real height as --vc-dock and talk.js keeps the bubble above it,
     whatever it is doing. Nothing to hard-code here any more. The measured
     height already includes the bar's own safe-area padding. */
}
"""


def _money(n, cur="USD", sym=False) -> str:
    """$19 / CA$26, or US$19 / CA$26 with sym. Both figures are literals out
    of the catalog: this page never converts, because a rate in the page is a
    second price that drifts away from what Stripe charges.

    sym is for the one price a visitor reads before anything else, beside the
    switch that changes it. "$19" there means dollars of whichever kind the
    reader assumes, and the two assumptions are 37% apart."""
    if cur == "CAD":
        return "CA$" + format(int(round(n)), ",")
    return ("US$" if sym else "$") + format(int(round(n)), ",")


def _amount(usd, cad) -> str:
    """A price inside a sentence, tagged so the currency switch reaches it.
    Without this the headline keeps saying $19 while the panel says CA$26,
    which is the page disagreeing with itself in two places at once."""
    return (f'<span data-role="base" data-usd="{usd}" data-cad="{cad}">'
            f'{_money(usd)}</span>')


def _per_minute(pack, cur="USD") -> str:
    """Computed, never written down, so a pack price change cannot leave a
    stale per-minute figure beside it."""
    amount = pack["price_cad"] if cur == "CAD" else pack["price"]
    return ("CA$" if cur == "CAD" else "$") + format(amount / pack["minutes"],
                                                     ".2f")


MODULES_BY_KEY = {m["key"]: m for m in MODULES["modules"]}

# The canonical sentence about packages, read from presentation.json rather
# than written again here. catalog.json sets packages_carry_over to false and
# the plan grid has said so since it shipped; an earlier draft of this page
# said packs "do not expire at the end of the month", which is the opposite of
# what the customer is actually billed. One source, one sentence.
_NO_CARRY_OVER = pricing_data.PRESENTATION["rules"]["no_carry_over"]


def _module_card(m, tint="blue", rv="") -> str:
    """One toggle. The prices ride on the element as data-usd/data-cad so the
    currency switch reads them off the DOM; the rendered text is USD, which is
    what a visitor without JavaScript keeps."""
    price = (f'<span class="mp-p" data-role="price">'
             f'+{_money(m["price"])}<span class="mp-per">/mo</span></span>')
    bits = []
    if m.get("bonus_minutes"):
        bits.append(f'<span class="mp-bonus">+{m["bonus_minutes"]} min</span>')
    if m.get("canada_only"):
        bits.append('<span class="mp-only">Canada only</span>')
    if m.get("coming_soon"):
        bits.append('<span class="mp-soon">Coming soon</span>')
    foot = f'<span class="mp-foot">{m["foot"]}</span>' if m.get("foot") else ""
    excl = (f' data-exclusive="{m["exclusive_group"]}"'
            if m.get("exclusive_group") else "")
    # aria-disabled, not disabled: a disabled button drops out of the tab
    # order, so a keyboard user would never learn the module is coming. This
    # one stays reachable and readable, and the script refuses the click.
    # A note of its own -- knowledge base says how it is set up and when it is
    # charged. {price} is a hole the page fills in whichever currency is
    # showing: the sentence lives in the wording file, the figure in the
    # catalog, and neither has to know the other's business.
    if m.get("note"):
        note = html.escape(m["note"]).replace(
            "{price}",
            f'<span class="mp-np" data-role="note-price"'
            f' data-usd="{m["price"]}" data-cad="{m["price_cad"]}">'
            f'{_money(m["price"])}</span>')
        foot = f'{foot}<span class="mp-note">{note}</span>'
    soon = ' aria-disabled="true"' if m.get("coming_soon") else ""
    # Charged only once a person approves it, so the calculator keeps it out
    # of the total and names it underneath instead.
    appr = ' data-approval="1"' if m.get("approval") else ""
    return (f'<li class="{rv}">'
            f'<button type="button" class="mp-card mp-tint-{tint}"'
            f' aria-pressed="false"{soon}{appr}'
            f' data-key="{m["key"]}" data-usd="{m["price"]}"'
            f' data-cad="{m["price_cad"]}"'
            f' data-min="{m.get("bonus_minutes", 0)}"{excl}>'
            f'<span class="mp-box" aria-hidden="true"></span>'
            f'<span class="mp-name">{m["name"]}</span>'
            f'<span class="mp-ben">{m["benefit"]}</span>'
            f'{foot}'
            f'<span class="mp-meta">'
            f'<span class="mp-tags">{"".join(bits)}</span>{price}</span>'
            f'</button>'
            f'</li>')


def _pack_card(p) -> str:
    """A minute pack, with a stepper rather than a toggle: packages are bought
    per month and more than one can be, so the question is how many, not
    whether. Two buttons and a read-only count -- a number input on a phone
    opens a keypad for a value that only ever moves by one."""
    key = f'pack{p["minutes"]}'
    return (f'<li class="mp-pack rv">'
            f'<span class="mp-pack-n"><b>{p["minutes"]} minutes</b>'
            f'<span class="mp-pack-u" data-role="pack-unit"'
            f' data-usd="{_per_minute(p)}" data-cad="{_per_minute(p, "CAD")}">'
            f'{_per_minute(p)} a minute</span></span>'
            f'<span class="mp-pack-p" data-role="pack" data-usd="{p["price"]}"'
            f' data-cad="{p["price_cad"]}">{_money(p["price"])}</span>'
            f'<span class="mp-step" data-pack="{key}"'
            f' data-min="{p["minutes"]}" data-usd="{p["price"]}"'
            f' data-cad="{p["price_cad"]}" data-count="0">'
            f'<button type="button" class="mp-step-b" data-step="-1"'
            f' aria-label="One fewer {p["minutes"]}-minute pack"'
            f' disabled>&minus;</button>'
            f'<output class="mp-step-n" aria-live="polite"'
            f' aria-label="{p["minutes"]}-minute packs">0</output>'
            f'<button type="button" class="mp-step-b" data-step="1"'
            f' aria-label="One more {p["minutes"]}-minute pack">+</button>'
            f'</span></li>')


# Each group takes one of the site's own field tints, the way the sector
# cards do. Order matches MODULES["groups"].
GROUP_TINT = {"talk": "cyan", "organize": "blue", "keep": "wb"}


def _module_groups() -> str:
    out = []
    for g in MODULES["groups"]:
        tint = GROUP_TINT.get(g["key"], "blue")
        # rv/rv-sN is index.html's own reveal: the cards rise in a beat
        # apart as the row comes up, the same motion the sector cards use.
        # REVEAL_SCRIPT, appended to this page, is what drives it.
        cards = "".join(
            _module_card(MODULES_BY_KEY[k], tint, f"rv rv-s{min(i + 2, 6)}")
            for i, k in enumerate(g["members"]))
        out.append(f'<section class="mp-group mp-group-{tint}">'
                   f'<h3 class="rv">{g["name"]}</h3>'
                   f'<ul class="mp-grid">{cards}</ul></section>')
    return "".join(out)


def _custom_card() -> str:
    """The work that is not a module: an integration we build, or a language
    we tune to an accent. It sits with the add-ons because that is where
    people are deciding, but it is deliberately not one of them -- no
    .mp-card class, so the calculator never counts it, and a call instead of
    a toggle, because the price depends on what they need. The amount uses
    the page's own currency span, so it follows the US/CA switch like every
    other figure here rather than naming one currency at a visitor who is
    reading the other."""
    return (
        '<section class="mp-group mp-custom">'
        '<h3 class="rv">Custom integrations and languages</h3>'
        '<div class="mp-custom-card rv rv-s2">'
        '<p class="mp-custom-p">CRM, special calendars, custom workflows, or '
        'another language with local accents '
        f'(+{_amount(15, 21)} a month).</p>'
        '<p class="mp-custom-p">Pick your add-ons, tell us at checkout, and '
        'we&rsquo;ll set up a call.</p>'
        f'<a class="btn btn-primary mp-custom-cta" href="{CAL30}" '
        'target="_blank" rel="noopener">Book a call</a>'
        '</div></section>')


def _mod(key):
    """One module out of the published catalog, by key."""
    for m in MODULES["modules"]:
        if m["key"] == key:
            return m
    raise KeyError(f"no module {key} in the catalog")


def _mod_price(key) -> str:
    """"$25" for a module, in the page's base currency, from the catalog."""
    return _money(_mod(key)["price"])


def _pack_phrases() -> str:
    """"20 minutes for $20, 50 for $45 and 100 for $80", out of the catalog,
    so the FAQ cannot promise a pack price the pricing page does not."""
    parts = [f'{p["minutes"]} minutes for {_money(p["price"])}'
             if i == 0 else f'{p["minutes"]} for {_money(p["price"])}'
             for i, p in enumerate(MODULES["packs"])]
    if len(parts) == 1:
        return parts[0]
    return ", ".join(parts[:-1]) + " and " + parts[-1]


def _modular_body():
    """The modular pricing page. Only reachable with the flag on."""
    d = MODULES
    b = d["base"]
    does = "".join(f"<li>{x}</li>" for x in b["does"])
    packs = "".join(_pack_card(p) for p in d["packs"])
    notes = "".join(f"<li>{n}</li>" for n in d["notes"])
    # The styles ride with the page rather than going into the shared sheet.
    # SHELL is built once from OLD_BODY_CSS for all 18 pages, so there is no
    # per-page hook, and putting them there would have shipped them everywhere.
    return f"""
<style>{MODULAR_CSS}</style>

<section class="pr-hero mp-hero">
  <div class="wrap">
    <p class="mp-brow"><img src="/logo-mark.png" width="390" height="174" alt="" decoding="async"><span class="mp-brow-l">Modular</span>&nbsp;<span class="mp-brow-b">VoiceCaptures</span></p>
    <h1>One assistant, {_amount(b["price"], b["price_cad"])}.<br>
    <span class="pay">Add what you need.</span></h1>
    <p class="lede">{b["name"]}: {b["minutes"]} minutes a month.
    {b["trial_line"].capitalize()}. Start with the assistant, turn on a module
    the day you need it, turn it off the day you do not.</p>

    <div class="mp-base">
      <div class="mp-cur mp-cur-top" role="group" aria-label="Currency" hidden>
        <button type="button" class="mp-cur-b" data-cur="USD"
                aria-pressed="true">USD</button>
        <button type="button" class="mp-cur-b" data-cur="CAD"
                aria-pressed="false">CAD</button>
      </div>
      <p class="mp-base-price" data-role="base" data-sym="1"
         data-usd="{b["price"]}"
         data-cad="{b["price_cad"]}">{_money(b["price"], sym=True)}<small>/mo</small></p>
      <p class="mp-base-name">{b["name"]}, {b["minutes"]} minutes a month</p>
      <ul class="mp-does">{does}</ul>
      <span class="mp-in">Always included</span>
    </div>
  </div>
</section>

<section class="mp-calc">
  <div class="wrap">
    <div class="mp-calc-grid">
      <div class="mp-cols">
        <h2 class="mp-h">Start here, <span class="pay">add as you go.</span></h2>
        <p class="lede">Each one is a monthly price on top of the
        {_amount(b["price"], b["price_cad"])}. Tap to add it, tap again to
        take it off. You can turn them on and off from your dashboard later,
        too.</p>
        {_module_groups()}

        {_custom_card()}

        <section class="mp-group mp-packs-group">
          <h3>More minutes</h3>
          <p class="mp-packs-lede">{b["minutes"]} minutes a month come with
          the line, and some modules add their own. When you need more,
          minutes come in packs. {_NO_CARRY_OVER}</p>
          <ul class="mp-packs">{packs}</ul>
        </section>
      </div>

      <aside class="mp-sum" id="mp-sum" aria-label="Your line">
        <div class="mp-sum-in">
          <div class="mp-head">
            <button type="button" class="mp-peek" id="mp-peek" hidden
                    aria-expanded="false" aria-controls="mp-lines"
                    aria-label="Show what is in your line">
              <span id="mp-peek-t">Your line</span></button>
            <div class="mp-cur" id="mp-cur" role="group" aria-label="Currency"
                 hidden>
              <button type="button" class="mp-cur-b" data-cur="USD"
                      aria-pressed="true">USD</button>
              <button type="button" class="mp-cur-b" data-cur="CAD"
                      aria-pressed="false">CAD</button>
            </div>
          </div>
          <ul class="mp-lines" id="mp-lines">
            <li class="mp-l-base"><span>{b["name"]}</span>
              <b data-role="base" data-usd="{b["price"]}"
                 data-cad="{b["price_cad"]}">{_money(b["price"])}</b></li>
          </ul>
          <p class="mp-total"><span>Total</span>
            <b id="mp-total">{_money(b["price"])}</b><small>/mo</small></p>
          <p class="mp-mins" id="mp-mins">{b["minutes"]} minutes a month</p>
          <p class="mp-appr" id="mp-appr" hidden></p>
          <p class="mp-once" id="mp-once" hidden></p>
          <p class="mp-packnote" id="mp-packnote" hidden>{_NO_CARRY_OVER}</p>
          <a class="btn btn-primary btn-shine mp-go" id="mp-go"
             href="{b["href"]}"><span class="mp-go-long">{b["cta"]}</span><span
             class="mp-go-short" aria-hidden="true">Start free trial</span></a>
          <p class="mp-trial">{b["trial_line"].capitalize()}.</p>
        </div>
      </aside>
    </div>
    <div class="mp-spacer" aria-hidden="true"></div>
  </div>
</section>

<section class="mp-sec">
  <div class="wrap">
    <ul class="mp-notes">{notes}</ul>
  </div>
</section>
{_waitlist_block()}

{_winback_section()}
"""


MODULAR_SCRIPT = """
<script>
// The price calculator. Every figure it shows is already in the page, on a
// data-usd / data-cad attribute written out of the published catalog at build
// time. Nothing is converted here: a rate in this script would be a second
// price, and it would drift away from what Stripe actually charges the moment
// the rate moved.
(function(){
  var sum = document.getElementById("mp-sum");
  if (!sum) return;                       // not the modular page
  var cards = [].slice.call(document.querySelectorAll(".mp-card"));
  var lines = document.getElementById("mp-lines");
  var totalEl = document.getElementById("mp-total");
  var apprEl = document.getElementById("mp-appr");
  var APPROVAL_LINE = "@@APPROVAL_LINE@@";
  var minsEl = document.getElementById("mp-mins");
  var go = document.getElementById("mp-go");
  /* Two of them now: one beside the headline price, one in the summary
     panel. They are the same control, so they move together. */
  var curBoxes = [].slice.call(document.querySelectorAll(".mp-cur"));
  var steps = [].slice.call(document.querySelectorAll(".mp-step"));
  var packNote = document.getElementById("mp-packnote");
  var onceEl = document.getElementById("mp-once");
  var MAX_PACKS = 9;

  /* Which currency to open in. Canadians are the ones who would otherwise
     have to go and find the switch, so the browser is asked two cheap
     questions: what time zone is this, and what locales does this person
     read. Either one saying Canada is enough.

     This is a guess about what is useful to SHOW, and nothing more. It does
     not decide what anyone is charged -- Stripe does that at checkout from
     the real billing country -- so being wrong costs a visitor one tap on a
     switch that is still right there. That is also why there is no IP
     lookup: a third-party request on every page view to save that one tap
     is not a trade worth making.

     Every Canadian IANA zone, including the aliases browsers still report.
     A list rather than a clever rule, because there is no standard API that
     maps a zone to a country. */
  var CA_ZONES = /^America\\/(Toronto|Montreal|Vancouver|Edmonton|Winnipeg|Halifax|St_Johns|Regina|Swift_Current|Moncton|Glace_Bay|Goose_Bay|Blanc-Sablon|Atikokan|Thunder_Bay|Nipigon|Rainy_River|Iqaluit|Pangnirtung|Resolute|Rankin_Inlet|Cambridge_Bay|Yellowknife|Inuvik|Whitehorse|Dawson|Dawson_Creek|Fort_Nelson|Creston|Coral_Harbour)$/;

  function guessCurrency(){
    try {
      var tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || "");
      if (CA_ZONES.test(tz)) return "CAD";
    } catch (e) { /* no Intl, or a browser that refuses to say: fall through */ }
    try {
      // Any Canadian locale, not only en-CA -- fr-CA is as Canadian as it
      // gets, and so is the iu-CA a few people actually have set.
      var langs = navigator.languages || [navigator.language || ""];
      for (var i = 0; i < langs.length; i++) {
        if (/-CA\\b/i.test(langs[i] || "")) return "CAD";
      }
    } catch (e) { /* ditto */ }
    return "USD";
  }
  var peek = document.getElementById("mp-peek");
  var peekT = document.getElementById("mp-peek-t");
  var BASE_HREF = go.getAttribute("href");
  var BASE_MIN = @@BASE_MIN@@;
  var cur = "USD";

  // Both switches only work with script running, so they ship hidden and are
  // revealed here rather than sitting there inert.
  curBoxes.forEach(function(box){ box.hidden = false; });
  peek.hidden = false;
  // The folded line list on mobile. Hidden to start, and hidden only while
  // the narrow layout is on -- the desktop rail always shows it.
  var narrow = window.matchMedia("(max-width:979px)");
  function fold(){
    var open = peek.getAttribute("aria-expanded") === "true";
    if (narrow.matches){ lines.hidden = !open; sum.setAttribute("data-open", open ? "true" : "false"); }
    else { lines.hidden = false; sum.setAttribute("data-open", "true"); }
  }
  if (narrow.addEventListener) narrow.addEventListener("change", fold);
  else if (narrow.addListener) narrow.addListener(fold);

  /* How much of the bottom of the screen this bar is holding, published for
     anything else that parks itself down there -- today the "Hear it"
     bubble, which is fixed at z-index 60 and so was sitting ON TOP of the
     opened panel, covering the total. The bubble reads this and lifts
     itself clear. Zero on desktop, where the bar is a sticky rail in the
     column and nothing is docked over it. */
  var root = document.documentElement;
  function dock(){
    var h = narrow.matches ? Math.round(sum.getBoundingClientRect().height) : 0;
    root.style.setProperty("--vc-dock", h + "px");
  }
  dock();
  /* Every way the bar can change height: opened or closed, a module toggled,
     the currency switched, the phone turned. One observer catches them all,
     including the ones added later. */
  if (window.ResizeObserver) new ResizeObserver(dock).observe(sum);
  else {
    window.addEventListener("resize", dock);
    peek.addEventListener("click", function(){ setTimeout(dock, 0); });
  }
  if (narrow.addEventListener) narrow.addEventListener("change", dock);

  peek.addEventListener("click", function(){
    var open = peek.getAttribute("aria-expanded") === "true";
    peek.setAttribute("aria-expanded", open ? "false" : "true");
    fold();
  });

  function amount(el){
    return parseFloat(el.getAttribute(cur === "CAD" ? "data-cad" : "data-usd")) || 0;
  }
  function money(n, sym){
    return (cur === "CAD" ? "CA$" : sym ? "US$" : "$") + String(Math.round(n)).replace(
      /\\B(?=(\\d{3})+(?!\\d))/g, ",");
  }
  function chosen(){
    return cards.filter(function(c){ return c.getAttribute("aria-pressed") === "true"; });
  }
  function count(st){ return parseInt(st.getAttribute("data-count"), 10) || 0; }

  /* The total rolls to its new value rather than cutting to it: at a glance
     it is the difference between a number that changed and a number you
     watched change, which is the whole point of a calculator. ~260ms, and
     skipped entirely for anyone who asked their system not to animate. */
  var still = window.matchMedia("(prefers-reduced-motion: reduce)");
  var rolling = null, shown = null;
  function settle(el, to){
    if (rolling) { cancelAnimationFrame(rolling); rolling = null; }
    shown = to;
    el.textContent = money(to);
    el.removeAttribute("data-rolling");
  }
  function countTo(el, to){
    // First paint, reduced motion, or a currency switch: land on the number.
    // Rolling across a switch would animate 84 to 184, which is not a price
    // changing, it is the same price in another currency.
    if (shown === null || still.matches){ settle(el, to); return; }
    if (to === shown){ el.textContent = money(to); return; }
    if (rolling) cancelAnimationFrame(rolling);
    el.classList.remove("is-bump");
    void el.offsetWidth;                      // restart the beat
    el.classList.add("is-bump");
    // data-rolling is the honest signal that the number is still moving --
    // for anything reading the page, the tests included.
    el.setAttribute("data-rolling", "1");
    var from = shown, t0 = performance.now(), MS = 260;
    shown = to;
    (function step(now){
      var k = Math.min(1, (now - t0) / MS);
      k = 1 - Math.pow(1 - k, 3);             // ease out
      el.textContent = money(from + (to - from) * k);
      if (k < 1) rolling = requestAnimationFrame(step);
      else settle(el, to);
    })(t0);
  }

  function render(){
    var on = chosen();

    // Prices printed on the cards and the packs follow the switch too, so the
    // page never shows two currencies at once.
    cards.forEach(function(c){
      c.querySelector('[data-role="price"]').innerHTML =
        "+" + money(amount(c)) + '<span class="mp-per">/mo</span>';
    });
    [].forEach.call(document.querySelectorAll('[data-role="base"]'), function(el){
      var small = el.querySelector("small");
      el.textContent = money(amount(el), el.hasAttribute("data-sym"));
      if (small) el.appendChild(small);
    });
    [].forEach.call(document.querySelectorAll('[data-role="pack"]'), function(el){
      el.textContent = money(amount(el));
    });
    // A price inside a sentence ("charged CA$55 a month"), not on a card.
    [].forEach.call(document.querySelectorAll('[data-role="note-price"]'), function(el){
      el.textContent = money(amount(el));
    });
    [].forEach.call(document.querySelectorAll('[data-role="pack-unit"]'), function(el){
      el.textContent = el.getAttribute(cur === "CAD" ? "data-cad" : "data-usd") +
        " a minute";
    });

    // Rebuild the itemised list under the base line, which is markup, not data.
    [].slice.call(lines.querySelectorAll(".mp-l-mod")).forEach(function(li){
      li.parentNode.removeChild(li);
    });
    var total = amount(lines.querySelector('[data-role="base"]'));
    var mins = BASE_MIN;
    var waiting = [];        // added, but not charged until somebody approves
    on.forEach(function(c){
      /* A module charged on approval is not part of this month's bill, and
         its minutes are not on the line yet either. The total on this page
         has to be what Stripe takes today -- anything else is a number the
         customer will not recognise on their card. It still goes to
         checkout, so the request is on the record. */
      if (c.hasAttribute("data-approval")) {
        waiting.push(c);
        return;
      }
      total += amount(c);
      mins += parseInt(c.getAttribute("data-min"), 10) || 0;
      var li = document.createElement("li");
      li.className = "mp-l-mod";
      var name = document.createElement("span");
      name.textContent = c.querySelector(".mp-name").textContent;
      var b = document.createElement("b");
      b.textContent = money(amount(c));
      li.appendChild(name); li.appendChild(b);
      lines.appendChild(li);
    });

    // Named under the total, one line each, in the currency showing.
    apprEl.textContent = waiting.map(function(c){
      return APPROVAL_LINE
        .replace("{name}", c.querySelector(".mp-name").textContent)
        .replace("{price}", money(amount(c)));
    }).join(" ");
    apprEl.hidden = !waiting.length;

    /* Minute packs are a one-time purchase, not part of the monthly bill, so
       they are a separate line under the total rather than in it. The note
       that they do not carry over appears once a pack is chosen. */
    var packed = 0, once = 0, onceMins = 0, onceParts = [];
    steps.forEach(function(st){
      var n = count(st);
      st.setAttribute("data-count", String(n));
      var nEl = st.querySelector(".mp-step-n");
      if (nEl.textContent !== String(n) && !still.matches){
        nEl.classList.add("is-bump");
        setTimeout(function(){ nEl.classList.remove("is-bump"); }, 130);
      }
      nEl.textContent = String(n);
      st.querySelector('[data-step="-1"]').disabled = n === 0;
      st.querySelector('[data-step="1"]').disabled = n >= MAX_PACKS;
      if (!n) return;
      packed += n;
      once += amount(st) * n;
      onceMins += (parseInt(st.getAttribute("data-min"), 10) || 0) * n;
      onceParts.push(st.getAttribute("data-min") + "-minute pack" +
        (n > 1 ? " \u00d7 " + n : ""));
    });
    onceEl.textContent = packed
      ? "One time: " + onceParts.join(", ") + ", " + money(once) +
        " (+" + onceMins + " minutes)"
      : "";
    onceEl.hidden = packed === 0;
    packNote.hidden = packed === 0;

    countTo(totalEl, total);
    minsEl.textContent = mins + " minutes a month";
    var added = on.length + packed;
    var label = added
      ? added + (added === 1 ? " item added" : " items added")
      : "Your line";
    peekT.textContent = label;
    // The visible label is hidden on the collapsed bar to save room, so the
    // button carries the same words for anyone who cannot see it.
    peek.setAttribute("aria-label", label + ", show the details");

    // The selection travels into self-serve as module keys, in the order the
    // cards appear on the page, so the same basket always produces the same
    // URL whatever order they were tapped in.
    var keys = cards.filter(function(c){
      return c.getAttribute("aria-pressed") === "true";
    }).map(function(c){ return c.getAttribute("data-key"); });
    /* Packs travel as minutes=<pack>x<count>, in the order they are listed,
       so self-serve gets the basket rather than just the subscription. */
    var packKeys = steps.filter(function(st){ return count(st) > 0; })
      .map(function(st){ return st.getAttribute("data-min") + "x" + count(st); });
    /* Self-serve reads the knowledge base as kb=1, not as a module key: it is
       a request, approved later, so it never goes in modules. The currency is
       the one showing, in lower case (cad / usd), as self-serve expects. */
    var kb = keys.indexOf("knowledge_base") !== -1;
    keys = keys.filter(function(k){ return k !== "knowledge_base"; });
    var href = BASE_HREF;
    href += "&currency=" + cur.toLowerCase();
    if (keys.length) href += "&modules=" + keys.join(",");
    if (kb) href += "&kb=1";
    if (packKeys.length) href += "&minutes=" + packKeys.join(",");
    go.setAttribute("href", href);
    /* BASE_HREF is the href as the page shipped, so rewriting it here drops
       whatever attr.js put on the link. Every visitor from an ad who touches
       a single card would otherwise arrive at self-serve with no campaign on
       them, which is most of them: tapping cards is what this page is for.
       Decorating again is cheap and attr.js never overwrites a parameter
       that is already there. */
    if (window.vcAttr && typeof window.vcAttr.decorate === "function")
      window.vcAttr.decorate(go.parentNode || document);
  }

  cards.forEach(function(c){
    c.addEventListener("click", function(){
      // Priced and visible, but not sellable yet. The card is still focusable
      // so it can be read; it just never goes on, so it reaches neither the
      // total nor the link.
      if (c.getAttribute("aria-disabled") === "true") return;
      var now = c.getAttribute("aria-pressed") !== "true";
      c.setAttribute("aria-pressed", now ? "true" : "false");
      // Two lengths of one feature: choosing one clears the other, so the
      // total never charges for both. Which keys pair up is data, not a rule
      // written here (one_of in the published catalog).
      var group = c.getAttribute("data-exclusive");
      if (now && group){
        cards.forEach(function(o){
          if (o !== c && o.getAttribute("data-exclusive") === group){
            o.setAttribute("aria-pressed", "false");
          }
        });
      }
      render();
    });
  });

  steps.forEach(function(st){
    [].forEach.call(st.querySelectorAll(".mp-step-b"), function(btn){
      btn.addEventListener("click", function(){
        var next = count(st) + parseInt(btn.getAttribute("data-step"), 10);
        if (next < 0 || next > MAX_PACKS) return;
        st.setAttribute("data-count", String(next));
        render();
      });
    });
  });

  curBoxes.forEach(function(box){
  [].forEach.call(box.querySelectorAll(".mp-cur-b"), function(btn){
    btn.addEventListener("click", function(){
      var picked = btn.getAttribute("data-cur");
      setCurrency(picked);
      remember(picked);          // an explicit choice, so keep it
      render();
    });
  });
  });

  /* A choice, once made, should survive the visit. Only an explicit tap is
     stored -- never the guess -- so someone who has never touched the switch
     keeps getting the browser's answer, which is the right one if they move
     or travel.

     Every call is wrapped: localStorage throws outright in Safari's private
     mode and when a browser is set to block site data, and a pricing page
     that cannot price itself because of a storage preference would be a
     silly way to lose a sale. */
  var STORE_KEY = "vc-currency";
  function remembered(){
    try {
      var v = window.localStorage.getItem(STORE_KEY);
      return (v === "USD" || v === "CAD") ? v : null;
    } catch (e) { return null; }
  }
  function remember(v){
    try { window.localStorage.setItem(STORE_KEY, v); } catch (e) {}
  }

  function setCurrency(next){
    cur = next;
    curBoxes.forEach(function(box){
      [].forEach.call(box.querySelectorAll(".mp-cur-b"), function(o){
        o.setAttribute("aria-pressed",
          o.getAttribute("data-cur") === next ? "true" : "false");
      });
    });
    shown = null;              // snap, never roll across currencies
  }

  fold();
  // The page ships rendered in USD, so a visitor without JavaScript sees the
  // base currency and the note under it. With script: whatever they chose
  // last time, or failing that the browser's own answer, so Canadians never
  // go looking for the switch.
  setCurrency(remembered() || guessCurrency());
  render();
})();
</script>
"""
MODULAR_SCRIPT = MODULAR_SCRIPT.replace("@@BASE_MIN@@",
                                        str(MODULES["base"]["minutes"]))
MODULAR_SCRIPT = MODULAR_SCRIPT.replace(
    "@@APPROVAL_LINE@@",
    json.dumps(modules_data.PRESENTATION["approval_line"])[1:-1])


# ------------------------------------------------------------- waitlist ----
# The international waitlist. Off until the endpoint exists: with the flag off
# the block is the sentence and nothing else, so we never show a form that
# posts into the void.
WAITLIST = {
    "enabled": True,           # the self-serve /waitlist route is live (Nov 17)
    "endpoint": f"{DEMO}/waitlist",
    "hosted": f"{DEMO}/waitlist",
    "consent_version": "waitlist-2026-11-17",
    # Exact, and unticked by default. Changing a character means a new version
    # string: the record of what someone agreed to has to match what they saw.
    "consent_text": ("Email me when VoiceCaptures launches in my country. "
                     "I can unsubscribe at any time."),
    # CASL: the sender has to be identifiable at the point of consent, which
    # means a mailing address valid for at least 60 days, not just an email.
    "sender": ("VoiceCaptures, PMB 111, 2160 Highway 7, Unit 6, "
               "Concord ON L4K 1W6, hello@voicecaptures.com"),
    "heading": "Not in {where}?",
    # These two say "Canada" while the plan grid is live and "Canada and the
    # United States" once MODULAR_PRICING is on, because the modular page sells
    # to both. Leaving them fixed would put "not available in your country" on
    # the same page as a USD price list.
    "copy_on": ("VoiceCaptures is live in {where}. We&rsquo;re rolling out to more "
                "countries soon. Join the waitlist and we&rsquo;ll email you the "
                "moment it opens in yours."),
    "copy_off": ("VoiceCaptures is live in {where}. We&rsquo;re rolling out to "
                 "more countries soon."),
}
# Both countries, flag or no flag. We sell in Canada and the United States
# from 18 December 2026; the pricing page's shape is a separate question from
# where the product is available, and tying the two together is what put
# "not available in your country" in front of American visitors.
_WHERE = "Canada and the United States"
# The heading is a short question, so it takes the short form.
_WHERE_SHORT = "Canada or the US"
WAITLIST["heading"] = WAITLIST["heading"].format(where=_WHERE_SHORT)
for _k in ("copy_on", "copy_off"):
    WAITLIST[_k] = WAITLIST[_k].format(where=_WHERE)

WAITLIST_CONSENT_VERSION = WAITLIST["consent_version"]


#: Countries the waitlist does NOT offer, because we are already live there.
#: Canada was never in countries.json; the United States was, and left it the
#: day we launched there -- a waitlist for a country somebody can buy in today
#: is a way of telling a paying customer to come back later.
LIVE_IN = ("US",)


def _countries():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)),
                           "pricing", "countries.json"), encoding="utf-8") as fh:
        return [c for c in json.load(fh)["countries"]
                if c["code"] not in LIVE_IN]


def _waitlist_block():
    """The "Not in Canada?" block.

    With WAITLIST["enabled"] off this is one sentence and no form: the
    endpoint does not exist yet, and a form that silently fails is worse than
    no form. With it on, the form posts JSON to the self-serve route and
    degrades to a link to the hosted page when JavaScript is off.
    """
    w = WAITLIST
    if not w["enabled"]:
        return (f'\n<section id="waitlist" class="wl-off">\n  <div class="wrap">\n'
                f'    <h2>{w["heading"]}</h2>\n'
                f'    <p class="wl-copy">{w["copy_off"]}</p>\n'
                f'  </div>\n</section>\n')

    opts = "".join(f'<option value="{c["code"]}">{c["name"]}</option>'
                   for c in _countries())
    return f"""
<section id="waitlist">
  <div class="wrap">
    <h2>{w["heading"]}</h2>
    <p class="wl-copy">{w["copy_on"]}</p>

    <noscript>
      <p><a class="btn btn-primary" href="{w["hosted"]}">Join the waitlist</a></p>
    </noscript>

    <form class="wl-form" id="wl-form" method="post" action="{w["hosted"]}"
      data-endpoint="{w["endpoint"]}"
      data-consent-version="{w["consent_version"]}" hidden>
      <div class="wl-row">
        <label for="wl-email">Email <span aria-hidden="true">*</span></label>
        <input type="email" id="wl-email" name="email" required
          autocomplete="email" inputmode="email">
      </div>
      <div class="wl-row">
        <label for="wl-country">Country <span aria-hidden="true">*</span></label>
        <select id="wl-country" name="country" required>
          <option value="">Choose your country</option>{opts}
        </select>
      </div>
      <div class="wl-row">
        <label for="wl-type">Business type <span class="wl-opt">optional</span></label>
        <input type="text" id="wl-type" name="business_type" maxlength="80"
          autocomplete="organization-title">
      </div>
      <div class="wl-row">
        <label for="wl-site">Website <span class="wl-opt">optional</span></label>
        <input type="url" id="wl-site" name="website" maxlength="200"
          autocomplete="url" placeholder="https://">
      </div>

      <!-- Honeypot. Hidden from people, tempting to a bot that fills every
           field it finds. A filled one is dropped without ever being sent. -->
      <div class="wl-hp" aria-hidden="true">
        <label for="wl-company">Company</label>
        <input type="text" id="wl-company" name="company" tabindex="-1"
          autocomplete="off">
      </div>

      <label class="wl-consent">
        <input type="checkbox" id="wl-consent" name="consent" required>
        <span>{w["consent_text"]}</span>
      </label>
      <p class="wl-sender">{w["sender"]}</p>

      <button type="submit" class="btn btn-primary" id="wl-send">Join the waitlist</button>
      <p class="wl-state" id="wl-state" role="status" aria-live="polite"></p>
    </form>
  </div>
</section>
"""


WAITLIST_SCRIPT = """
<script>
// The waitlist form. No third-party anything: one fetch to our own endpoint.
(function(){
  var f = document.getElementById("wl-form");
  if (!f) return;
  // The form ships hidden and is shown here, so a visitor without JavaScript
  // sees the <noscript> link instead of a form that cannot submit. The form
  // still carries a real action, so it degrades rather than breaking.
  f.hidden = false;
  // With script running, this form does its own checking, so the messages are
  // ours and read the same in every browser. The `required` attributes stay on
  // the fields for the no-JS path, where the browser is the only validator.
  f.noValidate = true;
  var state = document.getElementById("wl-state");
  var send = document.getElementById("wl-send");
  var ENDPOINT = f.getAttribute("data-endpoint");

  function say(kind, msg){
    state.className = "wl-state wl-" + kind;
    state.textContent = msg;
  }

  f.addEventListener("submit", function(e){
    e.preventDefault();
    // A filled honeypot is a bot. Behave exactly as if it worked, and send
    // nothing: telling it that it was caught only teaches it.
    if (f.company.value){ say("ok", "Thanks \\u2014 you're on the list."); return; }

    var email = f.email.value.trim();
    var country = f.country.value;
    if (!email || email.indexOf("@") < 1 || email.indexOf(".") < 0){
      say("err", "Please enter an email address we can reach you at."); return;
    }
    if (!country){ say("err", "Please choose your country."); return; }
    if (!f.consent.checked){
      say("err", "Please tick the box so we know we may email you."); return;
    }

    var body = { email: email, country: country, consent: true,
                 source: "website", consent_version:
                   f.getAttribute("data-consent-version") };
    if (f.business_type.value.trim()) body.business_type = f.business_type.value.trim();
    // A bare domain is what people actually type. Normalise it rather than
    // refuse it, and if it still does not look like a host, leave it out: the
    // website is optional and must never be the reason a signup fails.
    var site = normalizeSite(f.website.value);
    if (site) body.website = site;
    /* Campaign attribution, from attr.js: the first-touch parameters for this
       visit, already bounded in length and character set, under the same keys
       the links carry. Absent when nothing brought them in, and absent when
       JavaScript storage is unavailable -- never an empty object, which the
       server would have to tell apart from a real one. No field here
       identifies the visitor; the email on this form is theirs alone and does
       not travel with it. */
    var attr = window.vcAttr && window.vcAttr.get();
    if (attr) body.utm = attr;

    send.disabled = true;
    say("busy", "Sending\\u2026");
    post(body, true);
  });

  function normalizeSite(raw){
    var v = (raw || "").trim();
    if (!v) return "";
    if (/^https?:\\/\\//i.test(v)) return v;
    // host, optionally with a path: example.com, sub.example.co.uk/pricing
    if (/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(\\/\\S*)?$/i.test(v)){
      return "https://" + v;
    }
    return "";            // not a host: drop it rather than fail the signup
  }

  // What the server said went wrong, when it says. Falls back to null so the
  // caller can decide, rather than guessing at the email and country.
  function fieldFault(data){
    if (!data) return null;
    var f = (data.field || data.param || "") + "";
    var m = ((data.error || data.message || "") + "").toLowerCase();
    if (f === "email" || /\\bemail\\b/.test(m)) return "email";
    if (f === "country" || /\\bcountry\\b/.test(m)) return "country";
    if (f === "website" || /\\b(website|url)\\b/.test(m)) return "website";
    if (f === "consent" || /\\bconsent\\b/.test(m)) return "consent";
    return null;
  }

  function post(payload, mayRetry){
    fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(function(r){
      if (r.status === 429){
        say("err", "That is a lot of tries. Give it a minute and try again.");
        return null;
      }
      if (r.status === 400){
        return r.json().catch(function(){ return {}; }).then(function(d){
          var fault = fieldFault(d);
          if (fault === "email"){
            say("err", "That email address was not accepted. Check it and try again.");
            return null;
          }
          if (fault === "country"){
            say("err", "That country was not accepted. Choose it from the list and try again.");
            return null;
          }
          // The website is optional, so a server that dislikes it must not cost
          // us the signup: drop it and send the rest, once.
          if (mayRetry && payload.website){
            var again = {};
            for (var k in payload) if (k !== "website") again[k] = payload[k];
            post(again, false);
            return null;
          }
          say("err", "We could not save that just now. Please try again, or email hello@voicecaptures.com.");
          return null;
        });
      }
      if (r.status >= 500){
        say("err", "Something went wrong at our end. Try again in a minute, or email hello@voicecaptures.com.");
        return null;
      }
      if (!r.ok) throw new Error("http " + r.status);
      return r.json();
    }).then(function(d){
      if (!d) return;
      if (d.ok){
        f.reset();
        say("ok", "Thanks \\u2014 you're on the list. We'll email you when VoiceCaptures opens in your country.");
      } else {
        say("err", "We could not save that. Please try again.");
      }
    }).catch(function(){
      say("err", "We could not reach the server. Check your connection and try again, or email hello@voicecaptures.com.");
    }).then(function(){ send.disabled = false; });
  }
})();
</script>
"""


def _winback_section():
    """Win-back, rendered from pricing/winback.json and nothing else.

    It prices a different product (reaching a business's own past customers)
    and it is NOT governed by pricing/catalog.json: no plan, package, trial,
    minute count, annual toggle or HST line applies to it. The copy, the
    prices and the compliance sentences are a verbatim snapshot of the
    section as it shipped, and tests/winback-snapshot.test.js fails if the
    rendered page drifts from that file by a character.
    """
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)),
                           "pricing", "winback.json"), encoding="utf-8") as fh:
        wb = json.load(fh)
    cols = ""
    for c in wb["columns"]:
        suffix = f'<em> {c["price_suffix"]}</em>' if c["price_suffix"] else ""
        cols += (f'<div class="pr-col"><h3>{c["name"]}</h3>'
                 f'<p class="{c["price_class"]}">{c["price"]}{suffix}</p>'
                 f'<p>{c["body"]}</p></div>')
    return (f'\n<section id="{wb["section_id"]}" class="alt">\n  <div class="wrap">\n'
            f'    <h2>{wb["heading"]}</h2>\n'
            f'    <p class="pr-sub">{wb["sub"]}</p>\n'
            f'    <div class="pr-cols">{cols}</div>\n'
            f'    <p class="fine pr-vnote">{wb["note"]}</p>\n'
            f'  </div>\n</section>\n')


def _pricing_body():
    pricing_data.check()
    _check_sparkles()
    cat = pricing_data.CATALOG
    r = cat["rules"]
    a = cat["alerts"]
    cards = "".join(_plan_card(pricing_data.PLANS[k]) for k in pricing_data.ORDER)
    personal = pricing_data.PLANS["personal"]
    lite = pricing_data.PLANS["business_lite"]

    strip = [
        ("<b>Extra minutes</b> come in packages", "clock"),
        (r["no_contracts"], "ban"),
        (cat["tax_note"], "pin"),
        (r["existing_number"], "head"),
        (r["clinics"], "shield"),
    ]
    strip_html = "".join(f'<li>{text}</li>' for text, _ in strip)

    return f"""
<section class="pr-hero">
  <div class="wrap">
    <h1>AI Receptionist for Any Business</h1>
    <p class="lede">Answer calls, capture leads, book appointments, and never
    miss an opportunity.</p>

    <div class="pr-switch" role="radiogroup" aria-label="Billing period">
      <button type="button" class="pr-sw is-on" role="radio" aria-checked="true"
        data-billing="month"><b>Monthly</b><span>pay as you go</span></button>
      <button type="button" class="pr-sw" role="radio" aria-checked="false"
        data-billing="year"><b>Annual</b><span>{cat["annual"]["label"]}</span></button>
    </div>

    <p class="pr-banner"><b>Every plan includes the dashboard:</b> call
    recordings, transcripts, caller details, call log and usage.</p>
  </div>
</section>

<section class="pr-plans">
  <div class="wrap">
    <div class="pr-grid pr-grid-4">{cards}</div>
    <ul class="pr-strip">{strip_html}</ul>
  </div>
</section>
{_waitlist_block()}

{_winback_section()}
<section id="p-minutes">
  <div class="wrap">
    <h2>Minutes, add-ons and setup</h2>
    <div class="pr-three">

      <div class="mcard">
        <div class="mcard-head">{_mi("minutes")}<h3>If you need more minutes</h3></div>
        <p class="mcard-lede">{r["packages_from_dashboard"]}</p>
        <table class="pr-table pr-table-pkg">
          <thead><tr><th>Plan</th><th>Package</th><th>Per min</th></tr></thead>
          <tbody>{_packages_table()}</tbody>
        </table>
        <p class="mcard-callout"><b>{r["business_never_stops"].split(".")[0]}.</b>
        {r["business_never_stops"].split(". ", 1)[1]}</p>
        <ul class="mcard-notes">
          <li>We text <b>and email</b> you at {a["warn_pct"]}% of your minutes, and
          again at {a["stop_pct"]}%.</li>
          <li><b>{personal["name"]}:</b>
          {r["personal_out_of_minutes"].split(": ", 1)[1]}</li>
          <li>{r["no_carry_over"]}</li>
          <li>{r["not_billable"]}</li>
          <li>Buying packages most months? A bigger plan is cheaper &mdash; we
          will tell you when that is true for you.</li>
        </ul>
      </div>

      <div class="mcard">
        <div class="mcard-head">{_mi("addons")}<h3>Add-ons</h3></div>
        <ul class="pr-addons">{_addons_list()}</ul>
        <p class="mcard-foot">{personal["name"]} keeps {personal["retention_days"]}
        days of history, recordings and transcripts &mdash; longer history comes
        with Business. For clinics we recommend staying at
        {personal["retention_days"]} days.</p>
      </div>

      <div class="mcard">
        <div class="mcard-head">{_mi("setup")}<h3>Setup, trial and annual</h3></div>
        <ul class="mcard-facts">
          <li>{_mi("tick")}<span><b>Setup is included.</b>
          {r["setup"].split(". ", 1)[1]}</span></li>
          <li>{_mi("clock")}<span><b>Free trial, card on file:</b>
          {personal["name"]} {personal["trial"]["days"]} days /
          {personal["trial"]["minutes_cap"]} min &middot; Business
          {lite["trial"]["days"]} days / {lite["trial"]["minutes_cap"]} min.</span></li>
          <li>{_mi("calendar")}<span>{cat["annual"]["terms"]}</span></li>
        </ul>
        <table class="pr-table pr-table-mini">
          <thead><tr><th>Plan</th><th>Annual</th><th>Per month</th></tr></thead>
          <tbody>{_annual_table()}</tbody>
        </table>
        <p class="mcard-foot">{r["minute_definition"].replace("A minute", "<b>A minute</b>", 1)}</p>
      </div>

    </div>
  </div>
</section>

<section id="p-moveup">
  <div class="wrap">
    <p class="eyebrow"><svg class="spark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5 9.8 12.2 3.5 10l6.3-1.7z"/></svg>Growing with VoiceCaptures</p>
    <h2>When is it time to move up?</h2>
    <p class="sub">Start with the plan that fits today. If any of these start
    sounding like you, the next plan will pay for itself &mdash; and your
    dashboard will tell you when it does.</p>

    <div class="pth-wrap">
      <p class="pth-intro"><b>Your path</b><span>Every plan keeps everything
      from the one before. Move up or down any month &mdash; no contracts.</span></p>
      <div class="pth">{_path_diagram()}</div>
      <div class="trg-grid">{_triggers()}</div>
      <p class="pth-end"><b>You don&rsquo;t have to work it out.</b> When a bigger
      plan would cost you less than buying minute packages, we will show you the
      comparison in your dashboard and by email.</p>
    </div>
  </div>
</section>

<section class="alt">
  <div class="wrap pr-end">
    <h2>Start with the free trial</h2>
    <p class="lede">Or build a demo assistant for your business first and hear it
    answer, in about 30 seconds, without talking to anyone.</p>
    <div class="pr-cta">
      <a class="btn btn-primary" data-plan="{lite["key"]}"
        href="{DEMO}/?plan={lite["key"]}&amp;billing=month&amp;src=pricing">{CTA_SELF_SERVE}</a>
      <a class="btn btn-ghost" href="{CAL30}" target="_blank" rel="noopener">{CTA_CALL}</a>
    </div>
  </div>
</section>
"""


# With MODULAR_PRICING off this is the plan grid exactly as before.
PRICING_BODY = _modular_body() if MODULAR_PRICING["enabled"] else _pricing_body()


# ----------------------------------------------------------------- faq ----
# Every question that used to be repeated across the five sector pages, in one
# place. They were near-identical on all five, which split the same search
# traffic five ways and meant a correction had to be made five times.
FAQ_GROUPS = [
    ("The basics", [
        ("Will it sound robotic?",
         "It runs on current conversational voice models. Call the live demo line on (647)&nbsp;692-1081 "
         "and judge it yourself before you commit to anything."),
        ("Will my callers know it is an AI?",
         "It answers in your business&rsquo;s name and does not pretend to be a named "
         "employee. If a caller asks outright whether they are talking to a person, "
         "it says plainly that it is an AI assistant. If you would rather it said so "
         "at the start of every call, we set the greeting that way."),
        ("What if I already have a receptionist?",
         "It takes overflow and after-hours rather than replacing anyone. Your team "
         "keeps the calls they can reach, and nothing rings out when they cannot."),
        ("What happens when it cannot answer something?",
         "It takes the caller&rsquo;s details, tells them you will call back, and sends you "
         "the summary. With live transfer added, it puts the calls you mark as "
         "urgent through to you instead."),
        ("What about my sector?",
         "Home services, restaurants and clinics are where we work today. The "
         "mechanics are the same anywhere the phone is how work arrives &mdash; someone "
         "calls, needs qualifying, and needs a slot booked. If yours is close, start "
         "the free trial and we will tell you honestly whether it fits before you pay "
         "anything."),
    ]),
    ("Setup and your number", [
        ("How long does setup take?",
         "Most businesses are live in about ten minutes. You forward your line; we "
         "configure the greeting, hours, slot length and calendar. You do not build "
         "anything."),
        ("Do I keep my number?",
         "Yes. Your calls forward to us when you do not pick up, or after hours. "
         "Nothing changes for your customers, your listings or your signage."),
        ("Can I use it for after-hours only?",
         "Yes. Forward evenings, weekends and holidays, and leave daytime calls "
         "ringing through to you. You set that with your forwarding, not your "
         "plan &mdash; 24/7, after-hours and overflow all work the same way."),
        ("Can I cancel anytime?",
         "Yes. The line is month to month with no contract: cancel and "
         "forwarding reverts to your own phone the same day. Add-ons work the "
         "same way \u2014 turn one off from your dashboard and it stops at the "
         "end of the month you are in."),
        ("What happens after the trial?",
         f"The trial is {MODULES['base']['trial_days']} days, up to "
         f"{MODULES['base']['trial_minutes_cap']} minutes, with a card on "
         f"file, and whatever you add is included in it. Your line starts "
         f"charging the day after it ends, and we email you a reminder before "
         f"then. Cancel before it ends and you pay nothing."),
    ]),
    ("Plans and minutes", [
        ("What counts as a minute?",
         "Time the assistant spends on a live call, including transfers."),
        ("What if I go over?",
         f"We let you know at "
         f"{pricing_data.CATALOG['alerts']['warn_pct']}% of your minutes, and "
         f"again at {pricing_data.CATALOG['alerts']['stop_pct']}%. More minutes "
         f"come in packs, bought from your dashboard: {_pack_phrases()}. "
         f"{_NO_CARRY_OVER} Some add-ons bring minutes of their own: calendar "
         f"booking adds "
         f"{_mod('calendar_booking')['bonus_minutes']} a month. Past your "
         f"minutes without a pack, callers hear a short message that you "
         f"cannot take the call right now. There is no per-minute overage and "
         f"no surprise charge."),
        ("I have more than one location. How does pricing work?",
         "Each line covers one location. For two or more, book a call: we will "
         "quote one price for all of them, on one account and one bill."),
        ("Is live booking included?",
         f"It is an add-on: calendar booking, {_mod_price('calendar_booking')} "
         f"a month, which also brings "
         f"{_mod('calendar_booking')['bonus_minutes']} minutes a month with "
         f"it. It books into Google Calendar today, with Outlook and Apple "
         f"coming soon, so if you keep your diary in Outlook it is worth "
         f"waiting."),
    ]),
    ("Data and privacy", [
        ("Where is my call data stored?",
         "The records we keep &mdash; recordings, transcripts and call details &mdash; are stored "
         "in Canada. The live call runs on providers in the United States: our phone "
         "provider stores no call audio, and our AI provider holds a copy of the "
         "conversation for 14 days before deleting it, which can take up to a further "
         "30 days to clear its backups. Our <a href=\"/privacy/\">Privacy Policy</a> sets "
         "out the detail."),
        ("What do you keep, and for how long?",
         f"Call history and transcripts are kept for "
         f"{pricing_data.PLANS['personal']['retention_days']} days. Longer is "
         f"an add-on: {_mod('history_90')['name'].lower()} at "
         f"{_mod_price('history_90')} a month, or "
         f"{_mod('history_365')['name'].lower()} at "
         f"{_mod_price('history_365')} a month, one or the other. Audio is "
         f"kept only with the audio recordings add-on, at "
         f"{_mod_price('audio_recordings')} a month. For clinics we recommend "
         f"staying at {pricing_data.PLANS['personal']['retention_days']} days "
         f"&mdash; on a patient-facing line, keeping less is the safer "
         f"setting, not a worse one."),
        ("How do you handle patient information?",
         "Our assistant collects only contact details and the general reason for the "
         "call. Recording is off by default for clinics, and transcripts are deleted "
         "after 14 days unless you choose longer. We will work with your clinic on any "
         "privacy agreement your practice requires."),
    ]),
    ("Win-back calls", [
        ("Is win-back cold calling?",
         "No. We only contact your own past customers &mdash; people who have already "
         "bought from you &mdash; and every message identifies your business and lets them "
         "opt out."),
        ("What does it cost?",
         "We quote it on a 30-minute call, priced to your list and how much you want "
         "handled, and put it in writing before any work starts. The first slice of "
         "your list is free, so you see your own response rate before you spend "
         "anything. <a href=\"/win-back/\">How win-back works</a>."),
    ]),
]


def faq_group(title, items):
    rows = "".join(
        f"""      <details>
        <summary>{q}</summary>
        <p>{a}</p>
      </details>
""" for q, a in items)
    return f"""  <section class="faq-g">
    <h2>{title}</h2>
    <div class="faq-list">
{rows}    </div>
  </section>
"""


FAQ_BODY = """<main class="wrap faq-page">
  <div class="faq-top">
    <p class="eyebrow"><svg class="spark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5 9.8 12.2 3.5 10l6.3-1.7z"/></svg>Common questions</p>
    <h1>Everything people ask <span class="pay">before they switch.</span></h1>
    <p class="lede">If yours is not here, email sales at
    <a href="mailto:sales@voicecaptures.com">sales@voicecaptures.com</a> or
    <a href="/#contact">send us the question</a> &mdash; we answer within a day.</p>
  </div>

""" + "".join(faq_group(t, items) for t, items in FAQ_GROUPS) + """
  <aside class="faq-end">
    <h2>Still deciding?</h2>
    <p>The fastest answer is to hear it. Build a demo on your own business, or
    call the live line and ask it something awkward.</p>
    <p class="faq-cta">
      <a class="btn btn-primary" href="/demo/?src=faq">Build your assistant</a>
      <a class="btn btn-ghost" href="tel:+16476921081">Call the demo line</a>
    </p>
  </aside>
</main>
"""


PRICING_SCRIPT = """
<script>
// The monthly/annual switch. Both figures are already in the HTML (data-month
// and data-year on each price), so this only chooses which one shows: with
// JavaScript off the page still renders correct monthly pricing, and the
// annual numbers are in the document either way.
(function(){
  var sw = document.querySelectorAll(".pr-sw");
  if (!sw.length) return;

  function apply(billing){
    document.querySelectorAll(".pr-price[data-month]").forEach(function(el){
      var n = el.querySelector(".pr-n");
      var per = el.querySelector(".pr-per");
      if (!n) return;
      n.textContent = el.getAttribute(billing === "year" ? "data-year" : "data-month");
      if (per) per.textContent = billing === "year" ? "/yr" : "/mo";
    });
    // Carry the choice into the signup link, so the plan the visitor priced is
    // the plan the app opens on.
    document.querySelectorAll("a[data-plan]").forEach(function(a){
      a.setAttribute("href", a.getAttribute("href")
        .replace(/([?&]billing=)[a-z]+/, "$1" + billing));
    });
    sw.forEach(function(b){
      var on = b.getAttribute("data-billing") === billing;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-checked", on ? "true" : "false");
    });
  }

  sw.forEach(function(b, i){
    b.addEventListener("click", function(){ apply(b.getAttribute("data-billing")); });
    // A radiogroup is expected to move between options with the arrow keys;
    // Tab alone would leave the second option unreachable for some users.
    b.addEventListener("keydown", function(e){
      var keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"];
      if (keys.indexOf(e.key) === -1) return;
      e.preventDefault();
      var next = sw[(i + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1)
                     + sw.length) % sw.length];
      next.focus();
      apply(next.getAttribute("data-billing"));
    });
  });
})();
</script>
"""

def _call_player(note: str) -> str:
    """The sample call: player, and the thread PLAYGROUND_SCRIPT fills in."""
    return f"""    <div class="pc">
      <div class="pc-top">
        <div class="pc-who"><b>Maple Ridge Plumbing</b><span>Inbound call &middot; 1:15</span></div>
        <audio id="pc-audio" controls preload="metadata" src="/sample-call.mp3"></audio>
      </div>

      <div class="pc-screen">
        <div class="pc-bar">
          <span class="pc-live"><i></i><b>On the call</b><em>Call recording</em></span>
          <span class="pc-clock" id="pc-clock">0:00</span>
        </div>
        <ol class="pc-lines" id="pc-lines">
          <li class="pc-hint">Press play to hear the call</li>
          <li class="pc-sms" id="pc-sms">
            <span class="pc-k">Text to the owner</span>
            <p><b>Name:</b> Dave Morrison<br><b>Phone:</b> +1 647 &bull;&bull;&bull;-&bull;&bull;&bull;&bull;<br>
            <b>Address:</b> 105 Maple Street<br><b>Request:</b> Water coming out from
            under the kitchen sink, steady flow, unable to stop it.</p>
          </li>
        </ol>
      </div>

      <p class="fine pc-note">{note}</p>
    </div>"""


PLAYGROUND_NOTE = (
    "A real call to the demo line. The business, caller and address are "
    "invented &mdash; the conversation is not. Lookup pauses were "
    "shortened and the callback number is masked.")

PLAYGROUND_BODY = f"""<section class="pr-hero">
  <div class="wrap">
    <div class="pg-hero">
      <p class="eyebrow"><svg class="spark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5 9.8 12.2 3.5 10l6.3-1.7z"/></svg>Playground</p>
      <h1>Call it, and watch it<br><span class="pay">book you in.</span></h1>
      <p class="lede" style="margin-left:auto;margin-right:auto">This is the same
      assistant our customers put on their own line, answering as a demo business.
      Book yourself an appointment on the phone, then watch it land on the calendar
      below.</p>

      <a class="pg-dial" href="tel:+16476921081">
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.6 10.8a15.1 15.1 0 006.6 6.6l2.2-2.2a1 1 0 011-.25 11.4 11.4 0 003.6.6 1 1 0 011 1V20a1 1 0 01-1 1A17 17 0 013 4a1 1 0 011-1h3.5a1 1 0 011 1c0 1.25.2 2.46.57 3.6a1 1 0 01-.25 1z"/></svg>
        <span class="pg-num">(647)&nbsp;692-1081</span>
      </a>
      <p class="fine">Answers 24/7. A normal call &mdash; standard rates from your
      carrier, and we do not keep your number.</p>
    </div>

    <ol class="pg-steps">
      <li><b>1</b><span>Call the number and talk to it like you would a
      receptionist. Ask for an appointment.</span></li>
      <li><b>2</b><span>It takes your details, books the slot while you are still
      on the line, and texts you the confirmation.</span></li>
      <li><b>3</b><span>Refresh this page. Your booking is on the calendar, put
      there by the assistant and nobody else.</span></li>
    </ol>
  </div>
</section>

<section id="pg-call">
  <div class="wrap">
    <h2 style="text-align:center">What that call sounds like</h2>
    <p class="pr-sub" style="text-align:center">A real call to this line, played back
    with the conversation as it happened and the text it sent at the end.</p>

{_call_player(PLAYGROUND_NOTE)}
  </div>
</section>

<section class="alt">
  <div class="wrap">
    <h2 style="text-align:center">The calendar it books into</h2>
    <p class="pr-sub" style="text-align:center">Live, and shared by everyone trying
    the demo &mdash; so use a made-up name, and keep anything private off it.</p>
    <div class="calframe">
      <iframe title="Live demo calendar" loading="lazy"
        src="https://calendar.google.com/calendar/embed?src=voicecaptures%40gmail.com&amp;ctz=America%2FToronto&amp;mode=WEEK&amp;showTitle=0&amp;showNav=1&amp;showPrint=0&amp;showTabs=0&amp;showCalendars=0&amp;bgcolor=%23FFFFFF&amp;color=%232563EB"></iframe>
    </div>
    <p class="fine pg-note">Bookings can take a few seconds to appear. If the
    calendar does not load, your browser is blocking Google Calendar &mdash; the
    call still works.</p>
  </div>
</section>

<section>
  <div class="wrap pg-hero">
    <h2>Want one answering your own number?</h2>
    <p class="lede" style="margin-left:auto;margin-right:auto">Build a demo
    assistant from your own website in about 30 seconds, or talk to us about
    putting it on your real line.</p>
    <p class="btns" style="margin-top:var(--s8)">
      <a class="btn btn-primary" href="/demo/?src=playground">Build your assistant</a>
      <a class="btn btn-ghost" href="{CAL30}" target="_blank" rel="noopener">Book a 30-minute call</a>
    </p>
  </div>
</section>
"""


PLAYGROUND_SCRIPT = """
<script>
/* The sample call, with its transcript running in step with the audio.
   Timings are the real ones from the recording. The whole transcript is
   written into the page up front, so it reads as a transcript with no JS --
   the script only dims the lines that have not been reached yet. */
(function(){
  var A = document.getElementById("pc-audio"),
      L = document.getElementById("pc-lines"),
      S = document.getElementById("pc-sms");
  if (!A || !L) return;

  var CONVO = [
    [ 5.15,"agent","Maple Ridge Plumbing, this is Andy. What\\u2019s going on?"],
    [ 8.53,"caller","Oh yeah, hi \\u2014 I\\u2019ve got water coming out from under my kitchen sink and I can\\u2019t get it to stop."],
    [15.15,"agent","That sounds urgent. Let me get the on-call tech on it right away. What\\u2019s the service address?"],
    [20.27,"caller","It\\u2019s 105 Maple Street."],
    [25.03,"agent","Let me confirm that \\u2014 105 Maple Street, is that correct?"],
    [28.65,"caller","That\\u2019s right."],
    [31.40,"agent","Great, I\\u2019ll get someone out there today. Could you tell me what\\u2019s happening under the sink?"],
    [36.53,"caller","Uh, there\\u2019s just some water coming out. It\\u2019s pretty steady. I can\\u2019t stop it. I don\\u2019t know what\\u2019s happening."],
    [42.90,"agent","Just a sec."],
    [44.93,"agent","And who should they ask for when they arrive?"],
    [48.80,"caller","It\\u2019s Dave Morrison."],
    [51.53,"agent","This\\u2019ll just take a sec."],
    [55.15,"agent","And is this the best number to text the details to? I have 647 \\u2022\\u2022\\u2022-\\u2022\\u2022\\u2022\\u2022."],
    [62.65,"caller","Yeah, that\\u2019s right."],
    [64.53,"agent","All right, Dave \\u2014 someone will call you within 30 minutes. I\\u2019ve sent you a text with the details. Call back if you haven\\u2019t heard anything. Hang in there."],
    [71.15,"caller","Perfect, thanks."],
    [73.15,"agent","Thanks for calling. Have a good one."]
  ];
  var SMS_AT = 66.9;

  var made = [];
  CONVO.forEach(function(c){
    var li = document.createElement("li");
    li.className = "pc-l pc-" + c[1];
    li.innerHTML = '<span class="pc-r">' + (c[1] === "agent" ? "Assistant" : "Caller") +
                   '</span><span class="pc-t"></span>';
    li.querySelector(".pc-t").textContent = c[2];
    L.appendChild(li);
    made.push(li);
  });
  /* The text goes where it happened in the call, not at the top of the list
     where its markup happens to sit. */
  if (S){
    for (var k = 0; k < CONVO.length; k++){
      if (CONVO[k][0] > SMS_AT){ L.insertBefore(S, made[k]); break; }
    }
  }
  var items = L.querySelectorAll(".pc-l");
  var screen = document.querySelector(".pc-screen");
  var clock = document.getElementById("pc-clock");

  function mmss(t){
    t = Math.max(0, Math.floor(t));
    return Math.floor(t / 60) + ":" + ("0" + (t % 60)).slice(-2);
  }
  var shown = -2, smsShown = null;
  function at(t){
    var cur = -1;
    for (var i = 0; i < CONVO.length; i++) if (t >= CONVO[i][0]) cur = i;
    for (var j = 0; j < items.length; j++) items[j].classList.toggle("is-past", j <= cur);
    if (S) S.classList.toggle("is-past", t >= SMS_AT);
    if (clock) clock.textContent = mmss(t);
    /* Only when the thread actually changed, and straight to the bottom. The
       first attempt re-centred on every timeupdate -- four times a second,
       each restarting a smooth scroll -- and crept under the reader. */
    var smsOn = S ? S.classList.contains("is-past") : false;
    if (cur !== shown || smsOn !== smsShown){
      shown = cur; smsShown = smsOn;
      L.scrollTop = L.scrollHeight;
    }
  }
  /* The live dot is a lie while the audio is paused. */
  var setLive = function(){ if (screen) screen.classList.toggle("is-playing", !A.paused); };
  A.addEventListener("play",  setLive);
  A.addEventListener("pause", setLive);
  A.addEventListener("ended", setLive);
  A.addEventListener("timeupdate", function(){ at(A.currentTime); });
  A.addEventListener("seeked",     function(){ at(A.currentTime); });
  A.addEventListener("ended",      function(){ at(1e9); });
  /* Only now do the bubbles hide: with no JS the whole thread is simply there. */
  L.classList.add("is-live");
  if (screen) screen.classList.add("is-live");
  setLive();
  at(0);
})();
</script>
"""


CALLER_TEXTS_BODY = f"""<main class="wrap doc">
<h1>Caller texts</h1>
<p class="updated">Last updated: {CALLER_TEXTS_UPDATED} &middot; consent version
{CONSENT_VERSION}</p>

<p>This page is about text messages sent to <strong>the people who call your
business</strong>. For the texts we send <em>you</em> &mdash; call summaries and
usage alerts &mdash; see <a href="/terms/">our Terms</a>.</p>

<h2>They are off until you turn them on</h2>
<p>Nothing is sent to your callers by default. Each kind of message is a switch in
your dashboard:</p>
<ul>
  <li><strong>Confirmation texts</strong> &mdash; after taking a message or booking
  an appointment, our assistant asks the caller once whether they would like a text
  confirming it, and sends one only if they say yes.</li>
  <li><strong>Missed-call text-back</strong> &mdash; when a caller doesn&rsquo;t
  leave a message, our assistant asks them during the call whether it may text them
  at that number, and texts them only if they say yes. Their answer is kept with the
  call record.</li>
  <li><strong>Appointment reminders</strong> &mdash; before a booked
  appointment.</li>
  <li><strong>Review requests</strong> &mdash; after a job or a visit.</li>
</ul>

<h2>Who they come from</h2>
<p>They go out under your business name, on your behalf. Every message says which
business it is from and how to stop them.</p>

<h2>Stopping them</h2>
<p>Anyone can reply <strong>STOP</strong> to any message and we stop texting that
number, for every kind of message, straight away and without asking you first.
<strong>HELP</strong> replies with how to reach us. Message and data rates may
apply, and carriers are not liable for delayed or undelivered messages.</p>

<h2>What you are responsible for</h2>
<p>Canada&rsquo;s anti-spam law governs these messages, and you are the sender.
Before switching one on, you need the right to contact those people.</p>
<p>A <strong>review request</strong> promotes your business, so it needs the
clearest basis: express consent, or a real existing business relationship such as
a purchase in the last two years. A <strong>confirmation the caller asked for on
the call</strong> is a different thing. Knowing which you are sending is your
call, not ours.</p>
<p>If you switch these on, you confirm you have that right and you agree to cover
us for claims, penalties and costs that come from messages sent to people you did
not have the right to contact. The full wording is in
<a href="/terms/">our Terms</a>.</p>

<h2>Clinics</h2>
<p>We recommend leaving review requests off on a patient-facing line, and our
assistant does not ask callers for health information. Talk to us before turning
any caller texts on for a clinic.</p>

<h2>Questions</h2>
<p>Email <a href="mailto:{EMAIL}">{EMAIL}</a>.</p>
</main>"""


# ----------------------------------------------------------------- clinics ---
#
# The vertical page for clinics and dental practices. Two things shape it.
#
# A clinic cannot use the self-serve builder, so there is no "build it now"
# anywhere on this page: every path leads to a call.
#
# And it names no provider and no processing country. Our own privacy page
# lists both in full and this page links to it; what it must never do is imply
# that everything happens in Canada when the live call does not. Saying less is
# fine. Implying more is not.

CLINICS_BODY = f"""
<div class="sx-page">

<section class="cl-hero">
  <div class="wrap">
    <p class="eyebrow"><svg class="spark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5 9.8 12.2 3.5 10l6.3-1.7z"/></svg>Clinics and dental</p>
    <h1>The calls your front desk can&rsquo;t get to.<br>
    <span class="sx-em">Answered, booked, written down.</span></h1>
    <p class="lede">An AI receptionist for Ontario clinics and dental practices.
    It answers when the desk is on another line, after hours, or at lunch, takes
    the patient&rsquo;s details and the reason for the call, books them in, and
    sends your team the summary.</p>
    <p class="lede">It is set up with you, not by you, and it runs under a signed
    data processing agreement before it takes a single call.</p>
    <div class="btns-l">
      <a class="btn btn-primary" href="{CAL}" target="_blank" rel="noopener">Book a 30-minute call</a>
      <a class="btn btn-ghost" href="mailto:{EMAIL}">Email us</a>
    </div>
    <div class="badges" style="margin-top:22px">
      <span class="badge">Built for PHIPA</span>
      <span class="badge">Records stored in Canada</span>
      <span class="badge badge-live">Zero data retention for clinic calls</span>
    </div>
    <img class="cl-art rv" src="/img/cl-reception.webp" width="1400" height="787"
         loading="lazy" decoding="async"
         alt="A clinic reception desk with two empty chairs behind it and nobody
              there to pick up the phone.">
  </div>
</section>

<section class="alt">
  <div class="wrap">
    <h2 class="rv">What it <span class="sx-em">handles.</span></h2>
    <p class="lede">Front-desk work, not clinical work.</p>
    <div class="cards rv">
      <div class="card">
        <h3>Overflow and after hours</h3>
        <p>It picks up when the desk is on another line, at lunch, or gone for
        the day, so the call does not become a voicemail nobody returns.</p>
      </div>
      <div class="card">
        <h3>New patient enquiries</h3>
        <p>Takes the name, the number and what they are calling about, answers
        what you have told it about hours, location, parking and what you treat.</p>
      </div>
      <div class="card">
        <h3>Booking and changes</h3>
        <p>Books, moves or cancels into your calendar while the patient is still
        on the line, and texts them the confirmation.</p>
      </div>
      <div class="card">
        <h3>Urgent calls, your rules</h3>
        <p>Your written rules decide what counts as urgent and who it reaches
        &mdash; a transfer to the on-call number, or a text and email to the
        people you name.</p>
      </div>
      <div class="card">
        <h3>Spam and robocalls</h3>
        <p>Screened before they reach anyone, which is a surprising share of
        what a clinic line receives in a week.</p>
      </div>
      <div class="card">
        <h3>A record of every call</h3>
        <p>Who called, when, what they wanted and what happened next, in one
        place your team can read.</p>
      </div>
    </div>
  </div>
</section>

<section>
  <div class="wrap">
    <img class="cl-inline rv" src="/img/cl-operatory.webp" width="1200" height="800"
         loading="lazy" decoding="async"
         alt="An empty dental operatory, the chair and equipment ready for the
              next patient.">
    <h2 class="rv">What it <span class="sx-em">will not do.</span></h2>
    <p class="lede">The limits are in the code and the call rules, not in a
    paragraph of instructions we hope it follows.</p>
    <ul class="cl-nots rv">
      <li><strong>No triage.</strong> It does not assess how serious anything is,
      and it does not decide who needs to be seen first.</li>
      <li><strong>No medical advice.</strong> It does not answer clinical
      questions, interpret anything, or tell a patient what to do.</li>
      <li><strong>It does not ask about health.</strong> It asks for contact
      details and the general reason for the call &mdash; never symptoms,
      diagnoses or health card numbers. Anything a patient volunteers is treated
      as personal health information and protected the same way.</li>
      <li><strong>It never dead-ends a caller.</strong> There is always a way to
      reach a person or be called back, and an emergency is told to hang up and
      call 911.</li>
      <li><strong>It says it is an assistant.</strong> Callers are told at the
      start that they are speaking to one.</li>
    </ul>
  </div>
</section>

<section class="alt">
  <div class="wrap">
    <h2 id="privacy" class="rv">Privacy and <span class="sx-em">health information.</span></h2>
    <p class="lede">For clinics we act as your agent under Ontario&rsquo;s
    Personal Health Information Protection Act, and we sign a data processing
    agreement before go-live.</p>
    <div class="cards rv">
      <div class="card">
        <h3>Stored in Canada</h3>
        <p>Call records and transcripts are stored in Canada.</p>
      </div>
      <div class="card">
        <h3>Zero data retention</h3>
        <p>Clinic calls run with zero data retention at our voice provider, and
        clinic call data is not used to train AI models.</p>
      </div>
      <div class="card">
        <h3>Deleted when you say</h3>
        <p>All call data and logs can be deleted on request, or automatically on
        a schedule you set.</p>
      </div>
      <div class="card">
        <h3>Recording off by default</h3>
        <p>A clinic line hears things that should not sit on a server. Recording
        stays off unless you turn it on.</p>
      </div>
      <div class="card">
        <h3>Encrypted, and logged</h3>
        <p>Data is encrypted in transit and at rest, and access to it is
        logged.</p>
      </div>
      <div class="card">
        <h3>Written down, not asserted</h3>
        <p>The full picture &mdash; what is kept, for how long, and every
        provider involved &mdash; is in our
        <a href="/privacy/">Privacy Policy</a> and our
        <a href="/terms/#privacy-and-health-information">Terms</a>, and we go
        through it with your privacy officer before anything goes live.</p>
      </div>
    </div>
  </div>
</section>

<section>
  <div class="wrap">
    <h2 class="rv">How it <span class="sx-em">starts.</span></h2>
    <div class="cards rv">
      <div class="card">
        <h3>1. A call</h3>
        <p>Thirty minutes. What your front desk actually deals with, what you
        want answered, and what should never be handled by anything but a
        person. We will say if it does not fit.</p>
      </div>
      <div class="card">
        <h3>2. The paperwork, then the rules</h3>
        <p>The data processing agreement is signed, and your own escalation
        rules are written down &mdash; what is urgent, who it reaches, and what
        happens when nobody picks up.</p>
      </div>
      <div class="card">
        <h3>3. A pilot on one line</h3>
        <p>Usually after hours or overflow first, on a number you control, with
        a report of every call it took.</p>
      </div>
    </div>
    <p class="btns-l" style="margin-top:26px">
      <a class="btn btn-primary" href="{CAL}" target="_blank" rel="noopener">Book a 30-minute call</a>
    </p>
  </div>
</section>

<section class="alt">
  <div class="wrap">
    <h2 class="rv">Questions <span class="sx-em">clinics ask.</span></h2>
    <div class="cl-qa">
      {{CLINIC_QA}}
    </div>
    <p class="fine" style="margin-top:20px">Something not here? Email
    <a href="mailto:{EMAIL}">{EMAIL}</a> and we answer within a day.</p>
  </div>
</section>
</div>
"""


# The page's questions, kept as data so the page and its JSON-LD are the same
# words. Answers are plain sentences on purpose: a privacy officer reading this
# is checking whether we know what we are claiming.
CLINIC_QA = [
    ("Is VoiceCaptures PHIPA compliant?",
     "PHIPA puts the obligations on the clinic, as the health information "
     "custodian. What a vendor can do is act as your agent, handle information "
     "only on your instructions and for your purposes, and put that in writing. "
     "That is what our data processing agreement does, and we go through it with "
     "your privacy officer before go-live. Any vendor claiming the Act certifies "
     "them is describing something that does not exist."),
    ("What happens to recordings and transcripts?",
     "Recording is off by default. Transcripts and call details are kept for "
     "your plan's history period and then deleted, and everything can be deleted "
     "on request or automatically on a schedule you set. Clinic calls run with "
     "zero data retention at our voice provider."),
    ("Where is our data stored?",
     "Call records and transcripts are stored in Canada. Our Privacy Policy "
     "lists every provider involved in a call and where each one operates, and "
     "we walk your privacy officer through it before anything goes live."),
    ("Can it book into our practice software?",
     "It books into Google Calendar today. For practice software, it depends on "
     "whether that system opens its booking interface to partners &mdash; some "
     "do, some do not. Where it does not, we use a calendar and a daily export "
     "rather than pretending otherwise. Ask on the call and we will tell you "
     "which case yours is."),
    ("What happens in an emergency?",
     "The assistant tells the caller to hang up and dial 911, and does not try "
     "to handle it. Anything your rules mark urgent goes straight to the person "
     "you have named, by transfer, text or email."),
    ("Can we try it before committing?",
     "Yes. A pilot on one line, usually after hours or overflow, on a number you "
     "control, with a report of every call it took."),
]

CLINICS_BODY = CLINICS_BODY.replace("{CLINIC_QA}", "\n".join(
    f'      <details class="cl-q"><summary>{q}</summary><p>{a}</p></details>'
    for q, a in CLINIC_QA))


# ----------------------------------------------------------------- sectors ---
#
# The hub the vertical pages hang off. Only clinics has a page of its own so
# far; the rest are honest cards that say what the line does for that trade and
# send the visitor to the builder, which is where they can actually act. A card
# gets a "Read more" link when, and only when, there is a page to read.

# ------------------------------------------------- the other sector pages ---
#
# Five pages from one generator. They share a shape -- hero, what it handles,
# what it will not do, how it starts, questions -- because the product is the
# same product; what differs is the vocabulary, and that is the whole point of
# having a page per trade rather than one page that says "your business".
#
# Unlike clinics, these can self-serve, so the first button on each is the
# builder rather than a call.

def _both(price, price_cad) -> str:
    """Both currencies, US first: these pages have no currency switch."""
    return f"US${price:g} / CA${price_cad:g} a month"


def included(adds) -> str:
    """What the line does on its own, and which parts of the page above are
    add-ons, with the catalog's price for each.

    The cards describe a line with everything on it. Without this a visitor
    read "books the visit" beside a US$19 price and met the difference at
    checkout."""
    base = MODULES["base"]
    rows = []
    for key, why in adds:
        m = _mod(key)
        # No US price for something a US line cannot buy.
        us = "US" in m["countries"]
        price = (_both(m["price"], m["price_cad"]) if us
                 else f"CA${m['price_cad']:g} a month")
        rows.append(f"      <li><strong>{m['name']}, {price}.</strong> "
                    f"{why}{'' if us else ' Canada only for now.'}</li>")
    return f"""
    <h3 class="sx-inc-h">What is included, and what you add</h3>
    <p class="sx-inc-p">The line is {_both(base['price'], base['price_cad'])}
    with {base['minutes']} minutes. It answers the calls you miss, screens spam
    and sends you the message. The rest you add only if you need it, and
    everything you add is in the {base['trial_days']}-day free trial.</p>
    <ul class="cl-nots sx-inc">
{chr(10).join(rows)}
    </ul>
    <p class="fine">Messages reach you by text or email in Canada, and by email
    in the US. <a href="/pricing/">See every add-on and price</a>,
    or <a href="/guides/answering-service-cost/">what an answering service costs</a>.</p>"""


def sector_page(key, eyebrow, h1_a, h1_b, lede, handles, nots, qa,
                hero_img, hero_alt, in_img, in_alt, adds, extra="", more=""):
    """extra: whole sections between
    the cards and the limits. more: a line under the cards, for a page that has
    a narrower one below it."""
    cards = "\n".join(f"""      <div class="card">
        <h3>{t}</h3>
        <p>{b}</p>
      </div>""" for t, b in handles)
    limits = "\n".join(f"      <li><strong>{t}</strong> {b}</li>" for t, b in nots)
    ques = "\n".join(
        f'      <details class="cl-q"><summary>{q}</summary><p>{a}</p></details>'
        for q, a in qa)
    hero = hero_img and f"""    <img class="cl-art rv" src="/img/{hero_img}.webp" {img_wh(hero_img)}
         loading="lazy" decoding="async" alt="{hero_alt}">
"""
    inline = in_img and f"""    <img class="cl-inline rv" src="/img/{in_img}.webp" {img_wh(in_img)}
         loading="lazy" decoding="async" alt="{in_alt}">
"""
    return f"""
<div class="sx-page">

<section class="cl-hero">
  <div class="wrap">
    <p class="eyebrow"><svg class="spark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5 9.8 12.2 3.5 10l6.3-1.7z"/></svg>{eyebrow}</p>
    <h1>{h1_a}<br><span class="sx-em">{h1_b}</span></h1>
    <p class="lede">{lede}</p>
    <div class="btns-l">
      <a class="btn btn-primary btn-shine" href="{DEMO}/?src={key}">Build your assistant</a>
      <a class="btn btn-ghost" href="{CAL}" target="_blank" rel="noopener">Book a 30-minute call</a>
    </div>
{hero}  </div>
</section>

<section class="alt">
  <div class="wrap">
    <h2 class="rv">What it <span class="sx-em">handles.</span></h2>
    <div class="cards rv">
{cards}
    </div>{more}
{included(adds)}
  </div>
</section>
{extra}
<section>
  <div class="wrap">
{inline}    <h2 class="rv">What it <span class="sx-em">will not do.</span></h2>
    <ul class="cl-nots rv">
{limits}
    </ul>
  </div>
</section>

<section class="alt">
  <div class="wrap">
    <h2 class="rv">How it <span class="sx-em">starts.</span></h2>
    <div class="cards rv">
      <div class="card">
        <h3>1. Build it</h3>
        <p>About ten minutes in the browser. It reads your website, you correct
        what it got wrong, and you hear it answer as your business before you
        pay anything.</p>
      </div>
      <div class="card">
        <h3>2. Point your calls at it</h3>
        <p>Keep your number. Forward it when you are busy, after hours, or
        always &mdash; your carrier does it with a short code we give you.</p>
      </div>
      <div class="card">
        <h3>3. Read what it did</h3>
        <p>Every call written down and sent to you, with the transcript on your
        dashboard. Add recordings if you want to keep the audio too.</p>
      </div>
    </div>
    <p class="btns-l rv" style="margin-top:26px">
      <a class="btn btn-primary btn-shine" href="{DEMO}/?src={key}">Build your assistant</a>
    </p>
  </div>
</section>

<section>
  <div class="wrap">
    <h2 class="rv">Questions <span class="sx-em">we get.</span></h2>
    <div class="cl-qa rv">
{ques}
    </div>
    <p class="fine rv" style="margin-top:20px">Something not here? Email
    <a href="mailto:{EMAIL}">{EMAIL}</a> and we answer within a day.</p>
  </div>
</section>
"""


COMMON_NOTS = [
    ("It never pretends to be a person.",
     "Asked, it says it is an AI assistant. If you would rather it said so at "
     "the start of every call, we set the greeting that way."),
    ("It does not invent answers.",
     "If it was not told something about your business, it says so and takes a "
     "message rather than guessing."),
    ("It does not keep your callers&rsquo; numbers for anything else.",
     "No marketing lists, no selling data, no training our own models on it."),
]



TRADES_BODY = sector_page(
    "trades", "Home services and trades",
    "You cannot answer with", "your hands in a sink.",
    "An AI receptionist for plumbers, HVAC, electrical, roofing and the rest. "
    "It answers while you are on a job, takes the address and the problem, "
    "tells the caller when you can get there, and books it.",
    [("The calls you miss on a job",
      "In home services about 14% of calls go unanswered, by CallRail&rsquo;s "
      "2025 count, and the next name on the list is one tap away."),
     ("The address and the problem",
      "What is wrong, where, how urgent, and whether there is water on the "
      "floor right now &mdash; written down before you call back."),
     ("Emergencies, flagged",
      "Your own words decide what counts. A burst pipe reaches you straight "
      "away; a quote request waits until you are off the ladder."),
     ("Quotes and callbacks",
      "It gives the prices you have told it, says you will confirm, and books "
      "the visit into your calendar while the caller is still on."),
     ("After hours and weekends",
      "The 7pm call that would have gone to voicemail gets answered and booked "
      "for the morning."),
     ("Spam and robocalls",
      "Screened out before your phone rings, which on a listed trade number is "
      "a real share of the day.")],
    [("It does not quote a price you have not given it.",
      "It repeats your rates and says you will confirm the rest.")] + COMMON_NOTS,
    [("Can it tell an emergency from a quote request?",
      "Yes, by your rules, not its own judgement. You write what counts as "
      "urgent for your trade and who it reaches; everything else is taken as a "
      "message and sent to you."),
     ("What if I am already on the phone?",
      "Forward on busy as well as on no-answer. Your carrier takes both, and "
      "we give you the codes."),
     ("Will it book into my scheduling software?",
      "Google Calendar today. Field-service systems depend on whether that "
      "system opens its booking interface; ask on a call and we will tell you "
      "which case yours is."),
     ("Does it know my service area?",
      "If you tell it. It will say you do not cover somewhere rather than take "
      "a job you would have to turn down.")],
    "p-trades-hero", "A plumber working on the pipework under a sink.",
    "p-trades-in", "An electrician testing a panel on a wall.",
    adds=[("calendar_booking",
           "Books the visit while the caller is on the line."),
          ("live_transfer",
           "Puts the burst pipe through to you."),
          ("knowledge_base",
           "Answers on prices, service area and what you do not take on."),
          ("caller_confirmation",
           "Confirms the visit to the caller by text.")],
    more="""
    <p style="margin-top:20px"><a href="/home-services/plumbing/">Run a plumbing
    business? Hear a sample call and see what it asks</a>.</p>""")


# ---- plumbing, the first page under a trade -------------------------------
# It has to earn its address: a call you can hear, the questions, a rule to
# copy and what a plumber would pay. What it says the line does comes from the
# self-serve live prompt: name, number and address read back; an emergency
# marked urgent when the business says it handles them; danger sent to 911;
# and never a word on how to shut anything off.

def _sample_call() -> str:
    """The playground call as plain text, read from the script that plays it
    there so the two transcripts cannot differ."""
    raw = re.findall(r'\[\s*[\d.]+,"(agent|caller)","(.*?)"\]', PLAYGROUND_SCRIPT)
    assert len(raw) > 10, "the playground transcript moved"
    who = {"agent": "Assistant", "caller": "Caller"}
    return "\n".join(
        f"          <li><strong>{who[w]}:</strong> {json.loads(chr(34) + t + chr(34))}</li>"
        for w, t in raw)


def _copy_box(text: str, button: str) -> str:
    """Text to take away. COPY_SCRIPT works the button; one box to a page."""
    return f"""<pre class="pl-rule" id="pl-rule" tabindex="0">{text}</pre>
    <button class="btn btn-ghost" type="button" id="pl-copy">{button}</button>
    <span class="fine" id="pl-said" role="status"></span>"""


URGENT_RULE = """Urgent, put through or sent to me straight away:
- Water coming in that the caller cannot stop
- A burst pipe or a flooding basement
- Sewage backing up into the home
- No water in the whole house
- No hot water, if someone there is elderly, ill or a newborn

Not urgent, take a message:
- Quotes and renovations
- A dripping tap or a running toilet
- A slow drain
- Anything the caller says can wait until tomorrow"""

_PB, _PT = MODULES["base"], _mod("live_transfer")

PLUMBING_NOTE = (
    "A real call to our demo line. The business, caller and address are "
    "invented. Lookup pauses were shortened and the number is masked. Calling "
    "back within 30 minutes is that demo business&rsquo;s promise; your line "
    "does not promise a time you have not given it. Texts are Canada only: in "
    "the US, the message reaches you by email.")

PLUMBING_EXTRA = f"""
<section id="sample-call">
  <div class="wrap">
    <h2 class="rv" style="text-align:center">Hear it handle <span class="sx-em">an urgent call.</span></h2>
    <p class="pr-sub" style="text-align:center">Press play and follow the
    conversation, down to the message the owner gets.</p>
{_call_player(PLUMBING_NOTE)}
    <noscript><ul class="cl-nots">
{_sample_call()}
    </ul></noscript>
  </div>
</section>

<section class="alt">
  <div class="wrap">
    <h2 class="rv">What it asks <span class="sx-em">every caller.</span></h2>
    <ul class="cl-nots">
      <li><strong>What is happening,</strong> in their words, so you know what to
      load in the van.</li>
      <li><strong>Where the job is,</strong> with the unit or buzzer number, read
      back to them.</li>
      <li><strong>Who to ask for</strong> when you get there.</li>
      <li><strong>The number to call,</strong> read back to them. It can use the one
      they are calling from.</li>
    </ul>
    <h3 class="sx-inc-h">An urgent-call rule you can copy</h3>
    <p class="sx-inc-p">Decide this before your first call. Change the lines to suit
    how you work, then put them on your website, which is what your assistant learns
    from, or email them to <a href="mailto:{EMAIL}">{EMAIL}</a> when you sign up.</p>
    {_copy_box(URGENT_RULE, "Copy the rule")}
  </div>
</section>
"""

FORWARD_SCRIPT = """
<script>
(function(){
  var i = document.getElementById("fw-in"), s = document.getElementById("fw-said"),
      n = document.querySelectorAll(".fw-n");
  if (!i) return;
  i.addEventListener("input", function(){
    var d = i.value.replace(/\\D/g, "");
    if (d.length === 11 && d.charAt(0) === "1") d = d.slice(1);
    var ok = d.length === 10;
    n.forEach(function(e){ e.textContent = ok ? d : "number"; });
    s.textContent = ok ? "Your codes are in the table." : (d ? "Ten digits, please." : "");
  });
})();
</script>
"""

COPY_SCRIPT = """
<script>
(function(){
  var b = document.getElementById("pl-copy"), r = document.getElementById("pl-rule"),
      s = document.getElementById("pl-said");
  if (!b || !r) return;
  function pick(){
    var g = window.getSelection(), n = document.createRange();
    n.selectNodeContents(r); g.removeAllRanges(); g.addRange(n);
    s.textContent = "Selected. Copy it from here.";
  }
  b.addEventListener("click", function(){
    if (!navigator.clipboard) return pick();
    navigator.clipboard.writeText(r.textContent).then(
      function(){ s.textContent = "Copied."; }, pick);
  });
})();
</script>
"""

PLUMBING_BODY = sector_page(
    "plumbing", "Plumbing",
    "An AI receptionist", "for plumbers.",
    "It answers when you are under a sink or on another call. It finds out what "
    "is leaking, where, and how bad it is, then sends you the job.",
    [("The leak that cannot wait",
      "Marked urgent when it matches the emergencies you handle. Add live "
      "transfer and it can ring you while the caller is still there."),
     ("The quote that can",
      "Taken as a message with the address and the details, so you can call "
      "back from the van."),
     ("A second call during the first",
      "Forward your number when you are busy, and the next caller gets an "
      "answer instead of your voicemail."),
     ("Nights and weekends",
      "It answers at 2am. You choose which of those calls should wake you."),
     ("Where you work, and what you charge",
      "With a knowledge base it answers from your own service area, call-out "
      "fee and list of jobs."),
     ("Robocalls",
      "Screened, so you do not climb out of a crawl space for one.")],
    [("It does not tell callers how to shut off water or fix anything.",
      "It takes the message and gets it to you. That advice is yours to give."),
     ("It does not handle danger.",
      "A smell of gas, or water near a live socket: it tells the caller to get "
      "out and call 911 or their utility first."),
     ("It does not quote a job.",
      "It can repeat a fee you have given it. It does not estimate a repair.")]
    + COMMON_NOTS,
    [("What would one plumber pay?",
      f"The line is {_both(_PB['price'], _PB['price_cad'])}. With live transfer, "
      f"so urgent calls can ring you, it is "
      f"{_both(_PB['price'] + _PT['price'], _PB['price_cad'] + _PT['price_cad'])}. "
      f"That includes {_PB['minutes']} minutes of calls. The first "
      f"{_PB['trial_days']} days are free."),
     ("What if I do not pick up a transferred call?",
      "The message is still taken and sent to you, by text in Canada and by "
      "email in the US."),
     ("Can it send jobs to whoever is on call?",
      "Live transfer rings one mobile. If you rotate who is on call, ask us "
      "on a call before you sign up."),
     ("Does it work with Jobber, Housecall Pro or ServiceTitan?",
      "It books into Google Calendar today. For anything else, ask on a call "
      "and we will tell you what is possible."),
     ("Do I have to change my number?",
      "No. Keep it and forward it when you are busy, after hours or always, "
      "with a short code we give you.")],
    "sx-trades", "A plumber working on the pipes under a sink.",
    "", "",   # both plumbing photos are the same shoot: one is enough
    adds=[("live_transfer",
           "Rings your mobile when a call is urgent."),
          ("calendar_booking",
           "Books the quote visit into Google Calendar during the call."),
          ("knowledge_base",
           "Answers on your service area, call-out fee and the jobs you take."),
          ("missed_call_textback",
           "Texts people who hang up before leaving a message.")],
    extra=PLUMBING_EXTRA)


# ---- wedding venues --------------------------------------------------------
# Photographs carry this one. No testimonial: the home page has it, and the
# same face on two pages reads as the only customer there is. Checking dates
# and booking into a venue's own system is custom work, and the page says so.

VENUE_LIST = """What couples ask. Write one line for each:
- How many guests you hold, seated and standing
- Your price range, and what it includes
- Whether they can bring their own caterer
- Your rules on alcohol
- What happens if it rains
- How long they have the venue, and when setup can start
- Parking, places to stay nearby and wheelchair access
- What the deposit is and how a date is held
- When tours run and how long they take"""

_VB, _VC, _VK = MODULES["base"], _mod("calendar_booking"), _mod("knowledge_base")
_VSUM = [_VB[k] + _VC[k] + _VK[k] for k in ("price", "price_cad")]
_VMIN = _VB["minutes"] + _VC["bonus_minutes"] + _VK["bonus_minutes"]

VENUE_PHOTOS = [
    ("p-venue-plate", "A place setting with a gold plate, a menu and candles."),
    ("p-venue-flowers", "Candles and flowers on a table laid with food."),
    ("p-venue-rose", "A red rose in a glass bottle on a reception table."),
]

VENUE_EXTRA = f"""
<section>
  <div class="wrap">
    <div class="vn-photos">
{chr(10).join(f'      <img src="/img/{n}.webp" {img_wh(n)} loading="lazy" decoding="async" alt="{a}">' for n, a in VENUE_PHOTOS)}
    </div>
  </div>
</section>

<section class="alt">
  <div class="wrap">
    <h2 class="rv">Get your answers <span class="sx-em">ready.</span></h2>
    <p class="sx-inc-p">Your assistant learns from your website. If the answers to
    these are on it, couples get them on the phone too. If one is missing, the
    assistant takes a message instead of guessing.</p>
    {_copy_box(VENUE_LIST, "Copy the list")}
  </div>
</section>
"""

VENUE_BODY = sector_page(
    "wedding-venues", "Wedding venues",
    "An AI receptionist", "for wedding venues.",
    "When a couple calls in the evening or on a weekend, it answers their "
    "questions, books the tour and sends you the details.",
    [("Tours, booked on the call",
      "With calendar booking, it offers the times you have open and puts the "
      "tour in your Google Calendar."),
     ("Is our date free?",
      "It takes the date and passes it to you. Connected to your own booking "
      "system, it can check while they are on the line."),
     ("The questions every couple asks",
      "Guest numbers, catering, what is included. With a knowledge base it "
      "answers from what you have told it."),
     ("Someone who wants a person",
      "Put through to you with live transfer, or taken as a message with their "
      "name and number."),
     ("Calls during an event",
      "Forward your number on a wedding day and nobody has to leave the room "
      "to answer it."),
     ("Sales calls and robocalls",
      "Screened, so what reaches you is couples.")],
    [("It does not hold a date or take a deposit.",
      "It books the tour. The date and the money stay with you."),
     ("It does not quote a price you have not given it.",
      "It repeats your range and offers the tour.")] + COMMON_NOTS,
    [("Can it use our own booking system?",
      "Yes, and we have done it for a venue already. It is custom work, so we "
      "look at your system on a call and quote it. Google Calendar needs no "
      "custom work."),
     ("What would a venue pay?",
      f"The line with calendar booking and a knowledge base is "
      f"{_both(*_VSUM)}, with {_VMIN} minutes of calls. The first "
      f"{_VB['trial_days']} days are free. A connection to your own system is "
      f"quoted separately."),
     ("Can we use it only when the office is closed?",
      "Yes. Forward your number after hours, when you are busy, or always. "
      "Your number stays the same."),
     ("Can it text couples the details?",
      "In Canada, if they say yes to it on the call. Not in the US yet."),
     ("Does it work for other events?",
      "Yes. Tell it about corporate events, parties or anything else you host, "
      "and what is different about each.")],
    "p-venue-hero", "Round tables laid for a wedding in a timber barn under string lights.",
    "p-venue-in", "Chairs, flowers and an arch set out on grass for a ceremony at sunset.",
    adds=[("calendar_booking",
           "Books the tour into Google Calendar during the call."),
          ("knowledge_base",
           "Answers on capacity, catering, prices and your rules."),
          ("live_transfer",
           "Puts a couple through when they ask for a person."),
          ("caller_confirmation",
           "Texts the couple their tour time.")],
    extra=VENUE_EXTRA)


FOOD_BODY = sector_page(
    "food", "Restaurants, cafes and bars",
    "An answering service", "for restaurants and cafes.",
    "The phone rings mid-service. An AI receptionist picks it up, takes the "
    "reservation, answers the questions you are asked all week, and leaves "
    "your staff on the floor.",
    [("Reservations, at the worst moment",
      "The booking call that comes while two tables are waiting and the pass "
      "is full."),
     ("The same four questions",
      "Hours, parking, whether you take walk-ins, whether the patio is open. "
      "Answered from what you told it, every time."),
     ("Dietary and allergy questions",
      "It gives what you have written and offers a callback for anything you "
      "have not &mdash; it will not improvise about an allergen."),
     ("Takeout and catering",
      "Takes the order enquiry or the catering brief with the date, the "
      "headcount and a number to call back."),
     ("Large parties and private hire",
      "Flagged to you rather than quoted, because those are a conversation."),
     ("Closed hours",
      "Someone ringing at midnight to book Saturday gets an answer instead of "
      "a beep.")],
    [("It does not improvise about allergens.",
      "If the answer is not written down, it says so and takes a callback.")]
    + COMMON_NOTS,
    [("How is this different from a restaurant answering service with people?",
      "An AI answers instead of a person at a call centre. It picks up day and "
      "night and knows your hours and menu once you add them. If your callers "
      "need a long, patient conversation, a person is the better choice. We "
      "compared <a href=\"/guides/answering-service-cost/\">what each one "
      "costs</a>."),
     ("Does it suit a coffee shop?",
      "Yes, if the phone interrupts whoever is making the coffee. It answers "
      "on hours, seating and catering, and takes a message for the rest. If "
      "you get a few calls a week, voicemail is enough."),
     ("Does it work with our booking system?",
      "It books into Google Calendar today. Reservation platforms depend on "
      "the platform; ask on a call."),
     ("Can it take takeout orders?",
      "It takes the enquiry and the details and passes them to you. It does not "
      "take payment."),
     ("What about noisy service?",
      "The assistant answers on the phone line, not in the room, so the dining "
      "room noise never reaches it."),
     ("Can it answer in another language?",
      "Yes &mdash; tell us which on the call.")],
    "p-food-hero", "A barista making drinks behind a cafe counter.",
    "p-food-in", "A bar counter with bottles and hanging lamps.",
    adds=[("knowledge_base",
           "Answers on hours, parking, the patio and the menu."),
          ("calendar_booking",
           "Books the table into Google Calendar."),
          ("live_transfer",
           "Puts the private hire enquiry through to you.")])


SALON_BODY = sector_page(
    "salon", "Salons and personal care",
    "An AI receptionist", "for hair and beauty salons.",
    "Your hands are busy and the phone is ringing. The assistant answers, books, moves "
    "and cancels appointments while you are mid-colour, and sends you a note "
    "of every call. For barbers, nail salons and spas too.",
    [("Bookings while you are with a client",
      "The call you cannot take with foils in your hands gets answered and "
      "booked anyway."),
     ("Changes and cancellations",
      "Moved, cancelled and rebooked into your calendar, with the slot freed "
      "for someone else."),
     ("Prices and services",
      "What you charge, how long it takes, what is included &mdash; answered "
      "from your own list."),
     ("New clients",
      "Name, number, what they want and who they want it with, written down "
      "and sent to you."),
     ("Confirmations",
      "In Canada, a client who says yes to it gets the time by text, so it is "
      "in writing on their phone."),
     ("After hours",
      "Evening and Sunday calls booked for the week rather than lost.")],
    [("It does not promise a stylist is free without your calendar.",
      "Bookings come from real availability, not optimism.")] + COMMON_NOTS,
    [("How is this different from a salon answering service?",
      "Most answering services put a person on the line who takes a message. "
      "This is an AI that answers day and night, and with calendar booking it "
      "books the appointment on the same call. We compared "
      "<a href=\"/guides/answering-service-cost/\">what each one costs</a>."),
     ("I work alone. Is it too much for me?",
      "A hairdresser renting a chair or a makeup artist can start with the "
      "line on its own: it answers and sends you the message. Add booking when "
      "you want it."),
     ("Can it book with a specific stylist?",
      "It books into one Google Calendar today. If you keep one per stylist, "
      "ask us on a call before you sign up."),
     ("Will it handle deposits?",
      "No. It books the slot and tells the client you will take the deposit; "
      "it does not take payment."),
     ("What if a client just wants to chat about a colour?",
      "It takes the question and a number, and you call back. It will not "
      "advise on a treatment."),
     ("Can it stop double bookings?",
      "It books into the calendar you use, so what is busy stays busy.")],
    "p-salon-hero", "Salon chairs in front of round mirrors on a dark wall.",
    "p-salon-in", "A salon station with a mirror and shelves of products.",
    adds=[("calendar_booking",
           "Books, moves and cancels while you are with a client."),
          ("knowledge_base",
           "Answers on services, prices and how long they take."),
          ("caller_confirmation",
           "Texts the client their time.")])


PRO_BODY = sector_page(
    "professional", "Law firms and professional services",
    "A missed call is", "a missed client.",
    "An AI receptionist for law firms, accountants, consultants and brokers. "
    "New enquiries qualified and written down, existing clients routed, and "
    "nothing left sitting on a voicemail nobody checks.",
    [("New enquiries, qualified",
      "What the matter is, when it happened, what they are looking for, and a "
      "number &mdash; before it reaches you."),
     ("Existing clients, routed",
      "Put through to you, or taken as a message with the file reference."),
     ("Conflicts and intake",
      "It collects the names involved so you can run your own conflict check "
      "before anyone calls back."),
     ("Consultations booked",
      "Straight into your calendar, while the caller is still on the line."),
     ("Out of hours",
      "The enquiry that arrives at nine on a Sunday is answered and waiting on "
      "Monday, not lost."),
     ("Everything in writing",
      "A record of every call, which matters more in your line than in most.")],
    [("It does not give legal, tax or financial advice.",
      "It takes the enquiry and books the conversation; the advice is yours."),
     ("It does not decide what is urgent.",
      "Your rules do, and anything outside them is taken as a message.")]
    + COMMON_NOTS,
    [("Will it give advice by accident?",
      "No. It is scoped to intake and booking. Asked a substantive question it "
      "says the answer needs you and takes the details."),
     ("Can it take a conflict check?",
      "It collects the parties' names and sends them to you. The check stays "
      "with your firm."),
     ("Is what the caller says confidential?",
      "Call records are stored in Canada and are never sold or used for "
      "marketing. Our <a href=\"/privacy/\">Privacy Policy</a> sets out who "
      "handles what and for how long."),
     ("Can different people get different calls?",
      "By urgency, yes: your rules decide what is put through and what is "
      "taken as a message. Routing by practice area or by person is something "
      "we set up with you, so ask on a call.")],
    "p-pro-hero", "A firm's meeting room, conference phone on the table.",
    "p-pro-in", "Two colleagues going through a document at a desk.",
    adds=[("calendar_booking",
           "Books the consultation on the call."),
          ("live_transfer",
           "Puts the calls you choose through to you."),
          ("knowledge_base",
           "Answers on what you do, your fees and what you do not take on."),
          ("history_90",
           "Keeps the written record for 90 days instead of 14.")],
    more="""
    <p style="margin-top:20px"><a href="/guides/tax-season-calls/">Run an accounting
    firm? Read our plan for tax-season calls</a>.</p>""")


ME_BODY = sector_page(
    "personal", "A line for one person",
    "Stop answering", "numbers you don't know.",
    "The Personal line. One number of your own that screens everything, "
    "answers the calls worth answering, and sends you the message and the "
    "caller's number. For freelancers, landlords, carers, anyone whose phone "
    "rings more than they would like.",
    [("Unknown numbers, screened",
      "It picks up, finds out who it is and what they want, and tells you. You "
      "decide whether to ring back."),
     ("Scams and spam, stopped",
      "The ones that waste a minute each and the ones designed to take money "
      "from you, both handled before your phone rings."),
     ("The message, in writing",
      "Who called, why, and their number, sent to you and kept on your "
      "dashboard."),
     ("Calls you were waiting for",
      "The clinic, the landlord, the contractor &mdash; answered properly "
      "rather than missed because the number looked strange."),
     ("Your number stays yours",
      "Forward when you are busy, after hours, or always. Nothing to install."),
     ("Quiet when you need it",
      "Everything answered and written down while your phone stays silent.")],
    [("It does not pretend to be you.",
      "It answers as your assistant, never as you.")] + COMMON_NOTS,
    [("Do I need a new phone number?",
      "No. You keep yours and forward it &mdash; your carrier does that with a "
      "short code we give you."),
     ("What does it cost?",
      f"{_both(MODULES['base']['price'], MODULES['base']['price_cad'])}, with "
      f"{MODULES['base']['minutes']} minutes and a free trial first. "
      f"<a href=\"/pricing/\">See pricing</a>."),
     ("Will people know it is an assistant?",
      "If they ask, it tells them it is an AI assistant. You can also have it "
      "say so at the start of every call."),
     ("Can I still take calls myself?",
      "Of course. Forward only when you are busy or after hours, and answer "
      "whenever you want to.")],
    "p-me-hero", "A phone resting face up on a wooden table.",
    "p-me-in", "A phone on a desk beside a laptop keyboard.",
    adds=[("live_transfer",
           "Puts the call you were waiting for through to you."),
          ("calendar_booking",
           "Books people into your calendar."),
          ("audio_recordings",
           "Keeps the audio, not only the transcript.")])


SECTORS = [
    # name, blurb, link (None when there is no page yet), tint, image, alt
    ("Clinics and dental",
     "Overflow and after-hours calls answered, patients booked in, and a "
     "signed data processing agreement before go-live. Set up with you, not "
     "by you.",
     "/clinics-and-dental/", "sx-cyan", "sx-clinic",
     "A bright, empty dental surgery with the chair and screen ready."),
    ("Home services and trades",
     "Plumbing, HVAC, electrical, roofing. It answers while you are under a "
     "sink or on a roof, takes the address and the problem, and books the "
     "visit.",
     "/home-services/", "sx-blue", "sx-trades",
     "A plumber working on the pipes under a sink."),
    ("Restaurants, cafes and bars",
     "Reservations, hours, takeout questions and the Friday rush, answered "
     "without pulling anyone off the floor.",
     "/restaurants/", "sx-sand", "sx-food",
     "A restaurant dining room, tables set and lamps lit before service."),
    ("Salons and personal care",
     "Bookings, changes and cancellations, and the calls that come while your "
     "hands are busy with a client.",
     "/salons/", "sx-wb", "sx-salon",
     "Two salon chairs in front of round mirrors on a dark wall."),
    ("Law firms and professional services",
     "New enquiries qualified and written down, existing clients routed, and "
     "nothing left on a voicemail nobody checks.",
     "/professional-services/", "sx-warm", "sx-pro",
     "An oval meeting table with leather chairs around it."),
    ("Just you",
     "The Personal line. One number, screened and answered, with the message "
     "and the caller&rsquo;s number sent to you.",
     "/personal-line/", "sx-ink", "sx-me",
     "Someone working alone at a laptop, taking a call on their phone."),
]


def _sector_cards():
    out = []
    for name, blurb, href, tint, img, alt in SECTORS:
        more = (f'\n        <p class="sx-more"><a href="{href}">Read more</a></p>'
                if href else "")
        shot = (f'\n        <div class="sx-shot"><img src="/img/{img}.webp" '
                f'width="1000" height="667" loading="lazy" decoding="async" '
                f'alt="{alt}"></div>') if img else ""
        out.append(f"""      <div class="sx-card {tint} rv">
        <h3>{name}</h3>
        <p>{blurb}</p>{more}{shot}
      </div>""")
    return "\n".join(out)


SECTORS_BODY = f"""
<div class="sx-page">

<section class="cl-hero">
  <div class="wrap">
    <p class="eyebrow"><svg class="spark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5 9.8 12.2 3.5 10l6.3-1.7z"/></svg>Sectors</p>
    <h1>The same assistant,<br>
    <span class="sx-em">trained on your trade.</span></h1>
    <p class="lede">What it says, what it asks and what it does with the answer
    change by business. A plumber needs the address and the problem. A clinic
    needs a name, a number and a reason, and nothing else.</p>
    <div class="btns-l">
      <a class="btn btn-primary" href="{DEMO}/?src=sectors">Build your assistant</a>
      <a class="btn btn-ghost" href="{CAL}" target="_blank" rel="noopener">Book a 30-minute call</a>
    </div>
  </div>
</section>

<section class="alt">
  <div class="wrap">
    <h2 class="rv">Where it is <span class="sx-em">already working.</span></h2>
    <div class="sx-grid">
{{SECTOR_CARDS}}
    </div>
    <p class="rv" style="margin-top:22px">Also:
    <a href="/wedding-venues/">wedding venues</a> and
    <a href="/home-services/plumbing/">plumbers</a>.</p>
    <p class="fine rv" style="margin-top:8px">Not listed? It is almost
    certainly still a fit &mdash; the work is the same shape. Email
    <a href="mailto:{EMAIL}">{EMAIL}</a> and we will tell you honestly if it is
    not.</p>
  </div>
</section>

<section>
  <div class="wrap">
    <h2 class="rv">What stays <span class="sx-em">the same.</span></h2>
    <ul class="cl-nots rv">
      <li><strong>It answers in your name.</strong> Your hours, your services,
      your area, your way of saying things.</li>
      <li><strong>It writes everything down.</strong> Who called, what they
      wanted, what happened, sent to whoever should see it.</li>
      <li><strong>It can book into your calendar.</strong> Add calendar booking
      and it is done while the caller is still on the line.</li>
      <li><strong>It never pretends to be a person.</strong> Asked, it says it is
      an AI assistant, and you can have it say so at the start of every
      call.</li>
    </ul>
    <p class="btns-l rv" style="margin-top:26px">
      <a class="btn btn-primary" href="{DEMO}/?src=sectors">Build your assistant</a>
    </p>
  </div>
</section>
</div>
"""

SECTORS_BODY = SECTORS_BODY.replace("{SECTOR_CARDS}", _sector_cards())


# Shared by the pages that reveal as you scroll. The hidden state is switched
# on from here, so a visitor without JS sees the page the way it is written.
REVEAL_SCRIPT = """<script>
(function(){
  "use strict";
  var els = Array.prototype.slice.call(document.querySelectorAll(".rv"));
  if (!els.length) return;
  document.documentElement.classList.add("rv-on");

  /* A position check rather than an IntersectionObserver. An observer misses
     anything that crosses the whole viewport between two frames -- a flung
     scroll, a jump to an anchor, a restored scroll position on reload -- and
     those elements then stay invisible for good. Reading rects on a frame we
     already own is cheap enough here and cannot leave content hidden. */
  var pending = false;
  function pass(){
    pending = false;
    var limit = (window.innerHeight || 0) * 0.92;
    for (var i = els.length - 1; i >= 0; i--) {
      var el = els[i];
      if (el.getBoundingClientRect().top < limit) {
        el.classList.add("rv-in");
        els.splice(i, 1);
      }
    }
    if (!els.length) {
      window.removeEventListener("scroll", queue);
      window.removeEventListener("resize", queue);
    }
  }
  function queue(){
    if (pending) return;
    pending = true;
    window.requestAnimationFrame(pass);
  }
  window.addEventListener("scroll", queue, {passive: true});
  window.addEventListener("resize", queue);
  queue();
  /* Whatever happens, nothing stays hidden for more than a few seconds. */
  window.setTimeout(function(){
    els.forEach(function(el){ el.classList.add("rv-in"); });
    els.length = 0;
  }, 4000);
})();
</script>"""


# /reviews/ -- every approved review, newest first, the same card the home
# page's carousel shows. The page is linked from every footer, so it exists
# before the first review does and says so rather than 404ing.
REVIEWS_BODY = testimonials.page_body()

# ---- guides ----------------------------------------------------------------
_SPARK = ('<svg class="spark" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">'
          '<path d="M12 2l2.2 6.3L20.5 10l-6.3 2.2L12 18.5 9.8 12.2 3.5 10l6.3-1.7z"/></svg>')


def guide_page(g) -> str:
    a, b = g["h1"]
    return f"""
<div class="sx-page">
<article>
<section class="cl-hero">
  <div class="wrap">
    <p class="eyebrow">{_SPARK}<a href="/guides/">Guides</a></p>
    <h1>{a}<br><span class="sx-em">{b}</span></h1>
    <p class="fine gd-by">By VoiceCaptures. Published {g["shown"]}.</p>
    <img class="cl-art" src="/img/{g["img"]}.webp" {img_wh(g["img"])}
         decoding="async" alt="{g["alt"]}">
  </div>
</section>
<section class="gd-sec">
  <div class="wrap"><div class="gd">
{g["body"]()}
    <div class="gd-end">
      <p><strong>Hear one answer as your business.</strong> It reads your website and
      takes about ten minutes. You pay nothing to try it.</p>
      <a class="btn btn-primary" href="{DEMO}/?src=guide-{g["slug"]}">Build your assistant</a>
    </div>
  </div></div>
</section>
</article>
</div>
"""


def guides_index() -> str:
    cards = "\n".join(f"""      <a class="gd-card" href="/guides/{g["slug"]}/">
        <img src="/img/{g["img"]}.webp" {img_wh(g["img"])} loading="lazy" decoding="async" alt="">
        <h2>{g["name"]}</h2>
        <p>{g["card"]}</p>
      </a>""" for g in guides.GUIDES)
    return f"""
<div class="sx-page">
<section class="cl-hero">
  <div class="wrap">
    <p class="eyebrow">{_SPARK}Guides</p>
    <h1>Straight answers<br><span class="sx-em">about answering the phone.</span></h1>
    <p class="lede">For owners who miss calls and want to know what to do about it.
    Real prices, sources you can check, and the cases where you do not need us.</p>
    <div class="gd-cards">
{cards}
    </div>
  </div>
</section>
</div>
"""


def _guide_ld(g):
    url = f"https://voicecaptures.com/guides/{g['slug']}/"
    org = {"@type": "Organization", "name": "VoiceCaptures",
           "url": "https://voicecaptures.com/"}
    return _ld({"@context": "https://schema.org", "@type": "Article",
                "headline": g["name"], "description": g["desc"],
                "image": f"https://voicecaptures.com/img/{g['img']}.webp",
                "datePublished": g["published"],
                "dateModified": g.get("modified", g["published"]),
                "author": org, "publisher": org, "mainEntityOfPage": url})

GUIDE_PAGES = [
    ("guides", "Guides to answering your business phone | VoiceCaptures",
     "Plain guides for owners who miss calls: what answering costs, what to do "
     "with urgent calls, and when a person beats an AI.",
     guides_index(), REVEAL_SCRIPT),
    *((f"guides/{g['slug']}", g["title"], g['desc'], guide_page(g),
       REVEAL_SCRIPT + (COPY_SCRIPT if g.get("copy") else "")
       + (FORWARD_SCRIPT if g.get("forward") else ""))
      for g in guides.GUIDES),
]

PAGES = [
    *GUIDE_PAGES,
    ("reviews", "Reviews from VoiceCaptures customers | VoiceCaptures",
     "What businesses running a VoiceCaptures line say about it, published "
     "with their permission.", REVIEWS_BODY, REVEAL_SCRIPT),

    ("sectors", "Sectors \u2014 who it answers for | VoiceCaptures",
     "How the AI receptionist fits each trade: clinics and dental, home "
     "services, restaurants, salons, professional services, and a personal "
     "line for one person.", SECTORS_BODY, REVEAL_SCRIPT),

    ("home-services", "AI receptionist for home services and trades | VoiceCaptures",
     "An AI receptionist for home services and trades. Answers while you are "
     "on a job, takes the address and the problem, flags emergencies, and "
     "books the visit.", TRADES_BODY, REVEAL_SCRIPT),

    ("home-services/plumbing", "AI Receptionist for Plumbers: Hear a Call | VoiceCaptures",
     "Hear an AI receptionist answer a leak call, see what it asks, and copy an "
     f"urgent-call rule. From US${_PB['price']:g} / CA${_PB['price_cad']:g} a month, "
     f"with a {_PB['trial_days']}-day free trial.",
     PLUMBING_BODY, REVEAL_SCRIPT + PLAYGROUND_SCRIPT + COPY_SCRIPT),

    ("wedding-venues", "AI Receptionist for Wedding Venues: Tours Booked | VoiceCaptures",
     "An AI receptionist for wedding venues. It answers couples on evenings and "
     "weekends, books tours and passes on the rest. "
     f"Prices, and a {_VB['trial_days']}-day free trial.",
     VENUE_BODY, REVEAL_SCRIPT + COPY_SCRIPT),

    ("restaurants", "AI Answering Service for Restaurants and Cafes | VoiceCaptures",
     "An AI answering service for restaurants, coffee shops and bars. Takes "
     "reservations and answers hours and takeout questions. Free for 7 days.", FOOD_BODY, REVEAL_SCRIPT),

    ("salons", "AI Receptionist for Hair and Beauty Salons | VoiceCaptures",
     "An AI receptionist and answering service for hair and beauty salons, "
     "barbers and spas. Books appointments while you work. Free for 7 days.", SALON_BODY, REVEAL_SCRIPT),

    ("professional-services",
     "AI receptionist for law firms and professional services | VoiceCaptures",
     "An AI receptionist for law firms, accountants and consultants. New "
     "enquiries qualified and written down, existing clients routed, nothing "
     "left on voicemail.", PRO_BODY, REVEAL_SCRIPT),

    ("personal-line", "A personal line that screens your calls | VoiceCaptures",
     "One number that screens unknown callers, stops scams and spam, answers "
     "what matters and sends you the message and the number.",
     ME_BODY, REVEAL_SCRIPT),

    ("clinics-and-dental",
     "AI receptionist for clinics and dental offices | VoiceCaptures",
     "An AI receptionist for Ontario clinics and dental practices. Answers "
     "overflow and after-hours calls, books patients in, and keeps every "
     "record in Canada.",
     CLINICS_BODY, REVEAL_SCRIPT),

    ("faq", "Common questions | VoiceCaptures",
     "How an AI receptionist works, what setup takes, what happens to your "
     "number, what a minute counts as, and where your call data is stored.",
     FAQ_BODY, ""),

    ("pricing",
     # Both figures, each with its currency: the page shows US$ or CA$ by
     # where the visitor is, and a search result that gave only one would be
     # wrong for half the people who read it.
     (f"AI Receptionist Pricing: US${MODULES['base']['price']} or "
      f"CA${MODULES['base']['price_cad']} a Month | VoiceCaptures"
      if MODULAR_PRICING["enabled"] else "Pricing | VoiceCaptures"),
     (f"US${MODULES['base']['price']} or CA${MODULES['base']['price_cad']} a "
      f"month for {MODULES['base']['minutes']} minutes, with a "
      f"{MODULES['base']['trial_days']}-day free trial. Add booking, live "
      f"transfer or call history only when you need them."
      if MODULAR_PRICING["enabled"] else
      f"AI receptionist pricing, from "
      f"{pricing_data.money(pricing_data.PLANS['personal']['monthly'])}/mo for a "
      f"personal line to "
      f"{pricing_data.money(pricing_data.PLANS['business_pro']['monthly'])}/mo for a "
      f"business, Enterprise quoted. Minutes, add-ons and annual terms, no quote "
      f"needed."),
     PRICING_BODY,
     # The billing switch belongs to the plan grid and has nothing to drive
     # on the modular page; the calculator is its own script.
     ((MODULAR_SCRIPT + REVEAL_SCRIPT if MODULAR_PRICING["enabled"]
       else PRICING_SCRIPT)
      + (WAITLIST_SCRIPT if WAITLIST["enabled"] else ""))),

    ("playground", "Playground \u2014 call the demo line | VoiceCaptures",
     "Call our live demo line, book yourself an appointment on the phone, and "
     "watch it appear on the calendar. No signup.", PLAYGROUND_BODY, PLAYGROUND_SCRIPT),

    ("demo", "Hear your own AI receptionist | VoiceCaptures",
     "Build a demo AI receptionist for your business and talk to it in your "
     "browser. About 30 seconds to set up, no call and no signup.",
     DEMO_BODY, DEMO_SCRIPT + REVEAL_SCRIPT),

    ("contact", "Contact VoiceCaptures",
     "Tell us what you need \u2014 an AI receptionist, a win-back campaign, or a "
     "question. One form, and we come back within a day.", CONTACT_BODY, CONTACT_SCRIPT),

    ("win-back", "Outbound campaigns | VoiceCaptures",
     "Bring back customers you already have. We call your past customers, book "
     "them on your calendar, and send you the results. Quoted on a call, with a "
     "free pilot first.", WINBACK_BODY, WINBACK_SCRIPT),

    ("about", "About VoiceCaptures",
     "VoiceCaptures builds AI voice assistants that answer the phone for small "
     "businesses wherever they are. Who we are, how we build, and how "
     "to reach us.", ABOUT_BODY, ABOUT_SCRIPT),

    ("careers", "Careers | VoiceCaptures",
     "Join VoiceCaptures and work on AI voice technology, B2B sales, and digital "
     "growth. Explore part-time opportunities in Toronto and remote-friendly roles.",
     CAREERS_BODY, CAREERS_SCRIPT),

    # Titles here are bare on purpose: a carrier reviewer checking the A2P 10DLC
    # campaign looks for exactly "Privacy Policy" and "Terms of Service".
    ("privacy", "Privacy Policy",
     "How VoiceCaptures collects, uses and deletes call recordings, transcripts, "
     "caller phone numbers and contact form submissions.", PRIVACY_BODY, ""),

    ("caller-texts", "Caller texts",
     "What VoiceCaptures sends to the people who call your business, how to "
     "stop it, and what the account owner is responsible for under Canadian "
     "anti-spam law.", CALLER_TEXTS_BODY, ""),

    ("terms", "Terms of Service",
     "Terms for the VoiceCaptures AI answering service, including SMS terms, "
     "billing, liability and governing law.", TERMS_BODY, ""),
]


# ------------------------------------------------------- structured data ----
#
# One JSON-LD block per page, built from the same values the page prints, so
# the two cannot drift: an FAQ answer edited above changes the markup with it.
# Google ignores -- and can penalise -- markup that claims something the page
# does not show, which is why nothing here is written by hand twice.
#
# Deliberately Organization and not LocalBusiness: the registered address is a
# mail service, not premises a customer visits, and LocalBusiness asserts the
# latter. Local presence belongs in a Google Business Profile, where the
# address is verified, rather than in a claim on our own page.

SDR_POSTED = "2026-11-17"   # the day the posting first shipped


def _plain(html: str) -> str:
    """The visible words of an answer, for a JSON-LD text field."""
    import re as _re
    t = _re.sub(r"<[^>]+>", "", html)
    t = (t.replace("&mdash;", "\u2014").replace("&ndash;", "\u2013")
          .replace("&rsquo;", "\u2019").replace("&nbsp;", " ")
          .replace("&middot;", "\u00b7").replace("&hellip;", "\u2026")
          .replace("&quot;", '"').replace("&amp;", "&"))
    return " ".join(t.split())


def _ld(*objs) -> str:
    """Render one or more JSON-LD objects as a script block."""
    import json as _json
    if not objs:
        return ""
    data = objs[0] if len(objs) == 1 else list(objs)
    body = _json.dumps(data, ensure_ascii=False, indent=2)
    return '<script type="application/ld+json">\n' + body + "\n</script>"


# The Organization block is hand-written in index.html, not generated here:
# the home page is the only page that declares it and every built page points
# at its @id instead. An ORG_LD dict used to sit at this spot, unreferenced by
# anything, which reads like the source of truth and is not -- editing it
# changed no page at all. Removed rather than left as a trap. If a built page
# ever needs the full Organization, generate it from index.html rather than
# keeping a second copy in step by hand.
def _faq_ld():
    qs = [{"@type": "Question", "name": _plain(q),
           "acceptedAnswer": {"@type": "Answer", "text": _plain(a)}}
          for _, items in FAQ_GROUPS for q, a in items]
    return {"@context": "https://schema.org", "@type": "FAQPage",
            "mainEntity": qs}


def _pricing_ld():
    offers = []
    for key in ("personal", "business_lite", "business_pro"):
        plan = pricing_data.PLANS.get(key)
        if not plan:
            continue
        offers.append({
            "@type": "Offer",
            "name": plan["name"],
            "price": str(plan["monthly"]),
            "priceCurrency": "CAD",
            "url": "https://voicecaptures.com/pricing/",
            "availability": "https://schema.org/InStock",
            "priceSpecification": {
                "@type": "UnitPriceSpecification",
                "price": str(plan["monthly"]),
                "priceCurrency": "CAD",
                "billingDuration": 1,
                "billingIncrement": 1,
                "unitCode": "MON",
            },
        })
    return {
        "@context": "https://schema.org",
        "@type": "Service",
        "name": "AI receptionist",
        "serviceType": "AI answering service",
        "provider": {"@id": "https://voicecaptures.com/#org"},
        "areaServed": {"@type": "Place", "name": "Greater Toronto Area"},
        "offers": offers,
    }


def _modular_ld():
    """The modular page's own Service schema. _pricing_ld() lists the three
    plans at CAD prices, which is the right answer for the grid and the wrong
    one here: with the flag on the visible page sells one line in USD, and
    leaving the old offers in place would have Google advertising a price list
    this page no longer shows. One offer, the base, at the figure on the page.
    The modules are not offers: each is an add-on to a subscription, not a
    thing anyone can buy on its own."""
    b = MODULES["base"]
    return {
        "@context": "https://schema.org",
        "@type": "Service",
        "name": "AI receptionist",
        "serviceType": "AI answering service",
        "provider": {"@id": "https://voicecaptures.com/#org"},
        "areaServed": AREA_SERVED,
        # CAD, as every other offer on this site is, and as the rest of the
        # structured data is: we are a Canadian company and the page prints
        # the Canadian price to anyone the switch reads as Canadian. The USD
        # figure is the same price in the other currency, not a second offer,
        # and a result that says "$19" to a Canadian searcher undersells the
        # line by a third before they ever reach the page.
        "offers": [{
            "@type": "Offer",
            "name": b["name"],
            "price": str(b["price_cad"]),
            "priceCurrency": "CAD",
            "url": "https://voicecaptures.com/pricing/",
            "availability": "https://schema.org/InStock",
            "priceSpecification": {
                "@type": "UnitPriceSpecification",
                "price": str(b["price_cad"]),
                "priceCurrency": "CAD",
                "billingDuration": 1,
                "billingIncrement": 1,
                "unitCode": "MON",
            },
        }],
    }


def _job_ld():
    # Only the postings the page actually shows. Google wants one posting per
    # page; with the marketing role unlisted, that is exactly what this is.
    return {
        "@context": "https://schema.org",
        "@type": "JobPosting",
        "title": SDR_FACTS["title"],
        # Assembled from SDR_FACTS, which the page prints too: an edit to the
        # posting changes the markup with it.
        "description": (
            "<p>" + _plain(SDR_FACTS["summary"]) + "</p>"
            + "<p>" + _plain(SDR_FACTS["commitment"]) + ", "
            + _plain(SDR_FACTS["location"])
            + ". Applications are reviewed on an ongoing basis.</p>"
            + "<p>What you\u2019ll do:</p><ul>"
            + "".join("<li>" + _plain(x) + "</li>" for x in SDR_FACTS["does"])
            + "</ul>"),
        "datePosted": SDR_POSTED,
        "employmentType": "PART_TIME",
        "hiringOrganization": {"@id": "https://voicecaptures.com/#org"},
        "jobLocationType": "TELECOMMUTE",
        "applicantLocationRequirements": {
            "@type": "Country", "name": "Canada"},
        "jobLocation": {
            "@type": "Place",
            "address": {
                "@type": "PostalAddress",
                "addressLocality": "Toronto",
                "addressRegion": "ON",
                "addressCountry": "CA",
            },
        },
        "directApply": True,
        "url": "https://voicecaptures.com/careers/",
    }



def _clinic_faq_ld():
    return {"@context": "https://schema.org", "@type": "FAQPage",
            "mainEntity": [
                {"@type": "Question", "name": _plain(q),
                 "acceptedAnswer": {"@type": "Answer", "text": _plain(a)}}
                for q, a in CLINIC_QA]}


# Breadcrumbs: the one piece of structured data every page here can carry and
# none of them did. It is what lets a result show "voicecaptures.com > Sectors
# > Restaurants" instead of a bare URL, and it is the cheap half of earning
# sitelinks. Names are short on purpose: the <title> is written for search, a
# breadcrumb is written to be read.
BREADCRUMB_NAME = {
    "sectors": "Sectors",
    "clinics-and-dental": "Clinics and dental",
    "home-services": "Home services",
    "home-services/plumbing": "Plumbing",
    "wedding-venues": "Wedding venues",
    "guides": "Guides",
    **{f"guides/{g['slug']}": g["crumb"] for g in guides.GUIDES},
    "restaurants": "Restaurants",
    "salons": "Salons",
    "professional-services": "Professional services",
    "personal-line": "Personal line",
    "win-back": "Win-back campaigns",
    "caller-texts": "Caller texts",
    "faq": "Common questions",
    "demo": "Build a demo",
    "playground": "Playground",
    "pricing": "Pricing",
    "about": "About",
    "careers": "Careers",
    "contact": "Contact",
    "privacy": "Privacy Policy",
    "terms": "Terms of Service",
}

# These five sit under /sectors/, so their trail has a middle step.
UNDER_SECTORS = ("clinics-and-dental", "home-services", "wedding-venues", "restaurants",
                 "salons", "professional-services", "personal-line")


def _crumb_ld(slug):
    items, pos = [], 1
    def add(name, url):
        nonlocal pos
        items.append({"@type": "ListItem", "position": pos, "name": name,
                      "item": url})
        pos += 1
    add("Home", "https://voicecaptures.com/")
    parent = slug.rpartition("/")[0]
    if slug in UNDER_SECTORS or parent in UNDER_SECTORS:
        add("Sectors", "https://voicecaptures.com/sectors/")
    if parent:
        add(BREADCRUMB_NAME[parent], f"https://voicecaptures.com/{parent}/")
    add(BREADCRUMB_NAME.get(slug, slug.replace("-", " ").capitalize()),
        f"https://voicecaptures.com/{slug}/")
    return {"@context": "https://schema.org", "@type": "BreadcrumbList",
            "itemListElement": items}


# Where the schema says we operate. Both countries, flag or no flag, like the
# waitlist above: where the product is sold is a separate question from which
# pricing page is up. One constant: a sector page and the pricing page saying
# different things about the same company is worse than either answer.
AREA_SERVED = [{"@type": "Country", "name": "Canada"},
               {"@type": "Country", "name": "United States"}]


def _sector_ld(slug, name):
    """A Service for each trade page."""
    return {
        "@context": "https://schema.org",
        "@type": "Service",
        "name": f"AI receptionist for {name}",
        "serviceType": "AI answering service",
        "provider": {"@id": "https://voicecaptures.com/#org"},
        "areaServed": AREA_SERVED,
        "url": f"https://voicecaptures.com/{slug}/",
    }


SECTOR_SERVICE = {
    "home-services": "plumbers, HVAC and trades",
    "home-services/plumbing": "plumbers",
    "wedding-venues": "wedding venues",
    "restaurants": "restaurants and cafes",
    "salons": "salons and clinics",
    "professional-services": "lawyers, accountants and advisers",
    "personal-line": "one person",
}


JSONLD_BY_SLUG = {
    "faq": lambda: _ld(_faq_ld()),
    "clinics-and-dental": lambda: _ld(_clinic_faq_ld()),
    "pricing": lambda: _ld(_modular_ld() if MODULAR_PRICING["enabled"]
                            else _pricing_ld()),
    "careers": lambda: _ld(_job_ld()),
}


JSONLD_BY_SLUG.update({f"guides/{g['slug']}": (lambda g=g: _guide_ld(g))
                       for g in guides.GUIDES})


def jsonld_for(slug):
    """Breadcrumb on every page, plus whatever else that page declares."""
    extra = JSONLD_BY_SLUG.get(slug)
    objs = [_crumb_ld(slug)]
    if slug in SECTOR_SERVICE:
        objs.append(_sector_ld(slug, SECTOR_SERVICE[slug]))
    blocks = _ld(*objs)
    return blocks + ("\n" + extra() if extra else "")

_IMG_TAG = re.compile(
    r'(<img\b[^>]*?\bsrc="/img/([^"./]+)\.webp")([^>]*?)\bwidth="\d+"\s+height="\d+"')


def fix_img_sizes(html):
    """Replace every hard-coded width/height on a local .webp with the real one.

    img_wh() covers the tags this file generates in a loop, but several are
    written out by hand in the page bodies, where the numbers are just as free
    to drift. This runs over the finished page so neither kind can be wrong.
    """
    def one(m):
        return f"{m.group(1)}{m.group(3)}{img_wh(m.group(2))}"
    return _IMG_TAG.sub(one, html)


# ---------------------------------------------------------------- /demo ---
# /demo/ is now the self-serve builder. The page is a redirect, not a page.
#
# Twenty links across this site point at /demo/?src=something, and that src
# is how we know which of them brought somebody, so the redirect carries the
# query string across rather than dropping it on the floor.
#
# This is a META REFRESH, not a 301: GitHub Pages serves static files and has
# no way to send a redirect header. A real 301 needs a redirect rule at the
# edge -- docs/launch-flags.md says how. Until then this is what a static
# host can do: canonical for crawlers, meta refresh for browsers with no
# JavaScript, and a script that forwards the query string for everyone else.
DEMO_REDIRECT = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Build your assistant | VoiceCaptures</title>
<link rel="canonical" href="{DEMO}/">
<meta name="robots" content="noindex,follow">
<meta http-equiv="refresh" content="0; url={DEMO}/">
<style>
  body{{margin:0;min-height:100vh;display:flex;align-items:center;
    justify-content:center;background:#fff;color:#0b1220;
    font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}}
  p{{margin:0;padding:24px;text-align:center}}
  a{{color:#1d4ed8}}
</style>
<script>
  // Keep ?src= (and anything else) so we still know what brought them here.
  location.replace("{DEMO}/" + (location.search || "") + (location.hash || ""));
</script>
</head>
<body>
  <p>Taking you to <a href="{DEMO}/">build.voicecaptures.com</a>&hellip;</p>
</body>
</html>
"""


# ------------------------------------------------------- old addresses ---
# Pages that were renamed or folded into another, and had no forwarding. Same
# meta refresh as /demo/ and /fa/, for the same reason: GitHub Pages cannot
# send a 301, and Google treats an instant refresh as a permanent redirect.
REDIRECTS = {
    "clinics-dental": "clinics-and-dental",
    "restaurants-cafes": "restaurants",
    "other-businesses": "sectors",
    "personal": "personal-line",
}

REDIRECT_PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>This page has moved | VoiceCaptures</title>
<link rel="canonical" href="https://voicecaptures.com/{to}/">
<meta name="robots" content="noindex,follow">
<meta http-equiv="refresh" content="0; url=/{to}/">
<script>location.replace("/{to}/" + location.search + location.hash);</script>
</head>
<body>
  <p>This page has moved to <a href="/{to}/">voicecaptures.com/{to}/</a>.</p>
</body>
</html>
"""


def write_redirects():
    for old, to in REDIRECTS.items():
        folder = ROOT / old
        folder.mkdir(exist_ok=True)
        (folder / "index.html").write_text(
            REDIRECT_PAGE.format(to=to), encoding="utf-8")
        print(f"  {old}/index.html  (redirect to /{to}/)")


# ---------------------------------------------------------------- 404 ----
# GitHub Pages serves /404.html, with a real 404 status, for any address that
# does not exist. Without one a visitor gets GitHub's own page.
NOT_FOUND_BODY = """
<section>
  <div class="wrap">
    <h1>We can&rsquo;t find that page.</h1>
    <p class="lede">It may have moved, or the link may have a typo in it.</p>
    <ul>
      <li><a href="/">Home</a></li>
      <li><a href="/sectors/">Who it&rsquo;s for</a></li>
      <li><a href="/pricing/">Pricing</a></li>
      <li><a href="/faq/">Common questions</a></li>
    </ul>
  </div>
</section>
"""


def write_404():
    html = SHELL.format(
        jsonld="", title="Page not found | VoiceCaptures",
        desc="This page does not exist. Find pricing, sectors and common "
             "questions from here.",
        slug="404", body=NOT_FOUND_BODY, script="",
        og_img=OG_DEFAULT[0], og_alt=OG_DEFAULT[1],
        email=EMAIL, demo=DEMO_PAGE, cur_about="", cur_contact="",
        cur_pricing="", cur_winback="", cur_careers="", cal=CAL, cta="")
    # No address of its own: it answers for every address that is not a page.
    for tag in ('<link rel="canonical" href="https://voicecaptures.com/404/">\n',
                '<meta property="og:url" content="https://voicecaptures.com/404/">\n'):
        assert html.count(tag) == 1, tag
        html = html.replace(tag, "")
    robots = '<meta name="robots" content="index,follow">'
    assert html.count(robots) == 1
    html = html.replace(robots, '<meta name="robots" content="noindex">')
    (ROOT / "404.html").write_text(fix_img_sizes(html), encoding="utf-8")
    print("  404.html")


def main():
    for slug, title, desc, body, script in PAGES:
        folder = ROOT / slug
        folder.mkdir(exist_ok=True)
        if slug == "demo":
            (folder / "index.html").write_text(DEMO_REDIRECT, encoding="utf-8")
            print(f"  {slug}/index.html  (redirect to {DEMO})")
            continue
        og_img, og_alt = OG_BY_SLUG.get(slug, OG_DEFAULT)
        html = SHELL.format(
            jsonld=jsonld_for(slug),
            title=title, desc=desc, slug=slug, body=body, script=script,
            og_img=og_img, og_alt=og_alt,
            email=EMAIL, demo=DEMO_PAGE,
            cur_about=' aria-current="page"' if slug == "about" else "",
            cur_contact=' aria-current="page"' if slug == "contact" else "",
            cur_pricing=' aria-current="page"' if slug == "pricing" else "",
            cal=CAL30 if slug == "about" else CAL,
            cta="" if slug in ("win-back", "demo") else
                ('<a class="btn btn-primary nav-cta demo-cta" href="' + DEMO_PAGE + '?src=nav" aria-label="Build your assistant">'
                 '<span class="spark" aria-hidden="true"></span>'
                 '<span class="demo-cta-t"><span><span class="dc-full">Build your assistant</span>'
                 '<span class="dc-min">Build <span class="dc-y">your </span>assistant</span></span>'
                 # Dropped below 1021px by the rule above: the bar has no
                 # room for it, and the hero button carries the same note.
                 '<small>Takes 2 minutes</small></span></a>'),
            cur_winback=' aria-current="page"' if slug == "win-back" else "",
            cur_careers=' aria-current="page"' if slug == "careers" else "",
        )
        (folder / "index.html").write_text(fix_img_sizes(html), encoding="utf-8")
        print(f"  {slug}/index.html")

    write_redirects()
    write_404()

    # The Persian page is not built from this shell -- it is right to left
    # and the shell is hardcoded to lang="en" -- but it DOES lift
    # index.html's stylesheet, so it goes stale for exactly the same
    # reasons these pages would. Regenerating it here means nobody has to
    # remember a second command after editing the home page's styles.
    import build_persian
    build_persian.write()

    print(f"\n{len(PAGES)} pages built.")


if __name__ == "__main__":
    main()
