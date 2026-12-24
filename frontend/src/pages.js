// The pages without 3D: signing in, machines, quotes, settings and your own account.
import { CURRENCIES } from './catalog.js';
import { readLogo } from './brochure.js';
import { quotePDF } from './quotepdf.js';

const STAFF_LABEL = { new: 'New', reviewing: 'In review', quoted: 'Quote sent', won: 'Accepted', lost: 'Declined', cancelled: 'Cancelled' };
const BUYER_LABEL = { new: 'Waiting for the store', reviewing: 'Waiting for the store', quoted: 'Ready for you', won: 'Accepted', lost: 'Declined', cancelled: 'Cancelled' };
const TONE = { new: 'hot', reviewing: 'wait', quoted: 'info', won: 'good', lost: 'quiet', cancelled: 'quiet' };
const ROLE_LABEL = { owner: 'Owner', sales: 'Sales', buyer: 'Buyer' };
const asDate = (v) => new Date(/^\d{4}-\d\d-\d\d$/.test(v) ? `${v}T00:00` : v);
const day = (v) => asDate(v).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(asDate(v).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
const fullDay = (v) => asDate(v).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const localISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return localISO(d); };
const formData = (form) => Object.fromEntries(new FormData(form).entries());

export function createPages(ctx) {
  const { $, esc, state, data, toast, errMsg, act, amount, go } = ctx;
  const ui = { filter: null };

  // ---------- signing in ----------
  function card(html) {
    $('authView').innerHTML = `<div class="auth-card"><div class="auth-brand">${ctx.brandMark()}<span>${esc(state.pub.store_name)}</span></div>${html}</div>`;
  }
  function authForm(html, onSubmit) {
    card(html);
    const form = $('authView').querySelector('form');
    form.insertAdjacentHTML('afterbegin', '<div class="form-error" role="alert" hidden></div>');
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = form.querySelector('[type=submit]'), err = form.querySelector('.form-error');
      err.hidden = true;
      btn.disabled = true;
      try { await onSubmit(formData(form)); } catch (x) { err.textContent = errMsg(x); err.hidden = false; } finally { btn.disabled = false; }
    };
    form.querySelector('input')?.focus();
  }
  const signedIn = async (s) => { history.replaceState(null, '', '#/'); await ctx.applySession(s); };
  const waiting = () => (state.basket.size && !state.user ? `<p class="hint-line">Your ${state.basket.size} ${state.basket.size === 1 ? 'part stays' : 'parts stay'} in the quote.</p>` : '');
  const newPass = '<label class="field"><span>Password, 10 characters or more</span><input name="password" type="password" autocomplete="new-password" minlength="10" required /></label>';

  function login() {
    authForm(`<h1>Sign in</h1>${waiting()}
      <form>
        <label class="field"><span>Email</span><input name="email" type="email" autocomplete="username" required /></label>
        <label class="field"><span>Password</span><input name="password" type="password" autocomplete="current-password" required /></label>
        <button class="btn btn-primary btn-lg" type="submit">Sign in</button>
      </form>
      <div class="auth-alt"><a href="#/forgot">Forgot your password?</a></div>
      <div class="auth-alt">${state.pub.allow_signup ? 'New here? <a href="#/signup">Make an account</a>' : 'Accounts are by invitation. Ask the store for one.'}</div>
      ${state.pub.open_catalogue ? '<div class="auth-alt"><a href="#/store">Look at the parts first</a></div>' : ''}`,
    async (f) => signedIn(await data.login(f.email, f.password)));
  }
  function signup() {
    if (!state.pub.allow_signup) return login();
    authForm(`<h1>Make an account</h1>${waiting() || '<p>So the store can answer you, and you can find your quotes again.</p>'}
      <form>
        <label class="field"><span>Your name</span><input name="name" autocomplete="name" required /></label>
        <label class="field"><span>Company</span><input name="company" autocomplete="organization" /></label>
        <label class="field"><span>Email</span><input name="email" type="email" autocomplete="email" required /></label>
        <label class="field"><span>Phone (optional)</span><input name="phone" type="tel" autocomplete="tel" /></label>${newPass}
        <button class="btn btn-primary btn-lg" type="submit">Make my account</button>
      </form>
      <div class="auth-alt">Have one already? <a href="#/login">Sign in</a></div>`,
    async (f) => signedIn(await data.signup(f)));
  }
  function forgot() {
    const back = '<div class="auth-alt"><a href="#/login">Back to sign in</a></div>';
    if (!state.pub.email_on) {
      return card(`<h1>Forgot your password?</h1><p>Ask ${esc(state.pub.store_name)} for a new password link${state.pub.contact ? `: <b>${esc(state.pub.contact)}</b>` : '.'}</p>
        <p class="note">Are you the only owner? Whoever installed Partline can set a new password on the server. The README shows the command.</p>${back}`);
    }
    authForm(`<h1>Forgot your password?</h1><p>We'll email you a link to choose a new one.</p>
      <form><label class="field"><span>Email</span><input name="email" type="email" autocomplete="username" required /></label>
      <button class="btn btn-primary btn-lg" type="submit">Email me a link</button></form>${back}`,
    async (f) => { await data.forgot(f.email); card(`<h1>Check your email</h1><p>If ${esc(f.email)} has an account here, a link is on its way. It works once, for 24 hours.</p>${back}`); });
  }
  async function reset(token) {
    card('<p>Checking your link…</p>');
    let info;
    try { info = await data.resetInfo(token); } catch (e) {
      return card(`<h1>This link doesn't work any more</h1><p>${esc(errMsg(e))}</p><div class="auth-alt"><a href="#/forgot">Get a new link</a></div>`);
    }
    authForm(`<h1>Choose a new password</h1><p>For ${esc(info.email)}. Everyone signed in to this account is signed out.</p>
      <form>${newPass}<button class="btn btn-primary btn-lg" type="submit">Save and sign in</button></form>`,
    async (f) => { await signedIn(await data.resetPassword(token, f.password)); toast('Your new password is saved.'); });
  }
  function setup() {
    authForm(`<h1>Set up your parts store</h1><p>Make the owner's account. You can invite other people later.</p>
      <form>
        <label class="field"><span>Store name</span><input name="store_name" required /></label>
        <label class="field"><span>Your name</span><input name="name" autocomplete="name" required /></label>
        <label class="field"><span>Email</span><input name="email" type="email" autocomplete="email" required /></label>${newPass}
        <button class="btn btn-primary btn-lg" type="submit">Create the store</button>
      </form>`, async (f) => signedIn(await data.setup(f)));
  }
  async function invite(token) {
    card('<p>Checking your invitation…</p>');
    let info;
    try { info = await data.inviteInfo(token); } catch (e) {
      return card(`<h1>This invitation doesn't work</h1><p>${esc(errMsg(e))}</p><div class="auth-alt"><a href="#/login">Go to sign in</a></div>`);
    }
    authForm(`<h1>Join ${esc(info.store_name)}</h1><p>Your account will use ${esc(info.email)}.</p>
      <form>
        <label class="field"><span>Your name</span><input name="name" value="${esc(info.name)}" required /></label>
        <label class="field"><span>Company</span><input name="company" value="${esc(info.company)}" /></label>${newPass}
        <button class="btn btn-primary btn-lg" type="submit">Join</button>
      </form>`, async (f) => signedIn(await data.acceptInvite(token, f)));
  }

  // ---------- machines (owner) ----------
  async function products() {
    const el = $('productsView');
    if (!el.innerHTML) el.innerHTML = '<div class="empty">Loading…</div>';
    try { await ctx.refreshProducts(); } catch (e) { return toast(errMsg(e), true); }
    const list = state.products;
    if (!list.length) {
      el.innerHTML = `<div class="empty-page"><h1>Add your first machine</h1><p>Upload its 3D model. Partline finds the parts, you set the prices, and buyers can point at what they need.</p><a class="btn btn-primary btn-lg" href="#/editor">Add a machine</a></div>`;
      return;
    }
    el.innerHTML = `<div class="page-head"><h1>Machines</h1><a class="btn btn-primary" href="#/editor">Add a machine</a></div>
      <div class="machines">${list.map((p) => `<a class="machine" href="#/editor/${p.id}">
        <div class="machine-pic">${p.thumb_svg || ''}</div>
        <div class="machine-text"><b>${esc(p.name)}</b><span>${p.listed_count} parts for sale${p.unpriced_count ? `, ${p.unpriced_count} without a price` : ''}</span>
        <small><span class="pill ${p.published ? 'good' : 'wait'}">${p.published ? 'In the store' : 'Not published'}</span></small></div></a>`).join('')}</div>`;
  }

  // ---------- quotes ----------
  const staffTabs = [
    ['answer', 'To answer', (q) => ['new', 'reviewing'].includes(q.status)], ['sent', 'Waiting for buyer', (q) => q.status === 'quoted'],
    ['won', 'Accepted', (q) => q.status === 'won'], ['closed', 'Closed', (q) => ['lost', 'cancelled'].includes(q.status)], ['all', 'All', () => true],
  ];
  const statusOf = (q) => (q.expired ? ['Expired', 'quiet'] : [(ctx.isStaff() ? STAFF_LABEL : BUYER_LABEL)[q.status], !ctx.isStaff() && q.status === 'new' ? 'wait' : !ctx.isStaff() && q.status === 'quoted' ? 'hot' : TONE[q.status]]);
  const pill = (q) => { const [t, c] = statusOf(q); return `<span class="pill ${c}">${t}</span>`; };

  async function quotes(id) {
    if (id) return quoteDetail(id);
    const el = $('quotesView');
    if (!el.querySelector('.quote-list')) el.innerHTML = '<div class="empty">Loading…</div>';
    let rows;
    try { rows = await data.quotes(); } catch (e) { return toast(errMsg(e), true); }
    ctx.refreshToAnswer(rows);
    const staff = ctx.isStaff();
    if (!rows.length) {
      el.innerHTML = `<div class="empty-page"><h1>${staff ? 'No requests yet' : 'No quotes yet'}</h1><p>${staff ? 'When a buyer asks for prices, the request appears here. You can also make a quote for a client from the store.' : 'Pick the parts you need in the store and ask for a quote. The answer comes back here.'}</p><a class="btn btn-primary btn-lg" href="#/store">Open the store</a></div>`;
      return;
    }
    if (staff && !ui.filter) ui.filter = rows.some(staffTabs[0][2]) ? 'answer' : 'all';
    const show = staff ? rows.filter(staffTabs.find((t) => t[0] === ui.filter)[2]) : rows;
    const total = (q) => (q.unpriced && !q.subtotal ? '<span class="ask">No prices yet</span>' : `${amount(q.total, q.currency)}${q.unpriced ? '<small> + on request</small>' : ''}`);
    el.innerHTML = `<div class="page-head"><h1>${staff ? 'Quotes' : 'My quotes'}</h1></div>
      ${staff ? `<div class="chips tabs-row">${staffTabs.map(([k, t, f]) => `<button class="chip${ui.filter === k ? ' on' : ''}" data-f="${k}">${t} <small>${rows.filter(f).length}</small></button>`).join('')}</div>` : ''}
      <div class="quote-list">${show.map((q) => `<a class="quote-row" href="#/quotes/${q.id}">
        <span class="qr-who"><b>${esc(staff ? q.company : `${q.line_count} ${q.line_count === 1 ? 'part' : 'different parts'}`)}</b><small>${staff ? `${esc(q.contact_name)}, ${q.line_count} ${q.line_count === 1 ? 'part' : 'different parts'}, ${esc(q.number)}` : esc(q.number)}</small></span>
        <span class="qr-date">${day(q.created_at)}</span><span class="qr-total">${total(q)}</span>${pill(q)}</a>`).join('') || '<div class="empty">Nothing here. Good.</div>'}</div>`;
    for (const b of el.querySelectorAll('[data-f]')) b.onclick = () => { ui.filter = b.dataset.f; quotes(); };
  }

  async function quoteDetail(id) {
    const el = $('quotesView');
    let q;
    try { q = await data.quote(id); } catch (e) { toast(errMsg(e), true); return go('#/quotes', true); }
    renderQuote(q);
    ctx.refreshToAnswer();
    el.scrollTop = 0;
  }

  /** `edit`: the store is changing an answer that was already sent. */
  function renderQuote(q, edit = false) {
    const el = $('quotesView');
    const staff = ctx.isStaff();
    const answering = staff && (['new', 'reviewing'].includes(q.status) || edit);
    const sym = (CURRENCIES[q.currency] || CURRENCIES.USD).symbol;
    const money = (v) => amount(v, q.currency);
    const status = {
      buyer: {
        new: 'The store has your request. You will see the answer here.', reviewing: 'The store is working on your request.',
        quoted: q.expired ? `This quote could be accepted until ${fullDay(q.valid_until)}. Ask again for a new one.` : `Here are the store's prices.${q.valid_until ? ` You can accept until ${fullDay(q.valid_until)}.` : ''}`,
        won: 'You accepted this quote. The store takes it from here.', lost: 'You declined this quote.', cancelled: 'You cancelled this request.',
      },
      staff: {
        new: 'Check the prices, add delivery, and send your answer.', reviewing: 'Saved, but not sent. The buyer sees nothing new yet.',
        quoted: q.expired ? `The last day to accept was ${fullDay(q.valid_until)}.` : `Sent ${day(q.answered_at || q.created_at)}. The buyer can accept or decline it.`,
        won: 'The buyer accepted. Send the parts and lower the stock by hand.', lost: 'The buyer declined.', cancelled: 'The buyer cancelled this request.',
      },
    }[staff ? 'staff' : 'buyer'][q.status];
    let machine = '';
    const lines = q.lines.map((ln) => {
      const head = ln.product_name !== machine ? `<div class="ql-machine">${esc(machine = ln.product_name)}</div>` : '';
      return `${head}<div class="ql" data-line="${ln.id}">
        <span class="ql-name"><b>${esc(ln.name)}</b><small>${esc(ln.part_no)}${ln.material ? `, ${esc(ln.material)}` : ''}</small></span>
        ${answering ? `<label class="ql-cell"><span>Quantity</span><input name="qty-${ln.id}" inputmode="numeric" value="${ln.qty}" /></label>
          <label class="ql-cell"><span>Price each</span><span class="money${ln.unit_price == null ? ' missing' : ''}"><i>${sym}</i><input name="price-${ln.id}" inputmode="decimal" value="${ln.unit_price == null ? '' : ln.unit_price.toFixed(2)}" /></span></label>`
    : `<span class="ql-cell"><span>Quantity</span>${ln.qty.toLocaleString('en-US')}</span><span class="ql-cell"><span>Price each</span>${ln.unit_price == null ? 'On request' : money(ln.unit_price)}</span>`}
        <b class="ql-total" data-total="${ln.id}">${ln.line_total == null ? '' : money(ln.line_total)}</b></div>`;
    }).join('');
    const showDelivery = q.answered || (staff && q.delivery_cost);
    const sums = answering
      ? `<div class="sum"><span>Parts</span><b id="sumParts"></b></div>
         <label class="sum"><span>Delivery</span><span class="money"><i>${sym}</i><input name="delivery" inputmode="decimal" value="${q.delivery_cost ? q.delivery_cost.toFixed(2) : ''}" placeholder="0.00" /></span></label>
         <div class="sum big"><span>Total<small>before tax</small></span><b id="sumTotal"></b></div>`
      : `${showDelivery ? `<div class="sum"><span>Parts</span><b>${money(q.subtotal)}</b></div><div class="sum"><span>Delivery</span><b>${money(q.delivery_cost)}</b></div>` : ''}
         <div class="sum big"><span>Total<small>${showDelivery ? 'before tax' : 'before tax and delivery'}</small></span><b>${money(q.total)}</b></div>
         ${q.unpriced ? `<p class="note">${q.unpriced} ${q.unpriced === 1 ? 'part has' : 'parts have'} no price yet.</p>` : ''}`;
    const open = q.status === 'quoted' && !q.expired;
    const side = answering ? `
        <label class="field"><span>Ships by</span><input type="date" name="ship_by" value="${q.ship_by || ''}" min="${inDays(0)}" /></label>
        <label class="field"><span>Can be accepted until</span><input type="date" name="valid_until" value="${q.expired ? inDays(30) : q.valid_until || inDays(30)}" min="${inDays(0)}" /></label>
        <label class="field"><span>Message to the buyer</span><textarea name="owner_note" maxlength="4000">${esc(q.owner_note || '')}</textarea></label>
        <button class="btn btn-primary btn-lg btn-block" type="submit">Send the quote</button>
        ${edit ? '<button class="btn btn-block" type="button" data-a="stopedit">Keep the old answer</button>' : '<button class="btn btn-block" type="button" data-a="save">Save, send later</button><button class="linkish" type="button" data-a="lost">Turn this request down</button>'}`
      : `${q.ship_by ? `<div class="fact"><span>Ships by</span><b>${fullDay(q.ship_by)}</b></div>` : ''}
        ${q.owner_note ? `<div class="fact"><span>${staff ? 'Your message' : `From ${esc(state.pub.store_name)}`}</span><p>${esc(q.owner_note)}</p></div>` : ''}
        ${!staff && open ? '<button class="btn btn-primary btn-lg btn-block" type="button" data-a="won">Accept the quote</button><button class="btn btn-block" type="button" data-a="lost">Decline</button>' : ''}
        ${staff && q.status === 'quoted' ? `<button class="btn btn-block" type="button" data-a="edit">Change and send again</button><button class="btn btn-block" type="button" data-a="won">${q.buyer_id ? 'Accepted by phone or email' : 'The client accepted'}</button><button class="linkish" type="button" data-a="lost">The buyer declined</button>` : ''}
        <button class="btn btn-block" type="button" data-a="pdf">Download as PDF</button>
        ${!staff ? `<button class="btn btn-block" type="button" data-a="again">Order the same again</button>${q.status === 'new' ? '<button class="linkish" type="button" data-a="cancelled">Cancel this request</button>' : ''}` : ''}`;
    el.innerHTML = `<a class="back" href="#/quotes">‹ ${staff ? 'All quotes' : 'My quotes'}</a>
      <div class="page-head"><div><h1>${staff ? esc(q.company) : `Quote ${esc(q.number)}`} ${pill(q)}</h1><p>${status}</p></div></div>
      <form class="quote-page" id="quotePage">
        <div class="card">${staff && q.notes ? `<div class="buyer-says"><span>${esc(q.contact_name)} wrote</span><p>${esc(q.notes)}</p></div>` : ''}<div class="ql-list${answering ? ' edit' : ''}">${lines}</div><div class="sums">${sums}</div></div>
        <div class="quote-side">
          <div class="card pad">${side}</div>
          <div class="card pad"><div class="fact"><span>${staff ? 'Asked by' : 'Sent as'}</span><b>${esc(q.contact_name)}</b>
            <a href="mailto:${esc(q.email)}">${esc(q.email)}</a>${q.phone ? `<a href="tel:${esc(q.phone.replace(/[^+\d]/g, ''))}">${esc(q.phone)}</a>` : ''}<small>${esc(q.number)}, ${fullDay(q.created_at)}</small></div>
            ${q.notes && !staff ? `<div class="fact"><span>Your message</span><p>${esc(q.notes)}</p></div>` : ''}</div>
        </div></form>`;

    const form = $('quotePage');
    const num = (name) => { const t = form.elements.namedItem(name).value.replace(/[,\s$₱]/g, ''); return t === '' ? null : Number(t); };
    function sum() {
      let parts = 0;
      for (const ln of q.lines) {
        const p = num(`price-${ln.id}`), n = num(`qty-${ln.id}`);
        const t = p == null || !Number.isFinite(p * n) ? null : p * (n || 0);
        parts += t || 0;
        form.querySelector(`[data-total="${ln.id}"]`).textContent = t == null ? '' : money(t);
      }
      $('sumParts').textContent = money(parts);
      $('sumTotal').textContent = money(parts + (num('delivery') || 0));
    }
    const answer = (statusTo) => {
      const body = { status: statusTo, lines: [], delivery_cost: num('delivery') ?? 0, ship_by: form.elements.namedItem('ship_by').value, valid_until: form.elements.namedItem('valid_until').value, owner_note: form.elements.namedItem('owner_note').value };
      for (const ln of q.lines) {
        const price = num(`price-${ln.id}`), qty = num(`qty-${ln.id}`);
        if (Number.isNaN(price) || !Number.isInteger(qty) || qty < 1) throw new Error(`Please check the numbers for ${ln.name}.`);
        if (price == null && statusTo === 'quoted') { form.elements.namedItem(`price-${ln.id}`).focus(); throw new Error(`${ln.name} still needs a price.`); }
        body.lines.push({ id: ln.id, price, qty });
      }
      if (Number.isNaN(body.delivery_cost)) throw new Error('Please check the delivery cost.');
      return body;
    };
    const update = (btn, make, done) => act(btn, async () => { const r = await data.updateQuote(q.id, make()); renderQuote(r); ctx.refreshToAnswer(); if (done) toast(done); });
    if (answering) { sum(); form.oninput = sum; }
    form.onsubmit = (e) => {
      e.preventDefault();
      if (answering) update(form.querySelector('[type=submit]'), () => answer('quoted'), state.pub.email_on ? `Sent. ${q.email} gets an email.` : q.buyer_id ? 'Sent. The buyer sees it under My quotes.' : 'Marked as sent. Download the PDF and send it to the client.');
    };
    form.onclick = (e) => {
      const b = e.target.closest('[data-a]'), a = b?.dataset.a;
      if (a === 'save') update(b, () => answer('reviewing'), 'Saved. The buyer sees nothing yet.');
      if (a === 'edit') renderQuote(q, true);
      if (a === 'stopedit') renderQuote(q);
      if (a === 'won') { if (staff || window.confirm(`Accept this quote for ${money(q.total)} before tax?`)) update(b, () => ({ status: 'won' }), 'Accepted.'); }
      if (a === 'lost' && window.confirm(staff ? 'Close this quote as declined?' : 'Decline this quote?')) update(b, () => ({ status: 'lost' }));
      if (a === 'cancelled' && window.confirm('Cancel this request?')) update(b, () => ({ status: 'cancelled' }));
      if (a === 'pdf') ctx.download(quotePDF(q, state.pub, { label: statusOf(q)[0], day: fullDay, amount: (v, code, pdf) => (pdf ? CURRENCIES[code].pdf : CURRENCIES[code].symbol) + Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }).output('blob'), `${q.number}.pdf`);
      if (a === 'again') act(b, async () => {
        const n = await ctx.store.again(q.lines);
        if (!n) return toast('These parts are no longer sold.', true);
        await ctx.store.openQuote();
      });
    };
  }

  // ---------- settings (owner) ----------
  const SETTINGS = [['store', 'Store'], ['people', 'People'], ['email', 'Email']];
  async function settings(tab = 'store') {
    if (!SETTINGS.some((t) => t[0] === tab)) tab = 'store';
    const el = $('settingsView');
    el.innerHTML = `<div class="page-head"><h1>Settings</h1></div><div class="chips tabs-row">${SETTINGS.map(([k, t]) => `<a class="chip${k === tab ? ' on' : ''}" href="#/settings/${k}">${t}</a>`).join('')}</div><div id="settingsBody" class="narrow"><div class="empty">Loading…</div></div>`;
    try { await ({ store: storeSettings, people, email: emailSettings })[tab]($('settingsBody')); } catch (e) { toast(errMsg(e), true); }
  }
  async function saveSettings(btn, body) {
    return act(btn, async () => {
      const s = await data.updateSettings(body);
      state.pub = { ...state.pub, ...s };
      ctx.applyMoney();
      ctx.renderBrand();
      toast('Saved.');
    });
  }
  const check = (name, on, title, note) => `<label class="check"><input type="checkbox" name="${name}" ${on ? 'checked' : ''} /><span><b>${title}</b><small>${note}</small></span></label>`;

  async function storeSettings(box) {
    const s = await data.settings();
    let logo = s.logo, logoChanged = false;
    box.innerHTML = `<form id="storeForm">
      <section class="card pad"><h2>Your store</h2>
        <label class="field"><span>Name</span><input name="store_name" value="${esc(s.store_name)}" required maxlength="160" /></label>
        <label class="field"><span>One line under the name</span><input name="tagline" value="${esc(s.tagline)}" maxlength="240" /></label>
        <label class="field"><span>How to reach you</span><input name="contact" value="${esc(s.contact)}" maxlength="240" placeholder="parts@yourcompany.com · (555) 010-0100" /></label>
        <div class="form-grid"><div class="field"><span>Logo</span><div class="logo-row"><div class="logo-box" id="logoBox"></div><label class="btn btn-small">Choose<input type="file" accept="image/*" id="logoFile" hidden /></label><button class="linkish" type="button" id="logoNone">Remove</button></div></div>
        <label class="field"><span>Colour</span><input type="color" name="accent" value="${esc(s.accent)}" /></label></div></section>
      <section class="card pad"><h2>Who can come in</h2>
        ${check('open_catalogue', s.open_catalogue, 'Anyone can look at the store', 'Without an account they see published machines, parts and prices. They sign in to ask for a quote.')}
        ${check('allow_signup', s.allow_signup, 'New buyers can make their own account', 'Turn this off to let people in by invitation only.')}</section>
      <section class="card pad"><h2>Prices</h2>
        <div class="form-grid"><label class="field"><span>Currency</span><select name="currency"><option value="USD" ${s.currency === 'USD' ? 'selected' : ''}>US dollars</option><option value="PHP" ${s.currency === 'PHP' ? 'selected' : ''}>Philippine pesos</option></select></label>
        <label class="field" id="rateField"><span>Pesos for one dollar</span><input name="php_rate" inputmode="decimal" value="${s.php_rate}" /></label></div>
        <p class="field-title">Cheaper when they buy more</p>
        ${[1, 2].map((i) => `<div class="break-row">From <input name="break${i}_qty" inputmode="numeric" value="${s[`break${i}_qty`]}" aria-label="From how many pieces" /> pieces, <input name="break${i}_off" inputmode="decimal" value="${s[`break${i}_off`]}" aria-label="Percent off" /> % off</div>`).join('')}
        <p class="note">Leave it at 0 % for no discount. Quotes that were already asked for keep their prices.</p></section>
      <button class="btn btn-primary btn-lg" type="submit">Save</button></form>`;
    const form = $('storeForm');
    const showLogo = () => { $('logoBox').innerHTML = logo ? `<img src="${esc(logo)}" alt="Your logo" />` : 'None'; $('logoNone').hidden = !logo; };
    const showRate = () => { $('rateField').hidden = form.elements.namedItem('currency').value !== 'PHP'; };
    showLogo(); showRate();
    form.elements.namedItem('currency').onchange = showRate;
    $('logoFile').onchange = async (e) => { try { logo = (await readLogo(e.target.files[0])).url; logoChanged = true; showLogo(); } catch (x) { toast(errMsg(x), true); } };
    $('logoNone').onclick = () => { logo = null; logoChanged = true; showLogo(); };
    form.onsubmit = (e) => {
      e.preventDefault();
      const f = formData(form);
      const n = (k) => { const v = Number(f[k]); if (!Number.isFinite(v)) throw new Error('Please check the numbers.'); return v; };
      let body;
      try {
        body = { store_name: f.store_name, tagline: f.tagline, contact: f.contact, accent: f.accent, currency: f.currency, open_catalogue: !!f.open_catalogue, allow_signup: !!f.allow_signup,
          break1_qty: Math.round(n('break1_qty')), break1_off: n('break1_off'), break2_qty: Math.round(n('break2_qty')), break2_off: n('break2_off') };
        if (f.currency === 'PHP') body.php_rate = n('php_rate');
      } catch (x) { return toast(errMsg(x), true); }
      if (logoChanged) Object.assign(body, logo ? { logo } : { remove_logo: true });
      saveSettings(form.querySelector('[type=submit]'), body);
    };
  }

  async function emailSettings(box) {
    const s = await data.settings();
    box.innerHTML = `<form id="mailForm"><section class="card pad"><h2>Email</h2>
        ${check('smtp_enabled', s.smtp_enabled, 'Send email', 'Buyers hear when you answer. You hear about new requests. People can reset their own password.')}
        <label class="field"><span>Tell me about new requests at</span><input name="notify_email" type="email" value="${esc(s.notify_email)}" /></label></section>
      <section class="card pad"><h2>Your mail server</h2><p class="note">Your email provider lists these under SMTP settings.</p>
        <div class="form-grid"><label class="field"><span>Server</span><input name="smtp_host" value="${esc(s.smtp_host)}" placeholder="smtp.yourcompany.com" /></label>
        <label class="field"><span>Port</span><input name="smtp_port" inputmode="numeric" value="${s.smtp_port}" /></label>
        <label class="field"><span>User name</span><input name="smtp_user" value="${esc(s.smtp_user)}" autocomplete="off" /></label>
        <label class="field"><span>Password</span><input name="smtp_password" type="password" autocomplete="new-password" placeholder="${s.smtp_has_password ? 'Saved. Type to change it' : ''}" /></label>
        <label class="field"><span>Send from</span><input name="smtp_from" type="email" value="${esc(s.smtp_from)}" placeholder="parts@yourcompany.com" /></label></div></section>
      <button class="btn btn-primary btn-lg" type="submit">Save</button></form>`;
    $('mailForm').onsubmit = (e) => {
      e.preventDefault();
      const f = formData(e.target);
      saveSettings(e.target.querySelector('[type=submit]'), { ...f, smtp_enabled: !!f.smtp_enabled, smtp_port: Number(f.smtp_port) || 587 }).then((ok) => ok && emailSettings(box));
    };
  }

  function showLink(box, text, path) {
    const link = location.origin + location.pathname + path.replace(/^\//, '');
    box.innerHTML = `<div class="hint"><p>${esc(text)}</p><div class="link-box"><input readonly value="${esc(link)}" aria-label="Link" /><button class="btn" type="button">Copy</button></div></div>`;
    box.querySelector('button').onclick = async () => {
      try { await navigator.clipboard.writeText(link); toast('Copied.'); } catch { box.querySelector('input').select(); toast('Press Ctrl and C to copy it.'); }
    };
    box.scrollIntoView({ block: 'nearest' });
  }
  async function people(box) {
    const [users, invites] = await Promise.all([data.users(), data.invites()]);
    box.innerHTML = `<div id="linkBox"></div>
      <section class="card"><div class="card-head"><h2>People</h2></div>${users.map((u) => `<div class="person${u.is_active ? '' : ' off'}" data-user="${u.id}">
        <span class="avatar">${esc(u.name.slice(0, 1).toUpperCase())}</span>
        <span class="person-text"><b>${esc(u.name)}${u.id === state.user.id ? ' (you)' : ''}</b><small>${esc([u.email, u.company].filter(Boolean).join(', '))}</small></span>
        ${u.id === state.user.id ? `<span class="pill">${ROLE_LABEL[u.role]}</span>` : `<select data-p="role" aria-label="Role of ${esc(u.name)}">${Object.entries(ROLE_LABEL).map(([k, t]) => `<option value="${k}" ${u.role === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
          <span class="person-act">${u.is_active ? '<button class="linkish" data-p="reset">New password link</button><button class="linkish" data-p="off">Block</button>' : '<button class="linkish" data-p="on">Let back in</button>'}</span>`}</div>`).join('')}</section>
      ${invites.length ? `<section class="card"><div class="card-head"><h2>Invited, not joined yet</h2></div>${invites.map((i) => `<div class="person" data-invite="${i.id}"><span class="person-text"><b>${esc(i.email)}</b><small>${ROLE_LABEL[i.role]}, until ${day(i.expires_at)}</small></span><button class="linkish" data-p="uninvite">Take back</button></div>`).join('')}</section>` : ''}
      <section class="card pad"><h2>Invite someone</h2><form id="inviteForm">
        <div class="form-grid"><label class="field"><span>Email</span><input name="email" type="email" required /></label><label class="field"><span>Name</span><input name="name" /></label>
        <label class="field"><span>Company</span><input name="company" /></label>
        <label class="field"><span>They are</span><select name="role"><option value="buyer">Buyer: asks for quotes</option><option value="sales">Sales: answers quotes</option><option value="owner">Owner: can do everything</option></select></label></div>
        <button class="btn btn-primary" type="submit">Make an invitation link</button></form></section>`;
    $('inviteForm').onsubmit = (e) => {
      e.preventDefault();
      act(e.target.querySelector('[type=submit]'), async () => {
        const r = await data.invite(formData(e.target));
        await people(box);
        showLink($('linkBox'), r.emailed ? `Emailed to ${r.email}. The same link, if you want to send it yourself:` : `Send this link to ${r.email}. It works once, for 14 days.`, r.path);
      });
    };
    box.onclick = (e) => {
      const b = e.target.closest('button[data-p]');
      if (!b) return;
      const p = b.dataset.p;
      if (p === 'uninvite') return act(b, async () => { await data.deleteInvite(b.closest('[data-invite]').dataset.invite); await people(box); });
      const u = users.find((x) => x.id === Number(b.closest('[data-user]').dataset.user));
      if (p === 'reset') return act(b, async () => {
        const r = await data.resetLink(u.id);
        showLink($('linkBox'), r.emailed ? `Emailed to ${r.email}. The same link, if you want to send it yourself:` : `Send this link to ${u.name}. It works once, for ${r.hours} hours. Anyone with it can sign in as them.`, r.path);
      });
      if (p === 'off' && !window.confirm(`Block ${u.name}? They are signed out and can't come back in until you allow it.`)) return;
      act(b, async () => { await data.updateUser(u.id, { is_active: p === 'on' }); await people(box); });
    };
    box.onchange = (e) => {
      if (e.target.dataset.p !== 'role') return;
      const u = users.find((x) => x.id === Number(e.target.closest('[data-user]').dataset.user));
      if (!window.confirm(`Make ${u.name} ${{ owner: 'an owner? They can change and delete everything.', sales: 'a salesperson? They see every quote.', buyer: 'a buyer? They only see the store and their own quotes.' }[e.target.value]}`)) { e.target.value = u.role; return; }
      act(e.target, async () => { try { await data.updateUser(u.id, { role: e.target.value }); toast('Saved.'); } finally { await people(box); } });
    };
  }

  // ---------- your own account ----------
  function account() {
    const u = state.user;
    $('accountView').innerHTML = `<div class="page-head"><h1>Your account</h1></div><div class="narrow">
      <form class="card pad" id="meForm"><h2>Details</h2><p class="note">Used on the quotes you ask for.</p>
        <label class="field"><span>Name</span><input name="name" value="${esc(u.name)}" required /></label>
        <label class="field"><span>Company</span><input name="company" value="${esc(u.company)}" /></label>
        <label class="field"><span>Phone</span><input name="phone" type="tel" value="${esc(u.phone)}" /></label>
        <button class="btn btn-primary" type="submit">Save</button></form>
      <form class="card pad" id="passForm"><h2>Password</h2>
        <input type="email" autocomplete="username" value="${esc(u.email)}" hidden />
        <label class="field"><span>Password now</span><input name="current" type="password" autocomplete="current-password" required /></label>
        <label class="field"><span>New password, 10 characters or more</span><input name="new" type="password" autocomplete="new-password" minlength="10" required /></label>
        <button class="btn btn-primary" type="submit">Change password</button></form></div>`;
    $('meForm').onsubmit = (e) => { e.preventDefault(); act(e.target.querySelector('button'), async () => { state.user = { ...state.user, ...(await data.updateMe(formData(e.target))) }; $('userPopName').textContent = state.user.name; toast('Saved.'); }); };
    $('passForm').onsubmit = (e) => { e.preventDefault(); const f = formData(e.target); act(e.target.querySelector('button'), async () => { await data.changePassword(f.current, f.new); e.target.reset(); toast('Password changed. Other devices are signed out.'); }); };
  }

  return { login, signup, forgot, reset, setup, invite, products, quotes, settings, account };
}
