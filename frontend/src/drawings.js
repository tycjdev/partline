// The drawing window: a 2D technical drawing of one part or the whole machine.
import { buildEdgeModel, projectView } from './drawing/edges.js';
import { layoutSheet } from './drawing/sheet.js';
import { sheetToSVG } from './drawing/svg.js';
import { sheetToPDF } from './drawing/pdf.js';

export function createDrawings(ctx) {
  const { $, state, toast, download, nextFrame, baseMatrix } = ctx;
  const ui = { target: null, cache: new Map(), sheet: null, opts: null };

  async function open(id = null) {
    const g = id ? state.groups.find((x) => x.id === id) : null;
    const meshes = g ? [g.members[0]] : state.meshes;
    const f = $('sheetSettings').elements;
    const l = state.listings.find((x) => x.id === id);
    f.namedItem('title').value = g ? g.name : state.productName;
    f.namedItem('partNo').value = g ? g.partNo : '';
    f.namedItem('material').value = g ? l?.material ?? g.material : 'See parts list';
    f.namedItem('company').value = state.pub.store_name;
    f.namedItem('hidden').checked = !!g;
    const bom = g ? null : state.listings.map((x, i) => ({ item: i + 1, partNo: x.partNo, name: x.name, material: x.material, qty: x.qtyPerUnit }));
    ui.target = { meshes, qty: g ? g.qty : 1, bom };
    ui.cache = new Map();
    const tris = meshes.reduce((a, m) => a + (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3, 0);
    if (tris > 600000) toast('This is a large model, so the drawing can take a little while.');
    $('sheetTitle').textContent = `Drawing of ${g ? g.name : state.productName}`;
    $('sheetOptions').open = window.innerWidth > 900;
    $('sheetModal').hidden = false;
    await render();
  }

  async function getViews(names) {
    const t = ui.target;
    if (!ui.cache.has('model')) ui.cache.set('model', buildEdgeModel(t.meshes, t.meshes.map(baseMatrix)));
    const out = {};
    for (const n of names) {
      if (!ui.cache.has(n)) {
        await nextFrame();
        ui.cache.set(n, projectView(ui.cache.get('model'), n, { res: t.meshes.length > 1 ? 2400 : 2048 }));
      }
      out[n] = ui.cache.get(n);
    }
    return out;
  }

  let token = 0;
  async function render() {
    const mine = ++token;
    const el = $('sheetSettings').elements;
    const o = Object.fromEntries(new FormData($('sheetSettings')).entries());
    const opts = {
      ...o, hidden: el.namedItem('hidden').checked, iso: el.namedItem('iso').checked, dims: el.namedItem('dims').checked,
      bom: ui.target.bom, unitMM: state.unitMM, qty: ui.target.qty, date: new Date().toISOString().slice(0, 10),
    };
    if (!ui.cache.has('front')) $('sheetPreview').innerHTML = '<div class="working"><div class="spinner"></div>Drawing…</div>';
    const names = ['front', 'top', opts.projection === 'first' ? 'left' : 'right'];
    if (opts.iso) names.push('iso');
    const views = await getViews(names);
    if (mine !== token) return;
    ui.sheet = layoutSheet(views, opts);
    ui.opts = opts;
    $('sheetPreview').innerHTML = sheetToSVG(ui.sheet);
    fit();
  }
  function fit() {
    const box = $('sheetPreview');
    const svg = box.querySelector('svg');
    if (!svg || !ui.sheet || !box.clientWidth) return;
    const r = ui.sheet.width / ui.sheet.height;
    const pad = box.clientWidth < 700 ? 16 : 44;
    const w = Math.max(200, Math.min(box.clientWidth - pad, (box.clientHeight - pad) * r));
    svg.setAttribute('width', Math.floor(w));
    svg.setAttribute('height', Math.floor(w / r));
  }
  const fileBase = () => [ui.opts.partNo, ui.opts.title, ui.opts.rev && `rev${ui.opts.rev}`].filter(Boolean).join('_').replace(/[^\w\-]+/g, '-') || 'drawing';
  const close = () => ($('sheetModal').hidden = true);

  $('sheetSettings').addEventListener('input', () => render());
  $('sheetSettings').addEventListener('submit', (e) => e.preventDefault());
  $('sheetOptions').addEventListener('toggle', fit);
  $('btnCloseSheet').onclick = close;
  $('sheetModal').addEventListener('click', (e) => { if (e.target.id === 'sheetModal') close(); });
  $('btnSvg').onclick = () => ui.sheet && download(new Blob([sheetToSVG(ui.sheet)], { type: 'image/svg+xml' }), fileBase() + '.svg');
  $('btnPdf').onclick = () => ui.sheet && download(sheetToPDF(ui.sheet, { title: ui.opts.title, subject: ui.opts.partNo }).output('blob'), fileBase() + '.pdf');
  window.addEventListener('resize', fit);
  return { open, close, get isOpen() { return !$('sheetModal').hidden; } };
}
