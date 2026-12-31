/* The guides: sums from the catalog, sources on the page, nothing thin. */
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log("  ✓", m); pass++; };
const read = p => fs.readFileSync(path.join(root, p, "index.html"), "utf8");
const main = h => h.split("</header>")[1].split("<footer")[0].replace(/<(script|style)[\s\S]*?<\/\1>/g, " ");
const words = h => main(h).replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/g, "'").replace(/\s+/g, " ").trim();
const slugs = fs.readdirSync(path.join(root, "guides"), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
const sitemap = fs.readFileSync(path.join(root, "sitemap.xml"), "utf8");
const index = read("guides");

for (const s of slugs) {
  console.log(`\n/guides/${s}/`);
  const h = read(`guides/${s}`), t = words(h);
  ok(t.split(" ").length > 600, `${t.split(" ").length} words`);
  ok(!/[—–]/.test(t), "no long dashes");
  ok(index.includes(`href="/guides/${s}/"`), "listed on /guides/");
  ok(sitemap.includes(`/guides/${s}/</loc>`), "in the sitemap");
  const ld = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(m => JSON.parse(m[1]));
  const a = ld.find(x => x["@type"] === "Article");
  ok(a && a.datePublished && a.headline && a.author.name === "VoiceCaptures", "Article data with a date and an author");
  ok(fs.existsSync(path.join(root, new URL(a.image).pathname)), "and an image that exists");
}

console.log("\nWhat an answering service costs");
{
  const h = read("guides/answering-service-cost"), t = words(h);
  const cat = JSON.parse(fs.readFileSync(path.join(root, "pricing/modules-catalog.json"), "utf8"));
  const least = (need, cur) => {
    let best = Infinity;
    (function go(i, left, cost) {
      if (left <= 0) { best = Math.min(best, cost); return; }
      if (i === cat.packs.length) return;
      for (let n = 0; n * cat.packs[i].minutes < left + cat.packs[i].minutes; n++)
        go(i + 1, left - n * cat.packs[i].minutes, cost + n * cat.packs[i].price[cur]);
    })(0, need, cat.base.price_month[cur]);
    return best;
  };
  for (const c of [20, 60, 150]) {
    const need = c * 2 - cat.base.minutes;
    ok(t.includes(`US$${least(need, "USD")} CA$${least(need, "CAD")}`), `our price for ${c} calls is the catalog's: US$${least(need, "USD")}`);
  }
  ok(/We sell an AI receptionist, so read this knowing that/.test(t), "says who is writing");
  ok(/a large block of minutes can cost less than ours/.test(t), "and who should look elsewhere");
  for (const host of ["patlive.com/pricing", "posh.com/en-ca", "smith.ai/pricing"])
    ok(h.includes(host), `links to ${host}`);
}
console.log("\nTax-season calls");
{
  const h = read("guides/tax-season-calls"), t = words(h);
  const cat = JSON.parse(fs.readFileSync(path.join(root, "pricing/modules-catalog.json"), "utf8"));
  const cal = cat.modules.find(m => m.key === "calendar_booking");
  ok(t.includes(`US$${cat.base.price_month.USD + cal.price_month.USD} / CA$${cat.base.price_month.CAD + cal.price_month.CAD} a month for 20 calls`),
     "the quiet month is the line plus calendar booking, from the catalog");
  for (const host of ["www.canada.ca", "www.irs.gov"]) ok(h.includes(`href="https://${host}/`), `dates link to ${host}`);
  ok(/does not give tax advice\. A tax question becomes a message for you/.test(t), "says what the assistant will not do");
  ok(/id="pl-copy"/.test(h) && /navigator\.clipboard/.test(h), "the script can be copied");
}
console.log("\nForwarding missed calls");
{
  const h = read("guides/forward-missed-calls"), t = words(h);
  for (const host of ["www.rogers.com", "www.telus.com", "www.koodomobile.com", "www.freedommobile.ca", "support.bell.ca"])
    ok(h.includes(`href="https://${host}/`), `links to ${host}`);
  ok((h.match(/class="fw-n"/g) || []).length === 4, "four carriers get a code, Bell does not");
  ok(/Rogers[\s\S]{0,260}##61#/.test(h) && (h.match(/<code>#61#<\/code>/g) || []).length === 3, "each has its own off code");
  ok(/Never dial a code because a caller told you to/.test(t), "warns about dictated codes");
  /* Run the page's own script: the number box is the point of the page. */
  const src = h.match(/<script>\s*(\(function\(\)\{\s*var i = document\.getElementById\("fw-in"\)[\s\S]*?)<\/script>/)[1];
  const nodes = [{}, {}, {}, {}], box = { value: "" }, said = {};
  let on; box.addEventListener = (_, f) => { on = f; };
  new Function("document", src)({ getElementById: (x) => x === "fw-in" ? box : said, querySelectorAll: () => nodes });
  for (const [v, want] of [["(647) 555-0142", "6475550142"], ["+1 647 555 0142", "6475550142"], ["647", "number"]]) {
    box.value = v; on(); ok(nodes.every(n => n.textContent === want), `"${v}" gives ${want}`);
  }
}
console.log("\nTesting an AI receptionist");
{
  const h = read("guides/test-ai-receptionist"), t = words(h);
  const cat = JSON.parse(fs.readFileSync(path.join(root, "pricing/modules-catalog.json"), "utf8"));
  ok(t.includes(`from US$${cat.base.price_month.USD} / CA$${cat.base.price_month.CAD} a month`), "the price comes from the catalog");
  ok(/We sell one of these/.test(t) && /Where ours stops/.test(t), "says we sell one, and where ours stops");
  ok(/id="pl-copy"/.test(h) && /navigator\.clipboard/.test(h), "the score sheet can be copied");
  ok(read("guides/forward-missed-calls").includes('href="/guides/test-ai-receptionist/"'), "linked from the forwarding guide");
}
console.log(`\n${pass} checks passed`);
