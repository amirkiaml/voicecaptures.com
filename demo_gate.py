"""The demo gate: a short form in front of the talking-head demo.

Behind the DEMO_GATE build flag, default OFF. With it off nothing here is
emitted and the demo behaves exactly as it does today.

Why it lives in its own module rather than in build-pages.py: the two pages
that carry the demo are built by different things. The home page is
index.html, hand-maintained, patched at build time by build.py. /persian is
assembled by build_persian.py. Both need the same block in two languages, so
the block has one home and both callers import it.

What this module does NOT do, on purpose:

  * It does not enforce the abuse limits. A browser cannot: one active
    session per email and a daily cap per email are facts about everyone,
    and only the server sees everyone. The disposable-domain list below is
    for a quick, kind error in the field rather than a round trip, and the
    server checks again and wins.
  * It does not send the notification email, write to any database, or read
    Vapi's end-of-call report. All of that is the self-serve service's, and
    the contract for it is in the brief that ships with this change.

The one thing it does that reaches outside the browser: it asks the endpoint
for a session id and hands that id to Vapi as call metadata, so the
end-of-call report can be tied back to the person who filled in the form.
Without it the server would be matching calls to emails by timestamp, which
stops being true the moment two people try the demo at once.
"""

import json
import os

# Written once, in build-pages.py, and imported here rather than repeated.
# This module is imported by build.py and build_persian.py, neither of which
# can import build-pages.py (the hyphen), so the host arrives as an argument.
ENDPOINT_PATH = "/demo-gate"

# Exact, and unticked by default. Changing a character means a new version
# string: the record of what someone agreed to has to match what they saw.
CONSENT_VERSION = "demo-gate-2026-12-15"


#: The gate went live on 17 December 2026, so ON is the default now.
#:
#: Leaving the default off and relying on the committed pages would have been
#: a trap: every flag here is a BUILD flag, so the next ordinary build for an
#: unrelated change -- a copy edit, a new sector page -- would have stripped
#: the gate out of index.html and persian/index.html without a word, and the
#: demo would quietly be open again. The default is the only place that
#: survives somebody else's build.
#:
#: DEMO_GATE=0 (or off/no/false) forces it off, which is how to take it down
#: without reverting: set it, run both builders, commit.
DEFAULT = True


def enabled() -> bool:
    v = os.environ.get("DEMO_GATE", "").strip().lower()
    if v in ("0", "false", "no", "off"):
        return False
    if v in ("1", "true", "yes", "on"):
        return True
    return DEFAULT


# If the endpoint cannot be reached, does the demo run anyway?
#
# False (the default) means a visitor sees an error and can retry. The gate
# is there to capture the lead; letting it through on a failed request makes
# it decorative, and an attacker who wants past it only has to break their
# own network.
#
# True means nobody is ever denied a demo because our server had a bad
# minute, and we lose the lead silently.
#
# It is a product call, not an engineering one, so it is a flag rather than
# an opinion baked into the script.
FAIL_OPEN = os.environ.get("DEMO_GATE_FAIL_OPEN", "").strip().lower() in (
    "1", "true", "yes", "on")

# Obvious throwaway domains. Deliberately short: this is a courtesy check
# that fails in the field without a round trip, not the defence. A long list
# here would go stale, grow false positives, and still not be authoritative,
# because the only copy that matters is the server's.
DISPOSABLE = [
    "mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com",
    "temp-mail.org", "yopmail.com", "throwawaymail.com", "sharklasers.com",
    "trashmail.com", "getnada.com", "dispostable.com", "maildrop.cc",
    "mailnesia.com", "fakeinbox.com", "moakt.com", "emailondeck.com",
    "mintemail.com", "spam4.me", "grr.la", "mohmal.com", "tmpmail.org",
    "discard.email", "mailcatch.com", "inboxbear.com", "burnermail.io",
]

