import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT = path.join(ROOT, '_site');
const SITE_URL = 'https://seervitrading.in';
const PROJECT_ID_FALLBACK = 'seervi-trading-crm';
const PAGE_LIMIT = 5000;

function fail(message) {
  console.error(`[Seervi SEO] ${message}`);
  process.exitCode = 1;
  throw new Error(message);
}

function htmlEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

function xmlEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
  })[ch]);
}

function slugify(value) {
  return String(value || 'product')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70) || 'product';
}

// Must match seerviPublicSeoIdHash() in index.html exactly.
function stableIdHash(value) {
  let hash = 14695981039346656037n;
  for (const character of String(value || '')) {
    hash ^= BigInt(character.codePointAt(0));
    hash = BigInt.asUintN(64, hash * 1099511628211n);
  }
  return hash.toString(16).padStart(16, '0');
}

function productPath(item) {
  const label = item.model || item.name || 'product';
  return `/products/${slugify(label)}-${stableIdHash(item.id)}/`;
}

function decodeFirestoreValue(value) {
  if (!value || typeof value !== 'object') return value;
  if ('stringValue' in value) return value.stringValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('timestampValue' in value) return value.timestampValue;
  if ('nullValue' in value) return null;
  if ('referenceValue' in value) return value.referenceValue;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decodeFirestoreValue);
  if ('mapValue' in value) return decodeFirestoreFields(value.mapValue.fields || {});
  return value;
}

function decodeFirestoreFields(fields = {}) {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, decodeFirestoreValue(value)]));
}

function documentToObject(document) {
  const id = String(document.name || '').split('/').pop();
  return { id, ...decodeFirestoreFields(document.fields || {}) };
}

async function readProjectConfig() {
  const html = await fs.readFile(path.join(ROOT, 'index.html'), 'utf8');
  const apiKey = html.match(/apiKey\s*:\s*["']([^"']+)["']/)?.[1];
  const projectId = html.match(/projectId\s*:\s*["']([^"']+)["']/)?.[1] || PROJECT_ID_FALLBACK;
  if (!apiKey) fail('Could not read the Firebase web API key from index.html.');
  return { apiKey, projectId };
}

