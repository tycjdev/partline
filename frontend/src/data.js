// Everything that is saved goes through here. Products, prices, quotes, people and settings
// live on the server. The quote someone is putting together stays in their own browser.
import { api } from './api.js';

const PREFIX = 'partline:';
function read(key, fallback) {
  try {
    const v = localStorage.getItem(PREFIX + key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}
function write(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* storage blocked: keep working for this visit */
  }
}
function modelForm(glb, catalogue) {
  const f = new FormData();
  f.append('model', new Blob([glb], { type: 'model/gltf-binary' }), 'model.glb');
  f.append('catalogue', JSON.stringify(catalogue));
  return f;
}
const enc = encodeURIComponent;

export const data = {
  // Session and accounts
  session: () => api.get('/api/session'),
  login: (email, password) => api.post('/api/auth/login', { email, password }),
  logout: () => api.post('/api/auth/logout'),
  signup: (body) => api.post('/api/auth/signup', body),
  setup: (body) => api.post('/api/setup', body),
  inviteInfo: (token) => api.get(`/api/invites/${enc(token)}`),
  acceptInvite: (token, body) => api.post(`/api/invites/${enc(token)}/accept`, body),
  forgot: (email) => api.post('/api/auth/forgot', { email }),
  resetInfo: (token) => api.get(`/api/auth/reset/${enc(token)}`),
  resetPassword: (token, password) => api.post(`/api/auth/reset/${enc(token)}`, { password }),
  changePassword: (current, next) => api.post('/api/auth/password', { current, new: next }),
  updateMe: (body) => api.patch('/api/me', body),

  // Owner: people and settings
  users: () => api.get('/api/users'),
  updateUser: (id, body) => api.patch(`/api/users/${id}`, body),
  resetLink: (id) => api.post(`/api/users/${id}/reset-link`),
  invites: () => api.get('/api/invites'),
  invite: (body) => api.post('/api/invites', body),
  deleteInvite: (id) => api.del(`/api/invites/${id}`),
  settings: () => api.get('/api/settings'),
  updateSettings: (body) => api.patch('/api/settings', body),

  // Machines and parts
  products: () => api.get('/api/products'),
  product: (id) => api.get(`/api/products/${id}`),
  findParts: (q) => api.get(`/api/parts?q=${enc(q)}`),
  modelBlob: (p) => api.blob(`/api/products/${p.id}/model?v=${enc(p.model_version)}`),
  createProduct: (glb, catalogue) => api.post('/api/products', modelForm(glb, catalogue)),
  compareModel: (id, catalogue) => api.post(`/api/products/${id}/compare`, catalogue),
  replaceModel: (id, glb, catalogue) => api.put(`/api/products/${id}/model`, modelForm(glb, catalogue)),
  updateProduct: (id, body) => api.patch(`/api/products/${id}`, body),
  deleteProduct: (id) => api.del(`/api/products/${id}`),
  updateParts: (productId, patches) => api.patch(`/api/products/${productId}/parts`, patches),

  // Quotes
  createQuote: (body) => api.post('/api/quotes', body),
  quotes: () => api.get('/api/quotes'),
  quote: (id) => api.get(`/api/quotes/${id}`),
  updateQuote: (id, body) => api.patch(`/api/quotes/${id}`, body),

  // The quote being put together, one per person, across all machines
  getBasket: (userId) => new Map(read(`quote:${userId || 'visitor'}`, []).map((x) => [x.partId, x])),
  setBasket: (userId, map) => write(`quote:${userId || 'visitor'}`, [...map.values()].map(({ thumb, ...x }) => x)),
};