COPY = {
    "en": {
        "dir": "ltr",
        "lang": "en",
        "title": "Before the demo starts",
        "sub": ("You'll be talking to a real assistant, out loud, for up to "
                "four minutes. Tell us where to reach you and it begins "
                "right away."),
        "email": "Email",
        "email_ph": "you@yourbusiness.com",
        # Under the field, where somebody reads it as they type the address,
        # rather than in the small print under the button. This is the notice
        # the reminder emails rest on
        # (ops/nurture-emails-brief-2026-12-20.md).
        #
        # CONSENT_VERSION is deliberately NOT bumped for it. The tick box and
        # its wording are unchanged, and the server 400s a consent_version it
        # has not been told about, which would shut the demo gate for
        # everybody. If the Dashboard wants the version to move because what
        # we showed at capture changed, it adds the new string first and the
        # two land together.
        "email_note": ("We'll email you about your receptionist. "
                       "Unsubscribe any time."),
        "phone": "Phone",
        "phone_opt": "optional",
        "consent": "Send me updates about VoiceCaptures",
        "submit": "Start the demo",
        "sending": "One moment…",
        "cancel": "Not now",
        "privacy": ('We use this to follow up about the demo. '
                    '<a href="/privacy/">How we handle your details</a>.'),
        "err_email": "Please enter an email address we can reach you at.",
        "err_bad": ("Something went wrong at our end. Try again, or email "
                    "hello@voicecaptures.com and a person will reply."),
        "err_disposable": ("That looks like a throwaway address. Please use "
                           "one you actually read — we only write about "
                           "the demo."),
        "err_phone": "That phone number doesn't look right. Leave it blank if you'd rather.",
        "err_net": ("We couldn't reach our end just now. Try again in a "
                    "moment, or email hello@voicecaptures.com and a person "
                    "will reply."),
        "err_busy": "There's already a demo running on this email. Finish that one first.",
        "err_cap": ("That's the demos for today on this email. Email "
                    "hello@voicecaptures.com and a person will pick it up."),
    },
    "fa": {
        "dir": "rtl",
        "lang": "fa",
        "title": "پیش از شروع دمو",
        "sub": ("شما تا چهار دقیقه با یک دستیار واقعی صحبت می‌کنید. "
                "ایمیلتان را بنویسید تا دمو همین حالا شروع شود."),
        "email": "ایمیل",
        "email_ph": "you@yourbusiness.com",
        "email_note": ("درباره منشی تلفنی‌تان برایتان ایمیل می‌فرستیم. "
                       "هر وقت خواستید لغو اشتراک کنید."),
        "phone": "شماره تماس",
        "phone_opt": "اختیاری",
        "consent": "خبرهای VoiceCaptures را برایم بفرستید",
        "submit": "شروع دمو",
        "sending": "یک لحظه…",
        "cancel": "الان نه",
        "privacy": ('از این اطلاعات برای پیگیری همین دمو استفاده می‌کنیم. '
                    '<a href="/privacy/">نحوه نگهداری اطلاعات شما</a>.'),
        "err_email": "لطفاً یک ایمیل بنویسید که به شما برسد.",
        "err_bad": ("مشکلی از سمت ما پیش آمد. دوباره امتحان کنید یا به "
                    "hello@voicecaptures.com ایمیل بزنید."),
        "err_disposable": ("این ایمیل موقتی به نظر می‌رسد. لطفاً ایمیلی "
                           "بنویسید که می‌خوانید — ما فقط درباره همین "
                           "دمو می‌نویسیم."),
        "err_phone": "این شماره درست به نظر نمی‌رسد. اگر ترجیح می‌دهید، خالی بگذارید.",
        "err_net": ("الان نتوانستیم به سرورمان وصل شویم. چند لحظه دیگر دوباره "
                    "امتحان کنید یا به hello@voicecaptures.com ایمیل بزنید."),
        "err_busy": "با این ایمیل یک دمو در حال اجراست. اول آن را تمام کنید.",
        "err_cap": ("سهم امروز این ایمیل تمام شد. به hello@voicecaptures.com "
                    "ایمیل بزنید تا یک نفر پیگیری کند."),
    },
}