async function runPublicQuery({ apiKey, projectId, collectionId, fieldPath, value, limit }) {
  const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents:runQuery?key=${encodeURIComponent(apiKey)}`;
  const body = {
    structuredQuery: {
      from: [{ collectionId }],
      where: {
        fieldFilter: {
          field: { fieldPath },
          op: 'EQUAL',
          value: { booleanValue: value }
        }
      },
      limit
    }
  };
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'referer': `${SITE_URL}/`
    },
    body: JSON.stringify(body)
  });
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`Firestore ${collectionId} query failed (${response.status}): ${raw.slice(0, 900)}`);
  }
  let rows;
  try { rows = JSON.parse(raw); }
  catch { throw new Error(`Firestore ${collectionId} query returned invalid JSON.`); }
  return rows.filter(row => row && row.document).map(row => documentToObject(row.document));
}

function asText(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

// Product images may be stored as full URLs or repository-relative paths
// such as Product/Profile/Strip-Profile/1707cc-black.webp.
function decodeURIComponentSafe(value) {
  try { return decodeURIComponent(value); }
  catch { return value; }
}

function resolveProductImageUrl(value) {
  const raw = asText(value);
  if (!raw) return '';

  // Keep already absolute web URLs unchanged.
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('//')) return `https:${raw}`;

  // Do not publish unsupported schemes (for example gs:// or javascript:).
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return '';

  const normalised = raw.replace(/\\/g, '/');
  const match = normalised.match(/^([^?#]*)([?#].*)?$/);
  const pathPart = match?.[1] || '';
  const suffix = match?.[2] || '';
  const encodedPath = pathPart.split('/').map((segment, index) =>
    index === 0 && segment === '' ? '' : encodeURIComponent(decodeURIComponentSafe(segment))
  ).join('/');

  try { return new URL(`${encodedPath}${suffix}`, `${SITE_URL}/`).href; }
  catch { return ''; }
}

function getImages(item) {
  const images = [];
  const candidates = [
    item.imageWebpUrl,
    ...(Array.isArray(item.galleryImages) ? item.galleryImages : [])
  ];
  for (const value of candidates) {
    const image = resolveProductImageUrl(value);
    if (image && !images.some(existing => existing.toLowerCase() === image.toLowerCase())) {
      images.push(image);
    }
  }
  return images;
}

function getSpecifications(item) {
  if (!item.specifications || typeof item.specifications !== 'object' || Array.isArray(item.specifications)) return {};
  return Object.fromEntries(Object.entries(item.specifications)
    .map(([key, value]) => [asText(key), asText(value)])
    .filter(([key, value]) => key && value));
}

function getColourVariants(item) {
  const source = Array.isArray(item.colourVariants) ? item.colourVariants : (Array.isArray(item.variants) ? item.variants : []);
  const names = source.map(entry => typeof entry === 'object' ? asText(entry?.name) : asText(entry)).filter(Boolean);
  return [...new Set(names)];
}

function formatUpdatedDate(item) {
  const raw = item.updatedAt || item.createdAt;
  if (!raw) return '';
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

function pageHtml(item, categoryName, subcategoryName, url) {
  const name = asText(item.name) || asText(item.model) || 'Product';
  const model = asText(item.model);
  const hsn = asText(item.hsnCode || item.hsn);
  const description = asText(item.description);
  const specifications = getSpecifications(item);
  const variants = getColourVariants(item);
  const images = getImages(item);
  const titleParts = [name, model && model.toLowerCase() !== name.toLowerCase() ? model : '', 'Seervi Trading'].filter(Boolean);
  const title = titleParts.join(' | ').slice(0, 180);
  const summarySource = description || [name, model ? `Model: ${model}` : '', ...Object.entries(specifications).slice(0, 3).map(([key, value]) => `${key}: ${value}`)].filter(Boolean).join('. ');
  const metaDescription = (summarySource || `Product details and specifications for ${name} from Seervi Trading.`).replace(/\s+/g, ' ').slice(0, 300);
  const imageMarkup = images.length
    ? `<figure class="product-image"><img src="${htmlEscape(images[0])}" alt="${htmlEscape(name)}" loading="eager" fetchpriority="high">${images.length > 1 ? `<figcaption>${images.length} product images available</figcaption>` : ''}</figure>`
    : '<div class="no-image">Product image currently unavailable</div>';
  const specRows = Object.entries(specifications).map(([key, value]) => `<tr><th scope="row">${htmlEscape(key)}</th><td>${htmlEscape(value)}</td></tr>`).join('');
  const categoryLine = [categoryName, subcategoryName].filter(Boolean).join(' / ');
  // These catalogue products are enquiry-led and do not publish fixed prices,
  // customer reviews, or aggregate ratings. Do not emit Product rich-result
  // markup that would require fabricated offers/reviews/ratings. Use WebPage
  // metadata for indexing and keep the complete product details visible in HTML.
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: title,
    description: metaDescription,
    url,
    ...(images.length ? {
      primaryImageOfPage: {
        '@type': 'ImageObject',
        url: images[0]
      }
    } : {}),
    about: {
      '@type': 'Thing',
      name,
      description: metaDescription,
      ...(model ? { identifier: model } : {}),
      ...(categoryLine ? { disambiguatingDescription: categoryLine } : {})
    }
  };
  const safeJsonLd = JSON.stringify(jsonLd).replace(/</g, '\\u003c');
  const variantsMarkup = variants.length
    ? `<section class="details"><h2>Available colour variants</h2><p>${variants.map(htmlEscape).join(' · ')}</p></section>`
    : '';
  const descriptionMarkup = description ? `<section class="details"><h2>Product description</h2><p>${htmlEscape(description)}</p></section>` : '';
  const modelMarkup = model ? `<p class="meta"><strong>Model:</strong> ${htmlEscape(model)}</p>` : '';
  const hsnMarkup = hsn ? `<p class="meta"><strong>HSN:</strong> ${htmlEscape(hsn)}</p>` : '';
  const categoryMarkup = categoryLine ? `<p class="category">${htmlEscape(categoryLine)}</p>` : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${htmlEscape(title)}</title>
<meta name="description" content="${htmlEscape(metaDescription)}">
<meta name="robots" content="index,follow,max-image-preview:large">
<link rel="canonical" href="${htmlEscape(url)}">
<meta property="og:type" content="product">
<meta property="og:site_name" content="Seervi Trading">
<meta property="og:title" content="${htmlEscape(title)}">
<meta property="og:description" content="${htmlEscape(metaDescription)}">
<meta property="og:url" content="${htmlEscape(url)}">
${images[0] ? `<meta property="og:image" content="${htmlEscape(images[0])}">` : ''}
<meta name="twitter:card" content="${images[0] ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${htmlEscape(title)}">
<meta name="twitter:description" content="${htmlEscape(metaDescription)}">
${images[0] ? `<meta name="twitter:image" content="${htmlEscape(images[0])}">` : ''}
<script type="application/ld+json">${safeJsonLd}</script>
<style>
:root{color-scheme:dark;--bg:#0b0d10;--panel:#12171d;--line:#2a313a;--text:#f1f4f6;--muted:#a1aab4;--accent:#d9ece9}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 80% 0%,#242019 0,transparent 34%),var(--bg);color:var(--text);font:16px/1.65 Inter,Arial,sans-serif}
a{color:inherit}.wrap{width:min(980px,calc(100% - 32px));margin:0 auto;padding:28px 0 60px}.top{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 0 22px;border-bottom:1px solid #ffffff1a}.brand{font-size:14px;font-weight:800;letter-spacing:.13em;text-decoration:none}.back{font-size:12px;color:var(--accent);text-decoration:none;border:1px solid #ffffff30;border-radius:8px;padding:8px 12px}.panel{margin:28px 0 0;padding:clamp(18px,4vw,34px);border:1px solid #ffffff28;border-radius:20px;background:linear-gradient(145deg,#151a20,#090c10);box-shadow:0 24px 70px #0007}.category{margin:0 0 10px;color:#76c4be;font-size:11px;font-weight:800;letter-spacing:.15em;text-transform:uppercase}.layout{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:30px;align-items:start}.product-image{margin:0;min-height:260px;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;border-radius:14px;background:#f6f7f8}.product-image img{display:block;width:100%;max-height:480px;object-fit:contain}.product-image figcaption{font-size:11px;color:#68727c;margin-top:8px}.no-image{min-height:220px;display:grid;place-items:center;border:1px dashed #ffffff30;border-radius:12px;color:var(--muted)}h1{font-size:clamp(30px,5vw,48px);line-height:1.1;letter-spacing:-.035em;margin:8px 0 16px}.meta{color:var(--muted);margin:7px 0}.description{color:#d1d7dd;white-space:pre-line;margin-top:18px}.details{margin-top:24px;padding-top:20px;border-top:1px solid #ffffff16}.details h2{font-size:17px;margin:0 0 12px}.details p{margin:0;color:#d1d7dd;white-space:pre-line}.details table{width:100%;border-collapse:collapse}.details th,.details td{padding:11px 10px;border-bottom:1px solid #ffffff12;text-align:left;vertical-align:top}.details th{width:42%;font-weight:500;color:var(--muted)}.cta{display:inline-flex;margin-top:22px;padding:12px 18px;border-radius:8px;background:#f1f4f6;color:#111;text-decoration:none;font-size:12px;font-weight:800;letter-spacing:.04em}.footer{margin-top:26px;color:#7f8994;font-size:12px;text-align:center}
@media(max-width:700px){.layout{grid-template-columns:1fr;gap:22px}.product-image{min-height:200px}.wrap{width:min(100% - 24px,980px)}.panel{border-radius:15px}}
</style>
</head>
<body>
<main class="wrap">
<header class="top"><a class="brand" href="${SITE_URL}/">SEERVI TRADING</a><a class="back" href="${SITE_URL}/#profiles">← Browse products</a></header>
<article class="panel">
${categoryMarkup}
<div class="layout">
${imageMarkup}
<div>
<h1>${htmlEscape(name)}</h1>
${modelMarkup}
${hsnMarkup}
${description ? `<p class="description">${htmlEscape(description)}</p>` : ''}
<a class="cta" href="${SITE_URL}/?seerviItem=${encodeURIComponent(item.id)}&amp;seerviCategory=${encodeURIComponent(asText(item.categoryId))}#profiles">ENQUIRE / VIEW IN CATALOGUE</a>
</div>
</div>
${Object.keys(specifications).length ? `<section class="details"><h2>Product specifications</h2><table><tbody>${specRows}</tbody></table></section>` : ''}
${variantsMarkup}
${descriptionMarkup && !description ? descriptionMarkup : ''}
</article>
<footer class="footer">Product information provided by Seervi Trading. For availability and quotation, contact our team.</footer>
</main>
</body>
</html>`;
}

