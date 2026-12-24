// Brochure: a printable PDF catalogue made from the loaded model.
import { jsPDF } from 'jspdf';
import { categoryLabel, moneyPdf, priceBreaks } from './catalog.js';
import { buildEdgeModel, projectView } from './drawing/edges.js';
import { layoutSheet, formatLength } from './drawing/sheet.js';
import { drawPrims } from './drawing/pdf.js';

const PAGE_W = 210, PAGE_H = 297, M = 16;

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  const n = m ? parseInt(m[1], 16) : 0xc2410c;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Read an image file (PNG, JPEG, SVG, WebP) into a PNG data URL no wider than 800 px. */
export function readLogo(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('Could not read that image.'));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('That file is not an image this browser can show.'));
      img.onload = () => {
        const k = Math.min(1, 800 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round((img.naturalWidth || 400) * k));
        c.height = Math.max(1, Math.round((img.naturalHeight || 200) * k));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve({ url: c.toDataURL('image/png'), w: c.width, h: c.height });
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

/** Draw a part's isometric line art as vector lines inside a box. */
function lineArt(doc, mesh, matrix, x, y, w, h, color = [30, 41, 59]) {
  const v = projectView(buildEdgeModel([mesh], [matrix]), 'iso', { res: 900 });
  const b = v.bounds;
  const bw = b.maxX - b.minX || 1, bh = b.maxY - b.minY || 1;
  const k = Math.min(w / bw, h / bh);
  const ox = x + (w - bw * k) / 2, oy = y + (h - bh * k) / 2;
  doc.setDrawColor(...color);
  doc.setLineWidth(0.3);
  doc.setLineCap('round');
  for (const s of v.visible) doc.line(ox + (s[0] - b.minX) * k, oy + (b.maxY - s[1]) * k, ox + (s[2] - b.minX) * k, oy + (b.maxY - s[3]) * k);
}

function fitImage(doc, url, x, y, w, h, ratio) {
  let iw = w, ih = w / ratio;
  if (ih > h) { ih = h; iw = h * ratio; }
  const fmt = url.startsWith('data:image/png') ? 'PNG' : 'JPEG';
  doc.addImage(url, fmt, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
  return { x: x + (w - iw) / 2, y: y + (h - ih) / 2, w: iw, h: ih };
}

export async function makeBrochure(ctx, opts, progress = () => {}) {
  const { state, viewer } = ctx;
  const accent = hexToRgb(opts.accent);
  const parts = state.listings.filter((l) => opts.parts.includes(l.id));
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  doc.setProperties({ title: `${opts.title} brochure`, creator: 'Partline', author: opts.company });
  const today = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const ink = () => doc.setTextColor(15, 23, 42);
  const grey = () => doc.setTextColor(100, 116, 139);
  const font = (size, bold = false) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); };

  const brandMark = (x, y, maxW, maxH, light = false) => {
    if (opts.logo?.url) {
      const r = opts.logo.w / opts.logo.h;
      let w = maxW, h = maxW / r;
      if (h > maxH) { h = maxH; w = h * r; }
      doc.addImage(opts.logo.url, 'PNG', x, y + (maxH - h) / 2, w, h);
    } else {
      font(13, true);
      if (light) doc.setTextColor(255, 255, 255); else ink();
      doc.text(opts.company, x, y + maxH / 2 + 2);
    }
  };
  const header = () => {
    brandMark(M, 9, 45, 10);
    font(8.5); grey();
    doc.text(`${opts.title} · Spare parts`, PAGE_W - M, 15.5, { align: 'right' });
    doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.3); doc.line(M, 23, PAGE_W - M, 23);
  };
  let pageNo = 1;
  const footer = () => {
    font(8); grey();
    if (opts.contact) doc.text(opts.contact, M, PAGE_H - 10);
    doc.text(String(pageNo), PAGE_W - M, PAGE_H - 10, { align: 'right' });
  };
  const newPage = (format = 'a4', orientation = 'portrait') => { doc.addPage(format, orientation); pageNo++; };

  // ---------- cover ----------
  progress('Rendering the cover…');
  await ctx.nextFrame();
  let cover = null;
  try { cover = viewer.renderImage({ width: 1800, height: 1500, explode: 0 }); } catch (e) { console.warn(e); }
  doc.setFillColor(...accent);
  doc.rect(0, 0, PAGE_W, 8, 'F');
  brandMark(M, 18, 60, 16);
  font(9); grey();
  doc.text(`Spare parts catalogue · ${today}`, PAGE_W - M, 28, { align: 'right' });
  font(30, true); ink();
  const titleLines = doc.splitTextToSize(opts.title, PAGE_W - 2 * M);
  doc.text(titleLines, M, 58);
  let y = 58 + (titleLines.length - 1) * 11 + 9;
  if (opts.tagline) {
    font(13); grey();
    const tl = doc.splitTextToSize(opts.tagline, PAGE_W - 2 * M);
    doc.text(tl, M, y);
    y += tl.length * 6;
  }
  const imgTop = Math.max(y + 6, 84), imgBottom = 228;
  doc.setDrawColor(226, 220, 210); doc.setLineWidth(0.3);
  doc.roundedRect(M, imgTop, PAGE_W - 2 * M, imgBottom - imgTop, 4, 4, 'S');
  if (cover?.url?.startsWith('data:image')) fitImage(doc, cover.url, M + 4, imgTop + 4, PAGE_W - 2 * M - 8, imgBottom - imgTop - 8, 1800 / 1500);
  else {
    const all = state.meshes.filter((m) => m.visible);
    // fall back to line art of the largest part
    lineArt(doc, all[0], ctx.baseMatrix(all[0]), M + 10, imgTop + 10, PAGE_W - 2 * M - 20, imgBottom - imgTop - 20);
  }
  // key facts
  const explode = viewer.explode;
  viewer.setExplode(0);
  const size = viewer.visibleBox().getSize(new ctx.THREE.Vector3());
  viewer.setExplode(explode);
  const shown = state.groups.filter((g) => !viewer.concealed.has(g.id));
  const total = shown.reduce((a, g) => a + g.qty, 0);
  const mass = state.listings.filter((l) => !l.hidden).reduce((a, l) => a + l.massKg * l.qtyPerUnit, 0);
  const facts = [
    [String(shown.length), 'Different parts'],
    [String(total), 'Parts in one machine'],
    [size ? [size.x, size.y, size.z].map((v) => formatLength(v * state.unitMM, 'mm')).join(' × ') : '—', 'Overall size, mm'],
    [`${mass.toFixed(1)} kg`, 'Estimated mass'],
  ];
  const fw = (PAGE_W - 2 * M - 9) / 4;
  facts.forEach(([v, k], i) => {
    const x = M + i * (fw + 3);
    doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.3);
    doc.roundedRect(x, 236, fw, 22, 2.5, 2.5, 'S');
    font(v.length > 14 ? 10 : 15, true); ink(); doc.text(v, x + 4, 246);
    font(8); grey(); doc.text(k, x + 4, 253);
  });
  doc.setFillColor(...accent);
  doc.rect(0, PAGE_H - 22, PAGE_W, 22, 'F');
  font(9.5); doc.setTextColor(255, 255, 255);
  doc.text(opts.company, M, PAGE_H - 9.5);
  if (opts.contact) doc.text(opts.contact, PAGE_W - M, PAGE_H - 9.5, { align: 'right' });

  // ---------- exploded view and parts list ----------
  if (opts.overview) {
    progress('Rendering the exploded view…');
    await ctx.nextFrame();
    newPage();
    header();
    font(18, true); ink(); doc.text('Every part', M, 36);
    font(9.5); grey(); doc.text('Numbers match the item numbers in the parts list below.', M, 42);
    let ex = null;
    try { ex = viewer.renderImage({ width: 1800, height: 1100, explode: 0.85 }); } catch (e) { console.warn(e); }
    const top = 48, h = 108;
    doc.setDrawColor(226, 220, 210); doc.setLineWidth(0.3); doc.roundedRect(M, top, PAGE_W - 2 * M, h, 3, 3, 'S');
    if (ex?.url?.startsWith('data:image')) {
      const r = fitImage(doc, ex.url, M + 2, top + 2, PAGE_W - 2 * M - 4, h - 4, 1800 / 1100);
      parts.forEach((l) => {
        const p = ex.labels.get(l.id);
        if (!p) return;
        const cx = r.x + p.x * r.w, cy = r.y + p.y * r.h;
        doc.setFillColor(...accent); doc.circle(cx, cy, 2.6, 'F');
        font(7, true); doc.setTextColor(255, 255, 255);
        doc.text(String(parts.indexOf(l) + 1), cx, cy + 1.1, { align: 'center' });
      });
    }
    // parts table
    let ty = top + h + 10;
    const cols = [[M, 'ITEM'], [M + 13, 'PART NO.'], [M + 36, 'DESCRIPTION'], [M + 98, 'MATERIAL'], [M + 150, 'USED']];
    if (opts.prices) cols.push([PAGE_W - M, 'PRICE']);
    const headRow = () => {
      doc.setFillColor(244, 241, 236); doc.rect(M, ty - 4.5, PAGE_W - 2 * M, 7, 'F');
      font(7.5, true); grey();
      cols.forEach(([x, t], i) => doc.text(t, i === 5 ? x - 2 : x + 2, ty, { align: i === 5 ? 'right' : 'left' }));
      ty += 7.5;
    };
    headRow();
    for (const l of parts) {
      if (ty > PAGE_H - 22) { footer(); newPage(); header(); ty = 36; headRow(); }
      font(9); ink();
      doc.text(String(parts.indexOf(l) + 1), M + 2, ty);
      doc.text(l.partNo, M + 15, ty);
      doc.text(doc.splitTextToSize(l.name, 58)[0], M + 38, ty);
      grey(); doc.text(doc.splitTextToSize(l.material || '—', 50)[0], M + 100, ty); ink();
      doc.text(String(l.qtyPerUnit), M + 152, ty);
      if (opts.prices) doc.text(moneyPdf(l.price), PAGE_W - M - 2, ty, { align: 'right' });
      doc.setDrawColor(235, 239, 244); doc.line(M, ty + 2.6, PAGE_W - M, ty + 2.6);
      ty += 6.6;
    }
    footer();
  }

  // ---------- part pages, two per page ----------
  for (let i = 0; i < parts.length; i++) {
    const l = parts[i];
    progress(`Drawing part ${i + 1} of ${parts.length}…`);
    await ctx.nextFrame();
    if (i % 2 === 0) { newPage(); header(); }
    const top = i % 2 === 0 ? 32 : 158;
    const g = state.groups.find((x) => x.id === l.id);
    doc.setFillColor(248, 245, 240);
    doc.roundedRect(M, top, 82, 112, 3, 3, 'F');
    try { lineArt(doc, g.members[0], ctx.baseMatrix(g.members[0]), M + 7, top + 10, 68, 92); } catch (e) { console.warn(e); }
    const x = M + 92;
    font(8, true); doc.setTextColor(...accent);
    doc.text(`ITEM ${parts.indexOf(l) + 1} · ${categoryLabel(l.category).toUpperCase()}`, x, top + 6);
    font(17, true); ink();
    const nm = doc.splitTextToSize(l.name, PAGE_W - M - x);
    doc.text(nm, x, top + 14);
    let yy = top + 14 + (nm.length - 1) * 7 + 7;
    font(10); grey();
    doc.text(doc.splitTextToSize(l.material || 'Material not given', PAGE_W - M - x), x, yy);
    yy += 9;
    const rows = [
      ['Part number', l.partNo],
      ['Size (L × W × H)', l.dims.map((v) => formatLength(v, 'mm')).join(' × ') + ' mm'],
      ['Mass', l.massKg >= 1 ? `${l.massKg.toFixed(2)} kg` : `${Math.round(l.massKg * 1000)} g`],
      ['Used per machine', String(l.qtyPerUnit)],
      ['Availability', l.stockQty > 0 ? 'In stock' : `Made to order, ${l.leadDays} days`],
    ];
    for (const [k, v] of rows) {
      font(9); grey(); doc.text(k, x, yy);
      font(9.5, true); ink(); doc.text(doc.splitTextToSize(v, 50)[0], PAGE_W - M, yy, { align: 'right' });
      doc.setDrawColor(235, 239, 244); doc.line(x, yy + 2.4, PAGE_W - M, yy + 2.4);
      yy += 7.2;
    }
    if (opts.prices) {
      yy += 4;
      font(20, true); ink(); doc.text(moneyPdf(l.price), x, yy + 4);
      const pw = doc.getTextWidth(moneyPdf(l.price));
      if (l.price != null) { font(8.5); grey(); doc.text('per piece, before tax', x + pw + 3, yy + 4); }
      yy += 10;
      const steps = l.price != null && priceBreaks().length > 1 ? priceBreaks() : [];
      const bw = (PAGE_W - M - x - 4) / 3;
      steps.forEach((b, j) => {
        const bx = x + j * (bw + 2);
        doc.setDrawColor(226, 232, 240); doc.roundedRect(bx, yy, bw, 12, 1.5, 1.5, 'S');
        const next = steps[j + 1];
        const bp = moneyPdf(l.price * b.factor);
        font(bp.length > 10 ? 8 : 9.5, true); ink(); doc.text(bp, bx + 3, yy + 5.5);
        font(7.5); grey(); doc.text(next ? `${b.min} to ${next.min - 1} pcs` : `${b.min}+ pcs`, bx + 3, yy + 9.8);
      });
    }
    if (i % 2 === 1 || i === parts.length - 1) footer();
  }

  // ---------- drawings ----------
  if (opts.drawings) {
    for (let i = 0; i < parts.length; i++) {
      const l = parts[i];
      progress(`Making drawing ${i + 1} of ${parts.length}…`);
      await ctx.nextFrame();
      const g = state.groups.find((x) => x.id === l.id);
      const mesh = g.members[0];
      const model = buildEdgeModel([mesh], [ctx.baseMatrix(mesh)]);
      const views = {};
      for (const n of ['front', 'top', 'right', 'iso']) views[n] = projectView(model, n, { res: 1600 });
      const sheet = layoutSheet(views, {
        size: 'A4', projection: opts.projection || 'third', units: 'mm', hidden: true, iso: true, dims: true,
        unitMM: state.unitMM, title: l.name, partNo: l.partNo, material: l.material, qty: l.qtyPerUnit,
        company: opts.company, drawnBy: '', rev: 'A', date: new Date().toISOString().slice(0, 10),
      });
      newPage('a4', 'landscape');
      drawPrims(doc, sheet.prims);
    }
  }
  progress('');
  return doc;
}

