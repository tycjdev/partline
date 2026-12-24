import '@fontsource/poppins/latin-400.css';
import '@fontsource/poppins/latin-500.css';
import '@fontsource/poppins/latin-600.css';
import '@fontsource/poppins/latin-700.css';
import './styles.css';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Viewer } from './viewer.js';
import { flattenInto } from './loaders.js';
import { groupParts } from './parts.js';
import { partThumbnail, setCurrency, setBreaks, CURRENCIES } from './catalog.js';
import { createStore } from './store.js';
import { createEditor } from './editor.js';
import { createPresent } from './present.js';
import { createBrochure } from './brochure.js';
import { createPages } from './pages.js';
import { createDrawings } from './drawings.js';
import { data } from './data.js';
import { api, setCsrf } from './api.js';

const $ = (id) => document.getElementById(id);
const viewer = new Viewer($('storeViewport'));

const state = {
  user: null,
  pub: { store_name: 'Partline', currency: 'USD', php_rate: 58, allow_signup: true, tagline: '', contact: '', accent: '#c2410c', logo: null, breaks: [] },
  products: [],
  product: null, // the saved machine on screen, or null for a model that isn't saved yet
  dirty: false, // a model is open that has not been saved
  meshes: [],
  groups: [],
  listings: [],
  selected: null,
  unitMM: 1000,
  mode: 'auth',
  productName: '',
  thumbs: new Map(),
  basket: new Map(),
  toAnswer: 0,
};

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const role = () => state.user?.role;
const isOwner = () => role() === 'owner';
const isStaff = () => role() === 'owner' || role() === 'sales';
const errMsg = (e) => e?.message || String(e);
const nextFrame = () => new Promise((r) => setTimeout(r, 0));

