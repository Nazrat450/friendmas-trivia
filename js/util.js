import { ADMIN_EMAIL, CODE_LETTERS } from './config.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const rid = (n = 10) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
export const pick = arr => arr[Math.floor(Math.random() * arr.length)];

export function genCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += pick(CODE_LETTERS);
  return s;
}

export function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

let toastTimer;
export function toast(msg, ms = 2600) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// ---------- Hashing ----------
export async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// ---------- Images ----------
export function readFile(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
}

// Downscale an image file to a data URL so it stays small in storage.
export async function compressImage(file, maxDim = 1920, quality = 0.84) {
  if (file.type === 'image/gif') return readFile(file); // keep animation
  const url = await readFile(file);
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  const webp = c.toDataURL('image/webp', quality);
  return webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/jpeg', quality);
}

// ---------- Backgrounds ----------
// bg: { kind: 'preset', value } | { kind: 'color', value } | { kind: 'image', value: dataURL|url } | null
export const PRESETS = ['party', 'sunset', 'ocean', 'candy', 'lime', 'fire', 'midnight', 'festive', 'mint'];

export function applyBg(layer, bg, fallback) {
  const b = (bg && bg.kind) ? bg : (fallback && fallback.kind ? fallback : { kind: 'preset', value: 'party' });
  layer.className = 'bg-layer';
  layer.style.backgroundImage = '';
  layer.style.backgroundColor = '';
  if (b.kind === 'preset') layer.classList.add('bg-preset-' + (PRESETS.includes(b.value) ? b.value : 'party'));
  else if (b.kind === 'color') layer.style.backgroundColor = b.value || '#5b2bd1';
  else if (b.kind === 'image' && b.value) {
    layer.classList.add('has-image');
    layer.style.backgroundImage = `url("${b.value.replace(/"/g, '%22')}")`;
  }
}

// One colour that matches a background's edges, for whatever shows around it (a phone browser's
// toolbar area, overscroll).
const PRESET_EDGE = { party: '#4b1fb3', sunset: '#8a1f6b', ocean: '#1a2a8f', candy: '#a12a9a', lime: '#0f7a5a', fire: '#c0162d', midnight: '#1d1137', festive: '#0f5a36', mint: '#127a8a' };
export function bgEdgeColor(bg) {
  if (bg?.kind === 'color' && /^#[0-9a-f]{3,8}$/i.test(bg.value || '')) return bg.value;
  if (bg?.kind === 'image') return '#1d1137';
  return PRESET_EDGE[bg?.kind === 'preset' ? bg.value : 'party'] || PRESET_EDGE.party;
}

export function bgSwatchStyle(bg) {
  if (!bg || !bg.kind || bg.kind === 'preset') return '';
  if (bg.kind === 'color') return `background:${esc(bg.value)}`;
  if (bg.kind === 'image') return `background-image:url("${esc(bg.value)}")`;
  return '';
}

// ---------- Scoring ----------
// answers: [{ pid, correct: bool, ms }]. Returns map pid -> { points, rank } (rank 1 = fastest correct).
// The fastest correct answer gets base + step × players, each slower correct one a step less.
export function scoreCorrect(answers, base, step, players) {
  const right = answers.filter(a => a.correct).sort((a, b) => a.ms - b.ms);
  const top = Math.max(players, answers.length);
  const out = {};
  right.forEach((a, i) => { out[a.pid] = { points: base + step * (top - i), rank: i + 1 }; });
  return out;
}

// ---------- Typed-answer matching ----------
export function normalizeAnswer(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\b(the|a|an)\b/g, ' ').replace(/\s+/g, ' ').trim();
}
function levenshtein(a, b) {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
// Forgiving check: ignores case, punctuation, "the"/"a", and the odd typo — but must be mostly right.
export function answerMatches(given, accepted) {
  const g = normalizeAnswer(given);
  if (!g) return false;
  return accepted.some(a => {
    const t = normalizeAnswer(a);
    if (!t) return false;
    if (g === t) return true;
    // One slip for 5+ letters, about one per 6 letters for longer answers (max 3); short answers must be exact.
    const tol = t.length < 5 ? 0 : Math.min(3, Math.max(1, Math.floor(t.length / 6)));
    if (levenshtein(g, t) <= tol) return true;
    // Lyrics: allow a bit of extra or slightly shorter text around the right words.
    if (t.length >= 8 && g.includes(t)) return true;
    if (t.length >= 8 && t.includes(g) && g.length >= t.length * 0.8) return true;
    return false;
  });
}

// ---------- Confetti ----------
export function confetti(duration = 4000) {
  const c = document.createElement('canvas');
  c.className = 'confetti';
  document.body.appendChild(c);
  const ctx = c.getContext('2d');
  const resize = () => { c.width = innerWidth; c.height = innerHeight; };
  resize();
  const colors = ['#ff4f9a', '#ffd23f', '#2ee6d6', '#ff8a1f', '#7b3fe4', '#3ddc84', '#3d7bff'];
  const parts = Array.from({ length: 180 }, () => ({
    x: Math.random() * c.width, y: -20 - Math.random() * c.height * .6,
    w: 8 + Math.random() * 8, h: 10 + Math.random() * 10,
    vx: -2 + Math.random() * 4, vy: 2 + Math.random() * 4,
    r: Math.random() * 6, vr: -.2 + Math.random() * .4, col: pick(colors)
  }));
  const end = performance.now() + duration;
  (function frame(t) {
    ctx.clearRect(0, 0, c.width, c.height);
    parts.forEach(p => {
      p.x += p.vx; p.y += p.vy; p.r += p.vr; p.vy += .03;
      if (t < end && p.y > c.height + 20) { p.y = -20; p.x = Math.random() * c.width; p.vy = 2 + Math.random() * 3; }
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r);
      ctx.fillStyle = p.col; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.strokeStyle = '#1d1137'; ctx.lineWidth = 2; ctx.strokeRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    });
    if (parts.some(p => p.y < c.height + 20)) requestAnimationFrame(frame); else c.remove();
  })(performance.now());
}

