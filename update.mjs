import fs from "node:fs";
const cfg = JSON.parse(fs.readFileSync("config.json", "utf8"));
const token = process.env.APIFY_TOKEN;
if (!token) { console.error("Falta o segredo APIFY_TOKEN."); process.exit(1); }
const cats = cfg.categorias && cfg.categorias.length ? cfg.categorias : [{ id: "601450", nome: "Beleza" }];
const actor = cfg.actor || "genial_candlestand~tiktok-shop-products-scraper";
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const old = read("data/products.json", { items: [], updatedAt: null });
const nz = i => i.nicho || "Beleza";
const key = i => i.country + "|" + nz(i) + "|" + (i.url || i.title);
const before = new Map(old.items.map(i => [key(i), i.sold]));
const run = async (a, input) => {
  const r = await fetch(`https://api.apify.com/v2/acts/${a}/run-sync-get-dataset-items`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(input)
  });
  if (!r.ok) throw new Error(r.status + " " + (await r.text()).slice(0, 200));
  return r.json();
};
const put = (o, k, v) => { if (v !== null && v !== undefined && v !== "") o[k] = v; };
const conv = (p, country, nicho) => {
  const extra = {};
  put(extra, "brand", p.brand); put(extra, "priceMax", p.priceMax); put(extra, "discountPercent", p.discountPercent);
  put(extra, "skuCount", p.skuCount);
  if (Array.isArray(p.labels) && p.labels.length) put(extra, "labels", p.labels.join(", "));
  if (p.freeShipping != null) put(extra, "freeShipping", p.freeShipping ? "Sim" : "Não");
  if (p.sellerVerified != null) put(extra, "sellerVerified", p.sellerVerified ? "Sim" : "Não");
  put(extra, "position", p.position); put(extra, "query", p.query);
  const videos = p.videoUrl ? [{ url: p.videoUrl, cover: p.videoCoverUrl || null, info: { titulo: p.videoTitle, autor: p.videoAuthor, plays: p.videoPlayCount, curtidas: p.videoLikeCount, data: p.videoPublishedAt } }] : [];
  const it = {
    country, nicho, title: p.title || null, image: p.imageUrl || null,
    price: p.price ?? null, originalPrice: p.originalPrice ?? null, currency: p.currency || null,
    sold: p.soldCount ?? null, rating: p.rating ?? null, reviews: p.reviewsCount ?? null,
    shop: p.sellerName || null, url: p.url || null, videos, extra
  };
  const prev = before.get(key(it));
  it.delta = prev != null && it.sold != null ? it.sold - prev : null;
  return it;
};
const items = [], status = {};
let ok = 0;
for (const c of cfg.countries) {
  for (const cat of cats) {
    const tag = c + "/" + cat.nome;
    try {
      const rows = await run(actor, { ...cfg.input, country: c, categories: [cat.id] });
      rows.forEach(p => { const it = conv(p, c, cat.nome); if (it.title) items.push(it); });
      status[tag] = rows.length; ok++;
    } catch (e) {
      console.error(tag, e.message); status[tag] = "erro";
      items.push(...old.items.filter(i => i.country === c && nz(i) === cat.nome));
    }
  }
}
if (cfg.buscas_eua && cfg.buscas_eua.length) {
  try {
    const rows = await run(actor, { ...cfg.input, country: "US", categories: [], queries: cfg.buscas_eua, maxItemsPerQuery: cfg.buscas_eua_max || 20 });
    rows.forEach(p => { const it = conv(p, "US", "Busca EUA"); if (it.title) items.push(it); });
    status["busca/EUA"] = rows.length; ok++;
  } catch (e) {
    console.error("busca EUA", e.message); status["busca/EUA"] = "erro";
    items.push(...old.items.filter(i => nz(i) === "Busca EUA"));
  }
}
let cr = read("data/criativos.json", { items: [], updatedAt: null });
if (cfg.criativos && cfg.criativos.ativar) {
  const all = [];
  for (const c of cfg.criativos.paises || []) {
    try {
      const rows = await run("aurelix~tiktok-creative-center-scraper", {
        countries: [c], period: String(cfg.criativos.periodo || "30"),
        sortBy: cfg.criativos.ordenar || "for_you", maxResults: cfg.criativos.maxPorPais || 30,
        keywords: cfg.criativos.palavras || []
      });
      rows.forEach(a => all.push({ id: a.ad_id, rank: a.rank, country: a.country || c, brand: a.brand_name, title: a.ad_title, industry: a.industry, objective: a.objective, ctr: a.ctr_label, likes: a.likes, budget: a.budget_level, video: a.video_url, cover: a.cover_url, duration: a.duration_s, url: a.detail_url }));
      status["criativos/" + c] = rows.length;
    } catch (e) { console.error("criativos", c, e.message); status["criativos/" + c] = "erro"; }
  }
  if (all.length) cr = { updatedAt: new Date().toISOString(), items: all };
}
fs.mkdirSync("data", { recursive: true });
fs.writeFileSync("data/criativos.json", JSON.stringify(cr));
if (!ok) { console.error("Nenhum produto coletado.", status); process.exit(1); }
fs.writeFileSync("data/products.json", JSON.stringify({ updatedAt: new Date().toISOString(), previousUpdate: old.updatedAt, status, items }));
console.log("Pronto:", status);
