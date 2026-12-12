// Trivia storage. Everything lives as encrypted files under data/ in the site itself:
//   data/index.enc            list of trivia sets (titles etc.)
//   data/quizzes/<id>.enc     one trivia set
//   data/media/<id>.<ext>.enc an uploaded image
//   data/auth.enc             the GitHub token used to save from the live site
//   data/recovery.json        security question + the password encrypted with its answer
// Files are AES-GCM encrypted with a key derived from the admin password, so the
// public repo doesn't give away any answers.
//
// Backends:
//   local  – running via server.py: files are written straight to disk.
//   github – live on GitHub Pages: reads via the site/GitHub API, writes are commits.

import { ADMIN_EMAIL, ADMIN_HASH, GITHUB_REPO, GITHUB_BRANCH, CRYPTO_SALT } from './config.js';
import { sha256, rid } from './util.js';

const KEY_STORE = 'fm_key';
const TOKEN_STORE = 'fm_gh_token';
let key = null;
let backend = null; // 'local' | 'github'
let token = null;
let lanURL = null; // dev server's network address, so phones get a usable join link
const mediaCache = new Map();

const te = new TextEncoder(), td = new TextDecoder();
const b64 = bytes => { let s = ''; const a = new Uint8Array(bytes); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

// ---------- Crypto ----------
async function deriveKey(password) {
  const base = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: te.encode(CRYPTO_SALT), iterations: 200000, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}
async function encrypt(bytes, k = key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return out;
}
async function decrypt(bytes, k = key) {
  const a = new Uint8Array(bytes);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: a.subarray(0, 12) }, k, a.subarray(12)));
}
const encJSON = obj => encrypt(te.encode(JSON.stringify(obj)));
const decJSON = async bytes => JSON.parse(td.decode(await decrypt(bytes)));

