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


def ours(minutes, cur, addons=()) -> int:
    """The line and any add-ons, plus the cheapest set of packs that covers the
    minutes. Some add-ons bring minutes of their own."""
    base = CATALOG["base"]
    extra = [m for m in modules_data.modules() if m["key"] in addons]
    assert len(extra) == len(addons), "an add-on in a guide is not in the catalog"
    need = max(0, minutes - base["minutes"] - sum(m["bonus_minutes"] for m in extra))
    packs = [(p["minutes"], p["price"][cur]) for p in CATALOG["packs"]]
    best = [0] + [None] * need
    for m in range(1, need + 1):
        best[m] = min(cost + best[max(0, m - size)] for size, cost in packs)
    return (base["price_month"][cur] + best[need]
            + sum(m["price" if cur == "USD" else "price_cad"] for m in extra))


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


CRA_URL = ("https://www.canada.ca/en/services/taxes/resources-for-small-and-medium-"
           "businesses/2026-tax-deadlines-canadian-businesses-self-employed-individuals.html")
CRA_RRSP_URL = ("https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/"
                "rrsps-related-plans/important-dates-rrsp-rrif-rdsp.html")
CRA_APRIL_URL = ("https://www.canada.ca/en/revenue-agency/services/tax/international-non-"
                 "residents/individuals-leaving-entering-canada-non-residents/"
                 "newcomers-canada-immigrants.html")
IRS_W2_URL = "https://www.irs.gov/instructions/iw2w3"
IRS_FILE_URL = "https://www.irs.gov/filing/individuals/how-to-file"


