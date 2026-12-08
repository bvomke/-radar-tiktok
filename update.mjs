import fs from "node:fs";
const cfg = JSON.parse(fs.readFileSync("config.json", "utf8"));
const token = process.env.APIFY_TOKEN;
if (!token) { console.error("Falta o segredo APIFY_TOKEN."); process.exit(1); }
if (cfg.input && cfg.input.COLE_AQUI) { console.error("Edite o config.json: cole o JSON do Apify no campo input."); process.exit(1); }
const actor = cfg.actor || "genial_candlestand~tiktok-shop-products-scraper";
let old = { items: [], updatedAt: null };
try { old = JSON.parse(fs.readFileSync("data/products.json", "utf8")); } catch {}
const before = new Map(old.items.map(i => [i.url || i.title, i.sold]));
const pick = (o, ks) => { for (const k of ks) { const v = o[k]; if (v !== undefined && v !== null && v !== "") return v; } return null; };
const num = v => { if (v === null || v === undefined || v === "") return null; const n = Number(String(v).replace(/[^0-9.]/g, "")); return Number.isFinite(n) ? n : null; };
const img = v => Array.isArray(v) ? img(v[0]) : (v && typeof v === "object" ? (v.url || v.src || null) : (v || null));
const items = [], status = {};
for (const c of cfg.countries) {
  try {
    const r = await fetch(`https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...cfg.input, country: c })
    });
    if (!r.ok) throw new Error(r.status + " " + (await r.text()).slice(0, 200));
    const rows = await r.json();
    for (const p of rows) {
      const it = {
        country: c,
        title: pick(p, ["title", "name", "productName"]),
        image: img(pick(p, ["image", "imageUrl", "cover", "thumbnail", "images"])),
        price: num(pick(p, ["price", "currentPrice"])),
        originalPrice: num(pick(p, ["originalPrice"])),
        currency: pick(p, ["currency"]),
        sold: num(pick(p, ["soldCount", "sold"])),
        rating: num(pick(p, ["rating"])),
        reviews: num(pick(p, ["reviewsCount", "reviews"])),
        shop: pick(p, ["sellerName", "shop"]),
        url: pick(p, ["url", "productUrl", "link"])
      };
      const prev = before.get(it.url || it.title);
      it.delta = prev != null && it.sold != null ? it.sold - prev : null;
      if (it.title) items.push(it);
    }
    status[c] = rows.length;
  } catch (e) {
    console.error(c, e.message);
    status[c] = "erro";
    items.push(...old.items.filter(i => i.country === c));
  }
}
if (!items.length) { console.error("Nenhum produto coletado."); process.exit(1); }
fs.mkdirSync("data", { recursive: true });
fs.writeFileSync("data/products.json", JSON.stringify({ updatedAt: new Date().toISOString(), previousUpdate: old.updatedAt, status, items }));
console.log("Pronto:", status);