CSS = """
/* ------------------------------------------------------- demo gate ----
   Emitted only with DEMO_GATE on. Prefixed dg- because this sheet lands in
   two very different pages -- index.html and the Persian page, which has
   its own RTL layer -- and a short class name would collide with one of
   them sooner or later.

   A native <dialog>: focus trapping, Escape, and the top layer come with
   it, and every one of those is a thing a hand-rolled modal gets wrong. */
.dg[open]{position:fixed;inset:0;width:100%;max-width:none;height:100%;
  max-height:none;margin:0;padding:0;border:0;background:transparent;
  display:flex;align-items:center;justify-content:center;overflow:auto}
.dg::backdrop{background:rgba(13,23,41,.55);backdrop-filter:blur(2px)}
.dg-card{background:#fff;border-radius:24px;padding:28px;width:100%;
  max-width:420px;margin:16px;box-shadow:0 24px 60px rgba(13,23,41,.26);
  font-family:inherit;color:#0D1729;text-align:start}
.dg-card h2{margin:0 0 8px;font-size:23px;font-weight:800;
  letter-spacing:-.02em;line-height:1.25}
.dg-sub{margin:0 0 20px;font-size:14.5px;line-height:1.6;color:#44506A}
.dg-f{display:block;margin-bottom:14px}
.dg-f span{display:block;font-size:13px;font-weight:700;margin-bottom:6px}
.dg-f em{font-style:normal;font-weight:500;color:#6B7689}
.dg-f input{width:100%;box-sizing:border-box;font:inherit;font-size:16px;
  padding:12px 14px;border:1px solid #D8DEE9;border-radius:10px;
  background:#fff;color:inherit}
.dg-f input:focus-visible{outline:2px solid #2563EB;outline-offset:1px;
  border-color:#2563EB}
.dg-c{display:flex;gap:10px;align-items:flex-start;margin:4px 0 18px;
  font-size:14px;line-height:1.5;cursor:pointer}
.dg-c input{margin:2px 0 0;width:18px;height:18px;flex:0 0 auto}
.dg-go{width:100%;font:inherit;font-size:16px;font-weight:700;color:#fff;
  background:#2563EB;border:0;border-radius:999px;padding:14px 20px;
  cursor:pointer}
.dg-go:hover{background:#1D4FD7}
.dg-go:disabled{opacity:.6;cursor:default}
.dg-go:focus-visible{outline:2px solid #2563EB;outline-offset:2px}
.dg-no{display:block;width:100%;margin-top:10px;font:inherit;font-size:14px;
  color:#6B7689;background:none;border:0;padding:8px;cursor:pointer}
.dg-no:hover{color:#0D1729}
.dg-p{margin:16px 0 0;font-size:12.5px;line-height:1.55;color:#6B7689}
/* Sits with the email field it belongs to, not with the small print at the
   bottom of the card: a notice somebody reads after pressing the button is
   not a notice. */
.dg-note{margin:6px 0 0;font-size:12.5px;line-height:1.5;color:#6B7689}
.dg-p a{color:inherit;text-decoration:underline}
/* The error sits above the button, in the reading order a screen reader
   follows, and is announced when it appears rather than only coloured. */
.dg-e{margin:0 0 14px;font-size:14px;line-height:1.5;color:#B42318;
  background:#FEF3F2;border-radius:10px;padding:10px 12px}
.dg-e[hidden]{display:none}
.dg-hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
@media (max-width:480px){
  .dg-card{padding:22px 20px;border-radius:20px;margin:12px}
  .dg-card h2{font-size:20px}
}
@media (prefers-reduced-motion:no-preference){
  .dg[open] .dg-card{animation:dg-in .18s ease-out}
  @keyframes dg-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
}
"""


