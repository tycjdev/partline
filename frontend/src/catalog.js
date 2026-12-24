// Turns part groups into store listings: category, estimated list price,
// price breaks, stock, and line-art thumbnails.
import { measure } from './parts.js';
import { buildEdgeModel, projectView } from './drawing/edges.js';

export const DENSITY = [
  [/cast iron|gjl|gjs/i, 7.2], [/stainless/i, 7.9], [/steel|c45|s235|s355|8\.8|10\.9/i, 7.85],
  [/alumin/i, 2.7], [/brass|cuzn/i, 8.5], [/bronze/i, 8.8], [/copper/i, 8.96], [/titanium/i, 4.5],
  [/polyurethane|\bpu\b/i, 1.2], [/acrylic|pmma/i, 1.19], [/nylon|pa6|pa12/i, 1.14], [/\babs\b/i, 1.05],
  [/\bpla\b/i, 1.24], [/pom|acetal|delrin/i, 1.41], [/rubber|epdm|nbr/i, 1.3], [/wood|oak|pine/i, 0.6],
];
export const densityOf = (name) => DENSITY.find(([re]) => re.test(name || ''))?.[1] ?? null;

// Rough raw material cost, USD per kg
const MATERIAL_COST = [
  [/stainless/i, 9], [/cast iron|gjl|gjs/i, 3.5], [/steel|c45|8\.8|10\.9/i, 5], [/alumin/i, 9],
  [/brass|cuzn|bronze|copper/i, 13], [/titanium/i, 45], [/polyurethane|\bpu\b|rubber/i, 22],
  [/acrylic|pmma|nylon|pom|acetal|abs|pla/i, 16],
];

export const CATEGORIES = [
  { id: 'fasteners', label: 'Fasteners', re: /bolt|screw|nut|washer|stud|rivet|\bpin\b|dowel/i },
  { id: 'drive', label: 'Shafts & rotating parts', re: /shaft|coupling|gear|impeller|rotor|pulley|sprocket|key\b|spline/i },
  { id: 'bearings', label: 'Bearings & caps', re: /ball bearing|roller bearing|bearing (cap|cover|unit)|cap\b|seal|bushing|bush\b|o-ring|gasket/i },
  { id: 'housings', label: 'Housings & covers', re: /housing|cover|plate|frame|bracket|body|case|casing|base|panel|lid/i },
  { id: 'fittings', label: 'Fittings & plugs', re: /plug|glass|breather|valve|fitting|nipple|cap screw|gauge|vent/i },
];
export function categoryOf(name) {
  for (const c of CATEGORIES) if (c.re.test(name)) return c.id;
  return 'other';
}
export const categoryLabel = (id) => CATEGORIES.find((c) => c.id === id)?.label || 'Other parts';

const nice = (v) => (v < 10 ? Math.round(v * 20) / 20 : v < 100 ? Math.round(v * 2) / 2 : Math.round(v));

/** Estimated list price in USD for one piece. */
export function estimatePrice({ name, material, massKg, maxDimMM, triangles }) {
  const perKg = MATERIAL_COST.find(([re]) => re.test(material || ''))?.[1] ?? 6;
  if (/bolt|screw|nut|washer|stud|rivet|\bpin\b|dowel/i.test(name)) {
    return nice(0.25 + massKg * 18 + maxDimMM * 0.006);
  }
  const raw = massKg * perKg;
  const machining = 12 + maxDimMM * 0.18 + Math.min(60, Math.sqrt(triangles || 0) * 0.6);
  return nice((raw * 1.6 + machining) * 1.35);
}

// Volume discounts, set by the owner in Settings.
let breaks = [{ min: 1, factor: 1 }];
export const setBreaks = (list) => (breaks = [{ min: 1, factor: 1 }, ...(list || []).map((b) => ({ min: b.min, factor: 1 - b.off / 100 }))]);
export const priceBreaks = () => breaks;
/** Price of one piece when buying `qty`, or null while the part has no price. */
export function unitPriceFor(listing, qty) {
  if (listing.price == null) return null;
  let f = 1;
  for (const b of breaks) if (qty >= b.min) f = b.factor;
  return listing.price * f;
}

