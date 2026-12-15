# preview-modular-on-DO-NOT-MERGE

A throwaway branch that exists so the modular pricing page can be **looked at**
before anyone commits to it. It is not a feature branch and has no PR.

**Never merge this branch.** The HTML committed here is built with
`MODULAR_PRICING=1`. Merging it would put the modular pricing page, the USD
product feed and the widened schema on the live site without the backend that
has to be there first — Stripe `currency_options` for the CAD amounts, and
self-serve reading `?modules=`.

The flag's default in `build-pages.py`, `build.py` and `build_feed.py` is
still **off** here, exactly as on `main`. Only the built output is flag-on.

Delete this branch once the page has been reviewed:

    git push origin --delete preview-modular-on-DO-NOT-MERGE

Rebuild it from the current `main` at any time:

    git checkout -b preview-modular-on-DO-NOT-MERGE main
    MODULAR_PRICING=1 python3 build-pages.py
    MODULAR_PRICING=1 python3 build.py
    git commit -am "preview only, do not merge"
