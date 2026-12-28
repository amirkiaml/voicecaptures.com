"""The guides at /guides/: what is in each one, and the sums inside it.

A guide is a dict in GUIDES. build-pages.py turns each into a page, an entry
on /guides/ and an Article block; build.py puts it in the sitemap. To add one,
write the body as a function and add the dict. Nothing else lists them.

Our own prices come from the catalog, so a guide cannot quote an old one.
Other companies' prices are typed in here with the page they came from and the
day somebody read it: re-read the pages before changing CHECKED.
"""
import modules_data

CATALOG = modules_data.CATALOG
CHECKED = "28 December 2026"

# (included minutes, price a month, price of each minute over)
PATLIVE = [(0, 49, 2.99), (50, 99, 2.29), (100, 189, 2.09), (200, 349, 1.99),
           (300, 479, 1.89), (500, 759, 1.79)]
PATLIVE_URL = "https://www.patlive.com/pricing"
# In Canadian dollars; the page says these take effect on 1 January 2027.
POSH = [(0, 65, 2.30), (50, 130, 2.20), (100, 215, 2.15), (200, 420, 2.10),
        (350, 700, 2.00), (500, 975, 1.95)]
POSH_URL = "https://posh.com/en-ca/lp/best-answering-service/"
# (included calls, price a month, price of each call over). People, not its AI.
SMITH = [(30, 300, 11.50), (90, 810, 10.50), (300, 2100, 8.50)]
SMITH_URL = "https://smith.ai/pricing"
ANSWERCONNECT_URL = "https://answerconnect.com/ca/services/answering-services"

MINUTES_A_CALL = 2
CALLS = (20, 60, 150)


def cheapest(plans, used) -> float:
    """The lowest bill for that much use, over every plan the company lists."""
    return min(price + max(0, used - inc) * over for inc, price, over in plans)


def ours(minutes, cur) -> int:
    """The line plus the cheapest set of packs that covers the minutes."""
    base = CATALOG["base"]
    need = max(0, minutes - base["minutes"])
    packs = [(p["minutes"], p["price"][cur]) for p in CATALOG["packs"]]
    best = [0] + [None] * need
    for m in range(1, need + 1):
        best[m] = min(cost + best[max(0, m - size)] for size, cost in packs)
    return base["price_month"][cur] + best[need]


def _m(n) -> str:
    return f"{n:,.0f}" if abs(n - round(n)) < .005 else f"{n:,.2f}"


def _a(url, text) -> str:
    return f'<a href="{url}" target="_blank" rel="noopener">{text}</a>'