// Prices are kept in US dollars and shown in the chosen currency.
export const CURRENCIES = {
  USD: { code: 'USD', symbol: '$', pdf: '$', label: 'US dollar ($)' },
  PHP: { code: 'PHP', symbol: '₱', pdf: 'PHP ', label: 'Philippine peso (₱)' },
};
const cur = { code: 'USD', rate: 1, rates: { USD: 1, PHP: 58 } };
/** code: currency to show; phpRate: pesos per US dollar. */
export function setCurrency(code, phpRate) {
  cur.code = CURRENCIES[code] ? code : 'USD';
  cur.rates.PHP = Math.max(0.0001, Number(phpRate) || 58);
  cur.rate = cur.rates[cur.code];
}
/** A price typed in some currency, in US dollars. */
export const usdOf = (amount, code = 'USD') => amount / (cur.rates[code] || 1);
export const currency = () => ({ ...CURRENCIES[cur.code], rate: cur.rate });
/** USD amount -> amount in the chosen currency */
export const toLocal = (usd) => Math.round(usd * cur.rate * 100) / 100;
/** amount in the chosen currency -> USD */
export const fromLocal = (v) => v / cur.rate;
const fmtNum = (v) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (usd) => usd == null ? 'Price on request' : CURRENCIES[cur.code].symbol + fmtNum(toLocal(usd));
/** Same, for PDFs (their built-in fonts have no peso sign). */
export const moneyPdf = (usd) => usd == null ? 'On request' : CURRENCIES[cur.code].pdf + fmtNum(toLocal(usd));

/** What can be worked out from the 3D model alone: size, mass, category and a suggested price. */
export function buildListings(groups, unitMM) {
  return groups.map((g) => {
    const st = g.stats || (g.stats = measure(g.members[0]));
    const cm3 = st.volume * Math.pow(unitMM / 10, 3);
    const d = densityOf(g.material) ?? 7.85;
    const massKg = (cm3 * d) / 1000;
    const dims = [g.size.x, g.size.y, g.size.z].map((v) => v * unitMM).sort((a, b) => b - a);
    const category = categoryOf(g.name);
    const est = estimatePrice({ name: g.name, material: g.material, massKg, maxDimMM: dims[0], triangles: st.triangles });
    return {
      id: g.id,
      partNo: g.partNo,
      name: g.name,
      material: g.material,
      category,
      qtyPerUnit: g.qty,
      massKg,
      massKnown: densityOf(g.material) != null,
      dims,
      estimate: est,
      price: null,
      thumb: null,
    };
  });
}

export function stockText(l) {
  return l.stockQty > 0 ? `${l.stockQty.toLocaleString('en-US')} in stock` : l.leadDays ? `Made to order, ${l.leadDays} working days` : 'Made to order';
}

/** Line-art isometric thumbnail of one part, as an SVG string. */
export function partThumbnail(mesh, matrix, res = 520) {
  const model = buildEdgeModel([mesh], [matrix]);
  const v = projectView(model, 'iso', { res });
  const b = v.bounds;
  const w = b.maxX - b.minX || 1, h = b.maxY - b.minY || 1;
  const pad = Math.max(w, h) * 0.08;
  const f = (n) => (Math.round(n * 1e5) / 1e5).toString();
  let d = '';
  for (const s of v.visible) d += `M${f(s[0] - b.minX)} ${f(b.maxY - s[1])}L${f(s[2] - b.minX)} ${f(b.maxY - s[3])}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(-pad)} ${f(-pad)} ${f(w + 2 * pad)} ${f(h + 2 * pad)}" preserveAspectRatio="xMidYMid meet"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}