/** The "Make a brochure" dialog. */
export function createBrochure(ctx) {
  const { state, esc } = ctx;
  const el = document.createElement('div');
  el.className = 'modal';
  el.id = 'brochureModal';
  el.hidden = true;
  document.body.appendChild(el);
  // Starts from the store's branding in Settings; changes here apply to this brochure only.
  let brand = null;
  const fromStore = async () => {
    const p = state.pub;
    let logo = null;
    if (p.logo) {
      logo = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ url: p.logo, w: img.naturalWidth || 400, h: img.naturalHeight || 120 });
        img.onerror = () => resolve(null);
        img.src = p.logo;
      });
    }
    return { tagline: p.tagline, contact: p.contact, accent: p.accent, logo, company: p.store_name };
  };
  let busy = false;

  function render() {
    const parts = state.listings.filter((l) => l.listed);
    el.innerHTML = `
      <div class="brochure-shell" role="dialog" aria-modal="true">
        <div class="modal-head">
          <h2>Brochure for ${esc(state.productName)}</h2>
          <button class="btn btn-ghost btn-x" data-b="close" aria-label="Close">✕</button>
        </div>
        <form class="brochure-body" id="brochureForm">
          <div class="brochure-col">
            <h3>Cover</h3>
            <p class="note" style="margin:0">These start from your store's Settings. Changes here are for this brochure only.</p>
            <label class="field"><span>Title</span><input name="title" value="${esc(state.productName)}" /></label>
            <label class="field"><span>Tagline</span><input name="tagline" value="${esc(brand.tagline || '')}" placeholder="Genuine spare parts, shipped from stock" /></label>
            <label class="field"><span>Company</span><input name="company" value="${esc(brand.company)}" /></label>
            <label class="field"><span>Contact line</span><input name="contact" value="${esc(brand.contact || '')}" placeholder="parts@yourcompany.com · (555) 010-0100" /></label>
            <div class="field"><span>Logo</span>
              <div class="logo-row">
                <div class="logo-box">${brand.logo?.url ? `<img src="${brand.logo.url}" alt="Logo" />` : '<span>No logo</span>'}</div>
                <label class="btn btn-small">Choose image<input type="file" accept="image/*" data-b="logo" hidden /></label>
                ${brand.logo?.url ? '<button class="btn btn-small btn-ghost" type="button" data-b="nologo">Remove</button>' : ''}
              </div>
            </div>
            <label class="field"><span>Brand colour</span><input type="color" name="accent" value="${esc(brand.accent || '#c2410c')}" /></label>
            <h3>Pages</h3>
            <label class="check"><input type="checkbox" name="prices" checked /> <span>Show prices</span></label>
            <label class="check"><input type="checkbox" name="overview" checked /> <span>Machine taken apart, with parts list</span></label>
            <label class="check"><input type="checkbox" name="drawings" /> <span>Technical drawing of each part</span></label>
          </div>
          <div class="brochure-col">
            <div class="pick-head"><h3>Parts to include</h3><span><button type="button" class="linkish" data-b="all">All</button> · <button type="button" class="linkish" data-b="none">None</button></span></div>
            <div class="pick-list">${parts.map((l) => `
              <label class="pick"><input type="checkbox" name="part" value="${l.id}" checked />
                <span class="pick-thumb">${state.thumbs.get(l.id) || ''}</span>
                <span class="pick-text"><b>${esc(l.name)}</b><small>${l.partNo} · ${esc(l.material || '')}</small></span>
              </label>`).join('')}</div>
          </div>
        </form>
        <div class="brochure-foot">
          <span class="muted" id="brochureProgress"></span>
          <button class="btn btn-primary btn-lg" data-b="make">Download the brochure</button>
        </div>
      </div>`;
  }

  function readForm() {
    const f = el.querySelector('#brochureForm');
    const v = (n) => f.elements.namedItem(n);
    return {
      title: v('title').value.trim() || state.productName,
      tagline: v('tagline').value.trim(),
      company: v('company').value.trim() || state.pub.store_name,
      contact: v('contact').value.trim(),
      accent: v('accent').value,
      logo: brand.logo,
      prices: v('prices').checked,
      overview: v('overview').checked,
      drawings: v('drawings').checked,
      parts: [...f.querySelectorAll('input[name="part"]:checked')].map((i) => i.value),
    };
  }

  function remember() {
    const o = readForm();
    brand = { ...brand, tagline: o.tagline, contact: o.contact, accent: o.accent, company: o.company };
  }

  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-b]')?.dataset.b;
    if (e.target === el || b === 'close') { if (!busy) el.hidden = true; return; }
    if (b === 'all' || b === 'none') el.querySelectorAll('input[name="part"]').forEach((i) => (i.checked = b === 'all'));
    if (b === 'nologo') { remember(); brand = { ...brand, logo: null }; const keep = readForm(); render(); restore(keep); }
    if (b === 'make' && !busy) {
      const o = readForm();
      if (!o.parts.length) return ctx.toast('Pick at least one part for the brochure.');
      remember();
      busy = true;
      const btn = e.target.closest('button');
      btn.disabled = true;
      const prog = el.querySelector('#brochureProgress');
      try {
        ctx.conceal(true);
        const doc = await makeBrochure(ctx, o, (t) => (prog.textContent = t));
        ctx.download(doc.output('blob'), `${o.title.replace(/[^\w\-]+/g, '-')}-brochure.pdf`);
        prog.textContent = `Brochure ready: ${doc.getNumberOfPages()} pages.`;
      } catch (err) {
        console.error(err);
        prog.textContent = '';
        ctx.toast('Could not make the brochure: ' + (err.message || err), true, 8000);
      } finally {
        ctx.conceal();
        busy = false;
        btn.disabled = false;
      }
    }
  });
  el.addEventListener('change', async (e) => {
    if (e.target.dataset.b === 'logo' && e.target.files[0]) {
      try {
        const keep = readForm();
        brand = { ...brand, logo: await readLogo(e.target.files[0]) };
        render();
        restore(keep);
      } catch (err) {
        ctx.toast(err.message, true);
      }
    }
  });

  function restore(o) {
    const f = el.querySelector('#brochureForm');
    for (const k of ['title', 'tagline', 'company', 'contact', 'accent']) f.elements.namedItem(k).value = o[k];
    for (const k of ['prices', 'overview', 'drawings']) f.elements.namedItem(k).checked = o[k];
    f.querySelectorAll('input[name="part"]').forEach((i) => (i.checked = o.parts.includes(i.value)));
  }

  return {
    async open() {
      if (!state.listings.length) return ctx.toast('Open a product first, then make a brochure.');
      brand = await fromStore();
      render();
      el.hidden = false;
    },
    close() { if (!busy) el.hidden = true; },
    get isOpen() { return !el.hidden; },
  };
}
