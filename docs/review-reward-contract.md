# The review ask: what the website expects from the Dashboard

The dashboard page at voicecaptures.com/dashboard/ draws the review ask and
the form behind the `REVIEW_REWARD` build flag (off until these answer).
`dashboard/review-reward.js` is the only file that talks to these routes.

**This shape is the website's proposal, not an agreed contract.** It is
written from ops/queued-review-reward-announcements-2026-12-14.md part A and
modelled on the announcements routes. If the Dashboard already has routes for
this, send them and the client changes in one place; nothing else on the page
depends on them.

The customer's own dashboard is the only thing described here. Who is asked,
when they are asked again, crediting the minutes, the approval queue and the
website feed are all the Dashboard's, and nothing in the website repo decides
any of them.

## GET /api/dashboard/v2/review

Called once per page load, after the dashboard has answered and the visitor
is known to be signed in.

```json
{
  "shown": true,
  "state": "eligible",
  "reward_minutes": 50,
  "consent": {
    "version": "review-2026-12-14",
    "text": "I agree that VoiceCaptures may publish this review with my name and business name on its website and social media. I can ask for it to be removed at any time."
  },
  "prefill": { "display_name": "Sam Patel", "business_name": "The BBQ", "city": "Toronto" },
  "copy": { "title": "…", "sub": "…", "open": "…", "submit": "…" }
}
```

- `shown: false`, **404**, or any error: nothing is drawn and nothing is said.
  While `FEATURE_REVIEW_REWARD` is off every customer's GET is a 404, and an
  error on a dashboard is worse than silence.
- `state`: `eligible` draws the ask; `submitted` and `dismissed` draw nothing.
  The website does not remember either: the Dashboard owns "asked once, one
  reminder after seven days, never after a dismiss".
- `consent.text` is rendered exactly as sent, and `consent.version` goes back
  with the submission. The page never writes this sentence itself, so what a
  customer agreed to is what was recorded.
- `copy` is optional. Every key overrides the client's fallback wording, so
  the ask can be reworded without a website deploy. **The fallbacks say the
  minutes come whatever the review says, and a test fails the build if any of
  them start asking for a good one.**

## POST /api/dashboard/v2/review

```json
{
  "rating": 2,
  "quote": "It answers when I cannot. The hours took a week to get right.",
  "display_name": "Sam Patel",
  "business_name": "The BBQ",
  "city": "Toronto",
  "consent": { "version": "review-2026-12-14" }
}
```

`city` is left out when empty. `rating` is 1–5 and is never a condition of
the reward: the same button sends a one and a five, and the customer is told
the same thing afterwards.

On success:

```json
{ "ok": true, "minutes_added": 50, "title": "Thank you", "message": "…", "reload": false }
```

`message` is shown as sent. The minutes meter is reloaded straight after, so
the page is not left showing an allowance that has just changed. Any other
status shows `error` as it came, and the button comes back.

## POST /api/dashboard/v2/review/dismiss

Empty body. Sent when the customer closes the ask or presses "Not now". The
card goes at once, without waiting for the answer: the Dashboard's record of
it is what stops the next ask, and a customer who said no should not watch a
spinner.

## Not built, on purpose

- **The optional photo or logo** in the brief. It needs an upload route and a
  size and type policy, and neither exists. `TODO(owner)` in the client.
- **Anything about publishing.** Approval, the queue and the website feed are
  the Dashboard's; the website reads `reviews/approved.json` at build time and
  renders the disclosure line itself.
