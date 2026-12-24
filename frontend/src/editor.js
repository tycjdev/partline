// The owner's page for one machine: add its 3D model, set prices and stock, publish, update.
import * as THREE from 'three';
import { loadFiles, defaultUnit } from './loaders.js';
import { connectedPieces, splitMesh } from './parts.js';
import { buildListings, partThumbnail, money, currency, toLocal, CATEGORIES } from './catalog.js';
import { formatLength } from './drawing/sheet.js';
import { exportModel } from './model.js';
import { buildSampleGearbox } from './sample.js';

const UNITS = [[1, 'millimetres'], [10, 'centimetres'], [1000, 'metres'], [25.4, 'inches']];
const SEE = [['order', 'Order it'], ['see', 'Only see it'], ['hide', 'Not see it']];

export function createEditor(ctx) {
  const { $, esc, state, viewer, data, toast, busy, nextFrame, baseMatrix, act, go } = ctx;
  const ui = { step: 'empty', replacing: null, name: '', about: '', q: '', open: null, only: false };

  const dialog = document.createElement('div');
  dialog.className = 'modal';
  dialog.hidden = true;
  document.body.appendChild(dialog);

  // ---------- which step ----------
  function layout() {
    const has = ui.step !== 'empty';
    $('dropzone').hidden = has;
    $('editorTools').hidden = !has;
    $('editorSide').hidden = !has;
    $('editorView').classList.toggle('wide', !has);
    $('btnSolo').textContent = viewer.hiddenIds.size ? 'Show the whole machine' : 'Show only this part';
    $('btnSolo').hidden = !state.selected && !viewer.hiddenIds.size;
  }
  function openNew() {
    if (!(state.dirty && ui.step === 'check' && !ui.replacing)) {
      ctx.clearModel();
      Object.assign(ui, { step: 'empty', replacing: null });
    }
    render();
  }
  function openSaved() {
    Object.assign(ui, { step: 'saved', replacing: null, q: '', open: null, only: false });
    $('editorExplode').value = 0;
    viewer.setExplode(0);
    viewer.setView('iso');
    render();
  }
  function render() {
    layout();
    renderBar();
    if (ui.step === 'check') renderCheck();
    if (ui.step === 'saved') renderSaved();
  }

  function renderBar() {
    const p = state.product;
    const bar = $('editorBar');
    if (ui.step === 'empty') { bar.innerHTML = '<a class="back" href="#/products">‹ Machines</a><h1>Add a machine</h1>'; return; }
    if (ui.step === 'check') {
      bar.innerHTML = `${ui.replacing ? '<button class="back" data-b="cancel">‹ Cancel</button>' : '<a class="back" href="#/products">‹ Machines</a>'}
        <h1>${ui.replacing ? `New version of ${esc(ui.replacing.name)}` : 'Check the model'}</h1>`;
      return;
    }
    bar.innerHTML = `<a class="back" href="#/products">‹ Machines</a><h1>${esc(p.name)}</h1>
      <span class="pill ${p.published ? 'good' : 'wait'}">${p.published ? 'In the store' : 'Not published'}</span>
      <div class="bar-end">
        ${p.published ? `<a class="btn" href="#/store/${p.id}">See it in the store</a>` : ''}
        <details class="menu"><summary class="btn">More</summary><div class="menu-pop">
          <button data-b="details">Name and description</button>
          <button data-b="version">Upload a changed model</button>
          <button data-b="brochure">Make a brochure</button>
          <button data-b="drawing">Drawing of the whole machine</button>
          <button data-b="file">Download the 3D file</button>
          ${p.published ? '<button data-b="unpublish">Take it out of the store</button>' : ''}
          <button class="bad" data-b="delete">Delete this machine</button></div></details>
        ${p.published ? '' : '<button class="btn btn-primary" data-b="publish">Publish</button>'}
      </div>`;
  }

  // ---------- step 1: a file ----------
  async function openFiles(files) {
    if (!files?.length) return;
    busy(true, 'Reading the model…');
    try {
      const tooLong = new Promise((_, no) => setTimeout(() => no(new Error('Reading the file took more than 90 seconds, so it was stopped. The file may be damaged or too large.')), 90000));
      const { object, name, format } = await Promise.race([loadFiles(files), tooLong]);
      startCheck(object, name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim(), format);
    } catch (e) {
      toast(ctx.errMsg(e) || 'That file could not be opened.', true, 7000);
    } finally {
      busy(false);
    }
  }
  function startCheck(object, name, format) {
    object.traverse((o) => { delete o.userData.part; }); // keys from another store mean nothing here
    const box = new THREE.Box3().setFromObject(object);
    const s = box.getSize(new THREE.Vector3());
    ctx.useObject(object, null, { name, unitMM: defaultUnit(format, Math.max(s.x, s.y, s.z)) });
    ui.step = 'check';
    ui.name = ui.replacing ? ui.replacing.name : name;
    ui.about = ui.replacing ? ui.replacing.description : '';
    viewer.setView('iso');
    render();
  }

  // ---------- step 2: is it right? ----------
  function modelSize() {
    const f = viewer.explode;
    viewer.setExplode(0);
    const s = viewer.currentBox().getSize(new THREE.Vector3());
    viewer.setExplode(f);
    return [s.x, s.y, s.z];
  }
  function renderCheck() {
    const size = modelSize();
    const total = state.groups.reduce((a, g) => a + g.qty, 0);
    const pieces = state.meshes.length > 3 ? 0 : state.meshes.reduce((a, m) => { const n = connectedPieces(m)?.length || 1; return a + n; }, 0);
    const readable = (k) => size.map((v) => { const x = v * k; return x >= 10000 ? `${(x / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })} m` : `${formatLength(x, 'mm')} mm`; }).join(' × ');
    $('editorSide').innerHTML = `<form class="check-form" id="checkForm">
      ${ui.replacing ? '' : `<label class="field"><span>What is this machine called?</span><input name="name" required maxlength="200" value="${esc(ui.name)}" /></label>
        <label class="field"><span>One line about it (optional)</span><input name="about" maxlength="300" value="${esc(ui.about)}" placeholder="Gear reducer for conveyors" /></label>`}
      <fieldset class="sizes"><legend>How big is it really?</legend>
        ${UNITS.map(([k, label]) => `<label><input type="radio" name="unit" value="${k}" ${k === state.unitMM ? 'checked' : ''} /><span><b>${readable(k)}</b><small>the file is in ${label}</small></span></label>`).join('')}</fieldset>
      ${pieces > state.meshes.length ? `<div class="hint"><b>Everything is in one piece</b><p>This file holds ${state.meshes.length === 1 ? 'one shape' : `${state.meshes.length} shapes`} made of ${pieces} separate solids. Split it so each one can be sold.</p><button class="btn" type="button" data-b="split">Split into ${pieces} pieces</button></div>` : ''}
      <div><h2>${state.groups.length === 1 ? '1 kind of part' : `${state.groups.length} different parts`}, ${total} in total</h2><p class="note">Equal parts are counted together. You can rename parts after saving.</p></div>
      <div class="name-list">${state.groups.map((g) => `<button type="button" class="name-row${state.selected === g.id ? ' on' : ''}" data-row="${g.id}"><span class="dot" style="background:${esc(g.color)}"></span><span>${esc(g.name)}</span><small>×${g.qty}</small></button>`).join('')}</div>
      <div class="check-foot"><button class="btn btn-primary btn-lg btn-block" type="submit">${ui.replacing ? 'Continue' : 'Save and set prices'}</button></div>
    </form>`;
  }
  async function split() {
    busy(true, 'Splitting…');
    await nextFrame();
    try {
      const out = [];
      viewer.setExplode(0);
      for (const m of state.meshes) {
        m.position.copy(m.userData.basePos);
        if (m.userData.edges) m.remove(m.userData.edges);
        m.material.color.copy(m.userData.baseColor);
        m.updateMatrix();
        const pieces = splitMesh(m);
        if (pieces) {
          viewer.root.remove(m);
          for (const p of pieces) viewer.root.add(p);
          out.push(...pieces);
        } else out.push(m);
      }
      viewer.root.updateMatrixWorld(true);
      ctx.setMeshes(out);
      state.groups.forEach((g, i) => { if (g.members.some((m) => out.includes(m))) g.name = `Part ${i + 1}`; });
      toast('Split. The pieces are called Part 1, Part 2 and so on until you name them.');
      render();
    } finally {
      busy(false);
    }
  }

  /** The part list that goes with the 3D file: sizes, weights, suggested prices and pictures. */
  async function makeCatalogue(pictures) {
    const listings = buildListings(state.groups, state.unitMM);
    const parts = [];
    for (let i = 0; i < state.groups.length; i++) {
      const g = state.groups[i], l = listings[i];
      let thumb = '';
      if (pictures) {
        if (i % 5 === 0) { busy(true, `Drawing part ${i + 1} of ${state.groups.length}…`); await nextFrame(); }
        try { thumb = partThumbnail(g.members[0], baseMatrix(g.members[0]), 420); } catch { /* a part without a picture is fine */ }
      }
      parts.push({
        part_no: g.key, name: l.name.slice(0, 200), material: l.material.slice(0, 200), category: l.category, qty_per_unit: l.qtyPerUnit,
        mass_kg: l.massKg, mass_known: l.massKnown, dims_mm: l.dims, estimate_usd: l.estimate, thumb_svg: thumb.length < 400000 ? thumb : '',
      });
    }
    return { name: ui.name, unit_mm: state.unitMM, size_mm: modelSize().map((v) => v * state.unitMM), parts };
  }

  async function saveModel(matches = {}) {
    busy(true, 'Packing the model…');
    try {
      await nextFrame();
      const catalogue = { ...(await makeCatalogue(true)), matches };
      busy(true, 'Saving…');
      const glb = await exportModel(state.groups, baseMatrix);
      let saved;
      if (ui.replacing) saved = await data.replaceModel(ui.replacing.id, glb, catalogue);
      else {
        saved = await data.createProduct(glb, catalogue);
        if (ui.about) await data.updateProduct(saved.id, { description: ui.about });
      }
      const fresh = !ui.replacing;
      ctx.clearModel();
      closeDialog();
      toast(fresh ? 'Saved. Now set the prices, then publish it.' : 'The new version is in place.');
      if (fresh) go(`#/editor/${saved.id}`, true);
      else if (await ctx.ensureProduct(saved.id)) openSaved();
    } catch (e) {
      if (!(e?.status >= 400)) console.error(e);
      toast(`Could not save: ${ctx.errMsg(e)}`, true, 8000);
    } finally {
      busy(false);
    }
  }

  // ---------- a new version: what happens to the parts ----------
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  async function compare(matches = {}) {
    busy(true, 'Comparing with the version in the store…');
    try {
      const r = await data.compareModel(ui.replacing.id, { ...(await makeCatalogue(false)), matches });
      // The choices for "same as" are the old parts nobody claimed, plus the ones already chosen here.
      const chosen = r.kept.filter((k) => matches[k.key] != null);
      const free = [...r.removed, ...chosen.map((k) => ({ id: k.id, part_no: k.part_no, name: k.name }))];
      const fresh = [...r.added.map((a) => ({ ...a, now: null })), ...chosen.map((k) => ({ key: k.key, name: k.new_name, now: k.id }))].sort((a, b) => a.key.localeCompare(b.key));
      const changed = r.kept.filter((k) => k.resized || k.qty_before !== k.qty_now);
      ui.matches = matches;
      dialog.innerHTML = `<div class="dialog" role="dialog" aria-modal="true"><div class="modal-head"><h2>Save the new version?</h2><button class="btn btn-ghost btn-x" data-d="close" aria-label="Close">✕</button></div>
        <div class="dialog-body">
          <p class="lead">${plural(r.kept.length - chosen.length, 'part was', 'parts were')} recognised and ${r.kept.length - chosen.length === 1 ? 'keeps its' : 'keep their'} number, price and stock.</p>
          ${changed.length ? `<details><summary>${plural(changed.length, 'of them has', 'of them have')} a new size or count</summary><ul>${changed.map((k) => `<li>${esc(k.part_no)} ${esc(k.name)}${k.qty_before !== k.qty_now ? `: ${k.qty_before} → ${k.qty_now} per machine` : ': new size, check its price'}</li>`).join('')}</ul></details>` : ''}
          ${fresh.length ? `<h3>New in this version</h3>${free.length ? '<p class="note">If one of these is an old part under a new name, say so and it keeps its price.</p>' : ''}
            ${fresh.map((a) => `<div class="match"><b>${esc(a.name)}</b><select data-key="${esc(a.key)}" aria-label="What is ${esc(a.name)}?"><option value="">New part, no price yet</option>${free.map((o) => `<option value="${o.id}" ${o.id === a.now ? 'selected' : ''}>Same as ${esc(o.part_no)} ${esc(o.name)}</option>`).join('')}</select></div>`).join('')}` : ''}
          ${r.removed.length ? `<h3>Not in this version any more</h3><ul>${r.removed.map((o) => `<li>${esc(o.part_no)} ${esc(o.name)}${o.stock_qty ? `, ${o.stock_qty} in stock` : ''}</li>`).join('')}</ul><p class="note">They leave the store. Quotes that were already sent keep them.</p>` : ''}
        </div><div class="dialog-foot"><button class="btn btn-lg" data-d="close">Cancel</button><button class="btn btn-primary btn-lg" data-d="save">Save the new version</button></div></div>`;
      dialog.hidden = false;
    } catch (e) {
      toast(ctx.errMsg(e), true, 7000);
    } finally {
      busy(false);
    }
  }
  const closeDialog = () => { dialog.hidden = true; };
  dialog.onclick = (e) => {
    const d = e.target.closest('[data-d]')?.dataset.d;
    if (e.target === dialog || d === 'close') return closeDialog();
    if (d === 'save') { closeDialog(); saveModel(ui.matches); }
  };
  dialog.onchange = (e) => {
    if (!e.target.dataset.key) return;
    const m = {};
    for (const s of dialog.querySelectorAll('select[data-key]')) if (s.value) m[s.dataset.key] = Number(s.value);
    const ids = Object.values(m);
    if (new Set(ids).size !== ids.length) { e.target.value = ''; return toast('That old part is already chosen for another one.', true); }
    compare(m);
  };
  dialog.onsubmit = (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target).entries());
    act(e.target.querySelector('[type=submit]'), async () => {
      const p = await data.updateProduct(state.product.id, { name: f.name, description: f.about });
      Object.assign(state.product, { name: p.name, description: p.description });
      state.productName = p.name;
      closeDialog();
      renderBar();
    });
  };
  function editDetails() {
    dialog.innerHTML = `<form class="dialog" role="dialog" aria-modal="true"><div class="modal-head"><h2>Name and description</h2><button class="btn btn-ghost btn-x" type="button" data-d="close" aria-label="Close">✕</button></div>
      <div class="dialog-body"><label class="field"><span>Name</span><input name="name" required maxlength="200" value="${esc(state.product.name)}" /></label>
      <label class="field"><span>One line about it</span><input name="about" maxlength="300" value="${esc(state.product.description)}" /></label></div>
      <div class="dialog-foot"><button class="btn btn-primary btn-lg" type="submit">Save</button></div></form>`;
    dialog.hidden = false;
    dialog.querySelector('input').focus();
  }

  // ---------- prices and stock ----------
  const seeOf = (l) => (l.listed ? 'order' : l.hidden ? 'hide' : 'see');
  const unpriced = () => state.listings.filter((l) => l.listed && l.price == null);
  function rowHtml(l) {
    const c = currency();
    const on = state.selected === l.id;
    return `<div class="erow${on ? ' on' : ''}${l.listed ? '' : ' off'}" data-row="${l.id}" data-part="${l.partId}">
      <button class="part-open" data-e="pick" aria-expanded="${on}"><span class="thumb">${state.thumbs.get(l.id) || ''}</span><span class="part-text"><b>${esc(l.name)}</b><small>${esc(l.partNo)} · ${l.qtyPerUnit} per machine</small></span></button>
      <label class="cell price-cell"><span>Price</span><span class="money${l.price == null && l.listed ? ' missing' : ''}"><i>${c.symbol}</i><input data-o="price" inputmode="decimal" value="${l.price == null ? '' : toLocal(l.price).toFixed(2)}" placeholder="${l.estimate == null ? '' : toLocal(l.estimate).toFixed(2)}" aria-label="Price of ${esc(l.name)}" /></span></label>
      <label class="cell"><span>In stock</span><input data-o="stock_qty" inputmode="numeric" value="${l.stockQty}" aria-label="${esc(l.name)} in stock" /></label>
      <label class="cell"><span>Days to make</span><input data-o="lead_days" inputmode="numeric" value="${l.leadDays}" aria-label="Working days to make ${esc(l.name)}" /></label>
      <label class="cell see-cell"><span>Buyers can</span><select data-o="see" aria-label="Buyers can, ${esc(l.name)}">${SEE.map(([k, t]) => `<option value="${k}" ${seeOf(l) === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      ${on ? `<div class="erow-more">
        <label class="field"><span>Name</span><input data-o="name" value="${esc(l.name)}" maxlength="200" /></label>
        <label class="field"><span>Your part number</span><input data-o="part_no" value="${esc(l.partNo)}" maxlength="40" /></label>
        <label class="field"><span>Material</span><input data-o="material" value="${esc(l.material)}" maxlength="200" /></label>
        <label class="field"><span>Kind</span><select data-o="category">${[...CATEGORIES, { id: 'other', label: 'Other' }].map((k) => `<option value="${k.id}" ${k.id === l.category ? 'selected' : ''}>${esc(k.label)}</option>`).join('')}</select></label>
        <div class="erow-actions"><button class="btn btn-small" data-e="drawing">Drawing with sizes</button>${l.price != null ? '<button class="btn btn-small" data-e="noprice">Remove the price</button>' : l.estimate != null ? `<button class="btn btn-small" data-e="suggest">Use ${money(l.estimate)}</button>` : ''}</div></div>` : ''}
    </div>`;
  }
  function renderSaved() {
    const n = unpriced().length;
    if (!n) ui.only = false;
    $('editorSide').innerHTML = `<div class="side-head">
        ${n ? `<div class="hint"><b>${plural(n, 'part has', 'parts have')} no price</b><p>Buyers see “Price on request” there. The grey numbers are rough suggestions from size and material.</p>
          <div class="hint-actions"><button class="btn btn-small" data-e="only">${ui.only ? 'Show all parts' : 'Show only these'}</button><button class="btn btn-small" data-e="suggest-all">Use the suggestions</button></div></div>` : ''}
        <input type="search" id="editorSearch" placeholder="Part name or number" value="${esc(ui.q)}" aria-label="Find a part" /></div>
      <div class="ehead" aria-hidden="true"><span>Part</span><span>Price</span><span>In stock</span><span>Days to make</span><span>Buyers can</span></div>
      <div class="erows" id="editorRows"></div>`;
    renderRows();
  }
  function renderRows() {
    const q = ui.q.trim().toLowerCase();
    const items = state.listings.filter((l) => (!ui.only || (l.listed && l.price == null) || l.id === state.selected) && (!q || `${l.name} ${l.partNo} ${l.material}`.toLowerCase().includes(q)));
    $('editorRows').innerHTML = items.map(rowHtml).join('') || '<div class="empty">No part matches.</div>';
  }

  async function patch(patches, whole = false) {
    try {
      state.product.parts = await data.updateParts(state.product.id, patches);
      ctx.rebuildListings();
      const keep = $('editorSide').scrollTop;
      const rows = $('editorRows');
      const before = !!document.querySelector('#editorSide .hint') ? unpricedShown : 0;
      if (whole || before !== unpriced().length) {
        const at = document.activeElement?.closest?.('.erow')?.dataset.part, which = document.activeElement?.dataset?.o;
        renderSaved();
        if (at && which) document.querySelector(`.erow[data-part="${at}"] [data-o="${which}"]`)?.focus();
        $('editorSide').scrollTop = keep;
      } else {
        for (const x of patches) {
          const l = state.listings.find((y) => y.partId === x.id);
          const row = rows.querySelector(`[data-part="${x.id}"]`);
          if (!l || !row || row.contains(document.activeElement)) continue;
          row.outerHTML = rowHtml(l);
        }
      }
      unpricedShown = unpriced().length;
      return true;
    } catch (e) {
      toast(ctx.errMsg(e), true, 6000);
      renderRows();
      return false;
    }
  }
  let unpricedShown = 0;

  function changeOf(partId, input) {
    const key = input.dataset.o;
    const txt = input.value.trim();
    if (key === 'see') return { id: partId, listed: txt === 'order', hidden: txt === 'hide' };
    if (key === 'category') return { id: partId, category: txt };
    if (key === 'name' || key === 'part_no') return txt ? { id: partId, [key]: txt } : null;
    if (key === 'material') return { id: partId, material: txt };
    if (key === 'price' && !txt) return { id: partId, reset_price: true };
    const v = Number(txt.replace(/[,\s$₱]/g, ''));
    if (!txt || !Number.isFinite(v) || v < 0) return null;
    if (key === 'price') return { id: partId, price: Math.round(v * 100) / 100, price_currency: currency().code };
    return { id: partId, [key]: Math.round(v) };
  }

  // ---------- events ----------
  $('btnOpen').onclick = () => $('fileInput').click();
  $('btnSample').onclick = () => { busy(true, 'Building the sample…'); setTimeout(() => { try { startCheck(buildSampleGearbox(), 'GX-40 Gear Reducer', 'sample'); } finally { busy(false); } }, 30); };
  $('fileInput').onchange = (e) => { openFiles([...e.target.files]); e.target.value = ''; };
  $('editorExplode').oninput = (e) => viewer.setExplode(Number(e.target.value) / 100);
  $('btnSolo').onclick = () => {
    const solo = !viewer.hiddenIds.size && state.selected;
    viewer.setHidden(solo ? state.groups.filter((g) => g.id !== state.selected).map((g) => g.id) : []);
    viewer.flyTo(viewer.visibleBox(), { margin: solo ? 1.5 : 1.05 });
    layout();
  };
  $('editorBar').onclick = async (e) => {
    const b = e.target.closest('[data-b]')?.dataset.b;
    if (!b) return;
    e.target.closest('details')?.removeAttribute('open');
    const p = state.product;
    if (b === 'cancel') {
      if (!ctx.confirmLeave()) return;
      const id = ui.replacing.id;
      ctx.clearModel();
      if (await ctx.ensureProduct(id)) openSaved();
    }
    if (b === 'details') editDetails();
    if (b === 'brochure') ctx.brochure.open();
    if (b === 'drawing') ctx.openDrawing();
    if (b === 'version') { ui.replacing = p; $('fileInput').click(); }
    if (b === 'file') act(e.target, async () => ctx.download(await data.modelBlob(p), `${p.name.replace(/[^\w\-]+/g, '-')}.glb`));
    if (b === 'publish' || b === 'unpublish') {
      const n = unpriced().length;
      if (b === 'publish' && !state.listings.some((l) => l.listed)) return toast('No part can be ordered yet. Set “Buyers can” to “Order it” for at least one.', true, 6000);
      act(e.target, async () => {
        const r = await data.updateProduct(p.id, { published: b === 'publish' });
        p.published = r.published;
        renderBar();
        toast(r.published ? (n ? `Published. ${plural(n, 'part shows', 'parts show')} “Price on request”.` : 'Published. Buyers can see it now.') : 'Buyers no longer see it.');
      });
    }
    if (b === 'delete' && window.confirm(`Delete ${p.name} with its prices and stock? This can't be undone. Quotes that were already sent are kept.`)) {
      act(e.target, async () => { await data.deleteProduct(p.id); ctx.clearModel(); toast('Deleted.'); go('#/products'); });
    }
  };
  $('editorSide').onclick = async (e) => {
    if (e.target.closest('[data-b="split"]')) return split();
    const name = e.target.closest('.name-row');
    if (name) return ctx.select(name.dataset.row === state.selected ? null : name.dataset.row, 'list');
    const a = e.target.closest('[data-e]')?.dataset.e;
    if (!a) return;
    const row = e.target.closest('.erow');
    const l = row && state.listings.find((x) => x.id === row.dataset.row);
    if (a === 'pick') ctx.select(state.selected === l.id ? null : l.id, 'list');
    if (a === 'drawing') ctx.openDrawing(l.id);
    if (a === 'suggest') patch([{ id: l.partId, price: Math.round(toLocal(l.estimate) * 100) / 100, price_currency: currency().code }], true);
    if (a === 'noprice') patch([{ id: l.partId, reset_price: true }], true);
    if (a === 'only') { ui.only = !ui.only; renderSaved(); }
    if (a === 'suggest-all' && window.confirm('Fill in the suggested price for every part without one? They are rough guesses, so look them over before you publish.')) {
      await patch(unpriced().filter((x) => x.estimate != null).map((x) => ({ id: x.partId, price: Math.round(toLocal(x.estimate) * 100) / 100, price_currency: currency().code })), true);
    }
  };
  $('editorSide').oninput = (e) => {
    if (e.target.id === 'editorSearch') { ui.q = e.target.value; renderRows(); }
    if (e.target.name === 'name' && ui.step === 'check') ui.name = e.target.value;
    if (e.target.name === 'about') ui.about = e.target.value;
  };
  $('editorSide').onchange = (e) => {
    if (e.target.name === 'unit') { state.unitMM = Number(e.target.value); return; }
    const input = e.target.closest('[data-o]');
    if (!input) return;
    const row = input.closest('.erow');
    const change = changeOf(Number(row.dataset.part), input);
    if (!change) { toast('Please type a number.', true); return renderRows(); }
    patch([change], !['price', 'stock_qty', 'lead_days'].includes(input.dataset.o));
  };
  $('editorSide').onsubmit = (e) => {
    e.preventDefault();
    if (ui.step !== 'check') return;
    ui.name = ui.name.trim();
    if (ui.replacing) compare(); else saveModel();
  };
  const stage = $('editorStage');
  stage.addEventListener('dragover', (e) => { if (ui.step === 'saved') return; e.preventDefault(); stage.classList.add('drag'); });
  stage.addEventListener('dragleave', (e) => { if (!stage.contains(e.relatedTarget)) stage.classList.remove('drag'); });
  stage.addEventListener('drop', (e) => { if (ui.step === 'saved') return; e.preventDefault(); stage.classList.remove('drag'); openFiles([...e.dataTransfer.files]); });
  document.addEventListener('click', (e) => { for (const d of document.querySelectorAll('details.menu[open]')) if (!d.contains(e.target)) d.removeAttribute('open'); });

  return {
    openNew, openSaved, openFiles, closeDialog,
    get dialogOpen() { return !dialog.hidden; },
    onSelect(id, from) {
      layout();
      if (ui.step === 'check') {
        for (const b of $('editorSide').querySelectorAll('.name-row')) b.classList.toggle('on', b.dataset.row === id);
        if (from === 'model') $('editorSide').querySelector('.name-row.on')?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (ui.step !== 'saved') return;
      if (id && ui.q && from === 'model') { ui.q = ''; $('editorSearch').value = ''; }
      renderRows();
      $('editorRows').querySelector('.erow.on')?.scrollIntoView({ block: 'nearest' });
    },
  };
}
