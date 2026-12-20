# The review ask: the Dashboard's routes, as the page uses them

`dashboard/review-reward.js` is the only file that talks to these. Read off
TorontoLeads `reviews.js` on 20 December 2026, after the routes landed
(#308); this file follows that one, not the other way round.

Who is asked, when they are asked again, crediting the minutes, the approval
queue and the website feed are all the Dashboard's. Nothing in the website
repo decides any of them, and nothing here is remembered between visits.

## GET /api/dashboard/v2/review

Once per page load, after the dashboard has answered and the visitor is known
to be signed in.

```json
{
  "show": true,
  "reward_minutes": 50,
  "disclosure": "Received bonus minutes for leaving a review.",
  "consent": { "version": "2026-12-16.1", "text": "I agree that VoiceCaptures may publish this review…" },
  "prefill": { "display_name": "", "business_name": "The BBQ" },
  "limits": { "testimonial": 1000, "photo_mb": 1, "photo_types": ["image/png", "image/jpeg", "image/webp"] },
  "copy": { "title": "…", "body": "…" }
}
```

- **`show` is the whole answer.** The server says `show: false` to a customer
  who has already reviewed (`submitted: true`, with a `status`), one who
  dismissed it (`dismissed: true`) and one who is not eligible yet, and the
  page draws nothing for all three without caring which. A 404 — the
  Dashboard's `FEATURE_REVIEW_REWARD` off — is the same thing.
- `consent.text` is rendered exactly as sent, and `consent.version` goes back
  with the submission. The server refuses a version it did not send, which is
  what makes the record mean something.
- `disclosure` is shown under the consent line, before somebody agrees rather
  than after.
- `limits` drives the textarea's cap and the photo's type and size, so the
  rules are written once, on the server.
- `copy.title` and `copy.body` override the client's fallbacks, so the ask can
  be reworded without a website deploy. The fallbacks say the minutes come
  whatever the review says, and a test fails the build if any of them start
  asking for a good one.

## POST /api/dashboard/v2/review

```json
{
  "rating": 2,
  "testimonial": "It answers when I cannot. The hours took a week to get right.",
  "display_name": "Sam Patel",
  "business_name": "The BBQ",
  "city": "Toronto",
  "photo": { "type": "image/png", "data": "<base64, no data: prefix>" },
  "consent": true,
  "consent_version": "2026-12-16.1"
}
```

`city` and `photo` are left out when empty. `rating` is 1–5 and is never a
condition of the reward: the same button sends a one and a five, and the
customer is told the same thing afterwards.

**201** `{ ok, id, minutes_credited, message }` — `message` is shown as sent,
and the minutes meter is reloaded straight after, since the allowance has
just changed. **400/409** `{ error }` is shown as it came and the button
comes back; the server owns those sentences ("You've already left a review.
Thank you!", "Choose 1 to 5 stars.").

## POST /api/dashboard/v2/review/dismiss

Empty body. Sent when the customer closes the ask or presses "Not now". The
card goes at once, without waiting for the answer: the Dashboard's record is
what stops the next ask, and somebody who said no should not watch a spinner.

## Not the website's

`GET /api/dashboard/admin/reviews` is the approval queue. Amir works it in
the Dashboard's own admin, and the website only reads the far end of it —
`reviews/approved.json`, rendered by `testimonials.py` with the disclosure
line.