def _markup(c: dict) -> str:
    """The dialog, built in the page rather than in JS.

    In the markup it can be read, translated and reviewed like the rest of
    the page. It ships hidden and is only ever opened by script, so a
    visitor without JavaScript sees nothing -- which is right, because
    without JavaScript there is no demo to gate.
    """
    return f"""
<dialog class="dg" id="dg" aria-labelledby="dg-t" dir="{c['dir']}" lang="{c['lang']}">
  <form class="dg-card" id="dg-form" method="dialog">
    <h2 id="dg-t">{c['title']}</h2>
    <p class="dg-sub">{c['sub']}</p>
    <p class="dg-e" id="dg-err" role="alert" hidden></p>
    <label class="dg-f">
      <span>{c['email']}</span>
      <input type="email" name="email" id="dg-email" required
             autocomplete="email" inputmode="email"
             placeholder="{c['email_ph']}" dir="ltr"
             aria-describedby="dg-email-note">
    </label>
    <p class="dg-note" id="dg-email-note">{c['email_note']}</p>
    <label class="dg-f">
      <span>{c['phone']} <em>({c['phone_opt']})</em></span>
      <input type="tel" name="phone" id="dg-phone" autocomplete="tel" dir="ltr">
    </label>
    <label class="dg-c">
      <input type="checkbox" name="consent" id="dg-consent">
      <span>{c['consent']}</span>
    </label>
    <div class="dg-hp" aria-hidden="true">
      <label>Company<input type="text" name="company" id="dg-company"
             tabindex="-1" autocomplete="off"></label>
    </div>
    <button type="submit" class="dg-go" id="dg-go">{c['submit']}</button>
    <button type="button" class="dg-no" id="dg-no">{c['cancel']}</button>
    <p class="dg-p">{c['privacy']}</p>
  </form>
</dialog>
"""