// ---------- Session ----------
export async function login(email, password) {
  if ((await sha256(`${email.trim().toLowerCase()}:${password}`)) !== ADMIN_HASH) return false;
  key = await deriveKey(password);
  localStorage.setItem(KEY_STORE, b64(await crypto.subtle.exportKey('raw', key)));
  localStorage.setItem('fm_admin', ADMIN_HASH);
  if (backend === 'github') await loadToken();
  return true;
}
export function logout() {
  key = null; token = null;
  localStorage.removeItem(KEY_STORE);
  localStorage.removeItem(TOKEN_STORE);
  localStorage.removeItem('fm_admin');
}
export async function restoreSession() {
  const raw = localStorage.getItem(KEY_STORE);
  if (!raw || localStorage.getItem('fm_admin') !== ADMIN_HASH) return false;
  try {
    key = await crypto.subtle.importKey('raw', unb64(raw), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
    if (backend === 'github') await loadToken();
    return true;
  } catch { return false; }
}
export { ADMIN_EMAIL };

// ---------- Forgot password ----------
const normAnswer = a => a.toLowerCase().replace(/[^a-z0-9]/g, '');
async function readRecovery() {
  const bytes = await readFile('data/recovery.json');
  return bytes && JSON.parse(td.decode(bytes));
}
export const recoveryQuestion = async () => (await readRecovery())?.question || null;
// Returns the password if the answer is right, otherwise null.
export async function recoverPassword(answer) {
  const r = await readRecovery();
  if (!r) return null;
  try { return td.decode(await decrypt(unb64(r.secret), await deriveKey(normAnswer(answer)))); }
  catch { return null; }
}

// Re-encrypts every saved file with a key from the new password and puts the new login
// hash in js/config.js, all in one save. Works from a logged-in session, no old password needed.
// question/answer replace the "Forgot password?" security question.
export async function changePassword(newPassword, question, answer, onProgress = () => {}) {
  const newKey = await deriveKey(newPassword);
  const newHash = await sha256(`${ADMIN_EMAIL}:${newPassword}`);
  const paths = ['data/index.enc', 'data/auth.enc'];
  for (const m of await listQuizzes()) {
    paths.push(`data/quizzes/${m.id}.enc`);
    const q = await getQuiz(m.id);
    if (q) for (const ref of mediaRefs(q)) paths.push(mediaPath(ref));
  }
  // Read and re-encrypt everything before writing anything, so a failure leaves the old files intact.
  const changes = [];
  const unique = [...new Set(paths)];
  for (const [i, path] of unique.entries()) {
    onProgress(i + 1, unique.length);
    const bytes = await readFile(path);
    if (bytes) changes.push({ path, bytes: await encrypt(await decrypt(bytes), newKey) });
  }
  const secret = await encrypt(te.encode(newPassword), await deriveKey(normAnswer(answer)));
  changes.push({ path: 'data/recovery.json', bytes: te.encode(JSON.stringify({ question, secret: b64(secret) })) });
  const config = td.decode(await readFile('js/config.js'));
  const updated = config.replace(/(ADMIN_HASH = ')[0-9a-f]{64}(')/, `$1${newHash}$2`);
  if (updated === config) throw new Error('Could not find ADMIN_HASH in js/config.js');
  changes.push({ path: 'js/config.js', bytes: te.encode(updated) }); // last, so local mode only switches once data is written
  await commit(changes, 'Change admin password');
  key = newKey;
  localStorage.setItem(KEY_STORE, b64(await crypto.subtle.exportKey('raw', key)));
  localStorage.setItem('fm_admin', newHash);
}

// ---------- Backend detection ----------
export async function init() {
  if (backend) return backend;
  try {
    const r = await fetch('api/ping', { cache: 'no-store' });
    const j = r.ok ? await r.json() : null;
    if (j?.ok) { backend = 'local'; lanURL = j.lan || null; }
  } catch {}
  if (!backend) backend = 'github';
  if (backend === 'github') await loadToken();
  return backend;
}
export const getBackend = () => backend;
export const getLanURL = () => lanURL;
export const canSave = () => backend === 'local' || !!token;

async function loadToken() {
  token = localStorage.getItem(TOKEN_STORE);
  if (token || !key) return;
  const bytes = await readFile('data/auth.enc');
  if (!bytes) return;
  try {
    token = (await decJSON(bytes)).token;
    localStorage.setItem(TOKEN_STORE, token);
  } catch { token = null; }
}

// Called from the admin page when connecting GitHub for the first time.
export async function connectGitHub(newToken) {
  const r = await fetch(`https://api.github.com/repos/${GITHUB_REPO}`, { headers: ghHeaders(newToken) });
  if (!r.ok) throw new Error(`GitHub said ${r.status} — check the token and that it has access to ${GITHUB_REPO}`);
  const info = await r.json();
  if (!info.permissions?.push) throw new Error('That token can read the repo but not write to it. Give it "Contents: Read and write".');
  token = newToken;
  localStorage.setItem(TOKEN_STORE, token);
  await commit([{ path: 'data/auth.enc', bytes: await encJSON({ token }) }], 'Connect trivia admin');
}

// ---------- Low-level file IO ----------
const ghHeaders = (t = token, accept = 'application/vnd.github+json') => ({
  Accept: accept, Authorization: `Bearer ${t}`, 'X-GitHub-Api-Version': '2022-11-28'
});

async function readFile(path) {
  if (backend === 'github' && token) {
    // The contents API decodes some encrypted files as UTF-16 text and returns mangled bytes,
    // so look the file's blob up in its folder listing and read the exact bytes from git.
    const cut = path.lastIndexOf('/');
    const r = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/contents/${path.slice(0, cut)}?ref=${GITHUB_BRANCH}`,
      { headers: ghHeaders(), cache: 'no-store' });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`GitHub read failed (${r.status})`);
    const list = await r.json();
    const entry = Array.isArray(list) && list.find(e => e.name === path.slice(cut + 1) && e.type === 'file');
    if (!entry) return null;
    const b = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/git/blobs/${entry.sha}`,
      { headers: ghHeaders(token, 'application/vnd.github.raw+json') });
    if (!b.ok) throw new Error(`GitHub read failed (${b.status})`);
    return new Uint8Array(await b.arrayBuffer());
  }
  const r = await fetch(path + '?t=' + Date.now(), { cache: 'no-store' });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Read failed (${r.status})`);
  return new Uint8Array(await r.arrayBuffer());
}

// changes: [{ path, bytes }] — bytes null deletes the file.
async function commit(changes, message) {
  if (!changes.length) return;
  if (backend === 'local') {
    for (const c of changes) {
      const r = await fetch('api/file?path=' + encodeURIComponent(c.path), { method: c.bytes ? 'PUT' : 'DELETE', body: c.bytes || undefined });
      if (!r.ok && !(r.status === 404 && !c.bytes)) throw new Error(`Save failed (${r.status})`);
    }
    return;
  }
  if (!token) throw new Error('GitHub is not connected yet');
  const api = (p, opts = {}) => fetch(`https://api.github.com/repos/${GITHUB_REPO}/git/${p}`, {
    ...opts, headers: { ...ghHeaders(), 'Content-Type': 'application/json' }, cache: 'no-store'
  }).then(async r => { if (!r.ok) { const e = new Error(`GitHub ${p.split('/')[0]} failed (${r.status})`); e.status = r.status; throw e; } return r.json(); });

  const blobs = [];
  for (const c of changes) {
    if (c.bytes) {
      const b = await api('blobs', { method: 'POST', body: JSON.stringify({ content: b64(c.bytes), encoding: 'base64' }) });
      blobs.push({ path: c.path, mode: '100644', type: 'blob', sha: b.sha });
    } else blobs.push({ path: c.path, mode: '100644', type: 'blob', sha: null });
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    const ref = await api(`ref/heads/${GITHUB_BRANCH}`);
    const parent = await api(`commits/${ref.object.sha}`);
    let tree;
    try {
      tree = await api('trees', { method: 'POST', body: JSON.stringify({ base_tree: parent.tree.sha, tree: blobs }) });
    } catch (e) {
      // Deleting a path that doesn't exist makes GitHub reject the tree; drop deletions and retry.
      if (e.status === 422 && blobs.some(b => b.sha === null)) { blobs.splice(0, blobs.length, ...blobs.filter(b => b.sha !== null)); if (!blobs.length) return; continue; }
      throw e;
    }
    const cm = await api('commits', { method: 'POST', body: JSON.stringify({ message, tree: tree.sha, parents: [ref.object.sha] }) });
    try {
      await api(`refs/heads/${GITHUB_BRANCH}`, { method: 'PATCH', body: JSON.stringify({ sha: cm.sha }) });
      return;
    } catch (e) { if (e.status !== 422) throw e; } // someone else committed first; retry on top
  }
  throw new Error('Could not save — please try again');
}

