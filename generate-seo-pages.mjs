import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT = path.join(ROOT, '_site');
const SITE_URL = 'https://seervitrading.in';
const PROJECT_ID_FALLBACK = 'seervi-trading-crm';
const PAGE_LIMIT = 5000;
const CATEGORY_LIMIT = 1000;



const INDIA_MARKETS = [
  { city: 'Delhi', state: 'Delhi', region: 'North India' },
  { city: 'Gurugram', state: 'Haryana', region: 'North India' },
  { city: 'Noida', state: 'Uttar Pradesh', region: 'North India' },
  { city: 'Jaipur', state: 'Rajasthan', region: 'North India' },
  { city: 'Lucknow', state: 'Uttar Pradesh', region: 'North India' },
  { city: 'Chandigarh', state: 'Chandigarh', region: 'North India' },
  { city: 'Ludhiana', state: 'Punjab', region: 'North India' },
  { city: 'Dehradun', state: 'Uttarakhand', region: 'North India' },
  { city: 'Mumbai', state: 'Maharashtra', region: 'West India' },
  { city: 'Navi Mumbai', state: 'Maharashtra', region: 'West India' },
  { city: 'Pune', state: 'Maharashtra', region: 'West India' },
  { city: 'Nagpur', state: 'Maharashtra', region: 'West India' },
  { city: 'Ahmedabad', state: 'Gujarat', region: 'West India' },
  { city: 'Surat', state: 'Gujarat', region: 'West India' },
  { city: 'Vadodara', state: 'Gujarat', region: 'West India' },
  { city: 'Indore', state: 'Madhya Pradesh', region: 'Central India' },
  { city: 'Bhopal', state: 'Madhya Pradesh', region: 'Central India' },
  { city: 'Raipur', state: 'Chhattisgarh', region: 'Central India' },
  { city: 'Bengaluru', state: 'Karnataka', region: 'South India' },
  { city: 'Mysuru', state: 'Karnataka', region: 'South India' },
  { city: 'Mangaluru', state: 'Karnataka', region: 'South India' },
  { city: 'Chennai', state: 'Tamil Nadu', region: 'South India' },
  { city: 'Coimbatore', state: 'Tamil Nadu', region: 'South India' },
  { city: 'Hyderabad', state: 'Telangana', region: 'South India' },
  { city: 'Vijayawada', state: 'Andhra Pradesh', region: 'South India' },
  { city: 'Visakhapatnam', state: 'Andhra Pradesh', region: 'South India' },
  { city: 'Kochi', state: 'Kerala', region: 'South India' },
  { city: 'Kozhikode', state: 'Kerala', region: 'South India' },
  { city: 'Kolkata', state: 'West Bengal', region: 'East India' },
  { city: 'Bhubaneswar', state: 'Odisha', region: 'East India' },
  { city: 'Patna', state: 'Bihar', region: 'East India' },
  { city: 'Ranchi', state: 'Jharkhand', region: 'East India' },
  { city: 'Guwahati', state: 'Assam', region: 'North East India' },
  { city: 'Siliguri', state: 'West Bengal', region: 'East India' }
];


function fail(message) {
  console.error(`[Seervi SEO] ${message}`);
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
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 70) || 'product';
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

function categoryPath(category) {
  return `/products/category/${slugify(category.name)}-${stableIdHash(category.id)}/`;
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
      where: { fieldFilter: { field: { fieldPath }, op: 'EQUAL', value: { booleanValue: value } } },
      limit
    }
  };
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'referer': `${SITE_URL}/` },
    body: JSON.stringify(body)
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`Firestore ${collectionId} query failed (${response.status}): ${raw.slice(0, 900)}`);
  let rows;
  try { rows = JSON.parse(raw); }
  catch { throw new Error(`Firestore ${collectionId} query returned invalid JSON.`); }
  return rows.filter(row => row?.document).map(row => documentToObject(row.document));
}

function asText(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

// Remove the factory-specific KL- prefix from customer-facing model labels.
// Do not change product IDs or URL generation; existing product URLs must remain stable.
function cleanModelLabel(value) {
  return asText(value).replace(/^KL\s*[-–—]?\s*/i, '').trim();
}

function decodeURIComponentSafe(value) {
  try { return decodeURIComponent(value); }
  catch { return value; }
}

function resolveProductImageUrl(value) {
  const raw = asText(value);
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('//')) return `https:${raw}`;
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
  const candidates = [item.imageWebpUrl, ...(Array.isArray(item.galleryImages) ? item.galleryImages : [])];
  const images = [];
  for (const value of candidates) {
    const image = resolveProductImageUrl(value);
    if (image && !images.some(existing => existing.toLowerCase() === image.toLowerCase())) images.push(image);
  }
  return images;
}

function getSpecifications(item) {
  if (!item.specifications || typeof item.specifications !== 'object' || Array.isArray(item.specifications)) return {};
  return Object.fromEntries(Object.entries(item.specifications)
    .map(([key, value]) => [asText(key), asText(value)]).filter(([key, value]) => key && value));
}