def tax_season_calls() -> str:
    booking = ("calendar_booking",)
    quiet, busy = 20 * MINUTES_A_CALL, 100 * MINUTES_A_CALL
    def price(m):
        return f"US${ours(m, 'USD', booking)} / CA${ours(m, 'CAD', booking)}"
    return f"""
<p class="gd-lead">Sort your tax-season calls into five kinds, and only one of them
needs you. Write down an answer for the other four in January, give
them to whoever picks up, and keep your mornings for returns.</p>

<h2>When the phone will ring</h2>
<p>Calls bunch up around dates your clients have heard of. These are the 2027 ones.</p>
<div class="gd-table" tabindex="0" role="region" aria-label="2027 tax dates that bring calls">
  <table class="gd-dates">
    <thead><tr><th scope="col">Date</th><th scope="col">What it is</th><th scope="col">What callers ask</th></tr></thead>
    <tbody>
      <tr><th scope="row">1 February<small>US</small></th><td>{_a(IRS_W2_URL, "Employers must send W-2s")}</td><td>&ldquo;I am missing a form.&rdquo;</td></tr>
      <tr><th scope="row">1 March<small>Canada</small></th><td>{_a(CRA_RRSP_URL, "Last day for RRSP contributions")} for 2026</td><td>&ldquo;How much should I put in?&rdquo;</td></tr>
      <tr><th scope="row">15 April<small>US</small></th><td>{_a(IRS_FILE_URL, "2026 returns are due")}</td><td>&ldquo;Can I still get an extension?&rdquo;</td></tr>
      <tr><th scope="row">30 April<small>Canada</small></th><td>{_a(CRA_APRIL_URL, "2026 returns are due")} for most people</td><td>&ldquo;Is mine done? Can you take me?&rdquo;</td></tr>
      <tr><th scope="row">15 June<small>Canada</small></th><td>{_a(CRA_URL, "Self-employed returns are due")}. Payment was due 30 April</td><td>&ldquo;I thought I had until June to pay.&rdquo;</td></tr>
    </tbody>
  </table>
</div>

<h2>The five calls, and what to do with each</h2>
<ol>
  <li><strong>&ldquo;Is my return done?&rdquo;</strong> Take a name and number and reply in
  one batch at the end of the day. Better still, email every client when their return
  moves, so they have no reason to ring.</li>
  <li><strong>&ldquo;What do you need from me?&rdquo;</strong> Put one checklist on your
  website and send everyone there. Nobody should read it out on the phone.</li>
  <li><strong>&ldquo;Are you taking new clients, and what do you charge?&rdquo;</strong>
  Decide now. Give a starting price, a cut-off date, and a way to book.</li>
  <li><strong>&ldquo;Can I move my appointment?&rdquo;</strong> Anyone who can see the
  calendar can do this.</li>
  <li><strong>&ldquo;Should I claim this?&rdquo;</strong> This one is yours. Nobody else
  should answer it, however simple it sounds.</li>
</ol>

<h2>A script for new callers</h2>
<p>It works for a temp, a family member or an assistant. Change the words to suit you.</p>
<pre class="pl-rule" id="pl-rule" tabindex="0">{TAX_SCRIPT}</pre>
<button class="btn btn-ghost" type="button" id="pl-copy">Copy the script</button>
<span class="fine" id="pl-said" role="status"></span>

<h2>What should never happen on the phone</h2>
<ul>
  <li><strong>Tax advice from anyone but you.</strong> &ldquo;You can probably claim
  that&rdquo; is advice. The safe answer is that you will call them back.</li>
  <li><strong>A SIN or SSN.</strong> Tell whoever answers to stop a caller who starts
  reading one out, and to point them to your portal.</li>
  <li><strong>A promise about a refund,</strong> its size or its date.</li>
  <li><strong>News about someone else&rsquo;s return,</strong> even to a spouse, unless you
  have agreed it with the client.</li>
</ul>

<h2>Four ways to cover the phone</h2>
<ul>
  <li><strong>Voicemail with a promise.</strong> Free. &ldquo;We return calls between four
  and five&rdquo; works if you do it. New clients may ring the next firm instead.</li>
  <li><strong>A call hour.</strong> Free. Phones on from four to five, off the rest of the
  day. Good for existing clients.</li>
  <li><strong>Someone part time.</strong> Best if callers need patience and you have a
  desk for them. You pay for the quiet hours too.</li>
  <li><strong>An answering service or an AI receptionist.</strong> Covers the hours you
  are working on returns. We wrote up
  <a href="/guides/answering-service-cost/">what each one costs</a>.</li>
</ul>

<h2>How ours would handle it</h2>
<p>We sell an AI receptionist, so here is what it does and does not do. It answers the
calls you forward, takes the name, number and reason, and sends them to you. With
calendar booking it books the first meeting into Google Calendar. It does not give tax
advice. A tax question becomes a message for you.</p>
<p>The line with calendar booking is {price(quiet)} a month for 20 calls of
{MINUTES_A_CALL} minutes. For a month with 100 calls it is {price(busy)}, because you buy
extra minutes only for the month you need them.</p>

<h2>What to do this month</h2>
<ol>
  <li>Write your answers to the first four calls.</li>
  <li>Put the checklist, your starting price and your cut-off date on your website.</li>
  <li>Choose who answers, and give them the script.</li>
  <li>Ring your own number from another phone, at lunch and at night. Fix what you
  hear.</li>
</ol>
<p>Do it before February. In March you will not have the time.</p>
"""


TAX_SCRIPT = """"Thanks for calling [firm]. Are you a client already, or is this your first time calling?"

New caller:
1. "What is your name, and the best number to reach you?"
2. "Is this for you, for a business, or both?"
3. "Is it for this year only, or are earlier years missing too?"
4. "Do you have a deadline or a letter you are worried about?"
5. "Our prices start at [price]. Shall I book you a first meeting?"

If they ask a tax question:
"That one needs [name]. I will pass it on and they will call you back."

If they start to read out a SIN or SSN:
"Please don't give me that by phone. We will send you a safe way to share it."

To finish:
"I have [name], [number], calling about [reason]. Is that right?\""""


# What each carrier publishes for a mobile, read 31 December 2026. Bell publishes
# no dial code for phones, so it gets words and not a guess.
FWD = {
    "Rogers": ("https://www.rogers.com/support/mobility/use-call-forwarding", "##61#"),
    "TELUS": ("https://www.telus.com/en/support/article/call-forward-mobile", "#61#"),
    "Koodo": ("https://www.koodomobile.com/en/help/call-forwarding", "#61#"),
    "Freedom": ("https://www.freedommobile.ca/en-CA/support/manage-call-forwarding-service", "#61#"),
}
BELL_FWD_URL = ("https://support.bell.ca/mobility/rate_plans_features/"
                "how_to_use_call_forwarding_on_my_mobile_phone")


