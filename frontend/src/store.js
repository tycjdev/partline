// What buyers use: find the machine, find the part, ask for a quote.
import { CATEGORIES, categoryLabel, money, unitPriceFor, priceBreaks, stockText } from './catalog.js';
import { formatLength } from './drawing/sheet.js';

export function createStore(ctx) {
  const { $, esc, state, viewer, data, toast, act, go } = ctx;
  const ui = { cat: 'all', q: '', detail: null, qty: 1, done: null, found: null, findText: '' };

  const listed = () => state.listings.filter((l) => l.listed);
  const byId = (id) => state.listings.find((l) => l.id === id);
  const thumb = (id) => state.thumbs.get(id) || '';
  const stock = (l) => `<span class="stock ${l.stockQty > 0 ? 'in' : 'later'}">${esc(stockText(l))}</span>`;
  const priceHtml = (usd, unit = ' each') => (usd == null ? '<span class="ask">Price on request</span>' : `${money(usd)}<small>${unit}</small>`);

  // ---------- choosing a machine ----------
  function renderHome() {
    const el = $('homeView');
    const list = state.products;
    if (!list.length) {
      el.innerHTML = ctx.isOwner()
        ? `<div class="empty-page"><h1>Your store is empty</h1><p>Add the 3D model of a machine. Every part of it becomes something buyers can ask a price for.</p><a class="btn btn-primary btn-lg" href="#/editor">Add your first machine</a></div>`
        : '<div class="empty-page"><h1>No machines here yet</h1><p>The store is still being filled. Please come back soon.</p></div>';
      return;
    }
    el.innerHTML = `<div class="home-head"><h1>Which machine needs a part?</h1>
        ${state.pub.tagline ? `<p>${esc(state.pub.tagline)}</p>` : ''}
        <label class="big-search"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 4 4"/></svg>
          <input id="findPart" type="search" placeholder="Or type a part name or number" value="${esc(ui.findText)}" aria-label="Find a part in every machine" /></label></div>
      <div id="found"></div>
      <div class="machines" id="machines">${list.map((p) => `<a class="machine" href="#/store/${p.id}">
        <div class="machine-pic">${p.thumb_svg || ''}</div>
        <div class="machine-text"><b>${esc(p.name)}</b><span>${esc(p.description)}</span><small>${p.listed_count} parts you can order${p.published ? '' : ' · not published'}</small></div></a>`).join('')}</div>`;
    let timer;
    $('findPart').oninput = (e) => { ui.findText = e.target.value; clearTimeout(timer); timer = setTimeout(find, 200); };
    if (ui.findText) find();
  }
  async function find() {
    const q = ui.findText.trim();
    const box = $('found');
    $('machines').hidden = !!q;
    if (!q) { box.innerHTML = ''; return; }
    let rows;
    try { rows = await data.findParts(q); } catch (e) { toast(ctx.errMsg(e), true); return; }
    if (q !== ui.findText.trim()) return;
    box.innerHTML = rows.length ? `<div class="found">${rows.map((p) => `<a class="found-row" href="#/store/${p.product_id}/${p.id}">
        <span class="thumb">${p.thumb_svg}</span><span class="found-text"><b>${esc(p.name)}</b><small>${esc(p.part_no)} · ${esc(p.product_name)}</small></span>
        <span class="price">${priceHtml(p.price_usd, '')}</span></a>`).join('')}</div>`
      : `<div class="empty">No part matches “${esc(q)}”. Try fewer words, or pick the machine and tap the part.<br /><button class="btn" id="clearFind">Show the machines</button></div>`;
    if ($('clearFind')) $('clearFind').onclick = () => { ui.findText = ''; renderHome(); };
  }

  // ---------- one machine ----------
  function openMachine(partId) {
    ui.cat = 'all';
    ui.q = '';
    $('storeSearch').value = '';
    viewer.setExplode(Number($('storeExplode').value) / 100);
    closeDetail();
    renderHead();
    renderCats();
    renderRows();
    $('storeView').scrollTop = 0;
    viewer.setView('iso');
    const l = partId && state.listings.find((x) => x.partId === partId && x.listed);
    ctx.select(l ? l.id : null, 'link');
    if (l) viewer.focusGroup(l.id);
  }

  function renderHead() {
    const p = state.product;
    const many = state.products.length > 1;
    $('stageHint').textContent = matchMedia('(pointer: coarse)').matches ? 'Tap a part to see it' : 'Click a part to see it';
    $('stageHead').innerHTML = `<div>${many ? '<a class="back" href="#/store">‹ All machines</a>' : ''}<h1>${esc(p.name)}</h1></div>
      ${ctx.isStaff() ? `<div class="stage-actions"><button class="btn btn-small" data-s="present">Present</button><button class="btn btn-small" data-s="brochure">Brochure</button>
        ${ctx.isOwner() ? `<a class="btn btn-small" href="#/editor/${p.id}">Edit</a>` : ''}</div>` : ''}`;
  }
  function renderCats() {
    const counts = {};
    for (const l of listed()) counts[l.category] = (counts[l.category] || 0) + 1;
    const cats = [...CATEGORIES, { id: 'other', label: 'Other' }].filter((c) => counts[c.id]);
    $('storeCats').innerHTML = cats.length < 2 ? '' : [{ id: 'all', label: 'All' }, ...cats]
      .map((c) => `<button class="chip${ui.cat === c.id ? ' on' : ''}" data-cat="${c.id}">${esc(c.label)}</button>`).join('');
  }
  function renderRows() {
    const q = ui.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const items = listed().filter((l) => (ui.cat === 'all' || l.category === ui.cat) && q.every((w) => `${l.name} ${l.partNo} ${l.material}`.toLowerCase().includes(w)));
    $('storeGrid').innerHTML = items.length ? items.map((l) => {
      const n = state.basket.get(l.partId)?.qty;
      return `<article class="part-row${state.selected === l.id ? ' on' : ''}" data-row="${l.id}">
        <button class="part-open" data-open="${l.id}"><span class="thumb">${thumb(l.id)}</span>
          <span class="part-text"><b>${esc(l.name)}</b><small>${esc(l.partNo)}</small>${stock(l)}</span></button>
        <span class="part-buy"><span class="price">${priceHtml(l.price)}</span>
          <button class="btn btn-small ${n ? 'btn-in' : 'btn-accent'}" data-add="${l.id}">${n ? `✓ ${n} in quote` : 'Add'}</button></span>
      </article>`;
    }).join('') : `<div class="empty">${listed().length ? 'No part matches. Try another word.' : 'No parts of this machine are for sale yet.'}</div>`;
  }

  // ---------- one part ----------
  function openDetail(id) {
    const l = byId(id);
    if (!l) return;
    if (ui.detail !== id) ui.qty = state.basket.get(l.partId)?.qty || 1;
    ui.detail = id;
    renderDetail();
    $('partDetail').hidden = false;
    $('partDetail').scrollTop = 0;
  }
  function closeDetail() {
    ui.detail = null;
    $('partDetail').hidden = true;
    viewer.setHidden([]);
  }
  function renderDetail() {
    const l = byId(ui.detail);
    if (!l) return closeDetail();
    const qty = ui.qty;
    const unit = unitPriceFor(l, qty);
    const n = state.basket.get(l.partId)?.qty || 0;
    const steps = priceBreaks();
    const mass = l.massKg >= 1 ? `${l.massKg.toFixed(2)} kg` : l.massKg >= 0.01 ? `${Math.round(l.massKg * 1000)} g` : `${(l.massKg * 1000).toFixed(1)} g`;
    $('partDetail').innerHTML = `
      <button class="back" data-act="back">‹ All parts</button>
      <div class="pd-main"><div class="pd-pic">${thumb(l.id)}</div>
        <div><h2>${esc(l.name)}</h2><p class="pd-no">${esc(l.partNo)}</p><div class="pd-price">${priceHtml(unit)}</div>${stock(l)}</div></div>
      ${l.price != null && steps.length > 1 ? `<div class="breaks">${steps.map((b, i) => {
        const next = steps[i + 1];
        const on = qty >= b.min && (!next || qty < next.min);
        return `<button class="${on ? 'on' : ''}" data-qty="${b.min}"><b>${money(l.price * b.factor)}</b><span>${next ? (next.min - 1 > b.min ? `${b.min} to ${next.min - 1}` : b.min) : `${b.min} or more`}</span></button>`;
      }).join('')}</div>` : ''}
      <div class="buy">
        <div class="stepper"><button data-act="dec" aria-label="One less">−</button><input id="pdQty" inputmode="numeric" value="${qty}" aria-label="How many" /><button data-act="inc" aria-label="One more">+</button></div>
        <button class="btn btn-primary btn-lg" data-act="add">${n === qty ? '✓ In your quote' : n ? 'Change to ' + qty : 'Add to quote'}</button>
      </div>
      ${l.price == null ? '<p class="note">Add it to your quote and the store will answer with a price.</p>' : qty > 1 ? `<p class="note">${money(unit * qty)} for ${qty}, before tax and delivery.</p>` : ''}
      <dl class="facts">
        <dt>In one machine</dt><dd>${l.qtyPerUnit}</dd>
        ${l.material ? `<dt>Material</dt><dd>${esc(l.material)}</dd>` : ''}
        <dt>Size</dt><dd>${l.dims.map((v) => formatLength(v, 'mm')).join(' × ')} mm</dd>
        ${l.massKnown ? `<dt>Weight</dt><dd>about ${mass}</dd>` : ''}
        <dt>Kind</dt><dd>${esc(categoryLabel(l.category))}</dd>
      </dl>
      <div class="pd-links"><button class="btn" data-act="solo">${viewer.hiddenIds.size ? 'Show the whole machine' : 'Show only this part'}</button><button class="btn" data-act="drawing">Drawing with sizes</button></div>`;
  }

  // ---------- the quote being put together ----------
  const who = () => state.user?.id;
  function loadBasket() {
    state.basket = data.getBasket(who());
    if (who()) { // bring along what was picked before signing in
      const before = data.getBasket(null);
      if (before.size) {
        for (const [id, x] of before) if (!state.basket.has(id)) state.basket.set(id, x);
        data.setBasket(null, new Map());
        save();
      }
    }
    renderCount();
  }
  const save = () => { data.setBasket(who(), state.basket); renderCount(); };
  function renderCount() {
    const n = state.basket.size;
    $('quoteCount').textContent = n;
    $('quoteCount').classList.toggle('zero', !n);
    $('btnQuote').setAttribute('aria-label', `My quote, ${n} ${n === 1 ? 'part' : 'parts'}`);
  }
  const clampQty = (v) => Math.max(1, Math.min(99999, Math.round(Number(String(v).replace(/[^0-9.]/g, ''))) || 1));
  function put(l, qty) {
    state.basket.set(l.partId, { partId: l.partId, productId: state.product.id, productName: state.product.name, partNo: l.partNo, name: l.name, price: l.price, qty: clampQty(qty) });
    save();
  }
  /** Prices and names may have changed since the parts were picked: ask the server again. */
  async function refreshBasket() {
    const ids = [...new Set([...state.basket.values()].map((x) => x.productId))];
    await Promise.all(ids.map(async (id) => {
      let parts = null, name = '';
      try { const p = await data.product(id); parts = new Map(p.parts.map((x) => [x.id, x])); name = p.name; } catch (e) { if (e.status !== 404) return; }
      for (const x of state.basket.values()) {
        if (x.productId !== id) continue;
        const now = parts?.get(x.partId);
        x.gone = !now || !now.listed;
        if (now) Object.assign(x, { name: now.name, partNo: now.part_no, price: now.price_usd, thumb: now.thumb_svg, productName: name });
      }
    }));
    save();
  }
  async function openQuote() {
    $('toast').hidden = true;
    ui.done = null;
    renderQuote();
    $('quoteDrawer').hidden = false;
    $('quoteScrim').hidden = false;
    await refreshBasket();
    if (!ui.done && !$('quoteDrawer').hidden) renderQuote();
  }
  function closeQuote() {
    $('quoteDrawer').hidden = true;
    $('quoteScrim').hidden = true;
  }

  function renderQuote() {
    const el = $('quoteDrawer');
    const head = (t) => `<div class="drawer-head"><h2>${t}</h2><button class="btn btn-ghost btn-x" data-q="close" aria-label="Close">✕</button></div>`;
    if (ui.done) {
      const d = ui.done;
      el.innerHTML = `${head('Sent')}<div class="drawer-body"><div class="sent"><div class="tick">✓</div>
        <h3>${ctx.isStaff() ? 'The quote is saved' : `${esc(state.pub.store_name)} has your request`}</h3>
        <p>${ctx.isStaff() ? 'Check the prices, add delivery and a date, then send it to the client.' : 'They will answer with prices and a delivery date. You can then accept or decline under My quotes.'}</p>
        <a class="btn btn-primary btn-lg" href="#/quotes/${d.id}" data-q="close">${ctx.isStaff() ? 'Open quote' : 'See request'} ${esc(d.number)}</a></div></div>`;
      return;
    }
    const items = [...state.basket.values()];
    const good = items.filter((x) => !x.gone);
    const total = good.reduce((a, x) => a + (unitPriceFor(x, x.qty) ?? 0) * x.qty, 0);
    const open = good.filter((x) => x.price == null).length;
    const groups = new Map();
    for (const x of items) groups.set(x.productName, [...(groups.get(x.productName) || []), x]);
    const keep = Object.fromEntries(new FormData(el.querySelector('form') || undefined).entries());
    const u = state.user;
    const mine = ctx.isStaff() ? {} : { company: u?.company, name: u?.name, email: u?.email, phone: u?.phone };
    const v = (k) => esc(keep[k] ?? mine[k] ?? '');
    const contact = `<label class="field"><span>Company</span><input name="company" required maxlength="160" value="${v('company')}" /></label>
      <label class="field"><span>${ctx.isStaff() ? 'Contact' : 'Your name'}</span><input name="name" required maxlength="120" value="${v('name')}" /></label>
      <label class="field"><span>Email</span><input name="email" type="email" required value="${v('email')}" /></label>
      <label class="field"><span>Phone</span><input name="phone" maxlength="60" value="${v('phone')}" /></label>`;
    el.innerHTML = `${head(ctx.isStaff() ? 'Quote for a client' : 'My quote')}
      <div class="drawer-body">${items.length ? [...groups].map(([name, xs]) => `<h3 class="drawer-machine">${esc(name)}</h3>${xs.map((x) => `
        <div class="qline${x.gone ? ' gone' : ''}" data-part="${x.partId}">
          <div class="thumb">${x.thumb || ''}</div>
          <div class="qtext"><b>${esc(x.name)}</b><small>${esc(x.partNo)}</small>${x.gone ? '<small class="bad">No longer sold. Please remove it.</small>'
            : `<div class="stepper small"><button data-q="dec" aria-label="One less">−</button><input data-q="qty" value="${x.qty}" inputmode="numeric" aria-label="How many ${esc(x.name)}" /><button data-q="inc" aria-label="One more">+</button></div>`}</div>
          <div class="qright"><b>${x.gone ? '' : x.price == null ? '<span class="ask">On request</span>' : money(unitPriceFor(x, x.qty) * x.qty)}</b><button class="linkish" data-q="rm">Remove</button></div>
        </div>`).join('')}`).join('') : '<div class="empty">Nothing here yet. Tap a part on a machine and press Add.</div>'}</div>
      ${items.length ? `<form class="drawer-foot" id="quoteForm">
        <div class="total"><span>${open ? 'Parts with a price' : 'Total'}<small>before tax and delivery</small></span><b>${money(total)}</b></div>
        ${open ? `<p class="note">${open} ${open === 1 ? 'part has' : 'parts have'} no price yet. The store will tell you.</p>` : ''}
        ${!u ? '' : ctx.isStaff() ? `<div class="form-grid">${contact}</div>` : `<details${u.company && u.email ? '' : ' open'}><summary>From ${esc([u.name, u.company].filter(Boolean).join(', '))} <span class="linkish">Change</span></summary><div class="form-grid">${contact}</div></details>`}
        <label class="field"><span>${ctx.isStaff() ? 'Notes about this order' : 'Anything the store should know?'}</span><textarea name="notes" maxlength="4000" placeholder="Where to deliver, when you need it, serial number">${v('notes')}</textarea></label>
        <button class="btn btn-primary btn-lg btn-block" type="submit"${good.length === items.length ? '' : ' disabled'}>${u ? (ctx.isStaff() ? 'Create the quote' : 'Ask for this quote') : 'Continue'}</button>
        ${u ? '' : `<p class="note center">Sign in or make an account next. Your parts stay in the list.</p>`}
      </form>` : ''}`;
  }

  async function submitQuote(form) {
    if (!state.user) {
      sessionStorage.setItem('partline:after', location.hash);
      closeQuote();
      return go(state.pub.allow_signup ? '#/signup' : '#/login');
    }
    const invalid = form.querySelector(':invalid');
    if (invalid) { form.querySelector('details')?.setAttribute('open', ''); invalid.reportValidity(); return; }
    const f = Object.fromEntries(new FormData(form).entries());
    await act(form.querySelector('[type=submit]'), async () => {
      const sent = await data.createQuote({
        lines: [...state.basket.values()].map((x) => ({ part_id: x.partId, qty: x.qty })),
        company: f.company, contact_name: f.name, email: f.email, phone: f.phone, notes: f.notes,
      });
      state.basket.clear();
      save();
      ui.done = sent;
      renderQuote();
      if (state.mode === 'store') { renderRows(); if (ui.detail) renderDetail(); }
      ctx.refreshToAnswer();
    });
  }

  // ---------- events ----------
  $('stageHead').onclick = (e) => {
    const a = e.target.closest('[data-s]')?.dataset.s;
    if (a === 'present') go(`#/present/${state.product.id}`);
    if (a === 'brochure') ctx.brochure.open();
  };
  $('storeExplode').oninput = (e) => viewer.setExplode(Number(e.target.value) / 100);
  $('storeCats').onclick = (e) => {
    const b = e.target.closest('[data-cat]');
    if (b) { ui.cat = b.dataset.cat; renderCats(); renderRows(); }
  };
  $('storeSearch').oninput = (e) => { ui.q = e.target.value; renderRows(); };
  $('storeGrid').onclick = (e) => {
    const add = e.target.closest('[data-add]');
    if (add) {
      const l = byId(add.dataset.add);
      if (state.basket.has(l.partId)) return openQuote();
      put(l, 1);
      toast(`${l.name} is in your quote.`);
      renderRows();
      return;
    }
    const row = e.target.closest('[data-row]');
    if (row) ctx.select(row.dataset.row, 'list');
  };
  $('storeGrid').onmouseover = (e) => viewer.setHover(e.target.closest('[data-row]')?.dataset.row || null);
  $('storeGrid').onmouseleave = () => viewer.setHover(null);
  $('partDetail').onclick = (e) => {
    const l = byId(ui.detail);
    const step = e.target.closest('[data-qty]');
    if (step) { ui.qty = Number(step.dataset.qty); return renderDetail(); }
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (!a || !l) return;
    if (a === 'back') ctx.select(null, 'list');
    if (a === 'dec') { ui.qty = Math.max(1, ui.qty - 1); renderDetail(); }
    if (a === 'inc') { ui.qty += 1; renderDetail(); }
    if (a === 'add') { put(l, ui.qty); toast(`${ui.qty} × ${l.name} in your quote.`); renderDetail(); renderRows(); }
    if (a === 'solo') {
      const solo = !viewer.hiddenIds.size;
      viewer.setHidden(solo ? state.groups.filter((g) => g.id !== l.id).map((g) => g.id) : []);
      if (solo) viewer.focusGroup(l.id); else viewer.flyTo(viewer.visibleBox(), { margin: 1.05 });
      renderDetail();
    }
    if (a === 'drawing') ctx.openDrawing(l.id);
  };
  $('partDetail').onchange = (e) => { if (e.target.id === 'pdQty') { ui.qty = clampQty(e.target.value); renderDetail(); } };
  $('btnQuote').onclick = openQuote;
  $('quoteScrim').onclick = closeQuote;
  $('quoteDrawer').onclick = (e) => {
    const q = e.target.closest('[data-q]')?.dataset.q;
    if (q === 'close') return closeQuote();
    const x = state.basket.get(Number(e.target.closest('.qline')?.dataset.part));
    if (!x || !['dec', 'inc', 'rm'].includes(q)) return;
    if (q === 'rm') state.basket.delete(x.partId);
    else x.qty = clampQty(x.qty + (q === 'inc' ? 1 : -1));
    changed();
  };
  $('quoteDrawer').onchange = (e) => {
    if (e.target.dataset.q !== 'qty') return;
    state.basket.get(Number(e.target.closest('.qline').dataset.part)).qty = clampQty(e.target.value);
    changed();
  };
  function changed() {
    save();
    renderQuote();
    if (state.mode === 'store') { renderRows(); if (ui.detail) renderDetail(); }
  }
  $('quoteDrawer').onsubmit = (e) => { e.preventDefault(); submitQuote(e.target); };

  return {
    renderHome, openMachine, openQuote, closeQuote, loadBasket, refreshBasket,
    has: (partId) => state.basket.get(partId)?.qty || 0,
    add: (id, qty = 1) => { const l = byId(id); if (l) put(l, (state.basket.get(l.partId)?.qty || 0) + qty); },
    /** Put the parts of an earlier quote in the basket again. */
    async again(lines) {
      const ok = lines.filter((x) => x.part_id && x.product_id);
      for (const x of ok) state.basket.set(x.part_id, { partId: x.part_id, productId: x.product_id, productName: x.product_name, partNo: x.part_no, name: x.name, price: null, qty: x.qty });
      save();
      return ok.length;
    },
    onSelect(id, from) {
      for (const c of $('storeGrid').querySelectorAll('[data-row]')) c.classList.toggle('on', c.dataset.row === id);
      viewer.setHidden([]);
      if (!id) { closeDetail(); $('storeGrid').querySelector('.on')?.scrollIntoView({ block: 'nearest' }); return; }
      openDetail(id);
      if (from !== 'list') return;
      // On a phone the picture is above the list: bring both into view.
      $('storeView').scrollTo({ top: 0 });
      viewer.focusGroup(id);
    },
  };
}