function getColourVariants(item) {
  const source = Array.isArray(item.colourVariants) ? item.colourVariants : (Array.isArray(item.variants) ? item.variants : []);
  return [...new Set(source.map(entry => typeof entry === 'object' ? asText(entry?.name) : asText(entry)).filter(Boolean))];
}

function formatUpdatedDate(item) {
  const raw = item.updatedAt || item.createdAt;
  if (!raw) return '';
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

function commonStyles() {
  return `<style>
:root{color-scheme:dark;--bg:#0b0d10;--panel:#12171d;--line:#2a313a;--text:#f1f4f6;--muted:#a1aab4;--accent:#d9ece9}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 80% 0%,#242019 0,transparent 34%),var(--bg);color:var(--text);font:16px/1.65 Inter,Arial,sans-serif}
a{color:inherit}.wrap{width:min(980px,calc(100% - 32px));margin:0 auto;padding:28px 0 60px}.top{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 0 22px;border-bottom:1px solid #ffffff1a}.brand{font-size:14px;font-weight:800;letter-spacing:.13em;text-decoration:none}.back{font-size:12px;color:var(--accent);text-decoration:none;border:1px solid #ffffff30;border-radius:8px;padding:8px 12px}.panel{margin:28px 0 0;padding:clamp(18px,4vw,34px);border:1px solid #ffffff28;border-radius:20px;background:linear-gradient(145deg,#151a20,#090c10);box-shadow:0 24px 70px #0007}.category{margin:0 0 10px;color:#76c4be;font-size:11px;font-weight:800;letter-spacing:.15em;text-transform:uppercase}.layout{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:30px;align-items:start}.product-image{margin:0;min-height:260px;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;border-radius:14px;background:#f6f7f8}.product-image img{display:block;width:100%;max-height:480px;object-fit:contain}.product-image figcaption{font-size:11px;color:#68727c;margin-top:8px}.no-image{min-height:220px;display:grid;place-items:center;border:1px dashed #ffffff30;border-radius:12px;color:var(--muted)}h1{font-size:clamp(30px,5vw,48px);line-height:1.1;letter-spacing:-.035em;margin:8px 0 16px}.meta{color:var(--muted);margin:7px 0}.description{color:#d1d7dd;white-space:pre-line;margin-top:18px}.details{margin-top:24px;padding-top:20px;border-top:1px solid #ffffff16}.details h2{font-size:17px;margin:0 0 12px}.details p{margin:0;color:#d1d7dd;white-space:pre-line}.details table{width:100%;border-collapse:collapse}.details th,.details td{padding:11px 10px;border-bottom:1px solid #ffffff12;text-align:left;vertical-align:top}.details th{width:42%;font-weight:500;color:var(--muted)}.cta{display:inline-flex;margin-top:22px;padding:12px 18px;border-radius:8px;background:#f1f4f6;color:#111;text-decoration:none;font-size:12px;font-weight:800;letter-spacing:.04em}.cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.card{display:block;padding:14px;border:1px solid #ffffff20;border-radius:12px;text-decoration:none;background:#0d1217}.card img{width:100%;height:150px;object-fit:contain;background:#f6f7f8;border-radius:8px}.card h2{font-size:17px;line-height:1.3;margin:10px 0 4px}.card p{font-size:13px;color:var(--muted);margin:4px 0}.crumbs{font-size:12px;color:var(--muted);margin:0 0 14px}.crumbs a{color:var(--accent)}.footer{margin-top:26px;color:#7f8994;font-size:12px;text-align:center}
@media(max-width:700px){.layout{grid-template-columns:1fr;gap:22px}.product-image{min-height:200px}.wrap{width:min(100% - 24px,980px)}.panel{border-radius:15px}.cards{grid-template-columns:1fr}}
</style>`;
}

function productCard(item) {
  const name = asText(item.name) || asText(item.model) || 'Product';
  const model = cleanModelLabel(item.model);
  const image = getImages(item)[0];
  const specs = Object.entries(getSpecifications(item)).slice(0, 2).map(([k, v]) => `${k}: ${v}`).join(' · ');
  return `<a class="card" href="${htmlEscape(`${SITE_URL}${productPath(item)}`)}">${image ? `<img src="${htmlEscape(image)}" alt="${htmlEscape(name)}" loading="lazy">` : ''}<h2>${htmlEscape(name)}</h2>${model ? `<p>Model: ${htmlEscape(model)}</p>` : ''}${specs ? `<p>${htmlEscape(specs)}</p>` : ''}<p>View product details and enquiry</p></a>`;
}

function pageHtml(item, categoryName, subcategoryName, url, relatedProducts = []) {
  const name = asText(item.name) || asText(item.model) || 'Product';
  const model = cleanModelLabel(item.model);
  const hsn = asText(item.hsnCode || item.hsn);
  const description = asText(item.description);
  const specifications = getSpecifications(item);
  const variants = getColourVariants(item);
  const images = getImages(item);
  const categoryLine = [categoryName, subcategoryName].filter(Boolean).join(' / ');
  const title = [name, model && model.toLowerCase() !== name.toLowerCase() ? model : '', categoryName, 'Seervi Trading'].filter(Boolean).join(' | ').slice(0, 180);
  const factualSummary = [description, model ? `Model: ${model}.` : '', categoryLine ? `Category: ${categoryLine}.` : '', ...Object.entries(specifications).slice(0, 4).map(([key, value]) => `${key}: ${value}.`)].filter(Boolean).join(' ');
  const metaDescription = (factualSummary || `View ${name} product details, specifications and wholesale enquiry options from Seervi Trading.`).replace(/\s+/g, ' ').slice(0, 170);
  const imageMarkup = images.length
    ? `<figure class="product-image"><img src="${htmlEscape(images[0])}" alt="${htmlEscape([name, model, categoryName].filter(Boolean).join(' '))}" loading="eager" fetchpriority="high">${images.length > 1 ? `<figcaption>${images.length} product images available</figcaption>` : ''}</figure>`
    : '<div class="no-image">Product image currently unavailable</div>';
  const specRows = Object.entries(specifications).map(([key, value]) => `<tr><th scope="row">${htmlEscape(key)}</th><td>${htmlEscape(value)}</td></tr>`).join('');
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${url}#product`,
    name,
    description: metaDescription,
    url,
    ...(images.length ? { image: images } : {}),
    ...(model ? { model } : {}),
    ...(categoryLine ? { category: categoryLine } : {}),
    additionalProperty: Object.entries(specifications).map(([property, value]) => ({
      '@type': 'PropertyValue', name: property, value
    })),
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    isPartOf: { '@type': 'WebSite', '@id': `${SITE_URL}/#website` }
  };
  const safeJsonLd = JSON.stringify(jsonLd).replace(/</g, '\\u003c');
  const variantsMarkup = variants.length ? `<section class="details"><h2>Available colour variants</h2><p>${variants.map(htmlEscape).join(' · ')}</p></section>` : '';
  const relatedMarkup = relatedProducts.length ? `<section class="details"><h2>Related products</h2><div class="cards">${relatedProducts.map(productCard).join('')}</div></section>` : '';
  const categoryMarkup = categoryLine ? `<p class="category">${htmlEscape(categoryLine)}</p>` : '';
  const breadcrumbMarkup = `<nav class="crumbs"><a href="${SITE_URL}/">Home</a>${categoryLine ? ` / ${htmlEscape(categoryLine)}` : ''} / ${htmlEscape(name)}</nav>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${htmlEscape(title)}</title>
<meta name="description" content="${htmlEscape(metaDescription)}"><meta name="robots" content="index,follow,max-image-preview:large"><link rel="canonical" href="${htmlEscape(url)}">
<meta property="og:type" content="product"><meta property="og:site_name" content="Seervi Trading"><meta property="og:title" content="${htmlEscape(title)}"><meta property="og:description" content="${htmlEscape(metaDescription)}"><meta property="og:url" content="${htmlEscape(url)}">${images[0] ? `<meta property="og:image" content="${htmlEscape(images[0])}">` : ''}
<meta name="twitter:card" content="${images[0] ? 'summary_large_image' : 'summary'}"><meta name="twitter:title" content="${htmlEscape(title)}"><meta name="twitter:description" content="${htmlEscape(metaDescription)}">${images[0] ? `<meta name="twitter:image" content="${htmlEscape(images[0])}">` : ''}<script type="application/ld+json">${safeJsonLd}</script>${commonStyles()}</head>
<body><main class="wrap"><header class="top"><a class="brand" href="${SITE_URL}/">SEERVI TRADING</a><a class="back" href="${SITE_URL}/#profiles">← Browse products</a></header><article class="panel">${breadcrumbMarkup}${categoryMarkup}<div class="layout">${imageMarkup}<div><h1>${htmlEscape(name)}</h1>${model ? `<p class="meta"><strong>Model:</strong> ${htmlEscape(model)}</p>` : ''}${hsn ? `<p class="meta"><strong>HSN:</strong> ${htmlEscape(hsn)}</p>` : ''}${description ? `<p class="description">${htmlEscape(description)}</p>` : `<p class="description">View product details and verified specifications for ${htmlEscape(name)} from Seervi Trading. Contact us for availability and a wholesale quotation.</p>`}<a class="cta" href="${SITE_URL}/?seerviItem=${encodeURIComponent(item.id)}&amp;seerviCategory=${encodeURIComponent(asText(item.categoryId))}#profiles">ENQUIRE / VIEW IN CATALOGUE</a></div></div>
${Object.keys(specifications).length ? `<section class="details"><h2>Product specifications</h2><table><tbody>${specRows}</tbody></table></section>` : ''}${variantsMarkup}${relatedMarkup}</article><footer class="footer">Product information provided by Seervi Trading. For availability and quotation, contact our team.</footer></main></body></html>`;
}

