#!/usr/bin/env python3
"""Generate products.csv, the product feed ChatGPT's business hub reads.

Hosted rather than uploaded on purpose. An uploaded file is a copy of the
prices that someone has to remember to replace; this one is generated from
pricing_data, the same source the website renders from, so a price change
reaches the feed on the next build and cannot silently disagree with
/pricing/.

Format is OpenAI's product feed spec: uncompressed CSV with a header row,
UTF-8, one product per row.
https://developers.openai.com/commerce/specs/file-upload/products

Two things the spec forces:

  - price is required and must be a positive amount, so Enterprise is NOT
    in this feed. It is quoted on a call and has no published number, and
    inventing one to satisfy a required field would put a price in front of
    customers that exists nowhere else.

  - image_url must be a direct JPEG or PNG. The site's photography is WebP,
    which the spec does not accept, so the feed has its own images.

Annual plans are left out as separate rows: they are the same service at a
different billing period, and listing each plan twice makes a three-item
catalogue look like six products. The saving is named in the description.
"""
import csv
from pathlib import Path

import pricing_data

ROOT = Path(__file__).parent
SITE = "https://voicecaptures.com"
PRICING = f"{SITE}/pricing/"

FIELDS = ["item_id", "title", "description", "url", "brand", "seller_name",
          "image_url", "availability", "price", "target_countries",
          "store_country"]

# Canada only, matching the rest of the site: the footer sends everyone else
# to a waitlist, and the prices below are CAD with no USD equivalent.
COUNTRIES = '["CA"]'
STORE = "CA"

ITEMS = [
    ("personal", "feed-personal.jpg",
     "One number that screens your calls. It answers unknown callers, stops "
     "scams and spam, takes a message when it matters, and texts you the "
     "message and the number. For one person rather than a business. "
     "{minutes} minutes a month. Starts with a free trial on your real "
     "number. Pay for a year and you get twelve months for the price of ten."),
    ("business_lite", "feed-lite.png",
     "An AI receptionist for your business, answering on the number you "
     "already use. It knows your business, answers questions, takes "
     "messages, books into your calendar and texts you a summary of every "
     "call. {minutes} minutes a month. Starts with a free trial on your real "
     "number. Pay for a year and you get twelve months for the price of ten."),
    ("business_pro", "feed-pro.png",
     "Everything in Business Lite with more room to grow: {minutes} minutes "
     "a month, support for more calendars, and custom call handling. Answers "
     "on the number you already use and texts you a summary of every call. "
     "Starts with a free trial on your real number. Pay for a year and you "
     "get twelve months for the price of ten."),
]


def rows():
    for key, image, blurb in ITEMS:
        plan = pricing_data.PLANS[key]
        price = plan["monthly"]
        if not price or price <= 0:        # quoted plans have no feed row
            continue
        yield {
            "item_id": f"vc-{key.replace('_', '-')}-monthly",
            "title": f"{plan['name']} — AI receptionist, monthly",
            "description": blurb.format(minutes=plan["minutes"]),
            "url": PRICING,
            "brand": "VoiceCaptures",
            "seller_name": "VoiceCaptures AI Inc.",
            "image_url": f"{SITE}/img/{image}",
            "availability": "in_stock",
            "price": f"{price:.2f} CAD",
            "target_countries": COUNTRIES,
            "store_country": STORE,
        }


def write():
    out = ROOT / "products.csv"
    with out.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS, quoting=csv.QUOTE_MINIMAL)
        w.writeheader()
        n = 0
        for r in rows():
            w.writerow(r)
            n += 1
    print(f"  products.csv  ({n} products)")


if __name__ == "__main__":
    write()