SCRIPT = """
<script>
/* The demo gate. One fetch to our own endpoint, no third-party anything.

   window.vcGate(run) is the whole interface: it either runs the demo now,
   because this browser has been through the gate before, or it opens the
   form and runs it after a successful submit. Both pages route their start
   button through it, so neither needs to know any of this. */
(function(){
  "use strict";
  var CFG = __CFG__;
  var dlg = document.getElementById("dg");
  var form = document.getElementById("dg-form");
  if (!dlg || !form) return;

  var errEl = document.getElementById("dg-err");
  var go = document.getElementById("dg-go");
  var email = document.getElementById("dg-email");
  var phone = document.getElementById("dg-phone");
  var consent = document.getElementById("dg-consent");
  var company = document.getElementById("dg-company");
  var pending = null;      // what to run once the gate is passed

  /* With script running, this form does its own checking, so the messages
     are ours and read the same in every browser -- and in Persian on the
     Persian page, which a browser's built-in validation would not be. The
     required/type attributes stay on the fields: they still describe the
     field to assistive tech and to the keyboard. */
  form.noValidate = true;

  /* Remembering the visitor. localStorage rather than sessionStorage: a new
     tab is not meant to be a way of being asked again, and being asked twice
     in one visit is the annoyance this is trying to avoid. Every access is
     wrapped -- it throws outright in Safari's private mode and wherever site
     data is blocked, and a demo that will not start because of a storage
     preference is a worse outcome than asking someone twice. */
  var KEY = "vc-demo-gate";
  function known(){
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || "null");
      return (v && typeof v.email === "string" && v.email) ? v : null;
    } catch (e) { return null; }
  }
  function remember(v){
    try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) {}
  }

  /* The id that ties this browser's next call to the form it just filled in.
     talk.js and the Persian page ask for it when they start the call and
     hand it to Vapi as metadata, so the end-of-call report arrives at the
     server already knowing whose demo it was. Without it the server would be
     matching calls to people by timestamp, which stops being true the moment
     two visitors start a demo at once. */
  var session = null;
  window.vcGateMeta = function(){
    if (!session) return null;
    return { metadata: { gate_session: session, gate_page: CFG.page } };
  };

  function say(msg){
    errEl.hidden = !msg;
    errEl.textContent = msg || "";
  }

  function looksLikeEmail(v){
    var at = v.indexOf("@");
    return at > 0 && v.indexOf(".", at) > at + 1 && !/\\s/.test(v)
      && v.length < 255;
  }
  function disposable(v){
    var d = v.slice(v.lastIndexOf("@") + 1).toLowerCase();
    for (var i = 0; i < CFG.disposable.length; i++){
      // the domain itself or a subdomain of it
      if (d === CFG.disposable[i] || d.endsWith("." + CFG.disposable[i])) return true;
    }
    return false;
  }
  /* Deliberately loose. A phone number is optional here, and refusing a real
     one because it is written in a way we did not think of costs us a lead
     for nothing. */
  function looksLikePhone(v){
    return /^[0-9+().\\-\\s]{7,24}$/.test(v);
  }

  function open(run){
    pending = run;
    say("");
    go.disabled = false;
    go.textContent = CFG.copy.submit;
    if (typeof dlg.showModal === "function") dlg.showModal();
    else dlg.setAttribute("open", "");     // very old browsers: still usable
    setTimeout(function(){ try { email.focus(); } catch (e) {} }, 30);
  }
  function close(){
    pending = null;
    try { dlg.close(); } catch (e) { dlg.removeAttribute("open"); }
  }

  /* An error is about what was submitted. The moment they change it, it is
     stale: leaving it up under a field they have just fixed reads as a
     verdict on what they are typing now. */
  email.addEventListener("input", function(){ say(""); });
  phone.addEventListener("input", function(){ say(""); });

  document.getElementById("dg-no").addEventListener("click", close);
  // Escape closes a native dialog on its own; make sure it drops the pending
  // run too, so a later click does not start a demo nobody asked for.
  dlg.addEventListener("close", function(){ pending = null; });

  form.addEventListener("submit", function(e){
    e.preventDefault();
    // A filled honeypot is a bot. Behave exactly as if it worked and send
    // nothing: telling it that it was caught only teaches it.
    if (company.value){ close(); return; }

    var v = (email.value || "").trim();
    var p = (phone.value || "").trim();
    if (!looksLikeEmail(v)) { say(CFG.copy.err_email); email.focus(); return; }
    if (disposable(v))      { say(CFG.copy.err_disposable); email.focus(); return; }
    if (p && !looksLikePhone(p)) { say(CFG.copy.err_phone); phone.focus(); return; }

    var body = { email: v, consent: !!consent.checked };
    if (p) body.phone = p;
    /* Campaign attribution from attr.js, under the same keys the links
       carry. Absent when nothing brought them in, rather than an empty
       object the server would have to tell apart from a real one. */
    var attr = window.vcAttr && window.vcAttr.get();
    if (attr) body.utm = attr;

    say("");
    go.disabled = true;
    go.textContent = CFG.copy.sending;
    submit(body, fail);
  });

  /* The one place that talks to the endpoint. Both the form and the silent
     returning-visitor path go through it, so they cannot drift apart in
     what they send or in how they read an answer back. */
  function submit(extra, onFail){
    var body = {
      consent_version: CFG.consent_version,
      page: CFG.page,
      lang: CFG.lang,
      source: "website"
    };
    for (var k in extra) if (extra.hasOwnProperty(k)) body[k] = extra[k];

    var done = false;
    var timer = setTimeout(function(){ if (!done) onFail("net"); }, 12000);

    fetch(CFG.endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      mode: "cors"
    }).then(function(r){
      return r.json().catch(function(){ return {}; }).then(function(j){
        return { status: r.status, body: j };
      });
    }).then(function(res){
      done = true; clearTimeout(timer);
      if (res.status >= 200 && res.status < 300){
        session = (res.body && res.body.session_id) || null;
        if (body.email) remember({ email: body.email, at: Date.now(),
                                   consent: !!body.consent });
        var run = pending;
        close();
        if (run) run();
        return;
      }
      // The server is the one that knows about everyone, so its reasons win.
      var reason = (res.body && res.body.reason) || "";
      if (res.status === 429 && reason === "active_session") return onFail("busy");
      if (res.status === 429) return onFail("cap");
      if (res.status === 400 && reason === "disposable_email") return onFail("disposable");
      /* Only the server saying the email is the problem makes it the
         email's problem. A 400 for anything else -- a field we got wrong, a
         consent_version it does not know -- used to read as "Please enter an
         email address we can reach you at." under a perfectly good address,
         which sends the visitor off to fix something that is not broken. */
      if (res.status === 400 &&
          /email/.test(reason) && !/disposable/.test(reason)) return onFail("email");
      if (res.status === 400) return onFail("bad");
      onFail("net");
    }).catch(function(){
      done = true; clearTimeout(timer);
      onFail("net");
    });
  }

  function fail(kind){
    go.disabled = false;
    go.textContent = CFG.copy.submit;
    if (kind === "net" && CFG.fail_open){
      /* Configured to let people through when our end is unreachable. The
         lead is lost either way; this way the demo is not. */
      var run = pending;
      close();
      if (run) run();
      return;
    }
    say(CFG.copy["err_" + kind] || CFG.copy.err_net);
  }

  /* The interface both pages use.

     A visitor this browser already knows is not asked again, but a session
     id is still fetched for them -- silently, before the call starts -- so
     that every demo is attributable and the one-at-a-time limit stays
     honest. Without it a returning visitor's call reaches the server with
     no way back to a person except a timestamp.

     If that silent fetch is refused, the form opens carrying the reason,
     with the email filled in. The form appears only when there is something
     to say, which is the only time it is worth the interruption. */
  window.vcGate = function(run){
    var who = known();
    if (!who) { open(run); return; }
    pending = run;
    /* The consent they gave last time travels with them. The brief says an
       absent `consent` on the returning path means "carry the earlier row's
       value forward", but the endpoint has been refusing those with
       consent_missing, and an argument about whose job that is costs a demo
       every time somebody comes back. Sending what they actually answered is
       true either way. */
    submit({ email: who.email, returning: true, consent: !!who.consent },
           function(reason){
      if (reason === "net" && CFG.fail_open){
        // Configured to let people through when our end is unreachable.
        // Interrupting a returning visitor with a form would be the worst
        // of both: no lead captured and a demo they did not get.
        pending = null;
        run();
        return;
      }
      // Refused, or unreachable and failing closed: say so, with the email
      // already in place so the only thing left to do is press the button.
      open(run);
      email.value = who.email;
      say(CFG.copy["err_" + reason] || CFG.copy.err_net);
    });
  };

  /* Both pages now call window.vcGate themselves, at the one place where a
     call is STARTED -- talk.js's begin() here, go's click handler on the
     Persian page. The gate used to wrap window.vcTalk instead, which was
     wrong twice over: a click during a live call means "stop", and wrapping
     put the form in front of somebody mid-sentence; and the panel's own
     Start button calls start() directly, so it never went through the
     wrapper at all and ran the demo ungated. */
})();
</script>
"""