function categoryPageHtml(category, parentCategory, products, url) {
  const name = asText(category.name) || 'Products';
  const parentName = asText(parentCategory?.name);
  const categoryLabel = `${parentName ? `${parentName} ` : ''}${name}`.trim();
  const isProfileCategory = /aluminium|aluminum|profile/i.test(`${name} ${parentName}`);
  const isStripCategory = /strip/i.test(`${name} ${parentName}`);
  const isDriverCategory = /smps|driver|power supply/i.test(`${name} ${parentName}`);

  let title = `${categoryLabel} | Seervi Trading`;
  let description = `Explore ${categoryLabel} from Seervi Trading. View available models, product images and listed specifications, and contact us for wholesale and bulk enquiries in India.`;
  let intro = `Explore the current ${categoryLabel} catalogue from Seervi Trading. Review the listed product models, images and specifications, then contact our team to confirm availability and request a wholesale quotation.`;
  let guidanceHeading = 'Before placing an enquiry';
  let guidance = [
    'Share the product model or catalogue reference you are interested in.',
    'Confirm the required quantity and ask us to verify current availability.',
    'Request the applicable specifications and quotation before confirming the order.'
  ];

  if (isProfileCategory) {
    title = 'Aluminium LED Profiles for LED Strip Lights | Wholesale India | Seervi Trading';
    description = 'Browse aluminium LED profiles and LED strip aluminium channels at Seervi Trading. Compare listed models, profile dimensions and images for wholesale enquiries across India.';
    intro = 'Seervi Trading provides a catalogue of aluminium LED profiles for LED strip lighting applications. Buyers can compare the listed aluminium profile models, cross-section images and available dimensions before requesting a quotation. The range is presented for lighting dealers, electrical wholesalers, fabricators, contractors and project buyers looking for LED strip aluminium channels. Contact Seervi Trading with the model reference, required quantity and destination to confirm current availability and wholesale terms.';
    guidanceHeading = 'How to choose an aluminium LED profile';
    guidance = [
      'Compare the profile width, height and cross-section dimensions shown for each listed model with the available installation space.',
      'Check the internal channel width against the LED strip width; allow for the strip and any required fitting clearance.',
      'Confirm the intended installation method and whether the selected profile requires a compatible cover, end caps or mounting accessories.',
      'Share the exact model reference, quantity and delivery destination with Seervi Trading so availability, packing and transport options can be confirmed.'
    ];
  } else if (isStripCategory) {
    title = 'LED Strip Lights | Wholesale Enquiries | Seervi Trading';
    description = 'View LED strip light models from Seervi Trading, including available images and listed specifications. Contact us for wholesale and bulk enquiries across India.';
    intro = 'Browse the LED strip light models currently listed in the Seervi Trading catalogue. Check each product page for its available model details and published specifications, then contact us to confirm suitability, quantity and current availability.';
  } else if (isDriverCategory) {
    title = 'LED SMPS Power Supplies and Drivers | Seervi Trading';
    description = 'Explore LED SMPS power supplies and drivers listed by Seervi Trading. Review available models and specifications and enquire for wholesale quantities.';
    intro = 'Browse the LED SMPS power supplies and drivers listed in the Seervi Trading catalogue. Review the voltage, wattage and other specifications shown on each product page, and confirm electrical compatibility and availability before ordering.';
  }

  const modelNames = [...new Set(products.map(item => cleanModelLabel(item.model) || asText(item.name)).filter(Boolean))];
  const modelSummary = modelNames.length
    ? `<p>Models currently listed in this category: ${htmlEscape(modelNames.join(', '))}.</p>`
    : '';
  const guidanceMarkup = guidance.map(point => `<li>${htmlEscape(point)}</li>`).join('');
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: title,
    description,
    url,
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: products.length,
      itemListElement: products.map((item, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        url: `${SITE_URL}${productPath(item)}`,
        name: asText(item.name) || asText(item.model)
      }))
    }
  };
  const cards = products.map(productCard).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${htmlEscape(title)}</title><meta name="description" content="${htmlEscape(description)}"><meta name="robots" content="index,follow,max-image-preview:large"><link rel="canonical" href="${htmlEscape(url)}"><meta property="og:type" content="website"><meta property="og:site_name" content="Seervi Trading"><meta property="og:title" content="${htmlEscape(title)}"><meta property="og:description" content="${htmlEscape(description)}"><meta property="og:url" content="${htmlEscape(url)}"><script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>${commonStyles()}</head><body><main class="wrap"><header class="top"><a class="brand" href="${SITE_URL}/">SEERVI TRADING</a><a class="back" href="${SITE_URL}/#profiles">← Browse products</a></header><article class="panel"><nav class="crumbs"><a href="${SITE_URL}/">Home</a>${parentName ? ` / ${htmlEscape(parentName)}` : ''} / ${htmlEscape(name)}</nav><p class="category">${htmlEscape(parentName || 'Product catalogue')}</p><h1>${htmlEscape(isProfileCategory ? 'Aluminium LED Profiles' : name)}</h1><p class="description">${htmlEscape(intro)}</p>${modelSummary}<section class="details"><h2>${htmlEscape(guidanceHeading)}</h2><ul>${guidanceMarkup}</ul></section><section class="details"><h2>Available ${htmlEscape(categoryLabel)} models (${products.length})</h2><div class="cards">${cards}</div></section><section class="details"><h2>Product selection guide</h2><h3>Which profile size should I select?</h3><p>Compare the listed cross-section dimensions with the installation space and the width of the LED strip you plan to use. Confirm the fit before ordering.</p><h3>Are covers and end caps included?</h3><p>Accessories can vary by model and order. Ask Seervi Trading to confirm exactly what is included or compatible with your selected profile.</p><h3>Can I enquire for wholesale quantities?</h3><p>Yes. Share the model reference, required quantity and destination to request a wholesale quotation and discuss transport options across India.</p></section><section class="details"><h2>Wholesale and bulk enquiries</h2><p>Send Seervi Trading the model reference, required quantity and destination. Our team can confirm current availability, applicable specifications, quotation and transport options. Product pricing and availability should be confirmed before placing an order.</p><a class="cta" href="${SITE_URL}/#profiles">ENQUIRE / VIEW IN CATALOGUE</a></section></article><footer class="footer">Seervi Trading · LED lighting products and wholesale enquiries in India.</footer></main></body></html>`;
}

function locationPageHtml(market, products, url) {
  const city = asText(market.city);
  const state = asText(market.state);
  const region = asText(market.region);
  const title = `LED Lighting Products Supply to ${city}, ${state} | Seervi Trading`;
  const description = `Explore aluminium LED profiles, LED strip lights, rope lights and SMPS LED drivers from Seervi Trading for wholesale and bulk enquiries delivered to ${city}, ${state}. Dispatch by transport or courier is subject to destination and shipment feasibility.`;
  const introByRegion = {
    'North India': `Trade buyers in ${city} can enquire about Seervi Trading's LED lighting components. Orders can be dispatched from our base through suitable transport or courier, subject to destination and shipment feasibility.`,
    'West India': `Dealers, retailers, contractors and project buyers in ${city} can request product information and wholesale quotations. Dispatch is arranged through suitable transport or courier, subject to destination and shipment feasibility.`,
    'South India': `Dealers, retailers, fabricators and project buyers in ${city} can enquire about listed LED lighting components and bulk-order transport. Seervi Trading does not claim a local branch in this city.`,
    'East India': `Wholesale buyers and project customers in ${city} can review available models and request specifications and quotations. Delivery is coordinated through transport or courier where service is available.`,
    'Central India': `Businesses and project buyers in ${city} can contact Seervi Trading about product models, bulk quantities and transport arrangements from our base.`,
    'North East India': `Customers and trade buyers in ${city} can enquire about available LED lighting components, bulk quantities and transport feasibility before confirming an order.`
  };
  const productsMarkup = products.map(productCard).join('');
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: title,
    description,
    url,
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: products.length,
      itemListElement: products.map((item, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        url: `${SITE_URL}${productPath(item)}`,
        name: asText(item.name) || asText(item.model) || 'LED lighting product'
      }))
    }
  };
  const safeJsonLd = JSON.stringify(jsonLd).replace(/</g, '\\u003c');
  const marketLinks = INDIA_MARKETS.map(m => {
    const href = `${SITE_URL}/locations/${slugify(m.city)}-${slugify(m.state)}/`;
    return `<a href="${htmlEscape(href)}">${htmlEscape(m.city)}</a>`;
  }).join(' · ');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${htmlEscape(title)}</title><meta name="description" content="${htmlEscape(description)}">
