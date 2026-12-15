#!/usr/bin/env python3
"""Generate persian/index.html.

The theme is NOT written in this file. It is lifted verbatim from
index.html's <style> block and from the orb rules in talk.js, so the
Persian page IS the main page's design system rather than a copy of it
that somebody has to remember to update. tests/persian-page.test.js
re-runs the lift and fails if the committed page has drifted from
either source, which is the only thing that keeps that true.

What this file does own is a short right-to-left layer at the end:
direction, the Persian face, and the handful of places where a rule
written for English does the wrong thing when the text runs the other
way. Run it after any change to index.html's styles:

    python3 build_persian.py
"""
import re
from pathlib import Path

ROOT = Path(__file__).parent


import re as _re

import demo_gate

# One place names the self-serve host: build-pages.py. Read it rather than
# repeat it.
DEMO_HOST = _re.search(
    r'^DEMO = "([^"]+)"',
    ROOT.joinpath("build-pages.py").read_text(encoding="utf-8"),
    _re.M).group(1)


def _between(src: str, a: str, b: str) -> str:
    i = src.index(a) + len(a)
    return src[i:src.index(b, i)]


def theme() -> str:
    """index.html's whole stylesheet, exactly as the home page has it."""
    return _between(ROOT.joinpath("index.html").read_text(encoding="utf-8"),
                    "<style>", "</style>")


def orb() -> tuple[str, str]:
    """The hero orb's CSS and its field drawing, out of talk.js.

    The widget itself is no use here: it is wired to the English
    assistant and speaks English. The orb is the part worth having, and
    taking it from source means it cannot fall out of step with the one
    on the home page.
    """
    js = ROOT.joinpath("talk.js").read_text(encoding="utf-8")
    css = _between(js, "const CSS = `", "`;")
    want = re.compile(r"vc-hero|vc-stage|vc-orb|vc-field|vc-meter")
    blocks = [b for b in re.split(r"(?=\n[.@])", css) if want.search(b)]
    # The animations those rules name. Without them the orb is a still ball.
    frames = [b for b in re.split(r"(?=\n@keyframes)", css)
              if re.match(r"\s*@keyframes\s+(vcspin|vcspin-r|vcbreathe|vcswell|vcbeat)\b", b)]
    field = _between(js, "const FIELD = '", "';")
    return "".join(blocks + frames), field


