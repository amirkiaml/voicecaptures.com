# Launch day: every flag on this site, what it moves, and how to put it back

Last checked against `main` on 18 December 2026 (demo gate and modular billing on).

Every flag here is a **build flag**, not a runtime switch. Nothing on the live
site reads an environment variable: the flag changes what the build writes
into the committed HTML, and GitHub Pages serves whatever is committed on
`main`. So flipping a flag means *run the build with it, commit the result,
push*, and rolling back means *rebuild without it and commit*, or revert that
commit. There is no switch to flick in a hosting panel, and nothing to redeploy.

Two consequences worth holding on to:

- **A flag that is on and a build that is not run are the same as off.** The
  flag only affects a build you actually run.
- **Rollback is a git operation**, which means it is instant, reviewable, and
  can be done from a phone (`git revert`). That is the point of doing it this
  way.

## The order to flip them

Each one stands on its own, but three of them wait on something outside this
repo. Suggested order, least coupled first:

| # | Flag | Waits on |
|---|---|---|
| 1 | `TESTIMONIALS` | an approved review in the feed |
| 2 | `ANNOUNCEMENTS` | the Dashboard's `FEATURE_ANNOUNCEMENTS` |
| — | `MODULES_BILLING_VIEW` | **already on, 18 Dec 2026** |
| 4 | `DASHBOARD_MODULES` | the Dashboard's `DASHBOARD_MODULES` |
| — | `DEMO_GATE` | **already on, 17 Dec 2026** |
| 6 | `MODULAR_PRICING` | the backend selling modules, and Stripe prices |
| — | `DASHBOARD_SITE_LOOK` | **already on, 20 Dec 2026** |

`MODULAR_PRICING` is last because it is the only one a visitor cannot miss.

---

## 1. `TESTIMONIALS` — customer reviews on the home page

```bash
TESTIMONIALS=1 python3 build.py
git add -A && git commit -m "Testimonials on" && git push
```

**What moves:** a "What customers say" section on `index.html`, above the
contact form, built from `reviews/approved.json`. Three cards per row on
desktop, stacked on a phone. Every card carries "Received bonus minutes for
leaving a review."

**Flipped on 20 December 2026**, ahead of the first review rather than
because of one: nothing has cleared the approval queue yet. `TESTIMONIALS=1`
is the default now; the command above is for a preview.

**What it still needs:** the approved review itself, in
`reviews/approved.json`. The website reads its own committed copy of the feed
and never fetches the dashboard at build time, and that copy is still the
empty one. With an empty feed the build writes **nothing** — no heading, no
empty card — so the flag being on changes nothing visible until a review is
written into that file. There is no sync for it yet, the way
`pricing/modules-catalog.json` has `catalog-sync.yml`.

**Check it worked:** `git diff --stat` shows `index.html`, and the page has one
`<!--testimonials:start-->` marker.

**Roll back:** `TESTIMONIALS=0 python3 build.py`, which now takes a published
section back out rather than leaving it where it is, then commit. Or
`git revert`. Taking a single review down is not a rollback — remove it from
`reviews/approved.json` and rebuild, and the section disappears by itself
when the last one goes.

## 1b. `REVIEW_REWARD` — the review ask on the dashboard

**On since 20 December 2026: it defaults to **on** in `review_reward.py`.**
The command below is for a preview or for the way back.

```bash
REVIEW_REWARD=1 python3 build.py
git add -A && git commit -m "Review ask on" && git push
```

**What moves:** a mount, a stylesheet and a `<script>` tag in
`dashboard/index.html`, above every card, plus one `loadReviewAsk()` call
after `loadV2()`. Both dashboards, modular and legacy: the same page serves
both and both are asked on the same terms.