<meta name="robots" content="index,follow,max-image-preview:large"><link rel="canonical" href="${htmlEscape(url)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Seervi Trading"><meta property="og:title" content="${htmlEscape(title)}"><meta property="og:description" content="${htmlEscape(description)}"><meta property="og:url" content="${htmlEscape(url)}">
<script type="application/ld+json">${safeJsonLd}</script>${commonStyles()}
</head><body><main class="wrap"><header class="top"><a class="brand" href="${SITE_URL}/">SEERVI TRADING</a><a class="back" href="${SITE_URL}/#profiles">← Browse products</a></header>
<article class="panel"><nav class="crumbs"><a href="${SITE_URL}/">Home</a> / ${htmlEscape(region)} / ${htmlEscape(city)}</nav>
<p class="category">Wholesale enquiries · ${htmlEscape(region)}</p><h1>LED Lighting Products Supply to ${htmlEscape(city)}</h1>
<p class="description">${htmlEscape(introByRegion[region] || introByRegion['South India'])}</p>
<section class="details"><h2>Product range</h2><p>Aluminium LED profiles · LED strip lights · LED rope lights · SMPS and LED drivers</p>
<p>Ask us for current models, genuine specifications, bulk quantities, quotation and transport options to ${htmlEscape(city)}, ${htmlEscape(state)}.</p></section>
<section class="details"><h2>Products available for enquiry (${products.length})</h2><div class="cards">${productsMarkup}</div></section>
<section class="details"><h2>Wholesale supply enquiries</h2><p>Seervi Trading works with trade buyers and project customers. Pricing depends on model, specification, quantity and transport. Contact us to confirm current availability, dispatch arrangements and delivery feasibility before placing an order. Seervi Trading operates from its base and does not represent this city as a physical branch location.</p><a class="cta" href="${SITE_URL}/?#profiles">CONTACT / VIEW CATALOGUE</a></section>
<section class="details"><h2>Other city markets</h2><p>${marketLinks}</p></section></article>
<footer class="footer">Seervi Trading · LED lighting components · Pan-India supply through transport/courier</footer></main></body></html>`;
}

async function copyWebsiteFiles() {
  await fs.rm(OUTPUT, { recursive: true, force: true });
  await fs.mkdir(OUTPUT, { recursive: true });
  const entries = await fs.readdir(ROOT, { withFileTypes: true });
  for (const entry of entries) {
    if (['.git', '.github', 'node_modules', '_site', 'seervi-seo-pan-india-package.zip', 'seervi-seo-pan-india-package'].includes(entry.name)) continue;
    await fs.cp(path.join(ROOT, entry.name), path.join(OUTPUT, entry.name), { recursive: true, force: true });
  }
}

async function writePage(relativeUrl, html) {
  const outputDir = path.join(OUTPUT, relativeUrl.replace(/^\/+|\/+$/g, ''));
  await fs.mkdir(outputDir, { recursive: true });
  await fs.writeFile(path.join(outputDir, 'index.html'), html, 'utf8');
}

function coreLandingPageHtml({ title, description, url, body, jsonLd }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${htmlEscape(title)}</title><meta name="description" content="${htmlEscape(description)}"><meta name="robots" content="index,follow,max-image-preview:large"><link rel="canonical" href="${htmlEscape(url)}"><meta property="og:type" content="website"><meta property="og:site_name" content="Seervi Trading"><meta property="og:title" content="${htmlEscape(title)}"><meta property="og:description" content="${htmlEscape(description)}"><meta property="og:url" content="${htmlEscape(url)}"><script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>${commonStyles()}</head><body><main class="wrap"><header class="top"><a class="brand" href="${SITE_URL}/">SEERVI TRADING</a><nav style="display:flex;gap:12px;flex-wrap:wrap"><a class="back" href="${SITE_URL}/products/">Products</a><a class="back" href="${SITE_URL}/contact/">Contact</a><a class="back" href="${SITE_URL}/signup/">Sign Up</a><a class="back" href="${SITE_URL}/login/">Login</a></nav></header><article class="panel">${body}</article><footer class="footer">Seervi Trading · LED lighting products and wholesale enquiries across India.</footer></main></body></html>`;
}