// Keyed DOM update: only rebuilds children whose signature changed, so running
// animations (creatures bobbing) aren't restarted on every state update.
// items: [{ key, sig, html }]
export function syncChildren(container, items) {
  const existing = new Map([...container.children].map(el => [el.dataset.key, el]));
  let prev = null;
  for (const it of items) {
    let el = existing.get(it.key);
    if (!el || el.dataset.sig !== it.sig) {
      const tmp = document.createElement('div');
      tmp.innerHTML = it.html.trim();
      const nel = tmp.firstElementChild;
      nel.dataset.key = it.key;
      nel.dataset.sig = it.sig;
      if (el) el.replaceWith(nel);
      el = nel;
    }
    existing.delete(it.key);
    const want = prev ? prev.nextElementSibling : container.firstElementChild;
    if (want !== el) container.insertBefore(el, want);
    prev = el;
  }
  existing.forEach(el => el.remove());
}

// recovery: { recoveryQuestion, recoverPassword } (the store), for the "Forgot password?" link.
export function renderLogin(container, subtitle, loginFn, onSuccess, recovery) {
  container.innerHTML = `<div class="center-wrap"><form class="card login-card tilt-l" id="loginForm">
    <h1 class="logo" style="font-size:54px">FriendMas<span class="l2">Trivia</span></h1>
    <p class="center" style="margin:0;font-weight:700;font-size:18px">${esc(subtitle)}</p>
    <div><label class="lbl" for="lEmail">Email</label><input class="input" id="lEmail" type="email" autocomplete="username" value="${esc(ADMIN_EMAIL)}"></div>
    <div><label class="lbl" for="lPass">Password</label><input class="input" id="lPass" type="password" autocomplete="current-password"></div>
    <div class="err" id="lErr"></div>
    <button class="btn btn-pink btn-block" type="submit">Let's Go!</button>
    <div id="forgot"></div>
    <a class="btn btn-ghost" href="./" style="color:var(--ink)">← Back to Join</a>
  </form></div>`;
  const pass = container.querySelector('#lPass');
  // Browsers only allow the encryption the login needs on https:// or localhost.
  if (!window.crypto?.subtle) {
    const local = `http://localhost${location.port ? ':' + location.port : ''}${location.pathname}`;
    container.querySelector('#lErr').innerHTML = `Logging in needs a secure address. On this computer, open <a href="${local}">${esc(local)}</a> instead.`;
    container.querySelector('button[type=submit]').disabled = true;
    return;
  }
  setTimeout(() => pass.focus(), 50);
  recovery?.recoveryQuestion().then(question => {
    if (!question) return;
    const box = container.querySelector('#forgot');
    box.innerHTML = `<button class="btn btn-ghost btn-block" type="button" style="color:var(--ink)">Forgot password?</button>`;
    box.querySelector('button').onclick = () => {
      box.innerHTML = `<label class="lbl" for="lAns">${esc(question)}</label>
        <div class="row"><input class="input grow" id="lAns" autocomplete="off"><button class="btn btn-sm btn-cyan" type="button">Check</button></div>
        <div class="err" id="ansMsg"></div>`;
      const ans = box.querySelector('#lAns'), msg = box.querySelector('#ansMsg'), check = box.querySelector('button');
      ans.focus();
      const tryAnswer = async () => {
        check.disabled = true;
        const pw = await recovery.recoverPassword(ans.value).catch(() => null);
        check.disabled = false;
        if (!pw) { msg.textContent = "Nope — that's not it."; ans.select(); return; }
        msg.style.color = 'var(--ink)';
        msg.innerHTML = `Your password is: <code>${esc(pw)}</code>`;
        pass.value = pw;
      };
      check.onclick = tryAnswer;
      ans.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); tryAnswer(); } };
    };
  }).catch(() => {});
  container.querySelector('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = container.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'Unlocking…';
    let ok = false;
    try { ok = await loginFn(container.querySelector('#lEmail').value, pass.value); } catch (err) { console.error(err); }
    if (ok) return onSuccess();
    btn.disabled = false; btn.textContent = "Let's Go!";
    container.querySelector('#lErr').textContent = 'Nope — wrong email or password.'; pass.select();
  });
}

export async function keepAwake() {
  try {
    let lock = await navigator.wakeLock?.request('screen');
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState === 'visible' && (!lock || lock.released)) {
        try { lock = await navigator.wakeLock.request('screen'); } catch {}
      }
    });
  } catch {}
}

export function download(filename, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