def block(lang: str, host: str, page: str) -> str:
    """The whole gate: styles, dialog and script, for one page.

    lang         "en" or "fa", picking the copy and the direction.
    host         the self-serve origin, e.g. https://build.voicecaptures.com
    page         what to report this submission as: "home" or "/persian"
    """
    c = COPY[lang]
    cfg = {
        "endpoint": host + ENDPOINT_PATH,
        "consent_version": CONSENT_VERSION,
        "page": page,
        "lang": lang,
        "fail_open": FAIL_OPEN,
        "disposable": DISPOSABLE,
        "copy": {k: v for k, v in c.items()
                 if k.startswith("err_") or k in ("submit", "sending")},
    }
    script = SCRIPT.replace("__CFG__", json.dumps(cfg, ensure_ascii=False))
    return (START + f"<style>{CSS}</style>\n{_markup(c)}\n{script}" + END)


# Markers, so a rebuild REPLACES the block rather than skipping it because
# one is already there. index.html is patched in place and committed, so
# without this an edit to this module would never reach a page that had been
# built once already -- which it did, and cost a confusing half hour.
# The markers own the whitespace around the block, so what strip() removes is
# exactly what block() inserted. Without that each rebuild left the newline
# behind and the file grew by one byte a time -- invisible, until a test
# compared two builds.
START = "\n<!--demo-gate:start-->\n"
END = "\n<!--demo-gate:end-->\n"


def strip(src: str) -> str:
    """Remove a previously injected block, if any."""
    while START in src and END in src:
        a = src.index(START)
        b = src.index(END) + len(END)
        src = src[:a] + src[b:]
    return src