function productsHubHtml(products, categoryPages, url) {
  const categories = categoryPages.map(({ category, url: categoryUrl, count }) => `<a class="card" href="${htmlEscape(categoryUrl)}"><h3>${htmlEscape(category.name)}</h3><p>${count} active product${count === 1 ? '' : 's'} listed. View models and product details.</p></a>`).join('');
  const featured = products.slice(0, 60).map(item => {
    const label = cleanModelLabel(item.model || item.name || 'Product');
    const path = `${SITE_URL}${productPath(item)}`;
    return `<a class="card" href="${htmlEscape(path)}"><h3>${htmlEscape(label)}</h3><p>${htmlEscape(asText(item.name) || label)}</p></a>`;
  }).join('');
  const body = `<nav class="crumbs"><a href="${SITE_URL}/">Home</a> / Products</nav><p class="category">SEERVI TRADING CATALOGUE</p><h1>LED Lighting Products</h1><p class="description">Explore Seervi Trading product listings, including aluminium LED profiles, LED strip lights, LED rope lights and SMPS LED drivers. Product specifications, current availability and wholesale quotations are confirmed against each requirement.</p><section class="details"><h2>Product categories</h2><div class="cards">${categories || '<p>Contact Seervi Trading for current product categories.</p>'}</div></section><section class="details"><h2>Available product models</h2><div class="cards">${featured}</div></section><section class="details"><h2>Wholesale and bulk enquiries</h2><p>Share the product model, required quantity and delivery destination to request current availability and a quotation.</p><a class="cta" href="${SITE_URL}/contact/">CONTACT SEERVI TRADING</a></section>`;
  return coreLandingPageHtml({ title: 'Products | LED Profiles, LED Strips, Rope Lights & Drivers | Seervi Trading', description: 'Browse Seervi Trading product categories and active models: aluminium LED profiles, LED strip lights, LED rope lights and SMPS LED drivers. Enquire for wholesale supply across India.', url, body, jsonLd: { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'Seervi Trading Products', url, description: 'LED lighting product catalogue and wholesale enquiries.' } });
}

