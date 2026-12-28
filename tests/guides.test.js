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
  ok(/other AI services can cost less than we do/.test(t), "and where we cost more");
  for (const host of ["patlive.com/pricing", "posh.com/en-ca", "smith.ai/pricing", "heyrosie.com/pricing"])
    ok(h.includes(host), `links to ${host}`);
}
console.log(`\n${pass} checks passed`);