async function copyWebsiteFiles() {
  await fs.rm(OUTPUT, { recursive: true, force: true });
  await fs.mkdir(OUTPUT, { recursive: true });
  const entries = await fs.readdir(ROOT, { withFileTypes: true });
  for (const entry of entries) {
    if (['.git', '.github', 'node_modules', '_site'].includes(entry.name)) continue;
    const source = path.join(ROOT, entry.name);
    const destination = path.join(OUTPUT, entry.name);
    await fs.cp(source, destination, { recursive: true, force: true });
  }
}

async function main() {
  const { apiKey, projectId } = await readProjectConfig();
  console.log(`[Seervi SEO] Reading active products from Firebase project ${projectId}.`);
  const [items, categories] = await Promise.all([
    runPublicQuery({ apiKey, projectId, collectionId: 'items', fieldPath: 'active', value: true, limit: PAGE_LIMIT }),
    runPublicQuery({ apiKey, projectId, collectionId: 'itemCategories', fieldPath: 'active', value: true, limit: 500 })
  ]);
  if (items.length >= PAGE_LIMIT) console.warn(`[Seervi SEO] Product result limit (${PAGE_LIMIT}) reached; verify whether more active items exist.`);
  console.log(`[Seervi SEO] Received ${items.length} active items and ${categories.length} active categories.`);

  const categoryById = new Map(categories.map(category => [category.id, category]));
  const products = items.filter(item => item.id && (item.name || item.model) && item.active === true);
  if (!products.length) throw new Error('No active products with a name or model were returned. Deployment stopped to avoid publishing an empty product sitemap.');

  await copyWebsiteFiles();
  const sitemapUrls = [`<url><loc>${SITE_URL}/</loc></url>`];
  const seenPaths = new Set();
  for (const item of products) {
    const relativeUrl = productPath(item);
    if (seenPaths.has(relativeUrl)) throw new Error(`Product URL collision detected: ${relativeUrl}`);
    seenPaths.add(relativeUrl);
    const absoluteUrl = `${SITE_URL}${relativeUrl}`;
    const outputDir = path.join(OUTPUT, relativeUrl.replace(/^\/+|\/+$/g, ''));
    await fs.mkdir(outputDir, { recursive: true });
    const category = categoryById.get(asText(item.categoryId));
    const subcategory = categoryById.get(asText(item.subcategoryId));
    await fs.writeFile(path.join(outputDir, 'index.html'), pageHtml(item, asText(category?.name), asText(subcategory?.name), absoluteUrl), 'utf8');
    sitemapUrls.push(`<url><loc>${xmlEscape(absoluteUrl)}</loc></url>`);
  }

  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapUrls.map(url => `  ${url}`).join('\n')}\n</urlset>\n`;
  await fs.writeFile(path.join(OUTPUT, 'sitemap.xml'), sitemap, 'utf8');
  await fs.writeFile(path.join(OUTPUT, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\n`, 'utf8');
  console.log(`[Seervi SEO] Generated ${products.length} static product pages.`);
  console.log(`[Seervi SEO] Sitemap contains ${sitemapUrls.length} URLs.`);
}

main().catch(error => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});