function contactLandingHtml(url) {
  const body = `<nav class="crumbs"><a href="${SITE_URL}/">Home</a> / Contact</nav><p class="category">BUSINESS ENQUIRIES</p><h1>Contact Seervi Trading</h1><p class="description">Contact Seervi Trading for aluminium LED profiles, LED strip lights, LED rope lights, SMPS LED drivers, product specifications, availability and wholesale quotations.</p><section class="details"><h2>Business and sourcing contacts</h2><p><strong>Kailash Seervi</strong><br><a href="https://wa.me/917073741650">WhatsApp / Call: +91 70737 41650</a></p><p><strong>Shravan Kumar</strong><br><a href="https://wa.me/919740598345">WhatsApp / Call: +91 97405 98345</a></p><p><strong>Email</strong><br><a href="mailto:seervitrading@gmail.com">seervitrading@gmail.com</a></p></section><section class="details"><h2>Business address</h2><p>Nagarbhavi Circle,<br>Jannabharathi Main Road,<br>Bengaluru – 566072,<br>India</p><p>For product enquiries, share the model or product photo, required quantity and delivery destination.</p></section><a class="cta" href="https://wa.me/917073741650">CONTACT US ON WHATSAPP</a>`;
  return coreLandingPageHtml({ title: 'Contact Seervi Trading | Wholesale LED Lighting Enquiries', description: 'Contact Seervi Trading in Bengaluru, India for aluminium LED profiles, LED strip lights, LED rope lights and SMPS LED drivers. WhatsApp, phone and email details.', url, body, jsonLd: { '@context': 'https://schema.org', '@type': 'ContactPage', name: 'Contact Seervi Trading', url, mainEntity: { '@type': 'Organization', name: 'Seervi Trading', email: 'seervitrading@gmail.com', telephone: '+91 70737 41650', address: { '@type': 'PostalAddress', streetAddress: 'Nagarbhavi Circle, Jannabharathi Main Road', addressLocality: 'Bengaluru', postalCode: '566072', addressCountry: 'IN' } } } });
}

