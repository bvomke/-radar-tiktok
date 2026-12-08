
import fs from "node:fs";

const cfg = JSON.parse(fs.readFileSync("config.json", "utf8"));
const token = process.env.APIFY_TOKEN;

if (!token) {
  console.error("Falta o segredo APIFY_TOKEN.");
  process.exit(1);
}

if (cfg.input && cfg.input.COLE_AQUI) {
  console.error("Edite o config.json: cole o JSON do Apify no campo input.");
  process.exit(1);
}

const actor = cfg.actor || "genial_candlestand~tiktok-shop-products-scraper";

let old = { items: [], updatedAt: null };
try {
  old = JSON.parse(fs.readFileSync("data/products.json", "utf8"));
} catch {}

const before = new Map(
  (old.items || []).map(i => [i.url || i.title, i.sold])
);

const pick = (o, ks) => {
  for (const k of ks) {
    const v = o[k];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return null;
};

const num = v => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : null;
};

const img = v =>
  Array.isArray(v)
    ? img(v[0])
    : v && typeof v === "object"
      ? v.url || v.src || null
      : v || null;

// Idioma provável do título em cada mercado.
const LANG = {
  TH: "th",
  VN: "vi",
  ID: "id",
  MY: "ms",
  PH: "tl",
  SG: "en",
  JP: "ja",
  MX: "es",
  US: "en",
  GB: "en"
};

// Cache salvo no próprio products.json.
const translationCache = old.translationCache || {};
const today = new Date().toISOString().slice(0, 10);

let usage = old.translationUsage || { date: today, chars: 0 };

if (usage.date !== today) {
  usage = { date: today, chars: 0 };
}

const DAILY_LIMIT = 4500;
const MAX_TITLE_CHARS = 500;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function translateTitle(text, country) {
  const source = LANG[country] || "en";
  const key = source + "|" + text.trim().toLowerCase();

  if (translationCache[key]) return translationCache[key];

  if (!text.trim() || text.length > MAX_TITLE_CHARS) return null;
  if (source === "en") {
    translationCache[key] = text;
    return text;
  }

  const remaining = DAILY_LIMIT - usage.chars;
  if (remaining < text.length) return null;

  // Conta o texto antes da chamada para não exceder
  // o limite mesmo se o serviço falhar.
  usage.chars += text.length;

  try {
    const params = new URLSearchParams({
      q: text,
      langpair: source + "|pt-BR"
    });

    const response = await fetch(
      "https://api.mymemory.translated.net/get?" + params,
      { signal: AbortSignal.timeout(10000) }
    );

    if (!response.ok) throw new Error("HTTP " + response.status);

    const data = await response.json();
    const result = data.responseData?.translatedText?.trim();

    if (
      !result ||
      /MYMEMORY WARNING|PLEASE SELECT TWO DISTINCT LANGUAGES/i.test(result)
    ) {
      return null;
    }

    translationCache[key] = result;
    return result;
  } catch (error) {
    console.error("Falha na tradução:", error.message);
    return null;
  } finally {
    await sleep(350);
  }
}

const items = [];
const status = {};

for (const c of cfg.countries) {
  try {
    const r = await fetch(
      `https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ ...cfg.input, country: c })
      }
    );

    if (!r.ok) {
      throw new Error(r.status + " " + (await r.text()).slice(0, 200));
    }

    const rows = await r.json();

    for (const p of rows) {
      const title = pick(p, ["title", "name", "productName"]);

      const it = {
        country: c,
        title,
        originalTitle: title,
        titlePt: null,
        image: img(pick(p, [
          "image", "imageUrl", "cover", "thumbnail", "images"
        ])),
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
      it.delta =
        prev != null && it.sold != null
          ? it.sold - prev
          : null;

      if (it.title) items.push(it);
    }

    status[c] = rows.length;
  } catch (error) {
    console.error(c, error.message);
    status[c] = "erro";

    // Preserva os dados anteriores se um país falhar.
    items.push(...(old.items || []).filter(i => i.country === c));
  }
}

if (!items.length) {
  console.error("Nenhum produto coletado.");
  process.exit(1);
}

// Traduz depois da coleta para que falhas de tradução
// não interrompam as consultas aos países.
let translated = 0;
let untranslated = 0;

for (const item of items) {
  const original = item.originalTitle || item.title;
  item.originalTitle = original;

  const source = LANG[item.country] || "en";
  const key = source + "|" + original.trim().toLowerCase();

  if (translationCache[key]) {
    item.titlePt = translationCache[key];
  } else {
    item.titlePt = await translateTitle(original, item.country);
  }

  // Mantém o título em português no campo que o site
  // já utiliza; se não houver tradução, mantém o original.
  item.title = item.titlePt || original;

  if (item.titlePt) translated++;
  else untranslated++;
}

fs.mkdirSync("data", { recursive: true });

fs.writeFileSync(
  "data/products.json",
  JSON.stringify({
    updatedAt: new Date().toISOString(),
    previousUpdate: old.updatedAt,
    status,
    translation: {
      language: "pt-BR",
      translated,
      untranslated,
      cacheEntries: Object.keys(translationCache).length,
      dailyCharacters: usage.chars,
      dailyLimit: DAILY_LIMIT
    },
    translationUsage: usage,
    translationCache,
    items
  })
);

console.log("Coleta concluída:", status);
console.log("Títulos traduzidos:", translated);
console.log("Títulos sem tradução:", untranslated);
console.log("Caracteres usados hoje:", usage.chars);