**What it needs first:** the Dashboard's own `FEATURE_REVIEW_REWARD`. The
three routes are live (TorontoLeads #308) and the client is written against
them (`docs/review-reward-contract.md`). While that flag is off every GET is
a 404 and the page draws nothing, so the two can be turned on in either
order.

**Check it worked:** `git diff --stat` shows `dashboard/index.html`, and the
page has one `<!--review-reward:start-->` marker.

**Roll back:** `REVIEW_REWARD=0 python3 build.py`, which takes a published ask
back out, then commit. Or `git revert`.

## 2. `ANNOUNCEMENTS` — product news on the legacy dashboard

```bash
ANNOUNCEMENTS=1 python3 build.py
git add -A && git commit -m "Announcements on" && git push
```

**What moves:** about 40 lines into `dashboard/index.html` — a mount point, a
stylesheet and a `<script>` tag for `dashboard/announcements.js`, plus one call
in `load()`. Legacy and hand-built lines then see the announcements sent to the
"Legacy and hand-built lines" audience: a dismissible banner and a What's new
list.

**What it needs first:** nothing, strictly. While the Dashboard's
`FEATURE_ANNOUNCEMENTS` is off the endpoint 404s and the page renders nothing
and says nothing, so this can go on before they do. It is only *visible* once
they turn theirs on and publish something.

**Check it worked:** sign in to `/dashboard/`, and the network tab shows one
`GET /api/dashboard/v2/announcements` per page load.

**Roll back:** `git revert`. Nothing is stored in the browser, so there is no
state to clear.

## 3. `MODULES_BILLING_VIEW` — Billing for a customer on modules

*Lands with PR #174; the commands below work once that is merged.*

**Flipped on 18 December 2026.** `MODULES_BILLING_VIEW` defaults to **on**: the
card is in the committed page, and the default is what stops the next
ordinary build from stripping it back out. To take it down without reverting:

```bash
MODULES_BILLING_VIEW=0 python3 build.py
git add -A && git commit -m "Modular billing off" && git push
```

That really does remove it now. Until today a build with the flag off
*skipped* the injection rather than undoing it, so `=0` left whatever was
already committed in place — the documented way down did not work, for this
flag or for `DEMO_GATE`. Both strip when their flag is off.

**What moves:** about 27 lines into `dashboard/index.html` — the stylesheet,
the `<script>` tag for `dashboard/billing-modular.js` and one call inside
`renderV2Bill()`. A customer on modules then sees what they pay for, the
total with tax named, the minute packs and Manage my plan, in place of a card
that had a usage meter and little else.

**What it needed first:** the Dashboard's own `MODULES_BILLING_VIEW` (their
#277) and `FEATURE_MINUTE_PACKS` (their #273) — both on. Without them the
payload carries neither `modular` nor `minutePacks` and the card renders
nothing, which is also why it was safe to flip.

**Who is affected:** only customers whose billing payload carries `modular`.
`tests/modules-billing-flip.test.js` builds the page both ways and renders the
same payloads through each: for Business Lite, Personal, a hand-built line, a
trial and legacy, the Billing card is byte-identical.

**Check it worked:** a modular customer's Billing card shows "What you pay for"
with amounts in their own currency; a Lite customer's card is unchanged.

**Roll back:** `git revert`. Nobody is mid-purchase in this code: the buy
button hands off to Stripe, which does not care what the page says.

## 4. `DASHBOARD_MODULES` — the Modules card on the dashboard

```bash
DASHBOARD_MODULES=1 python3 build.py
git add -A && git commit -m "Modules card on" && git push
```

**The flag has the Dashboard's name on purpose.** Their `modules-dashboard.js`
reads `DASHBOARD_MODULES` too, and with theirs off both routes 404. One name,
one switch to think about — but two places to set it.

**What moves:** the Modules card, its stylesheet and the `<script>` tag for
`dashboard/modules.js` go into `dashboard/index.html`, plus one call in
`load()`. A modular customer then sees every module with its price in their own
currency, which ones are on their line, and can tick or untick to **ask** for a
change. It also turns on the "See and change your modules" link in the Billing
card, which is drawn only when this card is on the page.

**It is not a shop.** The POST files a change request that Amir applies by hand
— the Dashboard's own TODO says self-service add and remove, with proration and
the consent step, is a later PR. The card says so, and after a request is sent
it goes back to showing what is actually on the line rather than what was asked
for.

**What it needs first:** the Dashboard's `DASHBOARD_MODULES`. Safe before it:
their 404 leaves the card hidden, as do `{ shown: false }` for a plan customer
and `{ v2: false }` for a legacy line.

**Check it worked:** a modular customer's dashboard shows "Your modules" under
Billing; a Lite customer's does not.

**Roll back:** `git revert`. Requests already filed are in their queue and are
not affected — they are Amir's to apply or ignore.

## 5. `DEMO_GATE` — the form in front of the demo

**Flipped on 17 December 2026.** `DEMO_GATE` now defaults to **on**: the gate
is in the committed pages, and the default is what stops the next ordinary
build — a copy edit, a new sector page — from stripping it back out without a
word. To take it down without reverting:

```bash
DEMO_GATE=0 python3 build.py          # home page
DEMO_GATE=0 python3 build_persian.py  # /persian
git add -A && git commit -m "Demo gate off" && git push
```

**Both commands, either direction.** The Persian page is built by its own
script: running only the first leaves `/persian` out of step with the home
page.

**What moves:** ~334 lines into `index.html` and ~339 into `persian/index.html`
(the privacy page's demo paragraph is published already and is NOT part of
this flip — it has to be live before the collecting starts, not in the same
commit):
a dialog asking for an email, an optional phone number and an optional consent
tick, in English and in Farsi. The demo does not start until the endpoint
accepts the submission. A returning visitor is remembered and not asked again.

**What it needs first:** the self-serve `/demo-gate` endpoint live with its own
flag on. Until then every visitor is refused and **nobody can try the demo** —
this is the one flag that can cost you leads if it goes first. Flip the
endpoint on, test it, then flip this.

**The companion flag, `DEMO_GATE_FAIL_OPEN`:** off by default, meaning a
visitor whose submission fails sees an error and can retry. On means nobody is
ever refused a demo because the server had a bad minute, and the lead is lost
silently instead. It is a product call. Leave it off unless the endpoint
proves flaky in the field.

**Check it worked:** open the home page in a private window — the demo asks for
an email first, and `hello@voicecaptures.com` gets a note when the call ends.
Then do the same on `/persian`, in Farsi.

**Roll back:** `git revert`. Submissions already made stay in the self-serve
database under their own 12-month retention; the website holds none of it.

## 6. `MODULAR_PRICING` — the calculator in place of the plan grid

**Flipped at the launch on 19 December 2026: it now defaults to **on**.** It
was one line, then two builds. In `build-pages.py`:

```python
MODULAR_PRICING_DEFAULT = True      # was False
```

then

```bash
python3 build-pages.py   # writes the pages
python3 build.py         # then guards them, feed, schema
git add -A && git commit -m "Modular pricing on" && git push
```

**Why the line and not just `MODULAR_PRICING=1`:** this page is *generated*.
A flag-on build committed with the default left off lasts until the next
build of any kind — a copy edit anywhere on the site rewrites
`pricing/index.html` back to the plan grid. `MODULAR_PRICING=1` in the
environment is for previewing without committing; `MODULAR_PRICING=0` forces
the old page back once the default is on.

**Both commands, in this order.** `build.py` does not build the pages: run it
alone and it will happily guard the old ones and tell you nothing.

**What moves — the largest flag here, eight files:**

| File | Off | On |
|---|---|---|
| `pricing/index.html` | Personal / Lite / Pro grid, CAD | the calculator, USD with a CAD switch |
| pricing structured data | three CAD plan Offers | one USD Offer, the base line |
| `products.csv` (the ChatGPT feed) | three CAD rows, `["CA"]` | one row, `19.00 USD`, `["CA","US"]` |
| `index.html` | `areaServed` Canada | Canada + United States |
| five sector pages | `areaServed` Canada, "in Canada" | Canada + United States, "in Canada or the US" |

**What it needs first:** the backend actually selling modules, Stripe prices
matching the catalog's CAD figures, and self-serve reading `?modules=` and
`&minutes=` from the calculator's trial button. The page is the shop window;
everything behind it has to be open.

**Check it worked:** `/pricing/` shows the calculator, the currency switch
defaults to CAD on a Canadian browser, and the trial button carries the chosen
modules into self-serve.

**Roll back:** `git revert` the commit. This is the flag most worth reverting
rather than rebuilding, because it moves eight files at once and a revert puts
all eight back together.

---

## 7. `DASHBOARD_SITE_LOOK` — the dashboard in the website's look

**Flipped on 20 December 2026.** `DASHBOARD_SITE_LOOK` defaults to **on**
(`DEFAULT = True` in `dashboard_look.py`), so a plain build keeps it.

```bash
DASHBOARD_SITE_LOOK=0 python3 build.py   # the way down
```

**What moves:** one `<script>` tag for `dashboard/site-look.js` goes into
`dashboard/index.html`, just ahead of `layout-v2.js`. It is visual only: no
request, no new words, every button doing what it did. It is built one page
at a time; so far **Billing**, for a customer on modules only: the /pricing
palette and type, the "Add to your line" rows grouped as /pricing groups them
(price and Add on each card), "What you pay for" as the /pricing summary
panel, and one "Manage my plan" (the one at the top). Legacy clients, Lite and
Pro customers and CReATe have no modular card, so their Billing is unchanged
(the test compares it pixel for pixel).

**What it needs first:** nothing outside this repo.

**Check it worked:** The BBQ's Billing shows the grouped cards; Over The
Vines' Billing looks exactly as before.

**Roll back:** `DASHBOARD_SITE_LOOK=0 python3 build.py` (or `git revert`): the
tag comes out again and the page is byte for byte the committed one.

## /demo/ is a redirect, not a 301

`/demo/` sends people to `build.voicecaptures.com`, keeping `?src=` so we still
know which of the twenty links on this site brought them.

It is a **meta refresh plus a script**, not a real redirect: GitHub Pages serves
static files and cannot send a `301` header. That is fine for people — the
script fires immediately and carries the query string — but a crawler treats it
as a weak signal, which is why the page also carries `rel="canonical"` and
`noindex,follow`, and why `/demo/` is out of the sitemap.

**To make it a real 301**, add a redirect rule at the edge (Cloudflare →
the voicecaptures.com zone → Rules → Redirect Rules):

- When: `URI Path` equals `/demo/` (and `/demo`)
- Then: Static redirect to `https://build.voicecaptures.com/`, status **301**,
  **Preserve query string: on**

Then this page never gets served, and `tests/demo-redirect.test.js` keeps the
fallback honest for as long as it is the only thing standing.

## Flags that are not launch switches

- `MODULES_CATALOG` — points the build at another catalog file. For tests and
  dry runs. Never set in a real build.
- `REVIEWS_FEED` — the same, for the reviews feed.

## The dependency map in one place

| This flag | is useless until | and is harmless before it |
|---|---|---|
| `TESTIMONIALS` | a review is approved and in the feed | yes — no reviews, no section |
| `ANNOUNCEMENTS` | the Dashboard's `FEATURE_ANNOUNCEMENTS` | yes — a 404 renders nothing |
| `MODULES_BILLING_VIEW` | *on since 18 Dec 2026* | n/a — it is on; `MODULES_BILLING_VIEW=0` takes it down |
| `DASHBOARD_MODULES` | the Dashboard's `DASHBOARD_MODULES` | yes — a 404 leaves the card hidden |
| `DEMO_GATE` | *on since 17 Dec 2026* | n/a — it is on; `DEMO_GATE=0` takes it down |
| `MODULAR_PRICING` | modules sellable end to end | **no — it is the whole pricing page** |

## Before you flip anything

```bash
for t in tests/*.test.js; do node "$t" > /dev/null || echo "FAIL $t"; done
```

Every test runs against both states of every flag it covers, so a green suite
means the flag-on page is the one that was tested, not a guess.