function authLandingHtml(kind, url) {
  const signup = kind === 'signup';
  const title = signup ? 'Sign Up | Create a Seervi Trading Business Account' : 'Login | Seervi Trading Customer and Business Portal';
  const heading = signup ? 'Create a Seervi Trading Account' : 'Login to Seervi Trading';
  const description = signup
    ? 'Create a Seervi Trading customer account to connect business enquiries, quotations, party details and order history.'
    : 'Access your Seervi Trading account to view your customer or business dashboard, enquiries and order information.';
  const cta = signup ? 'CONTINUE TO SIGN UP' : 'CONTINUE TO LOGIN';
  const query = signup ? 'signup' : 'login';
  const body = `<nav class="crumbs"><a href="${SITE_URL}/">Home</a> / ${signup ? 'Sign Up' : 'Login'}</nav><p class="category">SEERVI TRADING / ${signup ? 'BUSINESS ACCOUNT' : 'SECURE ACCOUNT ACCESS'}</p><h1>${htmlEscape(heading)}</h1><p class="description">${htmlEscape(description)}</p><section class="details"><h2>${signup ? 'Business account registration' : 'Customer and business login'}</h2><p>${signup ? 'Register with your name and email, then complete the required party or business details. Your account is created after the compulsory registration details are submitted.' : 'Use your registered account credentials to access the appropriate Seervi Trading dashboard. Account access is handled through the secure website sign-in form.'}</p><a class="cta" href="${SITE_URL}/?seerviAuth=${query}">${cta}</a></section><p>${signup ? `Already registered? <a href="${SITE_URL}/login/">Login here</a>.` : `New to Seervi Trading? <a href="${SITE_URL}/signup/">Create an account</a>.`}</p><p>Need assistance? <a href="${SITE_URL}/contact/">Contact Seervi Trading</a>.</p>`;
  return coreLandingPageHtml({ title, description, url, body, jsonLd: { '@context': 'https://schema.org', '@type': 'WebPage', name: heading, url, description } });
}