def _fwd_row(name, note):
    url, off = FWD[name]
    return (f'<tr><th scope="row">{_a(url, name)}</th>'
            f'<td><code>*61*<span class="fw-n">number</span>#</code>'
            f'<small>Off: <code>{off}</code></small></td><td>{note}</td></tr>')


def forward_calls() -> str:
    return f"""
<p class="gd-lead">On Rogers, TELUS, Koodo and Freedom you dial <code>*61*</code>, the
number that should answer, then <code>#</code>, and press call. Your phone still rings
first. Only the calls you miss go to the other number. On Bell, ask for No Answer
Transfer.</p>

<h2>Get your code</h2>
<p>Type the number that should answer your missed calls. It stays on this page.</p>
<p class="fw-box"><label for="fw-in">Number, with area code</label>
<input id="fw-in" type="tel" inputmode="tel" autocomplete="off" placeholder="647 555 0142">
<span class="fine" id="fw-said" role="status"></span></p>
<div class="gd-table" tabindex="0" role="region" aria-label="Codes to forward missed calls, by carrier">
  <table class="gd-codes">
    <thead><tr><th scope="col">Carrier</th><th scope="col">Dial this</th><th scope="col">Know first</th></tr></thead>
    <tbody>
      {_fwd_row("Rogers", "Will not work while voicemail is on. Ask Rogers to remove it.")}
      {_fwd_row("TELUS", "Not on prepaid. Forwarded minutes cost extra unless forwarding is in your plan.")}
      {_fwd_row("Koodo", "Needs the Call Forwarding add-on, listed at $5 a month.")}
      {_fwd_row("Freedom", "Forwards to Canadian numbers only.")}
      <tr><th scope="row">{_a(BELL_FWD_URL, "Bell")}</th><td>No code published for phones</td><td>Ask Bell for No Answer Transfer. Plain Call Forwarding stops your phone ringing at all.</td></tr>
    </tbody>
  </table>
</div>
<p class="fine">Read on each carrier&rsquo;s own page on 31 December 2026. We have tested
missed-call forwarding ourselves only on Koodo, with an iPhone. On another carrier, ask
them first.</p>

<h2>Set it up in five minutes</h2>
<ol>
  <li><strong>Check your plan.</strong> Look for call forwarding in your account, or ask
  your carrier what a forwarded minute costs.</li>
  <li><strong>Dial the code</strong> from the phone you want to forward, and press call.
  Wait for the message that says it worked.</li>
  <li><strong>Test it.</strong> Ring your number from another phone and let it ring. Do
  not decline the call, because declining can act differently.</li>
  <li><strong>If voicemail answers,</strong> ask your carrier to take voicemail off your
  line, then test again.</li>
</ol>

<h2>Do not use the iPhone switch for this</h2>
<p>Settings has a Call Forwarding switch. It forwards every call, all the time, so your
own phone never rings. For missed calls only, use the code. Many Android phones do have
the choice in the phone app&rsquo;s settings, as &ldquo;When unanswered&rdquo;.</p>

<h2>Busy, or out of range</h2>
<p><code>*61*</code> covers the calls you do not pick up. Two more cover the rest. Dial
each the same way, with the number and <code>#</code> after it.</p>
<ul>
  <li><strong><code>*67*</code></strong> when you are already on a call.</li>
  <li><strong><code>*62*</code></strong> when your phone is off or has no signal.</li>
</ul>
<p>Avoid <code>*21*</code> unless you mean it. It forwards everything.</p>

<h2>How to check it, and turn it off</h2>
<p>Dial <code>*#61#</code> to see where your missed calls go. If you see a number you do
not know, it may be your carrier&rsquo;s voicemail. If it is not, turn it off with the
code in the table and call your carrier.</p>
<p><strong>Never dial a code because a caller told you to.</strong> A code that starts with
<code>*21*</code> or <code>*61*</code> sends your calls to whoever owns the number in it,
and that can include calls with your bank&rsquo;s security codes.</p>

<h2>Office lines and landlines</h2>
<p>These codes are for mobiles. For a landline, ask your provider for &ldquo;call forward,
no answer&rdquo;. For an internet phone system, look for call handling or answering rules in
its app.</p>

<h2>Who should answer?</h2>
<ul>
  <li><strong>A partner or colleague</strong> costs nothing, if they can pick up when you
  cannot.</li>
  <li><strong>An answering service</strong> puts a person on the line.</li>
  <li><strong>An AI receptionist</strong> answers day and night. That is what we sell, from
  US${CATALOG["base"]["price_month"]["USD"]} / CA${CATALOG["base"]["price_month"]["CAD"]} a
  month. You keep your number and forward to ours. Here are
  <a href="/guides/test-ai-receptionist/">eight calls to test one with</a>.</li>
</ul>
<p>We compared <a href="/guides/answering-service-cost/">what each one costs</a>. If you miss
a few calls a week, voicemail is enough.</p>
"""