RTL = """
/* =====================================================================
   RIGHT-TO-LEFT LAYER
   Everything above this line is the home page's stylesheet, unchanged.
   Below is only what a direction flip actually breaks.
   ===================================================================== */
html{direction:rtl}
body{direction:rtl;
  font-family:'Vazirmatn','Noto Naskh Arabic',Tahoma,system-ui,sans-serif;
  line-height:1.85}
/* Persian never takes negative tracking: the letters join, and tightening
   them collapses the joins until the word stops being a word. The home
   page sets -.02em and tighter on its headings. */
h1,h2,h3,h4,.lede,.eyebrow,.btn{letter-spacing:normal}
h1,h2,h3{line-height:1.5}
/* .pay is the home page's accent: Instrument Serif, italic. That face has
   no Persian glyphs at all, so the browser fell back to whatever it had
   and synthesised the slant -- the accent line came out in a different,
   wrong-looking typeface.

   Selector matched to the home page's own (h1 .pay, h2 .pay, h3 .pay,
   0-1-1) rather than a bare .pay, which loses to it and silently does
   nothing. Here the accent carries colour and keeps the body face. */
h1 .pay, h2 .pay, h3 .pay{font-family:inherit; font-style:normal;
  font-weight:inherit; letter-spacing:normal; color:var(--blue)}
/* English copy inside an rtl container puts its own full stops and
   brackets on the wrong side, so the footer goes back the other way. */
footer{direction:ltr; text-align:left;
  font-family:'Manrope',system-ui,sans-serif; line-height:1.7}
footer .beta-tag{display:none}
/* Latin runs inside Persian sentences (a product name, an English
   question) need their own direction or bidi reorders their punctuation. */
.ltr{direction:ltr; unicode-bidi:isolate; display:inline-block}

/* The page's own few pieces, in the home page's tokens.

   Every class here is prefixed fa-. The first pass used .bar for the top
   strip and it collided with the site's own nav bar, which is also .bar:
   the site rule won and the strip stopped laying out. Anything new on
   this page takes the prefix so that cannot happen again. (.fine, .wrap,
   .lede, .pay, .btn and the rest are the home page's classes, reused
   deliberately -- that is the whole point of the lift.) */
.fa-bar{border-bottom:1px solid var(--line); padding:14px 0}
.fa-bar .wrap{display:flex; align-items:center; justify-content:space-between;
  gap:16px}
.fa-brand{display:flex; align-items:center; gap:10px; text-decoration:none;
  color:var(--ink); font-weight:800; font-size:18px}
.fa-brand img{width:38px; height:auto; display:block}
.fa-en{font-size:14px; font-weight:700; text-decoration:none; color:var(--muted)}
.fa-en:hover{color:var(--blue-dk)}

.fa-steps{list-style:none; margin:0; padding:0; display:grid;
  grid-template-columns:repeat(3,1fr); gap:var(--s6); counter-reset:s}
.fa-steps li{background:#fff; border-radius:var(--r-card); overflow:hidden;
  counter-increment:s;
  box-shadow:0 10px 26px rgba(13,23,41,.06), 0 1px 3px rgba(13,23,41,.04)}
.fa-steps img{display:block; width:100%; height:152px; object-fit:cover}
.fa-steps .fa-step-in{padding:clamp(20px,2.6vw,26px)}
/* The counter moved onto the inner box when the photo went in: on the li it
   would have been the first child and pushed the photo down the card. */
.fa-steps .fa-step-in::before{content:counter(s); display:grid;
  place-items:center; width:34px; height:34px; border-radius:50%;
  background:var(--blue); color:#fff; font-weight:800; font-size:15px;
  margin-bottom:var(--s3); font-family:'Manrope',sans-serif}
.fa-steps p{margin:0}

/* The differentiator list, with a photograph alongside it. */
.fa-diff{display:grid; grid-template-columns:minmax(0,1fr) minmax(0,400px);
  gap:clamp(24px,4vw,52px); align-items:center}
.fa-diff .fa-ticks{grid-template-columns:1fr}
.fa-diff-ph{width:100%; height:auto; display:block; border-radius:var(--r-card);
  box-shadow:0 18px 40px rgba(13,23,41,.10), 0 2px 6px rgba(13,23,41,.05)}

.fa-band{display:block; width:100%; height:clamp(200px,32vw,360px);
  object-fit:cover; object-position:50% 34%; border-radius:var(--r-card);
  box-shadow:0 18px 40px rgba(13,23,41,.10)}

.fa-ticks{list-style:none; margin:0; padding:0; display:grid;
  grid-template-columns:repeat(auto-fit,minmax(270px,1fr)); gap:var(--s4)}
.fa-ticks li{background:#fff; border-radius:18px; padding:18px 22px;
  display:flex; align-items:flex-start; gap:12px; font-weight:600;
  color:var(--ink); line-height:1.7;
  box-shadow:0 8px 22px rgba(13,23,41,.06), 0 1px 3px rgba(13,23,41,.04)}
.fa-ticks svg{width:21px; height:21px; color:var(--blue); flex:none;
  margin-top:5px}

.fa-vs{display:grid; grid-template-columns:1fr 1fr; gap:var(--s4);
  margin-top:var(--s8)}
.fa-vs > div{border-radius:var(--r-card); padding:clamp(20px,2.6vw,28px)}
.fa-vs h3{margin-bottom:var(--s6)}
.fa-vs ul{list-style:none; margin:0; padding:0; display:flex;
  flex-direction:column; gap:14px}
.fa-vs li{display:flex; align-items:flex-start; gap:10px; line-height:1.75}
.fa-vs li svg{width:19px; height:19px; flex:none; margin-top:6px}
.fa-them{background:var(--bg-soft); color:var(--ink-2)}
.fa-them h3{color:var(--muted)}
.fa-them li svg{color:#94A3B8}
.fa-us{background:var(--f-blue)}
.fa-us li svg{color:var(--blue)}

.fa-who{list-style:none; margin:var(--s8) 0 0; padding:0; display:grid;
  grid-template-columns:repeat(4,1fr); gap:var(--s4)}
.fa-who li{border-radius:18px; overflow:hidden; background:#fff;
  box-shadow:0 10px 26px rgba(13,23,41,.07)}
.fa-who img{display:block; width:100%; height:180px; object-fit:cover}
.fa-who b{display:block; padding:14px 16px 16px; font-size:15.5px}

.fa-chips{list-style:none; margin:var(--s6) auto 0; padding:0; display:flex;
  flex-wrap:wrap; gap:9px; justify-content:center; max-width:640px}
.fa-chips li{background:#fff; border-radius:var(--r-pill); padding:8px 16px;
  font-size:14.5px; color:var(--ink-2);
  box-shadow:0 4px 14px rgba(13,23,41,.06), inset 0 0 0 1px var(--line)}

@media (max-width:900px){ .fa-steps{grid-template-columns:1fr}
  .fa-steps img{height:190px}
  .fa-who{grid-template-columns:repeat(2,1fr)}
  .fa-diff{grid-template-columns:1fr}
  .fa-diff .fa-ticks{grid-template-columns:repeat(auto-fit,minmax(260px,1fr))} }
@media (max-width:640px){ .fa-vs{grid-template-columns:1fr} }
"""

