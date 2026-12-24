// Talking to the Partline server. Every request sends the session cookie;
// changes also send the CSRF token the server handed out at sign-in.

let csrf = null;
export const setCsrf = (t) => (csrf = t);

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function request(method, path, body, { raw = false } = {}) {
  const headers = {};
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  if (method !== 'GET' && csrf) headers['x-csrf-token'] = csrf;
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.');
  }
  if (raw && res.ok) return res;
  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    let msg = data?.detail;
    if (Array.isArray(msg)) msg = 'Some fields are missing or not valid.';
    if (!msg) msg = `The server answered ${res.status}.`;
    if (res.status === 401 && api.onSignedOut) api.onSignedOut();
    throw new ApiError(res.status, msg);
  }
  return data;
}

export const api = {
  onSignedOut: null,
  get: (p) => request('GET', p),
  post: (p, b) => request('POST', p, b ?? {}),
  put: (p, b) => request('PUT', p, b),
  patch: (p, b) => request('PATCH', p, b),
  del: (p) => request('DELETE', p),
  blob: async (p) => (await request('GET', p, undefined, { raw: true })).blob(),
};