def test_calls() -> str:
    return f"""
<p class="gd-lead">Do not choose an AI receptionist from its website. Ring it eight times
first. The calls below take about half an hour, and they show what a feature list cannot:
what your customers will hear when something goes wrong.</p>
<p>We sell one of these. The test is the same for ours, and further down we say where ours
stops.</p>

<h2>Before you ring</h2>
<ul>
  <li><strong>Set it up as your business.</strong> A demo line for a made-up company proves
  very little. Use your own hours, services and prices.</li>
  <li><strong>Ring from another phone,</strong> and get a friend to do two of the calls. You
  know the right answers, so you go easy on it.</li>
  <li><strong>Keep the message it sends you</strong> after each call. That is half of what
  you are buying.</li>
</ul>

<h2>The eight calls</h2>
<ol>
  <li><strong>The easy one.</strong> Ask for the thing you sell most. It should get your
  name, your number and what you want without making you repeat yourself.</li>
  <li><strong>The question it cannot answer.</strong> Ask something you never told it, like
  whether you work with a brand you have not listed. The right answer is that it does not
  know and will pass the question on. A confident guess is a fail.</li>
  <li><strong>The change of mind.</strong> Ask for Tuesday, talk over it, then say Thursday.
  The message should say Thursday.</li>
  <li><strong>The hard name.</strong> Give a name people misspell and say your number fast.
  It should check them with you. Compare them with the message.</li>
  <li><strong>The bad line.</strong> Ring from a van, a kitchen or the street. It should ask
  again when it did not hear, and not make something up.</li>
  <li><strong>The urgent one.</strong> Use the worst call you get, such as a leak or a
  client locked out. Time how long it takes to reach you. Do not ring 911 as part of a
  test.</li>
  <li><strong>&ldquo;Can I speak to a person?&rdquo;</strong> It should put you through, or
  take a message at once. It should not argue.</li>
  <li><strong>&ldquo;Are you a robot?&rdquo;</strong> It should say yes.</li>
</ol>

<h2>A score sheet</h2>
<p>Print it, or paste it into your notes. Use one for each company you try.</p>
<pre class="pl-rule" id="pl-rule" tabindex="0">{TEST_SHEET}</pre>
<button class="btn btn-ghost" type="button" id="pl-copy">Copy the score sheet</button>
<span class="fine" id="pl-said" role="status"></span>

<h2>How to read the result</h2>
<p>Two failures should end it: a made-up answer in call 2, or an urgent call that did not
reach you in call 6. Both cost you customers, and you may not find out.</p>
<p>A slow reply or an odd voice is a matter of taste. A wrong number in the message is not.
Ask if they can fix it, then make the same call again.</p>

<h2>Five things to ask the company</h2>
<ol>
  <li>What does a busy month cost, with every extra I need?</li>
  <li>Which of the things I just tested are extras?</li>
  <li>Where are my callers&rsquo; details kept, and for how long?</li>
  <li>Do I keep my own number?</li>
  <li>How do I leave, and how much notice do you want?</li>
</ol>

<h2>Where ours stops</h2>
<ul>
  <li><strong>Booking, transfers and answers about your business</strong> are add-ons. The
  line alone takes messages, from US${CATALOG["base"]["price_month"]["USD"]} /
  CA${CATALOG["base"]["price_month"]["CAD"]} a month. <a href="/pricing/">See every
  price</a>.</li>
  <li><strong>It books into Google Calendar.</strong> Other booking systems depend on the
  system, so ask us first.</li>
  <li><strong>It takes no payments</strong> and gives no medical, legal or tax advice.</li>
  <li><strong>Records are kept in Canada,</strong> for 14 days unless you pay for longer. The
  live call runs on providers in the United States.</li>
  <li><strong>It is month to month.</strong> The trial is 7 days, up to 15 minutes, with a
  card on file.</li>
</ul>

<h2>When not to buy one</h2>
<p>If you miss a few calls a week, voicemail is enough. If your callers are often upset, or
need a long talk, pay for a person. We compared
<a href="/guides/answering-service-cost/">what people and AI cost</a>. If you go ahead,
here is <a href="/guides/forward-missed-calls/">how to forward only the calls you
miss</a>.</p>
"""