async function main() {
  const { apiKey, projectId } = await readProjectConfig();
  console.log(`[Seervi SEO] Reading active products and categories from Firebase project ${projectId}.`);
  const [items, categories] = await Promise.all([
    runPublicQuery({ apiKey, projectId, collectionId: 'items', fieldPath: 'active', value: true, limit: PAGE_LIMIT }),
    runPublicQuery({ apiKey, projectId, collectionId: 'itemCategories', fieldPath: 'active', value: true, limit: CATEGORY_LIMIT })
  ]);
  if (items.length >= PAGE_LIMIT) console.warn(`[Seervi SEO] Product result limit (${PAGE_LIMIT}) reached; verify whether more active items exist.`);
  if (categories.length >= CATEGORY_LIMIT) console.warn(`[Seervi SEO] Category result limit (${CATEGORY_LIMIT}) reached; verify whether more active categories exist.`);

  const categoryById = new Map(categories.map(category => [category.id, category]));
  const products = items.filter(item => item.id && (item.name || item.model) && item.active === true);
  if (!products.length) throw new Error('No active products with a name or model were returned. Deployment stopped to avoid publishing an empty product sitemap.');

  await copyWebsiteFiles();
  const sitemapUrls = new Map();
  const addSitemapUrl = (url, lastmod = '', images = []) => {
    const imageXml = images.slice(0, 10).map(image => `<image:image><image:loc>${xmlEscape(image)}</image:loc></image:image>`).join('');
    sitemapUrls.set(url, `<url><loc>${xmlEscape(url)}</loc>${lastmod ? `<lastmod>${xmlEscape(lastmod)}</lastmod>` : ''}${imageXml}</url>`);
  };
  addSitemapUrl(`${SITE_URL}/`);

  const productsBySubcategory = new Map();
  const productsByCategory = new Map();
  for (const item of products) {
    if (item.subcategoryId) {
      if (!productsBySubcategory.has(asText(item.subcategoryId))) productsBySubcategory.set(asText(item.subcategoryId), []);
      productsBySubcategory.get(asText(item.subcategoryId)).push(item);
    }
    if (item.categoryId) {
      if (!productsByCategory.has(asText(item.categoryId))) productsByCategory.set(asText(item.categoryId), []);
      productsByCategory.get(asText(item.categoryId)).push(item);
    }
  }

  const categoryPages = [];
  for (const category of categories) {
    const categoryProducts = category.type === 'subcategory'
      ? (productsBySubcategory.get(category.id) || [])
      : (productsByCategory.get(category.id) || []);
    if (!categoryProducts.length || !category.id || !category.name) continue;
    const parent = category.type === 'subcategory' ? categoryById.get(asText(category.parentId)) : null;
    const relativeUrl = categoryPath(category);
    const absoluteUrl = `${SITE_URL}${relativeUrl}`;
    await writePage(relativeUrl, categoryPageHtml(category, parent, categoryProducts, absoluteUrl));
    addSitemapUrl(absoluteUrl, formatUpdatedDate(category));
    categoryPages.push({ category, url: absoluteUrl, count: categoryProducts.length });
  }



  const corePages = [
    { path: '/products/', html: productsHubHtml(products, categoryPages, `${SITE_URL}/products/`) },
    { path: '/contact/', html: contactLandingHtml(`${SITE_URL}/contact/`) },
    { path: '/signup/', html: authLandingHtml('signup', `${SITE_URL}/signup/`) },
    { path: '/login/', html: authLandingHtml('login', `${SITE_URL}/login/`) }
  ];
  for (const page of corePages) {
    await writePage(page.path, page.html);
    addSitemapUrl(`${SITE_URL}${page.path}`);
  }

  const locationPages = [];
  for (const market of INDIA_MARKETS) {
    const relativeUrl = `/locations/${slugify(market.city)}-${slugify(market.state)}/`;
    const absoluteUrl = `${SITE_URL}${relativeUrl}`;
    await writePage(relativeUrl, locationPageHtml(market, products, absoluteUrl));
    addSitemapUrl(absoluteUrl);
    locationPages.push({ city: market.city, url: absoluteUrl });
  }

  const seenPaths = new Set();
  for (const item of products) {
    const relativeUrl = productPath(item);
    if (seenPaths.has(relativeUrl)) throw new Error(`Product URL collision detected: ${relativeUrl}`);
    seenPaths.add(relativeUrl);
    const absoluteUrl = `${SITE_URL}${relativeUrl}`;
    const category = categoryById.get(asText(item.categoryId));
    const subcategory = categoryById.get(asText(item.subcategoryId));
    const relatedPool = products.filter(candidate => candidate.id !== item.id && (
      (item.subcategoryId && candidate.subcategoryId === item.subcategoryId) ||
      (item.categoryId && candidate.categoryId === item.categoryId)
    ));
    const related = relatedPool.sort((a, b) => {
      const sameSubA = a.subcategoryId && a.subcategoryId === item.subcategoryId ? 1 : 0;
      const sameSubB = b.subcategoryId && b.subcategoryId === item.subcategoryId ? 1 : 0;
      return sameSubB - sameSubA;
    }).slice(0, 6);
    await writePage(relativeUrl, pageHtml(item, asText(category?.name), asText(subcategory?.name), absoluteUrl, related));
    addSitemapUrl(absoluteUrl, formatUpdatedDate(item), getImages(item));
  }

  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${[...sitemapUrls.values()].map(url => `  ${url}`).join('\n')}\n</urlset>\n`;
  await fs.writeFile(path.join(OUTPUT, 'sitemap.xml'), sitemap, 'utf8');
  await fs.writeFile(path.join(OUTPUT, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}/sitemap.xml\n`, 'utf8');
  console.log(`[Seervi SEO] Generated ${products.length} product pages, ${categoryPages.length} category/subcategory pages and ${locationPages.length} Pan-India destination pages (transport/courier wording; no local-branch claims).`);
  console.log(`[Seervi SEO] Sitemap contains ${sitemapUrls.size} URLs, including product images.`);
}

main().catch(error => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});