HEAD = """<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ویس‌کپچرز | منشی تلفنی هوش مصنوعی به زبان فارسی</title>
<meta name="description" content="منشی تلفنی هوش مصنوعی که به فارسی و انگلیسی جواب تلفن کسب‌وکارتون رو می‌ده. همین الان باهاش حرف بزنین.">
<meta name="theme-color" content="#FFFFFF">
<meta name="robots" content="index,follow">
<link rel="canonical" href="https://voicecaptures.com/persian/">
<!-- hreflang works in pairs: a lone fa tag has nothing to pair with. -->
<link rel="alternate" hreflang="fa" href="https://voicecaptures.com/persian/">
<link rel="alternate" hreflang="en" href="https://voicecaptures.com/">
<link rel="alternate" hreflang="x-default" href="https://voicecaptures.com/">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" type="image/png" sizes="32x32" href="/icon-32.png">
<link rel="apple-touch-icon" sizes="180x180" href="/icon-180.png">
<link rel="manifest" href="/site.webmanifest">
<meta property="og:type" content="website">
<meta property="og:site_name" content="VoiceCaptures">
<meta property="og:locale" content="fa_IR">
<meta property="og:url" content="https://voicecaptures.com/persian/">
<meta property="og:title" content="ویس‌کپچرز | منشی تلفنی هوش مصنوعی به زبان فارسی">
<meta property="og:description" content="منشی تلفنی هوش مصنوعی که به فارسی و انگلیسی جواب تلفن کسب‌وکارتون رو می‌ده.">
<meta property="og:image" content="https://voicecaptures.com/og-image-2.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="ویس‌کپچرز">
<meta name="twitter:description" content="منشی تلفنی هوش مصنوعی که به فارسی و انگلیسی جواب می‌ده.">
<meta name="twitter:image" content="https://voicecaptures.com/og-image-2.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[
{"@type":"ListItem","position":1,"name":"VoiceCaptures","item":"https://voicecaptures.com/"},
{"@type":"ListItem","position":2,"name":"\u0641\u0627\u0631\u0633\u06cc","item":"https://voicecaptures.com/persian/"}]}
</script>
<link href="https://fonts.googleapis.com/css2?family=Vazirmatn:wght@400;500;600;700;800&family=Manrope:wght@400;500;600;700;800&family=Instrument+Serif:ital@1&display=swap" rel="stylesheet">
<style>
"""


# How the gate reaches this page. Both substitutions are exact and assert
# they matched once, so a reworded handler fails the build rather than
# quietly leaving the Persian demo ungated while the English one is gated.
GATE_PATCHES = [
    # route the start button through the gate
    ('go.addEventListener("click", () => (live ? stop() : start()));',
     'go.addEventListener("click", () => (live ? stop()\n'
     '  : (window.vcGate ? window.vcGate(start) : start())));'),
    # and hand Vapi the session id, so the end-of-call report can be tied
    # back to whoever filled in the form
    ('    await vapi.start(ASSISTANT_ID);',
     '    const gateMeta = window.vcGateMeta && window.vcGateMeta();\n'
     '    await (gateMeta ? vapi.start(ASSISTANT_ID, gateMeta)\n'
     '                    : vapi.start(ASSISTANT_ID));'),
]


def _gate(body: str) -> str:
    """Add the gate to the Persian page. Flag-on only."""
    for old, new in GATE_PATCHES:
        if body.count(old) != 1:
            raise SystemExit(
                f"DEMO_GATE: expected exactly one {old!r} in "
                f"persian/_body.html, found {body.count(old)}. The demo "
                "script was reworded; update GATE_PATCHES in "
                "build_persian.py to match.")
        body = body.replace(old, new)
    marker = "</body>"
    if body.count(marker) != 1:
        raise SystemExit(f"DEMO_GATE: expected one {marker} in the Persian body.")
    return body.replace(
        marker,
        demo_gate.block("fa", DEMO_HOST, "/persian", wrap_vctalk=False) + marker)


def write() -> None:
    orb_css, field = orb()
    body = ROOT.joinpath("persian/_body.html").read_text(encoding="utf-8")
    body = body.replace("@@FIELD@@", field)
    if demo_gate.enabled():
        body = _gate(body)
    html = (HEAD + theme() + "\n" + orb_css + "\n" + RTL + "</style>\n</head>\n"
            + body + "\n</html>\n")
    out = ROOT / "persian/index.html"
    out.write_text(html, encoding="utf-8")
    print(f"  persian/index.html  ({len(html):,} bytes)")


if __name__ == "__main__":
    write()
