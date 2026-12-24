// Presenting: walk a client through the machine, one part at a time.
import { money, stockText } from './catalog.js';
import { formatLength } from './drawing/sheet.js';

export function createPresent(ctx) {
  const { $, esc, state, viewer } = ctx;
  const ui = { step: 0, prices: false, explode: false, solo: false };
  const steps = () => state.listings.filter((l) => l.listed);
  const short = (n) => (n.length > 24 ? n.slice(0, 23) + '…' : n);

  function show(i) {
    const list = steps();
    ui.step = Math.max(0, Math.min(list.length, i));
    const l = ui.step ? list[ui.step - 1] : null;
    state.selected = l ? l.id : null;
    viewer.select(state.selected);
    viewer.setHidden(l && ui.solo ? state.groups.filter((g) => g.id !== l.id).map((g) => g.id) : []);
    if (l) viewer.flyTo(viewer.groupBox(l.id), { margin: ui.solo ? 1.5 : 2.4 });
    else viewer.flyTo(viewer.visibleBox(), { margin: 1.15 });
    render();
  }

  function render() {
    const list = steps();
    const l = ui.step ? list[ui.step - 1] : null;
    $('presentProduct').textContent = state.productName;
    $('presentSteps').innerHTML = [`<button class="pstep${ui.step === 0 ? ' on' : ''}" data-step="0">Whole machine</button>`]
      .concat(list.map((x, i) => `<button class="pstep${ui.step === i + 1 ? ' on' : ''}" data-step="${i + 1}">${esc(short(x.name))}</button>`)).join('');
    const on = $('presentSteps').querySelector('.on');
    if (on) $('presentSteps').scrollLeft = on.offsetLeft - ($('presentSteps').clientWidth - on.clientWidth) / 2;
    $('presPrev').disabled = ui.step === 0;
    $('presNext').disabled = ui.step === list.length;
    if (!l) {
      const shown = state.groups.filter((g) => !viewer.concealed.has(g.id));
      const total = shown.reduce((a, g) => a + g.qty, 0);
      $('presentCard').innerHTML = `<h2>${esc(state.productName)}</h2><p>${esc(state.product.description || 'Every part can be ordered on its own.')}</p>
        <dl class="facts"><dt>Different parts</dt><dd>${shown.length}</dd><dt>Parts in one machine</dt><dd>${total}</dd>
        ${state.product.size_mm ? `<dt>Size</dt><dd>${state.product.size_mm.map((v) => formatLength(v, 'mm')).join(' × ')} mm</dd>` : ''}</dl>`;
      return;
    }
    const n = ctx.store.has(l.partId);
    $('presentCard').innerHTML = `<h2>${esc(l.name)}</h2><p class="pd-no">${esc(l.partNo)}</p>
      ${ui.prices ? `<div class="pd-price">${l.price == null ? '<span class="ask">Price on request</span>' : `${money(l.price)}<small> each</small>`}</div>` : ''}
      <dl class="facts">${l.material ? `<dt>Material</dt><dd>${esc(l.material)}</dd>` : ''}
        <dt>Size</dt><dd>${l.dims.map((v) => formatLength(v, 'mm')).join(' × ')} mm</dd>
        <dt>In one machine</dt><dd>${l.qtyPerUnit}</dd><dt>Available</dt><dd>${esc(stockText(l))}</dd></dl>
      <button class="btn ${n ? 'btn-in' : 'btn-primary'} btn-block btn-lg" data-p="add">${n ? `✓ ${n} in the quote, add another` : 'Add to the client’s quote'}</button>`;
  }

  const exit = () => ctx.go(`#/store/${state.product.id}`);
  $('presPrev').onclick = () => show(ui.step - 1);
  $('presNext').onclick = () => show(ui.step + 1);
  $('presentSteps').onclick = (e) => { const b = e.target.closest('[data-step]'); if (b) show(Number(b.dataset.step)); };
  $('presPrices').onchange = (e) => { ui.prices = e.target.checked; render(); };
  $('presExplode').onchange = (e) => { ui.explode = e.target.checked; viewer.setExplode(ui.explode ? 0.6 : 0); show(ui.step); };
  $('presSolo').onchange = (e) => { ui.solo = e.target.checked; show(ui.step); };
  $('presExit').onclick = exit;
  $('presentCard').onclick = (e) => {
    if (!e.target.closest('[data-p="add"]')) return;
    ctx.store.add(steps()[ui.step - 1].id);
    render();
  };

  return {
    exit,
    enter() {
      $('presPrices').checked = ui.prices;
      $('presExplode').checked = ui.explode;
      $('presSolo').checked = ui.solo;
      viewer.setExplode(ui.explode ? 0.6 : 0);
      show(0);
    },
    leave: () => viewer.setHidden([]),
    key(e) {
      if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); show(ui.step + 1); }
      if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); show(ui.step - 1); }
      if (e.key === 'Home') show(0);
    },
    onPick(id) { const i = steps().findIndex((l) => l.id === id); show(i + 1); },
  };
}