let toastTimer;
function toast(msg, error = false, ms = 3800) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast' + (error ? ' error' : '');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}
function busy(on, text = 'Loading…') {
  $('loading').hidden = !on;
  $('loadingText').textContent = text;
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function baseMatrix(m) {
  const mat = new THREE.Matrix4().compose(m.userData.basePos || m.position, m.quaternion, m.scale);
  m.parent.updateMatrixWorld(true);
  return mat.premultiply(m.parent.matrixWorld);
}
/** Runs a form or button action: blocks double clicks and shows what went wrong. */
async function act(button, fn) {
  if (button?.disabled) return false;
  if (button) button.disabled = true;
  try {
    await fn();
    return true;
  } catch (e) {
    if (!(e?.status >= 400)) console.error(e);
    toast(errMsg(e), true, 6000);
    return false;
  } finally {
    if (button) button.disabled = false;
  }
}

// ---------- the model on screen ----------
function clearModel() {
  viewer.clear();
  Object.assign(state, { product: null, meshes: [], groups: [], listings: [], selected: null, dirty: false, productName: '' });
}

/** Show a 3D object. `product` is the saved machine it belongs to, or null for a new model. */
function useObject(object, product, { name = '', unitMM = 1000 } = {}) {
  viewer.clear();
  const meshes = flattenInto(object, viewer.root);
  if (!meshes.length) throw new Error('There is nothing to show in that file.');
  state.product = product;
  state.dirty = !product;
  state.productName = product ? product.name : name;
  state.unitMM = product ? product.unit_mm : unitMM;
  setMeshes(meshes);
}
function setMeshes(meshes) {
  state.meshes = meshes;
  state.groups = groupParts(meshes);
  state.selected = null;
  viewer.setModel(meshes, state.groups);
  state.thumbs = new Map();
  rebuildListings();
}

/** Join the 3D parts with what the server knows about them. */
function rebuildListings() {
  if (!state.product) { state.listings = []; return; }
  const byKey = new Map(state.product.parts.map((p) => [p.model_key, p]));
  state.listings = [];
  for (const g of state.groups) {
    const p = byKey.get(g.key);
    if (!p) continue; // on the machine, but not something this person can order
    g.partNo = p.part_no;
    g.name = p.name;
    if (p.thumb_svg) state.thumbs.set(g.id, p.thumb_svg);
    state.listings.push({
      id: g.id, partId: p.id, partNo: p.part_no, name: p.name, material: p.material, category: p.category,
      qtyPerUnit: p.qty_per_unit, massKg: p.mass_kg, massKnown: p.mass_known, dims: p.dims_mm,
      estimate: p.estimate_usd ?? null, price: p.price_usd, stockQty: p.stock_qty, leadDays: p.lead_days,
      listed: p.listed, hidden: !!p.hidden,
    });
  }
  for (const l of state.listings) {
    if (state.thumbs.has(l.id)) continue;
    const m = state.groups.find((g) => g.id === l.id).members[0];
    try { state.thumbs.set(l.id, partThumbnail(m, baseMatrix(m), 420)); } catch { /* no picture */ }
  }
  conceal();
}

/** What buyers may not see stays out of the store, out of presentations and out of brochures. */
function conceal(on = state.mode !== 'editor') {
  viewer.setConcealed(on ? state.listings.filter((l) => l.hidden).map((l) => l.id) : []);
}

/** Load a saved machine, unless exactly this version is already on screen. */
async function ensureProduct(id) {
  busy(true, 'Loading the machine…');
  try {
    const product = await data.product(id);
    if (state.product?.id === product.id && state.product.model_version === product.model_version && state.meshes.length) {
      state.product = product;
      state.productName = product.name;
      rebuildListings();
      return true;
    }
    const blob = await data.modelBlob(product);
    const object = (await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')).scene;
    useObject(object, product);
    return true;
  } catch (e) {
    if (!(e?.status >= 400)) console.error(e);
    clearModel();
    toast(errMsg(e), true, 7000);
    return false;
  } finally {
    busy(false);
  }
}
async function refreshProducts() {
  state.products = await data.products();
  return state.products;
}

function select(id, from = '') {
  state.selected = id;
  viewer.select(id);
  if (state.mode === 'store') store.onSelect(id, from);
  if (state.mode === 'editor') editor.onSelect(id, from);
}

// ---------- screens and navigation ----------
const HOSTS = { editor: 'editorViewport', store: 'storeViewport', present: 'presentViewport' };
const VIEWS = ['auth', 'home', 'products', 'quotes', 'settings', 'account', 'store', 'editor', 'present'];
const ICON = {
  quotes: '<path d="M9 3h6l1 3h4v15H4V6h4l1-3Z"/><path d="M8 11h8M8 15h5"/>',
  products: '<path d="M12 3 3 7.5v9L12 21l9-4.5v-9L12 3Z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>',
  store: '<path d="M4 10v10h16V10M3 10l2-6h14l2 6a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0Z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>',
};
const TABS = {
  owner: [['quotes', 'Quotes'], ['products', 'Machines'], ['store', 'Store'], ['settings', 'Settings']],
  sales: [['quotes', 'Quotes'], ['store', 'Store']],
  buyer: [['store', 'Store'], ['quotes', 'My quotes']],
};
const tabOf = (mode) => ({ home: 'store', editor: 'products', present: 'store' })[mode] || mode;

function showView(mode) {
  if (state.mode === 'present' && mode !== 'present') present.leave();
  const changed = state.mode !== mode;
  state.mode = mode;
  document.body.dataset.mode = mode;
  for (const v of VIEWS) $(`${v}View`).hidden = v !== mode;
  $('topbar').hidden = mode === 'present' || (mode === 'auth' && !state.pub.open_catalogue);
  $('btnQuote').hidden = !['store', 'home'].includes(mode);
  $('btnSignIn').hidden = !!state.user || mode === 'auth';
  $('userMenu').hidden = !state.user;
  $('userPop').hidden = true;
  renderTabs();
  if (HOSTS[mode]) {
    viewer.mount($(HOSTS[mode]));
    viewer.ghost = mode !== 'editor';
    viewer.setHidden([]);
    conceal();
    viewer.refreshMaterials();
  }
  if (changed) { store.closeQuote(); $(`${mode}View`).scrollTop = 0; window.scrollTo(0, 0); }
}

function renderTabs() {
  const items = TABS[role()] || [];
  document.body.classList.toggle('has-tabs', items.length > 0 && !['present'].includes(state.mode));
  $('tabs').innerHTML = items.map(([k, label]) => {
    const n = k === 'quotes' ? state.toAnswer : 0;
    return `<a class="tab${tabOf(state.mode) === k ? ' on' : ''}" href="#/${k}"${tabOf(state.mode) === k ? ' aria-current="page"' : ''}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${ICON[k]}</svg>
      <span>${label}</span>${n ? `<b class="badge">${n}</b>` : ''}</a>`;
  }).join('');
}

/** How many quotes wait for this person: requests to answer (store) or answers to read (buyer). */
async function refreshToAnswer(rows) {
  if (!state.user) return;
  try {
    const list = rows || await data.quotes();
    state.toAnswer = list.filter((q) => (isStaff() ? ['new', 'reviewing'].includes(q.status) : q.status === 'quoted' && !q.expired)).length;
    renderTabs();
  } catch { /* the badge is a convenience */ }
}

const MARK = `<svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#1b2430"/><path d="M16 4.5v23" stroke="#fff" stroke-opacity=".55" stroke-width="1.5" stroke-dasharray="2 2.2"/><ellipse cx="16" cy="9" rx="7" ry="2.7" fill="#fff"/><ellipse cx="16" cy="16" rx="9" ry="3.4" style="fill:var(--accent-bright)"/><ellipse cx="16" cy="23.4" rx="7" ry="2.7" fill="#fff"/></svg>`;
const brandMark = () => (state.pub.logo ? `<img src="${esc(state.pub.logo)}" alt="" />` : MARK);

function renderBrand() {
  const p = state.pub;
  const accent = /^#[0-9a-f]{6}$/i.test(p.accent || '') ? p.accent : '#c2410c';
  $('brandName').textContent = p.store_name;
  document.title = p.store_name;
  const root = document.documentElement.style;
  root.setProperty('--accent', accent);
  // Light brand colours need dark text on top of them, and a darker shade for links.
  const c = [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const light = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  root.setProperty('--on-accent', light > 0.24 ? '#1b2430' : '#ffffff');
  root.setProperty('--accent-ink', light > 0.17 ? `color-mix(in srgb, ${accent} 55%, #1b2430)` : accent);
  viewer.setAccent(accent);
  $('brandLogo').innerHTML = brandMark();
}
function applyMoney() {
  setCurrency(state.pub.currency, state.pub.php_rate);
  setBreaks(state.pub.breaks);
}

function defaultRoute() {
  if (role() === 'owner') return state.toAnswer || state.products.length ? (state.toAnswer ? '#/quotes' : '#/products') : '#/editor';
  if (role() === 'sales') return state.toAnswer ? '#/quotes' : '#/store';
  return '#/store';
}
const go = (hash, replace = false) => {
  if (location.hash === hash) return route();
  if (replace) location.replace(hash); else location.hash = hash;
};
function confirmLeave() {
  return !state.dirty || window.confirm('The model on screen has not been saved. Leave it?');
}

let current = '';
let routing = 0;
async function route() {
  const hash = location.hash;
  if (state.dirty && current.startsWith('#/editor') && !hash.startsWith('#/editor')) {
    if (!confirmLeave()) { history.replaceState(null, '', current); return; }
    clearModel();
  }
  const mine = ++routing;
  current = hash;
  const [page, arg, arg2] = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (page === 'invite' && arg) { showView('auth'); return pages.invite(arg); }
  if (page === 'reset' && arg) { showView('auth'); return pages.reset(arg); }
  if (!state.user) {
    if (page === 'signup') { showView('auth'); return pages.signup(); }
    if (page === 'forgot') { showView('auth'); return pages.forgot(); }
    if (!state.pub.open_catalogue || (page && page !== 'store')) { showView('auth'); return pages.login(); }
  }
  if (!page || ['login', 'signup', 'forgot'].includes(page)) return go(defaultRoute(), true);
  const allowed = { store: true, quotes: !!state.user, account: !!state.user, present: isStaff(), products: isOwner(), editor: isOwner(), settings: isOwner() };
  if (!allowed[page]) return go(defaultRoute(), true);

  if (page === 'products') { showView('products'); return pages.products(); }
  if (page === 'quotes') { showView('quotes'); return pages.quotes(arg ? Number(arg) : null); }
  if (page === 'settings') { showView('settings'); return pages.settings(arg); }
  if (page === 'account') { showView('account'); return pages.account(); }
  if (page === 'editor') {
    showView('editor');
    if (!arg) return editor.openNew();
    if (await ensureProduct(Number(arg)) && mine === routing) return editor.openSaved();
    return mine === routing ? go('#/products', true) : null;
  }
  // The store: one machine, or a choice of machines
  try { await refreshProducts(); } catch (e) { toast(errMsg(e), true); }
  if (mine !== routing) return;
  if (!arg) {
    if (state.products.length === 1 && page === 'store') return go(`#/store/${state.products[0].id}`, true);
    showView('home');
    return store.renderHome();
  }
  showView(page);
  if (!(await ensureProduct(Number(arg)))) return mine === routing ? go('#/store', true) : null;
  if (mine !== routing) return;
  if (page === 'present') return present.enter();
  store.openMachine(arg2 ? Number(arg2) : null);
}

async function applySession(s) {
  setCsrf(s.csrf);
  const before = state.user;
  state.user = s.user;
  state.pub = s.settings;
  applyMoney();
  renderBrand();
  if (s.needs_setup) { showView('auth'); return pages.setup(); }
  if (state.product && before?.role !== state.user?.role) clearModel(); // someone else may see other parts
  store.loadBasket();
  if (state.user) {
    const u = state.user;
    $('userAvatar').textContent = u.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
    $('userPopName').textContent = u.name;
    $('userPopRole').textContent = `${{ owner: 'Owner', sales: 'Sales', buyer: u.company || 'Buyer' }[u.role]} · ${u.email}`;
    await Promise.all([refreshProducts().catch(() => {}), refreshToAnswer()]);
  }
  if (state.user && sessionStorage.getItem('partline:after')) {
    const back = sessionStorage.getItem('partline:after');
    sessionStorage.removeItem('partline:after');
    history.replaceState(null, '', back);
    await route();
    return store.openQuote();
  }
  return route();
}
async function signOut() {
  try { await data.logout(); } catch { /* signed out anyway */ }
  state.dirty = false;
  location.hash = '#/';
  location.reload();
}

// ---------- events ----------
viewer.onSelect = (id) => {
  if (id && state.mode !== 'editor' && !state.listings.some((l) => l.id === id && l.listed)) {
    toast('This part is not sold on its own.');
    return;
  }
  if (state.mode === 'present') return present.onPick(id);
  select(id, 'model');
};
viewer.onHover = (id) => {
  for (const c of document.querySelectorAll('[data-row]')) c.classList.toggle('hover', c.dataset.row === id);
};
$('userBtn').onclick = (e) => {
  e.stopPropagation();
  $('userPop').hidden = !$('userPop').hidden;
  $('userBtn').setAttribute('aria-expanded', String(!$('userPop').hidden));
};
document.addEventListener('click', (e) => { if (!e.target.closest('.user-pop')) $('userPop').hidden = true; });
$('userPop').addEventListener('click', (e) => { if (e.target.closest('a')) $('userPop').hidden = true; });
$('btnSignOut').onclick = signOut;

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (brochure.isOpen) return brochure.close();
    if (drawings.isOpen) return drawings.close();
    if (editor.dialogOpen) return editor.closeDialog();
    if (!$('quoteDrawer').hidden) return store.closeQuote();
    if (state.mode === 'present') return present.exit();
    if (state.selected) select(null);
    return;
  }
  if (state.mode === 'present' && !brochure.isOpen && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) present.key(e);
});
window.addEventListener('beforeunload', (e) => { if (state.dirty) e.preventDefault(); });