def answering_service_cost() -> str:
    mins = [c * MINUTES_A_CALL for c in CALLS]
    def row(name, what, cells, cls=""):
        return (f'      <tr{cls}><th scope="row">{name}<small>{what}</small></th>'
                + "".join(f"<td>{c}</td>" for c in cells) + "</tr>")
    rows = "\n".join([
        row(_a(PATLIVE_URL, "PATLive"), "People, by the minute",
            [f"US${cheapest(PATLIVE, m):,.0f}" for m in mins]),
        row(_a(POSH_URL, "Posh"), "People, by the minute, Canada",
            [f"CA${_m(cheapest(POSH, m))}" for m in mins]),
        row(_a(SMITH_URL, "Smith.ai"), "People, by the call",
            [f"US${_m(cheapest(SMITH, c))}" for c in CALLS]),
        row("VoiceCaptures", "AI, by the minute",
            [f"US${_m(ours(m, 'USD'))}<small>CA${_m(ours(m, 'CAD'))}</small>" for m in mins],
            ' class="gd-us"'),
    ])
    base = CATALOG["base"]
    p = base["price_month"]
    heads = "".join(f'<th scope="col">{c} calls<small>{m} minutes</small></th>'
                    for c, m in zip(CALLS, mins))
    low = [f"{cheapest(PATLIVE, m):,.0f}" for m in mins]
    return f"""
<p class="gd-lead">An answering service staffed by people starts at about US${low[0]} a
month for {CALLS[0]} calls and US${low[1]} for {CALLS[1]}. Our AI receptionist costs
US${ours(mins[0], 'USD')} and US${ours(mins[1], 'USD')} for the same calls. Which one is the
better buy also depends on what your callers need.</p>

<p>We sell an AI receptionist, so read this knowing that. Every price below links to
the page it came from. We read them on {CHECKED}.</p>

<h2>The same month, priced four ways</h2>
<p>Say each call lasts {MINUTES_A_CALL} minutes. This is the cheapest plan each company
lists for that month, with any extra minutes or calls added.</p>
<div class="gd-table" tabindex="0" role="region" aria-label="Monthly cost by number of calls">
  <table>
    <thead><tr><th scope="col">Service</th>{heads}</tr></thead>
    <tbody>
{rows}
    </tbody>
  </table>
</div>
<p class="fine">Before tax, to the nearest dollar. Posh prices are in Canadian dollars, from a page marked
effective 1 January 2027. Ours is the line at US${p['USD']} / CA${p['CAD']} with
{base['minutes']} minutes, plus packs of extra minutes, without add-ons such as
calendar booking.</p>

<h2>Three ways you get billed</h2>
<ul>
  <li><strong>By the minute.</strong> You buy a block and pay for each minute over it.
  Good for short calls. Long, chatty calls cost more.</li>
  <li><strong>By the call.</strong> A one-minute call and a ten-minute call cost the
  same. Good for long calls. Poor value if many of yours are quick questions.</li>
  <li><strong>Flat, with a large allowance.</strong> Common with AI services. Easy to
  budget. Check what happens when you go over.</li>
</ul>

<h2>What pushes the bill up</h2>
<ul>
  <li><strong>Rounding.</strong> A call of 70 seconds is billed as 90 if they round to
  the half minute, and as 120 if they round to the minute. On short calls that is a
  third more. Ask which one applies.</li>
  <li><strong>Work after the call.</strong> Some count the time spent writing up your
  message. {_a(ANSWERCONNECT_URL, "AnswerConnect says its minutes include it")}.</li>
  <li><strong>Extras on each call.</strong> {_a(SMITH_URL, "Smith.ai charges US$1.50")}
  for each call where it books an appointment.</li>
  <li><strong>Nights and holidays.</strong> Ask if they cost extra.
  {_a(PATLIVE_URL, "PATLive says it does not")}.</li>
  <li><strong>Junk calls.</strong> Ask if robocalls and wrong numbers use up your
  minutes.</li>
</ul>

<h2>When a person is worth the extra</h2>
<p>Pay for people if your callers are often upset, or if each call needs judgement:
a family calling a funeral home, someone deciding whether to hire a lawyer, a patient
who is worried. A good receptionist hears what is not being said. An AI follows what
you told it.</p>
<p>People also make sense when calls are few and each one is worth a lot. If one new
client pays for a year of the service, saving US$100 a month is not the point.</p>

<h2>When AI is the better buy</h2>
<p>Choose AI when most calls are the same few questions, when you need the name,
number and reason written down, or when calls come at night. It can also take two
calls at once, which matters on the morning everyone rings.</p>
<p>If you try one, call it yourself first. Mumble. Interrupt it. Ask something it
cannot know, and check that it takes a message instead of making up an answer.</p>

<h2>Who our price suits</h2>
<p>A line with a small number of calls: the ones you miss on a job, at lunch or after
hours. You start at US${p['USD']} and add minutes only in the months you need them.</p>
<p>If your phone rings all day, a plan with a large block of minutes can cost less than
ours, from people or from AI. Count your minutes first, then compare what each service
does with a call as well as the price.</p>

<h2>Work out your own number</h2>
<ol>
  <li>Open your phone bill or call log and count last month&rsquo;s missed calls.</li>
  <li>Multiply by {MINUTES_A_CALL}, or by how long your calls usually last.</li>
  <li>Find the plan that covers those minutes, then add the cost of going over by a
  third. One busy month will do that.</li>
  <li>Ask about rounding, work after the call, and how you cancel.</li>
</ol>
<p>Our own prices, with every add-on, are on the <a href="/pricing/">pricing page</a>.
The first {base['trial']['days']} days are free.</p>
"""


GUIDES = [
    {
        "slug": "answering-service-cost",
        "title": "What an Answering Service Costs: US and Canada | VoiceCaptures",
        "h1": ("What an answering service costs,", "and when AI is cheaper."),
        "name": "What an answering service costs, and when AI is cheaper",
        "crumb": "Answering service cost",
        "desc": "Real monthly prices for 20, 60 and 150 calls, from people and from "
                "AI, in US and Canadian dollars. What pushes the bill up, and when a "
                "person is worth it.",
        "card": "Real prices for 20, 60 and 150 calls a month, and what pushes the "
                "bill up.",
        "img": "g-red-phone",
        "alt": "A red telephone on an empty desk.",
        "published": "2026-12-28",
        "shown": "28 December 2026",
        "body": answering_service_cost,
    },
]