TEST_SHEET = """AI receptionist test
Company:
Date:

Tick what passed.
[ ] 1. Easy request
[ ] 2. Said it did not know, no guess
[ ] 3. Caught my change of mind
[ ] 4. Name and number right in the message
[ ] 5. Coped with a bad line
[ ] 6. Urgent call reached me. Minutes:
[ ] 7. Put me through, or took a message
[ ] 8. Said it was an AI

Cost in a busy month, with extras:
Extras I would need:
Where records are kept, how long:
Notice to leave:"""


GUIDES = [
    {
        "slug": "test-ai-receptionist",
        "title": "AI Receptionist for Small Business: 8 Test Calls | VoiceCaptures",
        "h1": ("Eight calls to make", "before you buy an AI receptionist."),
        "name": "AI receptionist for small business: eight test calls",
        "crumb": "Test an AI receptionist",
        "desc": "Test an AI receptionist before you pay: eight calls to make, what a pass "
                "sounds like, a score sheet to copy, and five questions to ask.",
        "card": "Eight test calls, what a pass sounds like, and a score sheet to copy.",
        "img": "g-cafe-counter",
        "alt": "A man behind a cafe counter, thinking.",
        "published": "2026-12-31",
        "shown": "31 December 2026",
        "copy": True,
        "body": test_calls,
    },
    {
        "slug": "forward-missed-calls",
        "title": "Forward Missed Calls: Rogers, Bell, TELUS | VoiceCaptures",
        "h1": ("Forward missed calls,", "and keep your phone ringing."),
        "name": "How to forward missed calls in Canada",
        "crumb": "Forward missed calls",
        "desc": "The codes to forward only the calls you miss on Rogers, TELUS, Koodo and "
                "Freedom, what to ask Bell for, and how to check it and turn it off.",
        "card": "Type a number, get the code for Rogers, TELUS, Koodo or Freedom.",
        "img": "g-flower-stall",
        "alt": "A man at a flower stall looking at his phone.",
        "published": "2026-12-31",
        "shown": "31 December 2026",
        "forward": True,
        "body": forward_calls,
    },
    {
        "slug": "tax-season-calls",
        "title": "Tax-Season Calls: A Plan for Small Accounting Firms | VoiceCaptures",
        "h1": ("Tax-season calls,", "without hiring anyone."),
        "name": "Tax-season calls: a plan for small accounting firms",
        "crumb": "Tax-season calls",
        "desc": "The five calls a small accounting firm gets in tax season, what to do "
                "with each, a script to copy, and the 2027 dates in Canada and the US.",
        "card": "The five calls you will get, a script to copy, and the 2027 dates.",
        "img": "g-calculator",
        "alt": "Hands at a desk, reaching for a calculator.",
        "published": "2026-12-28",
        "shown": "28 December 2026",
        "copy": True,
        "body": tax_season_calls,
    },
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