const ctx = {
  $, esc, state, viewer, THREE, toast, download, data, api, busy, nextFrame, baseMatrix, errMsg, act, go, select,
  isOwner, isStaff, role, applySession, applyMoney, refreshProducts, refreshToAnswer, renderBrand, brandMark, ensureProduct,
  useObject, setMeshes, rebuildListings, clearModel, confirmLeave, conceal,
  amount: (v, code) => (v == null ? 'Price on request' : (CURRENCIES[code] || CURRENCIES.USD).symbol + Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })),
};
const drawings = createDrawings(ctx);
ctx.openDrawing = drawings.open;
const store = createStore(ctx);
ctx.store = store;
const editor = createEditor(ctx);
const present = createPresent(ctx);
const brochure = createBrochure(ctx);
ctx.brochure = brochure;
const pages = createPages(ctx);
ctx.pages = pages;
api.onSignedOut = () => {
  if (!state.user) return;
  state.user = null;
  state.dirty = false;
  toast('You were signed out. Please sign in again.', true);
  data.session().then((s) => { location.hash = '#/login'; return applySession(s); }).catch(() => location.reload());
};
window.addEventListener('hashchange', () => route());
setInterval(() => { if (state.user && !document.hidden) refreshToAnswer(); }, 60000);
window.partline = { state, viewer, editor, store, present, brochure, drawings, THREE };

data.session().then(applySession).catch((e) => {
  showView('auth');
  $('authView').innerHTML = `<div class="auth-card"><h1>Can't reach the store</h1><p>${esc(errMsg(e))}</p><button class="btn btn-primary btn-lg" onclick="location.reload()">Try again</button></div>`;
});