// ---------- Trivia API ----------
export async function listQuizzes() {
  const bytes = await readFile('data/index.enc');
  if (!bytes) return [];
  try { return (await decJSON(bytes)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)); }
  catch { throw new Error('Could not unlock the saved trivia — was the password changed?'); }
}

export async function getQuiz(id) {
  const bytes = await readFile(`data/quizzes/${id}.enc`);
  return bytes ? decJSON(bytes) : null;
}

const metaOf = q => ({
  id: q.id, title: q.title || 'Untitled', count: (q.questions || []).filter(x => x.type !== 'slide').length,
  slides: (q.questions || []).length, bg: q.bg?.kind === 'image' ? null : q.bg, updatedAt: q.updatedAt
});

// Collect every media ref ("media:<file>") used by a quiz.
export function mediaRefs(q) {
  const refs = new Set();
  const add = v => { if (typeof v === 'string' && v.startsWith('media:')) refs.add(v); };
  add(q.bg?.value);
  (q.questions || []).forEach(x => { add(x.image); add(x.audio); add(x.bg?.value); });
  return refs;
}

// pending: Map(ref -> Uint8Array of the plain image bytes) for newly uploaded images.
export async function saveQuiz(quiz, pending = new Map(), previousRefs = new Set()) {
  quiz.updatedAt = Date.now();
  const used = mediaRefs(quiz);
  const changes = [];
  for (const [ref, bytes] of pending) if (used.has(ref)) changes.push({ path: mediaPath(ref), bytes: await encrypt(bytes) });
  for (const ref of previousRefs) if (!used.has(ref)) changes.push({ path: mediaPath(ref), bytes: null });
  changes.push({ path: `data/quizzes/${quiz.id}.enc`, bytes: await encJSON(quiz) });
  const list = (await listQuizzes()).filter(m => m.id !== quiz.id);
  list.push(metaOf(quiz));
  changes.push({ path: 'data/index.enc', bytes: await encJSON(list) });
  await commit(changes, `Save trivia: ${quiz.title || 'Untitled'}`);
}

export async function deleteQuiz(id) {
  const q = await getQuiz(id);
  const changes = [];
  if (q) for (const ref of mediaRefs(q)) changes.push({ path: mediaPath(ref), bytes: null });
  changes.push({ path: `data/quizzes/${id}.enc`, bytes: null });
  changes.push({ path: 'data/index.enc', bytes: await encJSON((await listQuizzes()).filter(m => m.id !== id)) });
  await commit(changes, `Delete trivia ${q?.title || id}`);
}

// ---------- Media ----------
const mediaPath = ref => `data/media/${ref.slice(6).replace(/[^a-z0-9._-]/gi, '')}.enc`;
const MIME = { webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', wav: 'audio/wav', aac: 'audio/aac' };

export function newMediaRef(mime) {
  const ext = Object.keys(MIME).find(k => MIME[k] === mime) || 'jpg';
  return `media:${rid(12)}.${ext}`;
}

export function registerLocalMedia(ref, blob) {
  mediaCache.set(ref, Promise.resolve(URL.createObjectURL(blob)));
}

// Turns an image reference into something an <img>/CSS can display.
export function mediaURL(ref) {
  if (!ref || typeof ref !== 'string') return Promise.resolve('');
  if (!ref.startsWith('media:')) return Promise.resolve(ref); // plain URL or data URL
  if (!mediaCache.has(ref)) {
    mediaCache.set(ref, (async () => {
      const bytes = await readFile(mediaPath(ref));
      if (!bytes) return '';
      const ext = ref.split('.').pop().toLowerCase();
      return URL.createObjectURL(new Blob([await decrypt(bytes)], { type: MIME[ext] || 'image/jpeg' }));
    })().catch(() => ''));
  }
  return mediaCache.get(ref);
}

// Returns a copy of the quiz with every media ref swapped for a displayable URL.
export async function resolveQuiz(quiz) {
  const refs = [...mediaRefs(quiz)];
  const urls = Object.fromEntries(await Promise.all(refs.map(async r => [r, await mediaURL(r)])));
  const sw = v => (typeof v === 'string' && urls[v] !== undefined ? urls[v] : v);
  const copy = JSON.parse(JSON.stringify(quiz));
  if (copy.bg) copy.bg.value = sw(copy.bg.value);
  (copy.questions || []).forEach(x => { x.image = sw(x.image); x.audio = sw(x.audio); if (x.bg) x.bg.value = sw(x.bg.value); });
  return copy;
}
