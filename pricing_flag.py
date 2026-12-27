"""MODULAR_PRICING, read in one place.

build-pages.py and build_feed.py both turn on it. They used to read it
separately, and the launch flip changed the default in one of them only: from
19 December the pricing page sold one line in two currencies while
products.csv, the feed ChatGPT reads, went on listing three plans that no
longer existed. One default, imported by both, is what stops that.

THE FLIP IS THE ONE LINE BELOW. Then run build-pages.py and build.py, in that
order, and commit what they write.

MODULAR_PRICING=1 in the environment previews without committing the flip;
MODULAR_PRICING=0 forces the old plan grid, and the old feed, back.
"""
import os

MODULAR_PRICING_DEFAULT = True


def enabled() -> bool:
    v = os.environ.get("MODULAR_PRICING", "").strip().lower()
    if v in ("0", "false", "no", "off"):
        return False
    if v in ("1", "true", "yes", "on"):
        return True
    return MODULAR_PRICING_DEFAULT
