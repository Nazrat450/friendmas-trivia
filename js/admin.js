import { DEFAULT_POINTS, DEFAULT_STEP, DEFAULT_TIME, GITHUB_REPO } from './config.js';
import { $, $$, esc, toast, rid, renderLogin, compressImage, applyBg, bgSwatchStyle, PRESETS, download } from './util.js';
import * as store from './store.js';
import { quizPDF } from './pdf.js';
import { stageHTML, explainHTML, optionCount, SHAPES, TYPE_LABEL, CATEGORIES, parseYouTube, wordleWord, WORDLE_TRIES } from './stage.js';
import { ClipPlayer } from './yt.js';

const app = $('#app');

let Q = null;                 // quiz being edited
let sel = 'settings';         // 'settings' or a question id
let pending = new Map();      // media ref -> bytes, uploaded but not saved yet
let origRefs = new Set();     // media refs as last saved (to delete unused ones)
let dirty = false;
let saving = false;
let moveMode = false;         // sidebar shows tick boxes to move several cards at once
let ticked = new Set();       // card ids ticked in move mode
let moveUndo = [];            // card id orders from before each move, newest last

(async function boot() {
  await store.init();
  if (await store.restoreSession()) showList();
  else renderLogin(app, 'Admin', store.login, showList, store);
})();

window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && Q) { e.preventDefault(); save(); }
});

function topBar(extra = '') {
  return `<div class="admin-top">
    <span class="logo logo-sm">FriendMas Trivia</span>
    <span class="who">Admin</span>
    <div class="grow"></div>
    ${extra}
    <a class="btn btn-xs btn-cyan" href="host.html">🖥️ Host</a>
    <button class="btn btn-xs btn-white" id="logoutBtn">Log out</button>
  </div>`;
}
function wireTop() {
  $('#logoutBtn').onclick = () => { if (dirty && !confirm('You have unsaved changes. Log out anyway?')) return; dirty = false; store.logout(); location.reload(); };
}

function backendNote() {
  const b = store.getBackend();
  if (b === 'local') return `<div class="card" style="background:#e2fbff;padding:12px 16px;box-shadow:var(--shadow-sm)">💾 <b>Local mode</b> — saves go straight into this project's <code>data/</code> folder. They go online when the site is pushed to GitHub.</div>`;
  if (store.canSave()) return '';
  return `<div class="card" style="background:var(--yellow)">
    <h3 style="margin-top:0">One-time setup: let this site save to GitHub</h3>
    <ol style="line-height:1.6;margin:0 0 12px;padding-left:20px;font-weight:500">
      <li>Open <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub → new fine-grained token</a>.</li>
      <li>Name it anything, set expiration as long as you like.</li>
      <li><b>Repository access:</b> Only select repositories → <code>${esc(GITHUB_REPO)}</code>.</li>
      <li><b>Permissions → Repository → Contents:</b> Read and write.</li>
      <li>Generate it and paste it below. It's stored in the repo encrypted with your password, so any computer you log in from can save.</li>
    </ol>
    <div class="row wrap"><input class="input grow" id="tokenIn" placeholder="github_pat_…" style="min-width:220px"><button class="btn btn-sm btn-green" id="tokenBtn">Connect</button></div>
  </div>`;
}
function wireBackendNote() {
  const btn = $('#tokenBtn');
  if (!btn) return;
  btn.onclick = async () => {
    const t = $('#tokenIn').value.trim();
    if (!t) return;
    btn.disabled = true; btn.textContent = 'Connecting…';
    try { await store.connectGitHub(t); toast('Connected! Saving works from any computer now.'); showList(); }
    catch (e) { toast(e.message, 6000); btn.disabled = false; btn.textContent = 'Connect'; }
  };
}

// ============================================================ password
async function showPassword() {
  if (!store.canSave()) return toast('Connect GitHub first, so the change can be saved.', 5000);
  const question = await store.recoveryQuestion().catch(() => null);
  $('.admin-body').innerHTML = `<form class="card login-card" id="pwForm" style="margin:0 auto">
    <h2 style="margin:0">Change password</h2>
    <p style="margin:0;font-weight:500">Every saved trivia set gets re-locked with the new password. Other computers will need to log in again.</p>
    <div><label class="lbl" for="pwNew">New password</label><input class="input" id="pwNew" type="password" autocomplete="new-password" required></div>
    <div><label class="lbl" for="pwConf">New password again</label><input class="input" id="pwConf" type="password" autocomplete="new-password" required></div>
    <div><label class="lbl" for="pwQ">Security question (for "Forgot password?")</label><input class="input" id="pwQ" value="${esc(question || 'What is my favourite Pokémon?')}" required></div>
    <div><label class="lbl" for="pwA">Answer</label><input class="input" id="pwA" autocomplete="off" required></div>
    <div class="err" id="pwErr"></div>
    <div class="row"><button class="btn btn-white grow" type="button" id="pwCancel">Cancel</button><button class="btn btn-pink grow" type="submit" id="pwSave">Change it</button></div>
  </form>`;
  $('#pwCancel').onclick = showList;
  $('#pwForm').onsubmit = async e => {
    e.preventDefault();
    const pw = $('#pwNew').value, err = $('#pwErr'), btn = $('#pwSave');
    if (pw !== $('#pwConf').value) return err.textContent = "The two passwords don't match.";
    if (!$('#pwA').value.trim()) return err.textContent = 'Give the security question an answer.';
    err.textContent = ''; btn.disabled = $('#pwCancel').disabled = true;
    try {
      await store.changePassword(pw, $('#pwQ').value.trim(), $('#pwA').value, (i, n) => btn.textContent = `Re-locking ${i}/${n}…`);
      toast(store.getBackend() === 'github' ? 'Password changed! The live site can take a few minutes to catch up on other computers.' : 'Password changed!', 6000);
      showList();
    } catch (e) {
      err.textContent = e.message; btn.textContent = 'Change it'; btn.disabled = $('#pwCancel').disabled = false;
    }
  };
}

// ============================================================ list
async function showList() {
  Q = null; dirty = false;
  app.innerHTML = `<div class="admin">${topBar('<button class="btn btn-xs btn-white" id="pwBtn">🔑 Change password</button>')}<div class="admin-body"><h2 style="color:#fff">Loading…</h2></div></div>`;
  wireTop();
  $('#pwBtn').onclick = showPassword;
  let list = [];
  try { list = await store.listQuizzes(); } catch (e) { toast(e.message, 6000); }
  $('.admin-body').innerHTML = `<div style="max-width:1100px;margin:0 auto;display:flex;flex-direction:column;gap:18px">
    ${backendNote()}
    <div class="row wrap">
      <h1 class="display" style="margin:0;font-size:44px">Your Trivia</h1>
      <div class="grow"></div>
      <label class="btn btn-sm btn-white" style="cursor:pointer">⬆️ Import<input type="file" id="importIn" accept=".json,application/json" hidden></label>
      <button class="btn btn-sm btn-pink" id="newBtn">＋ New Trivia</button>
    </div>
    ${list.length ? `<div class="quiz-grid">${list.map(m => `
      <div class="quiz-card" style="cursor:default">
        <div class="swatch ${m.bg?.kind === 'preset' ? 'bg-preset-' + esc(m.bg.value) : 'bg-preset-party'}" style="${bgSwatchStyle(m.bg)}"></div>
        <h3>${esc(m.title)}</h3>
        <div class="meta">${m.count} question${m.count === 1 ? '' : 's'} · ${m.updatedAt ? new Date(m.updatedAt).toLocaleDateString() : ''}</div>
        <div class="row wrap" style="gap:6px;margin-top:auto">
          <button class="btn btn-xs" data-edit="${esc(m.id)}">✏️ Edit</button>
          <button class="btn btn-xs btn-white" data-dup="${esc(m.id)}">Duplicate</button>
          <button class="btn btn-xs btn-white" data-exp="${esc(m.id)}">Export</button>
          <button class="btn btn-xs btn-white" data-pdf="${esc(m.id)}" title="Save every question and answer as a PDF on this computer">PDF</button>
          <button class="btn btn-xs btn-red" data-del="${esc(m.id)}">Delete</button>
        </div>
      </div>`).join('')}</div>`
    : `<div class="card center"><h2>No trivia yet</h2><p>Hit <b>＋ New Trivia</b> to make your first one.</p></div>`}
  </div>`;
  wireBackendNote();
  $('#newBtn').onclick = () => openEditor(newQuiz());
  $('#importIn').onchange = e => importFile(e.target.files[0]);
  $$('[data-edit]').forEach(b => b.onclick = async () => {
    try { openEditor(await store.getQuiz(b.dataset.edit), true); } catch (e) { toast(e.message); }
  });
  $$('[data-del]').forEach(b => b.onclick = async () => {
    const m = list.find(x => x.id === b.dataset.del);
    if (!confirm(`Delete "${m.title}"? This can't be undone.`)) return;
    b.disabled = true;
    try { await store.deleteQuiz(m.id); toast('Deleted'); showList(); } catch (e) { toast(e.message); b.disabled = false; }
  });
  $$('[data-dup]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try {
      const q = await store.getQuiz(b.dataset.dup);
      const copy = await reMedia(JSON.parse(JSON.stringify(q)));
      copy.id = rid(10); copy.title = (q.title || 'Untitled') + ' (copy)';
      const pend = copy._pending;
      delete copy._pending;
      await store.saveQuiz(copy, pend);
      toast('Duplicated'); showList();
    } catch (e) { toast(e.message); b.disabled = false; }
  });
  $$('[data-exp]').forEach(b => b.onclick = () => exportQuiz(b.dataset.exp));
  $$('[data-pdf]').forEach(b => b.onclick = async () => {
    b.disabled = true; b.textContent = 'Making…';
    try { await quizPDF(await store.getQuiz(b.dataset.pdf), store.mediaURL); toast('PDF saved to your downloads'); }
    catch (e) { toast(e.message); }
    b.disabled = false; b.textContent = 'PDF';
  });
}

function newQuiz() {
  return { id: rid(10), title: 'New Trivia', bg: { kind: 'preset', value: 'party' }, time: DEFAULT_TIME, questions: [newQuestion('mc4')], createdAt: Date.now() };
}
// ---------- bonus question (any question type except slides) ----------
// Players who answer the question in time get the bonus on their phone, on the same countdown;
// in a buzzer round it goes to whoever gets it right. Each correct bonus is worth a flat score.
const BONUS_TYPES = { mc4: '4 choices', mc2: '2 choices', type: 'Type the answer' };
function bonusHTML(q) {
  const b = q.bonus;
  if (!b) return `<div class="bonus-box off"><label class="lbl">🎁 Bonus question (optional)</label>
    <div class="row wrap"><button class="btn btn-xs btn-white" id="addBonus">＋ Add a bonus question</button>
    <span class="small-note">${q.type === 'buzzer' ? 'Whoever gets this right gets a bonus question on their phone.' : 'Anyone who answers in time gets an extra question on their phone, on the same countdown.'}</span></div></div>`;
  const n = optionCount(b);
  return `<div class="bonus-box"><div class="row wrap"><label class="lbl" style="margin:0">🎁 Bonus question</label><div class="grow"></div>
      <select class="input" id="bonusType" style="width:auto;font-size:14px;padding:6px 10px">${Object.entries(BONUS_TYPES).map(([k, v]) => `<option value="${k}" ${b.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <label class="small-note" style="opacity:1;font-weight:700">Points <input class="input" type="number" min="0" id="bonusPts" value="${esc(b.points ?? 50)}" style="width:80px;padding:6px 8px;font-size:15px"></label>
      ${q.type === 'buzzer' ? `<label class="small-note" style="opacity:1;font-weight:700">Seconds <input class="input" type="number" min="5" max="120" id="bonusTime" value="${esc(b.time ?? 15)}" style="width:70px;padding:6px 8px;font-size:15px"></label>` : ''}
      <button class="btn btn-xs btn-red" id="delBonus">Remove</button></div>
    <textarea class="input" id="bonusText" rows="2" placeholder="The bonus question…">${esc(b.text || '')}</textarea>
    ${n ? `<div style="display:flex;flex-direction:column;gap:6px">${(b.options || []).slice(0, n).map((o, i) => `<div class="opt-edit">
        <span class="sw o${i}">${SHAPES[i]}</span>
        <input class="input" data-bopt="${i}" value="${esc(o)}" placeholder="Answer ${'ABCD'[i]}">
        <label class="cor"><input type="radio" name="bcor" data-bcor="${i}" ${Number(b.correct) === i ? 'checked' : ''}> Correct</label></div>`).join('')}</div>`
      : `<textarea class="input" id="bonusAnswer" rows="2" placeholder="The correct answer (alternatives on new lines)">${esc(b.answer || '')}</textarea>`}
    <div class="small-note">${q.type === 'buzzer' ? 'Whoever gets the buzzer question right gets this on their phone.' : 'Shows on a player’s phone as soon as they answer, on the same countdown.'} Points are added to their score at the end of the round.</div>
  </div>`;
}
function wireBonus(q, rerender) {
  $('#addBonus') && ($('#addBonus').onclick = () => { q.bonus = { type: 'mc4', text: '', options: ['', '', '', ''], correct: 0, answer: '', points: 50 }; rerender(); setTimeout(() => $('#bonusText')?.focus(), 30); });
  if (!q.bonus) return;
  const b = q.bonus;
  $('#delBonus').onclick = () => { delete q.bonus; rerender(); };
  $('#bonusType').onchange = e => {
    b.type = e.target.value;
    const n = optionCount(b);
    if (n) { b.options = [...(b.options || []), '', '', '', ''].slice(0, n); b.correct = Math.min(Number(b.correct) || 0, n - 1); }
    rerender();
  };
  $('#bonusText').oninput = e => { b.text = e.target.value; touch(); };
  $('#bonusPts').oninput = e => { b.points = e.target.value === '' ? null : Number(e.target.value); touch(); };
  $('#bonusTime') && ($('#bonusTime').oninput = e => { b.time = e.target.value === '' ? null : Number(e.target.value); touch(); });
  $('#bonusAnswer') && ($('#bonusAnswer').oninput = e => { b.answer = e.target.value; touch(); });
  $$('[data-bopt]').forEach(inp => inp.oninput = () => { b.options[+inp.dataset.bopt] = inp.value; touch(); });
  $$('[data-bcor]').forEach(r => r.onchange = () => { b.correct = +r.dataset.bcor; touch(); });
}

// A question with music plays it before showing the question, unless that was switched off.
const musicOn = q => q.type !== 'slide' && (q.listenFirst === true || (!!(q.audio || q.youtube) && q.listenFirst !== false));

// Clip times: stored as seconds, typed as "1:23" or "83".
function parseTime(s) {
  s = String(s ?? '').trim();
  if (!s) return null;
  const m = s.match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  if (!m) return undefined;
  return (Number(m[1]) || 0) * 60 + Number(m[2]);
}
function fmtTime(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v) || 0;
  const sec = Math.round((n % 60) * 10) / 10;
  return `${Math.floor(n / 60)}:${sec < 10 ? '0' : ''}${sec}`;
}

function newQuestion(type) {
  const base = { id: rid(8), type, text: '', image: '', bg: null };
  if (type === 'mc4') return { ...base, options: ['', '', '', ''], correct: 0, time: Q?.time ?? DEFAULT_TIME, points: DEFAULT_POINTS, step: DEFAULT_STEP };
  if (type === 'mc2') return { ...base, options: ['True', 'False'], correct: 0, time: Q?.time ?? DEFAULT_TIME, points: DEFAULT_POINTS, step: DEFAULT_STEP };
  if (type === 'buzzer') return { ...base, answer: '', time: 0, points: DEFAULT_POINTS, step: DEFAULT_STEP, penalty: 0 };
  if (type === 'type') return { ...base, category: 'custom', label: '', answer: '', time: 30, points: DEFAULT_POINTS, step: DEFAULT_STEP };
  if (type === 'wordle') return { ...base, answer: '', time: 240, points: DEFAULT_POINTS, step: DEFAULT_STEP };
  return { ...base, body: '' };
}

// ---------- import / export (images are embedded as data URLs) ----------
const blobToDataURL = blob => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); });
const dataURLToBytes = async url => new Uint8Array(await (await fetch(url)).arrayBuffer());

// Gives every media ref in a quiz a fresh copy (so two quizzes never share files).
async function reMedia(q) {
  q._pending = new Map();
  const map = new Map();
  for (const ref of store.mediaRefs(q)) {
    const url = await store.mediaURL(ref);
    if (!url) continue;
    const blob = await (await fetch(url)).blob();
    const nref = store.newMediaRef(blob.type);
    q._pending.set(nref, new Uint8Array(await blob.arrayBuffer()));
    store.registerLocalMedia(nref, blob);
    map.set(ref, nref);
  }
  swapRefs(q, v => map.get(v) ?? v);
  return q;
}
function swapRefs(q, fn) {
  if (q.bg) q.bg.value = fn(q.bg.value);
  (q.questions || []).forEach(x => { x.image = fn(x.image); x.audio = fn(x.audio); if (x.bg) x.bg.value = fn(x.bg.value); });
}

async function exportQuiz(id) {
  try {
    const q = await store.getQuiz(id);
    const urls = {};
    for (const ref of store.mediaRefs(q)) {
      const u = await store.mediaURL(ref);
      if (u) urls[ref] = await blobToDataURL(await (await fetch(u)).blob());
    }
    swapRefs(q, v => urls[v] ?? v);
    download(`${(q.title || 'trivia').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.json`, JSON.stringify({ friendmasTrivia: 1, quiz: q }));
  } catch (e) { toast(e.message); }
}

async function importFile(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const q = data.quiz || data;
    if (!Array.isArray(q.questions)) throw new Error('That file is not a trivia export');
    q.id = rid(10);
    const pend = new Map();
    const conv = new Map();
    const vals = [q.bg?.value, ...q.questions.flatMap(x => [x.image, x.audio, x.bg?.value])];
    for (const v of vals) {
      if (typeof v === 'string' && /^data:(image|audio)\//.test(v) && !conv.has(v)) {
        const mime = v.slice(5, v.indexOf(';'));
        const ref = store.newMediaRef(mime);
        pend.set(ref, await dataURLToBytes(v));
        store.registerLocalMedia(ref, new Blob([pend.get(ref)], { type: mime }));
        conv.set(v, ref);
      }
    }
    swapRefs(q, v => conv.get(v) ?? v);
    q.questions.forEach(x => { x.id = x.id || rid(8); });
    await store.saveQuiz(q, pend);
    toast(`Imported "${q.title}"`);
    showList();
  } catch (e) { toast('Import failed: ' + e.message, 5000); }
}

// ============================================================ editor
function openEditor(quiz, existing = false) {
  if (!quiz) return toast('Could not open that trivia');
  Q = quiz;
  Q.questions = Q.questions || [];
  pending = new Map();
  origRefs = existing ? store.mediaRefs(Q) : new Set();
  moveUndo = []; moveMode = false; ticked.clear();
  sel = Q.questions[0]?.id || 'settings';
  dirty = !existing;
  app.innerHTML = `<div class="admin">${topBar(`<span class="save-state" id="saveState"></span><button class="btn btn-xs btn-green" id="saveBtn">💾 Save</button>`)}
    <div class="admin-body"><div class="editor">
      <div class="card q-list" id="qList"></div>
      <div class="q-edit" id="qEdit"></div>
    </div></div></div>`;
  wireTop();
  $('#saveBtn').onclick = save;
  $('.admin-top .logo').style.cursor = 'pointer';
  $('.admin-top .logo').onclick = () => { if (!dirty || confirm('Leave without saving?')) { dirty = false; showList(); } };
  if (store.getBackend() === 'github' && !store.canSave()) toast('Connect GitHub on the list page before saving', 5000);
  renderList();
  renderEdit();
  setSaveState();
}

function setSaveState(text) {
  const el = $('#saveState');
  if (!el) return;
  el.className = 'save-state ' + (text === 'error' ? 'bad' : saving ? '' : dirty ? 'dirty' : 'ok');
  el.textContent = text === 'error' ? 'Save failed' : saving ? 'Saving…' : dirty ? 'Unsaved changes' : 'All saved ✓';
}
function touch() { dirty = true; setSaveState(); }

async function save() {
  if (saving || !Q) return;
  saving = true; setSaveState();
  $('#saveBtn').disabled = true;
  try {
    await store.saveQuiz(Q, pending, origRefs);
    pending = new Map();
    origRefs = store.mediaRefs(Q);
    dirty = false;
    saving = false;
    setSaveState();
    toast(store.getBackend() === 'github' ? 'Saved to GitHub ✓' : 'Saved ✓');
  } catch (e) {
    saving = false;
    setSaveState('error');
    toast(e.message, 6000);
  }
  $('#saveBtn').disabled = false;
}

const qById = id => Q.questions.find(q => q.id === id);

function renderList() {
  const el = $('#qList');
  const scrolled = $('#items')?.scrollTop || 0; // redrawing resets the list's scroll; keep the host's place
  ticked = new Set([...ticked].filter(qById));
  let n = 0;
  el.innerHTML = `
    <div class="q-item ${sel === 'settings' ? 'sel' : ''}" data-sel="settings">⚙️ <span class="tt">${esc(Q.title || 'Untitled')}</span></div>
    <div class="row wrap move-bar">
      <button class="btn btn-xs ${moveMode ? '' : 'btn-white'}" id="moveBtn" title="Tick several cards, then drag them or type where they go">${moveMode ? '✔ Done' : '↕ Move several'}</button>
      ${moveMode ? `<span class="small-note" style="opacity:1;font-weight:700">${ticked.size} ticked</span>
        ${ticked.size ? `<input class="input" id="bulkTo" type="number" min="1" max="${Q.questions.length}" placeholder="to #"><button class="btn btn-xs btn-pink" id="bulkGo">Move</button>` : ''}` : ''}
      ${moveUndo.length ? `<button class="btn btn-xs btn-white" id="undoMove" title="Put the cards back how they were before the last move">↶ Undo move</button>` : ''}
    </div>
    <div class="items" id="items">${Q.questions.map((q, i) => {
      const qn = q.type === 'slide' ? 0 : ++n;
      return `<div class="q-item ${sel === q.id ? 'sel' : ''} ${q.round ? 'round-item' : ''} ${ticked.has(q.id) ? 'ticked' : ''}" data-sel="${q.id}" draggable="true" data-idx="${i}">
        ${moveMode ? `<input type="checkbox" class="tick" tabindex="-1" ${ticked.has(q.id) ? 'checked' : ''}>` : ''}
        <input class="num card-num" value="${i + 1}" inputmode="numeric" title="Card number: type a new number to move this card there">
        <span class="tt">${esc(q.text || (q.round ? 'New round' : q.type === 'slide' ? 'Slide' : q.type === 'wordle' ? 'Wordle' : 'Untitled question'))}</span>
        <span class="type-badge ${q.type}">${qn ? `Q${qn} ` : ''}${q.award ? '🏅' : ''}${q.bonus ? '🎁' : ''}${musicOn(q) ? '🎵▶' : q.audio || q.youtube ? '🎵' : ''}${q.round ? 'ROUND' : { mc4: 'ABCD', mc2: 'A/B', buzzer: 'BUZZ', type: 'TYPE', wordle: 'WORDLE', slide: 'SLIDE' }[q.type]}</span>
      </div>`;
    }).join('')}</div>
    <div class="small-note" style="font-weight:700">Add:</div>
    <div class="row wrap" style="gap:6px">
      <button class="btn btn-xs btn-cyan" data-add="mc4">＋ 4 Choice</button>
      <button class="btn btn-xs btn-purple" data-add="mc2">＋ 2 Choice</button>
      <button class="btn btn-xs btn-red" data-add="buzzer">＋ Buzzer</button>
      <button class="btn btn-xs btn-green" data-add="type">＋ Type Answer</button>
      <button class="btn btn-xs btn-green" data-add="wordle" title="Players guess a word you pick, Wordle-style, on their phones">＋ Wordle</button>
      <button class="btn btn-xs" data-add="slide" style="background:var(--orange)">＋ Slide</button>
      <button class="btn btn-xs btn-white" data-add="round" title="A round title screen. Scores are only shown at the end of each round">＋ 🏁 Round</button>
      <button class="btn btn-xs btn-pink" data-add="music">＋ 🎵 Music</button>
    </div>
    <div class="small-note">${Q.questions.length} cards · ${Q.questions.filter(q => q.type !== 'slide').length} questions · drag, or type a card number, to move</div>`;
  $('#items').scrollTop = scrolled;
  $$('[data-sel]', el).forEach(it => it.onclick = () => {
    if (moveMode && it.dataset.sel !== 'settings') {
      const id = it.dataset.sel;
      ticked.has(id) ? ticked.delete(id) : ticked.add(id);
      return renderList();
    }
    sel = it.dataset.sel; renderList(); renderEdit();
  });
  $('#moveBtn').onclick = () => { moveMode = !moveMode; ticked.clear(); renderList(); };
  $('#undoMove') && ($('#undoMove').onclick = undoMove);
  if ($('#bulkGo')) {
    const go = () => { const to = parseInt($('#bulkTo').value, 10); if (to > 0) { moveCards([...ticked], to - 1); ticked.clear(); renderList(); } };
    $('#bulkGo').onclick = go;
    $('#bulkTo').onkeydown = e => { if (e.key === 'Enter') go(); };
  }
  $$('[data-add]', el).forEach(b => b.onclick = () => {
    const kind = b.dataset.add;
    const q = kind === 'music' ? { ...newQuestion('type'), category: 'song', listenFirst: true }
      : kind === 'round' ? { ...newQuestion('slide'), round: true, text: `Round ${Q.questions.filter(x => x.round).length + 1}` }
      : newQuestion(kind);
    const at = Q.questions.findIndex(x => x.id === sel);
    Q.questions.splice(at >= 0 ? at + 1 : Q.questions.length, 0, q);
    sel = q.id; touch(); renderList(); renderEdit();
    setTimeout(() => $('#qText')?.focus(), 30);
  });

  // Card number box: type a new number to move the card (or every ticked card) there.
  $$('#items .card-num', el).forEach(inp => {
    const it = inp.closest('.q-item'), id = it.dataset.sel;
    inp.onclick = e => e.stopPropagation();
    inp.onpointerdown = () => { it.draggable = false; }; // let the mouse select text instead of dragging the card
    inp.onfocus = () => inp.select();
    inp.onblur = () => { it.draggable = true; inp.value = +it.dataset.idx + 1; };
    inp.onkeydown = e => {
      if (e.key === 'Enter') inp.blur();
      if (e.key === 'Escape') { inp.value = +it.dataset.idx + 1; inp.blur(); }
    };
    inp.onchange = () => {
      const to = parseInt(inp.value, 10);
      if (!(to > 0) || to === +it.dataset.idx + 1) return;
      moveCards(ticked.has(id) ? [...ticked] : [id], to - 1);
      renderList();
    };
  });

  // Drag to reorder. In move mode, dragging a ticked card takes all the ticked ones with it.
  let dragIds = null;
  const clearMarks = () => $$('.drop-above, .drop-below', el).forEach(x => x.classList.remove('drop-above', 'drop-below'));
  const dropAt = idx => {
    if (!dragIds) return;
    const moving = new Set(dragIds);
    moveCards(dragIds, Q.questions.slice(0, idx).filter(q => !moving.has(q.id)).length);
    dragIds = null; renderList();
  };
  $$('#items .q-item', el).forEach(it => {
    it.addEventListener('dragstart', e => {
      const id = it.dataset.sel;
      dragIds = moveMode && ticked.has(id) ? Q.questions.filter(q => ticked.has(q.id)).map(q => q.id) : [id];
      dragIds.forEach(d => el.querySelector(`[data-sel="${d}"]`)?.classList.add('dragging'));
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', id);
      if (dragIds.length > 1) {
        const ghost = Object.assign(document.createElement('div'), { className: 'drag-ghost', textContent: `${dragIds.length} cards` });
        document.body.appendChild(ghost);
        e.dataTransfer.setDragImage(ghost, 20, 16);
        setTimeout(() => ghost.remove());
      }
      startAutoScroll();
    });
    it.addEventListener('dragend', () => { $$('.dragging', el).forEach(x => x.classList.remove('dragging')); clearMarks(); stopAutoScroll(); dragIds = null; });
    it.addEventListener('dragover', e => {
      e.preventDefault();
      const below = e.clientY > it.getBoundingClientRect().top + it.offsetHeight / 2;
      if (it.classList.contains(below ? 'drop-below' : 'drop-above')) return;
      clearMarks();
      it.classList.add(below ? 'drop-below' : 'drop-above');
    });
    it.addEventListener('drop', e => {
      e.preventDefault();
      const below = it.classList.contains('drop-below');
      clearMarks();
      dropAt(+it.dataset.idx + (below ? 1 : 0));
    });
  });
  $('#items').addEventListener('dragover', e => e.preventDefault());
  $('#items').addEventListener('drop', e => { if (e.target.id === 'items') { clearMarks(); dropAt(Q.questions.length); } });
}

// Moves the cards with these ids (keeping their order) so the first one ends up at
// position `to` (0-based) in the new order.
function moveCards(ids, to) {
  const moving = new Set(ids);
  const group = Q.questions.filter(q => moving.has(q.id));
  if (!group.length) return;
  const rest = Q.questions.filter(q => !moving.has(q.id));
  rest.splice(Math.max(0, Math.min(to, rest.length)), 0, ...group);
  if (rest.every((q, i) => q === Q.questions[i])) return;
  moveUndo.push(Q.questions.map(q => q.id));
  if (moveUndo.length > 50) moveUndo.shift();
  Q.questions.splice(0, Q.questions.length, ...rest);
  touch();
}

function undoMove() {
  const prev = moveUndo.pop();
  if (!prev) return;
  // Cards deleted since then stay deleted; cards added since then go on the end.
  const was = new Set(prev);
  const order = prev.map(qById).filter(Boolean);
  Q.questions.splice(0, Q.questions.length, ...order, ...Q.questions.filter(q => !was.has(q.id)));
  touch(); renderList();
}

// While dragging, holding the card near the top or bottom of the list scrolls it.
let dragY = null, scrollTimer = 0;
document.addEventListener('dragover', e => { dragY = e.clientY; });
function startAutoScroll() {
  stopAutoScroll();
  const edge = 70, speed = d => Math.min(28, Math.ceil(d / 3));
  scrollTimer = setInterval(() => {
    const items = $('#items');
    if (!items || dragY === null) return;
    if (items.scrollHeight > items.clientHeight) {
      const r = items.getBoundingClientRect();
      if (dragY < r.top + edge) items.scrollTop -= speed(r.top + edge - dragY);
      else if (dragY > r.bottom - edge) items.scrollTop += speed(dragY - r.bottom + edge);
    } else if (dragY < edge) scrollBy(0, -speed(edge - dragY)); // narrow screens: the list is part of the page
    else if (dragY > innerHeight - edge) scrollBy(0, speed(dragY - innerHeight + edge));
  }, 16);
}
function stopAutoScroll() { clearInterval(scrollTimer); dragY = null; }

// ---------- background + image pickers ----------
function bgPickerHTML(bg, allowDefault) {
  const k = bg?.kind || (allowDefault ? 'default' : 'preset');
  return `<div class="bg-picker">
    <div class="preset-row">
      ${allowDefault ? `<div class="preset-sw none ${k === 'default' ? 'sel' : ''}" data-bg="default" title="Use the trivia's default background"></div>` : ''}
      ${PRESETS.map(p => `<div class="preset-sw bg-preset-${p} ${k === 'preset' && bg.value === p ? 'sel' : ''}" data-bg="preset:${p}" title="${p}"></div>`).join('')}
      <label class="preset-sw ${k === 'color' ? 'sel' : ''}" title="Solid colour" style="background:${k === 'color' ? esc(bg.value) : 'conic-gradient(red,yellow,lime,cyan,blue,magenta,red)'};overflow:hidden">
        <input type="color" data-bgcolor value="${k === 'color' ? esc(bg.value) : '#5b2bd1'}" style="opacity:0;width:100%;height:100%;cursor:pointer">
      </label>
    </div>
    <div class="row wrap">
      <label class="btn btn-xs btn-white" style="cursor:pointer">🖼️ Upload image<input type="file" accept="image/*" data-bgfile hidden></label>
      <input class="input" data-bgurl placeholder="…or paste an image link" style="font-size:14px;padding:6px 10px;max-width:320px" value="${k === 'image' && !String(bg.value).startsWith('media:') ? esc(bg.value) : ''}">
      ${k === 'image' ? `<span class="img-thumb" data-bgthumb></span>` : ''}
    </div>
  </div>`;
}
function wireBgPicker(root, get, set) {
  $$('[data-bg]', root).forEach(sw => sw.onclick = () => {
    const v = sw.dataset.bg;
    set(v === 'default' ? null : { kind: 'preset', value: v.split(':')[1] });
  });
  $('[data-bgcolor]', root).oninput = e => set({ kind: 'color', value: e.target.value }, true);
  $('[data-bgcolor]', root).onchange = e => set({ kind: 'color', value: e.target.value });
  $('[data-bgfile]', root).onchange = async e => {
    const ref = await upload(e.target.files[0], 1920);
    if (ref) set({ kind: 'image', value: ref });
  };
  $('[data-bgurl]', root).onchange = e => { const u = e.target.value.trim(); if (u) set({ kind: 'image', value: u }); };
  const th = $('[data-bgthumb]', root);
  if (th) store.mediaURL(get()?.value).then(u => { th.style.backgroundImage = `url("${u}")`; });
}

async function upload(file, maxDim) {
  if (!file) return null;
  try {
    const dataURL = await compressImage(file, maxDim);
    const mime = dataURL.slice(5, dataURL.indexOf(';'));
    const bytes = await dataURLToBytes(dataURL);
    const ref = store.newMediaRef(mime);
    pending.set(ref, bytes);
    store.registerLocalMedia(ref, new Blob([bytes], { type: mime }));
    return ref;
  } catch { toast("Couldn't read that image"); return null; }
}

// ---------- settings + question editors ----------
function renderEdit() {
  const el = $('#qEdit');
  if (sel === 'settings' || !qById(sel)) {
    sel = 'settings';
    el.innerHTML = `<div class="card quiz-settings">
        <h2 style="margin:0">Trivia settings</h2>
        <div><label class="lbl">Title</label><input class="input" id="qzTitle" value="${esc(Q.title)}" maxlength="80"></div>
        <div class="form-grid">
          <div><label class="lbl">Default time per question (sec)</label><input class="input" id="qzTime" type="number" min="5" max="300" value="${esc(Q.time ?? DEFAULT_TIME)}"></div>
        </div>
        <div><label class="lbl">Default background</label><div id="qzBg">${bgPickerHTML(Q.bg, false)}</div></div>
        <div class="row wrap">
          <button class="btn btn-sm btn-white" id="applyTime">Apply this time to all multiple-choice questions</button>
        </div>
      </div>
      <div class="card"><label class="lbl">Preview</label>${previewShell()}</div>`;
    $('#qzTitle').oninput = e => { Q.title = e.target.value; touch(); $('#qList .q-item .tt').textContent = Q.title || 'Untitled'; };
    $('#qzTime').oninput = e => { Q.time = Number(e.target.value) || DEFAULT_TIME; touch(); };
    $('#applyTime').onclick = () => { Q.questions.forEach(q => { if (optionCount(q)) q.time = Q.time; }); touch(); toast('Updated all multiple-choice timers'); };
    wireBgPicker($('#qzBg'), () => Q.bg, (bg, live) => { Q.bg = bg; touch(); if (!live) renderEdit(); else drawPreview(); });
    drawPreview();
    return;
  }

  const q = qById(sel);
  const idx = Q.questions.indexOf(q);
  const n = optionCount(q);
  const musicHTML = q.type !== 'slide' ? `<div id="musicBox" class="${musicOn(q) ? 'music-box' : ''}"><label class="lbl">🎵 Music ${musicOn(q) ? '' : '(optional) '}— plays on the host screen</label>
        <div class="row wrap">
          <label class="btn btn-xs btn-white" style="cursor:pointer">🎵 Upload MP3<input type="file" accept="audio/*" id="audFile" hidden></label>
          <input class="input" id="ytUrl" placeholder="…or paste a YouTube link" style="font-size:14px;padding:6px 10px;max-width:320px" value="${esc(q.youtube || '')}">
          ${q.audio ? `<span class="small-note" style="opacity:1;font-weight:700">✔ Audio uploaded</span>` : ''}
          ${q.audio || q.youtube ? `<button class="btn btn-xs btn-white" id="clipTest">▶ Test</button><button class="btn btn-xs btn-red" id="clipDel">Remove</button>` : ''}
        </div>
        ${q.audio || q.youtube ? `<div class="row wrap" style="margin-top:8px">
          <label class="small-note" style="opacity:1;font-weight:700">Start at <input class="input" data-time="clipStart" value="${esc(fmtTime(q.clipStart))}" placeholder="0:00" style="width:80px;padding:6px 8px;font-size:15px"></label>
          <label class="small-note" style="opacity:1;font-weight:700">Play for <input class="input" data-time="clipLen" value="${esc(fmtTime(q.clipLen))}" placeholder="all" style="width:80px;padding:6px 8px;font-size:15px"></label>
          <span class="small-note">e.g. 1:23, or seconds</span>
          ${q.youtube ? `<label class="row small-note" style="gap:6px;opacity:1;font-weight:700;cursor:pointer"><input type="checkbox" id="showVid" ${q.showVideo ? 'checked' : ''}> Show the video (otherwise audio only)</label>` : ''}
        </div>
        <label class="row small-note" style="gap:6px;opacity:1;font-weight:700;cursor:pointer;margin-top:8px"><input type="checkbox" id="listenFirst" ${musicOn(q) ? 'checked' : ''}> Play the music first: the question only shows on the TV and phones once the clip has finished (untick for a buzzer round where people buzz during the song)</label>` : ''}
        ${musicOn(q) && !(q.audio || q.youtube) ? `<div class="small-note" style="opacity:1;font-weight:700;margin-top:6px">⬆️ Add a song: upload an MP3 (no ads) or paste a YouTube link</div>` : ''}
        ${q.youtube ? `<div class="small-note" style="margin-top:6px">If YouTube puts an ad before the song, the game keeps it muted and hidden and starts the sound when the song begins (there may be a short silent wait). For no wait at all, upload an MP3, or use YouTube Premium or an ad blocker on the hosting computer.</div>` : ''}
        <audio id="clipPlayer" hidden></audio>
        <div id="ytPreview" class="yt-preview hidden"></div><div id="ytNote" class="small-note" style="opacity:1;font-weight:700"></div>
      </div>` : '';
  el.innerHTML = `<div class="card" style="display:flex;flex-direction:column;gap:14px">
      <div class="row wrap">
        <div class="type-pick">${['mc4', 'mc2', 'buzzer', 'type', 'wordle', 'slide'].map(t => `<button data-type="${t}" class="${q.type === t ? 'sel' : ''}">${TYPE_LABEL[t]}</button>`).join('')}<button id="musicBtn" class="music ${musicOn(q) ? 'sel' : ''}" title="Music question: the song plays first, then the question appears">🎵 Music</button></div>
        <div class="grow"></div>
        <button class="btn btn-xs btn-white" id="upBtn" ${idx === 0 ? 'disabled' : ''}>↑</button>
        <button class="btn btn-xs btn-white" id="downBtn" ${idx === Q.questions.length - 1 ? 'disabled' : ''}>↓</button>
        <button class="btn btn-xs btn-white" id="dupBtn">Duplicate</button>
        <button class="btn btn-xs btn-red" id="delBtn">Delete</button>
      </div>
      <div><label class="lbl">${q.round ? 'Round title' : q.type === 'slide' ? 'Slide title' : q.type === 'wordle' ? 'Hint (optional, shows on the TV and phones)' : 'Question'}</label>
        <textarea class="input" id="qText" rows="2" placeholder="${q.type === 'slide' ? 'e.g. Round 2: Movies!' : q.type === 'wordle' ? 'Guess the word!' : 'Type your question…'}">${esc(q.text)}</textarea></div>
      ${q.type === 'wordle' ? `<div><label class="lbl">The word</label>
        <input class="input" id="qWord" maxlength="10" value="${esc(wordleWord(q))}" placeholder="e.g. SANTA" autocapitalize="characters" spellcheck="false" style="font-family:var(--display);font-size:26px;letter-spacing:.15em;text-transform:uppercase;max-width:340px">
        <div class="small-note" id="wordNote"></div></div>` : ''}
      ${musicOn(q) ? musicHTML : ''}
      ${q.type === 'slide' ? `<div><label class="lbl">Slide text (optional)</label><textarea class="input" id="qBody" rows="3">${esc(q.body || '')}</textarea></div>
        <label class="row small-note" style="gap:6px;opacity:1;font-weight:700;cursor:pointer"><input type="checkbox" id="isRound" ${q.round ? 'checked' : ''}> 🏁 This starts a new round. Scores and who was fastest are only shown at the end of each round (and at the end of the game).</label>
        <label class="row small-note" style="gap:6px;opacity:1;font-weight:700;cursor:pointer;flex-wrap:wrap"><input type="checkbox" id="awardOn" ${q.award ? 'checked' : ''}> 🏅 Award points: the host can click a player on this slide to give them
          <input class="input" id="awardPts" type="number" step="10" min="1" value="${esc(q.award || 100)}" style="width:80px;padding:4px 8px;font-size:15px"> points</label>` : ''}
      ${n ? `<div><label class="lbl">Answers — tick the correct one</label><div style="display:flex;flex-direction:column;gap:8px">
        ${q.options.slice(0, n).map((o, i) => `<div class="opt-edit">
          <span class="sw o${i}">${SHAPES[i]}</span>
          <input class="input" data-opt="${i}" value="${esc(o)}" placeholder="Answer ${'ABCD'[i]}">
          <label class="cor"><input type="radio" name="cor" data-cor="${i}" ${Number(q.correct) === i ? 'checked' : ''}> Correct</label>
        </div>`).join('')}</div>
        ${q.type === 'mc2' ? `<div class="row" style="margin-top:8px;gap:6px"><button class="btn btn-xs btn-white" data-fill="True|False">True / False</button><button class="btn btn-xs btn-white" data-fill="Yes|No">Yes / No</button><button class="btn btn-xs btn-white" data-fill="Real|Fake">Real / Fake</button></div>` : ''}
      </div>` : ''}
      ${q.type === 'buzzer' ? `<div><label class="lbl">Correct answer — when someone buzzes, mark them right or wrong. Wrong lets everyone else buzz in to steal (unless you pressed "Show Answer" first)</label><input class="input" id="qAnswer" value="${esc(q.answer || '')}" placeholder="The correct answer"></div>` : ''}
      ${q.type === 'type' ? `<div class="form-grid">
          <div><label class="lbl">Kind of question</label><select class="input" id="qCat">${Object.entries(CATEGORIES).map(([k, v]) => `<option value="${k}" ${q.category === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
          ${q.category === 'custom' ? `<div><label class="lbl">Label on screen</label><input class="input" id="qLabel" value="${esc(q.label || '')}" placeholder="Type Your Answer"></div>` : ''}
        </div>
        <div><label class="lbl">Correct answer${q.category === 'lyrics' ? ' (the next line)' : ''} — add alternatives on new lines</label>
          <textarea class="input" id="qAnswer" rows="2" placeholder="${q.category === 'lyrics' ? 'never gonna let you down' : q.category === 'artist' ? 'Queen' : q.category === 'song' ? 'Bohemian Rhapsody' : 'The correct answer'}">${esc(q.answer || '')}</textarea>
          <div class="small-note">Players type their answer. Capitals, punctuation and "the" don't matter, and the odd typo is OK (about 1 per 6 letters) — but it has to be mostly right. While hosting you can click any answer to mark it right or wrong.</div></div>` : ''}
      ${q.type !== 'slide' ? `<div class="form-grid">
        <div><label class="lbl">Time limit (sec${q.type === 'buzzer' ? ', 0 = none' : q.type === 'wordle' ? ', 240 = 4 min' : ''})</label><input class="input" type="number" min="0" max="600" data-num="time" value="${esc(q.time ?? '')}"></div>
        <div><label class="lbl">Points for correct</label><input class="input" type="number" min="0" data-num="points" value="${esc(q.points ?? DEFAULT_POINTS)}"></div>
        <div><label class="lbl">Speed bonus step</label><input class="input" type="number" min="0" data-num="step" value="${esc(q.step ?? DEFAULT_STEP)}"></div>
        ${q.type === 'buzzer' ? `<div><label class="lbl">Wrong answer penalty</label><input class="input" type="number" min="0" data-num="penalty" value="${esc(q.penalty ?? 0)}"></div>` : ''}
      </div>
      <div class="small-note">${q.type === 'wordle' ? 'Scoring: players who solve it are ranked by fewest guesses, then speed. The best gets points + step × number of players, each next one a step less. Not solving it scores 0.' : `Scoring: the fastest correct answer gets points + step × number of players, and each slower correct answer a step less. E.g. 5 players → 150, 140, 130… however many get it right. A buzzer win scores like the fastest answer (${(Number(q.points ?? DEFAULT_POINTS) + 5 * Number(q.step ?? DEFAULT_STEP))} pts with 5 players).`}</div>` : ''}
      ${q.type !== 'slide' ? `<div><label class="lbl">💡 Explanation (optional)</label>
        <textarea class="input" id="qExplain" rows="2" placeholder="Why that's the answer…">${esc(q.explain || '')}</textarea>
        <div class="small-note">Shows on its own page after the answer, with the right answer still marked. Tick "Show answer" under the preview to see it.</div></div>` : ''}
      ${q.type !== 'slide' && q.type !== 'wordle' ? bonusHTML(q) : ''}
      ${musicOn(q) ? '' : musicHTML}
      <div><label class="lbl">Picture (optional)</label>
        <div class="row wrap">
          <label class="btn btn-xs btn-white" style="cursor:pointer">🖼️ Upload<input type="file" accept="image/*" id="imgFile" hidden></label>
          <input class="input" id="imgUrl" placeholder="…or paste an image link" style="font-size:14px;padding:6px 10px;max-width:320px" value="${q.image && !q.image.startsWith('media:') ? esc(q.image) : ''}">
          ${q.image ? `<span class="img-thumb" id="imgThumb" style="background-size:contain"></span><button class="btn btn-xs btn-red" id="imgDel">Remove</button>` : ''}
        </div></div>
      <div><label class="lbl">Background</label><div id="qBg">${bgPickerHTML(q.bg, true)}</div></div>
    </div>
    <div class="card"><label class="lbl">Big-screen preview</label>${previewShell()}${q.type !== 'slide' ? layoutHTML(q) : ''}</div>`;

  const rerender = () => { touch(); renderList(); renderEdit(); };
  wireLayout(q, rerender);
  $$('[data-type]').forEach(b => b.onclick = () => {
    const t = b.dataset.type;
    if (t === q.type) return;
    const fresh = newQuestion(t);
    const keep = { id: q.id, text: q.text, image: q.image, bg: q.bg, layout: q.layout };
    if ((t === 'mc4' || t === 'mc2') && q.options) {
      fresh.options = t === 'mc4' ? [...q.options, '', '', '', ''].slice(0, 4) : q.options.slice(0, 2);
      fresh.correct = Math.min(Number(q.correct) || 0, optionCount(fresh) - 1);
      fresh.time = q.time ?? fresh.time; fresh.points = q.points ?? fresh.points; fresh.step = q.step ?? fresh.step;
    }
    if ((t === 'buzzer' || t === 'type') && q.options) fresh.answer = q.options[Number(q.correct) || 0] || '';
    if ((t === 'buzzer' || t === 'type') && q.answer) fresh.answer = t === 'buzzer' ? String(q.answer).split('\n')[0] : q.answer;
    if (t === 'wordle' && /^[a-z]{3,10}$/i.test(String(q.answer || '').split('\n')[0].trim())) fresh.answer = String(q.answer).split('\n')[0].trim().toUpperCase();
    if (t === 'wordle' && q.type === 'wordle') fresh.answer = q.answer;
    if (t !== 'slide') Object.assign(keep, { audio: q.audio, youtube: q.youtube, clipStart: q.clipStart, clipLen: q.clipLen, showVideo: q.showVideo, listenFirst: q.listenFirst, bonus: q.bonus, explain: q.explain });
    Object.keys(q).forEach(k => delete q[k]);
    Object.assign(q, fresh, keep);
    rerender();
  });
  $('#qText').oninput = e => { q.text = e.target.value; touch(); const t = $(`#qList [data-sel="${q.id}"] .tt`); if (t) t.textContent = q.text || 'Untitled question'; drawPreview(); };
  $('#qBody') && ($('#qBody').oninput = e => { q.body = e.target.value; touch(); drawPreview(); });
  const awardPts = () => Math.round(Number($('#awardPts').value)) || 100;
  $('#awardOn') && ($('#awardOn').onchange = e => { q.award = e.target.checked ? awardPts() : 0; touch(); renderList(); });
  $('#awardPts') && ($('#awardPts').oninput = () => { if (q.award) { q.award = awardPts(); touch(); } });
  $('#qAnswer') && ($('#qAnswer').oninput = e => { q.answer = e.target.value; touch(); drawPreview(); });
  const wordNote = () => {
    const w = wordleWord(q), el = $('#wordNote');
    if (el) el.textContent = w.length < 3 || w.length > 10 ? '⚠️ Pick a word of 3 to 10 letters' : `${w.length} letters. Players get ${WORDLE_TRIES} guesses on their phones; each guess has to be a real word (your word always counts).`;
  };
  $('#qWord') && ($('#qWord').oninput = e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, ''); q.answer = e.target.value; touch(); wordNote(); drawPreview(); });
  wordNote();
  $('#qExplain') && ($('#qExplain').oninput = e => { q.explain = e.target.value; touch(); drawPreview(); });
  $$('[data-opt]').forEach(inp => inp.oninput = () => { q.options[+inp.dataset.opt] = inp.value; touch(); drawPreview(); });
  $$('[data-cor]').forEach(r => r.onchange = () => { q.correct = +r.dataset.cor; touch(); drawPreview(); });
  $$('[data-fill]').forEach(b => b.onclick = () => { q.options = b.dataset.fill.split('|'); rerender(); });
  $$('[data-num]').forEach(inp => inp.oninput = () => { const v = inp.value === '' ? null : Number(inp.value); q[inp.dataset.num] = v; touch(); });
  $$('[data-time]').forEach(inp => {
    inp.oninput = () => { const v = parseTime(inp.value); inp.classList.toggle('bad', v === undefined); if (v !== undefined) { q[inp.dataset.time] = v; touch(); } };
    inp.onchange = () => { if (parseTime(inp.value) !== undefined) inp.value = fmtTime(q[inp.dataset.time]); };
  });
  $('#isRound') && ($('#isRound').onchange = e => { q.round = e.target.checked; rerender(); });
  wireBonus(q, rerender);
  $('#listenFirst') && ($('#listenFirst').onchange = e => { q.listenFirst = e.target.checked; rerender(); });
  // Music button: works on top of any answer style (a slide becomes "Name the Song").
  $('#musicBtn').onclick = () => {
    if (musicOn(q)) { q.listenFirst = false; return rerender(); }
    if (q.type === 'slide') {
      const keep = { id: q.id, text: q.text, image: q.image, bg: q.bg };
      Object.keys(q).forEach(k => delete q[k]);
      Object.assign(q, newQuestion('type'), { category: 'song' }, keep);
    }
    q.listenFirst = true;
    rerender();
    $('#musicBox')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  $('#qCat') && ($('#qCat').onchange = e => { q.category = e.target.value; rerender(); });
  $('#qLabel') && ($('#qLabel').oninput = e => { q.label = e.target.value; touch(); drawPreview(); });
  $('#audFile') && ($('#audFile').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    if (f.size > 20e6) return toast('That audio file is over 20 MB. Try a smaller MP3 or trim it first', 5000);
    const bytes = new Uint8Array(await f.arrayBuffer());
    const ref = store.newMediaRef(f.type || 'audio/mpeg');
    pending.set(ref, bytes);
    store.registerLocalMedia(ref, new Blob([bytes], { type: f.type || 'audio/mpeg' }));
    q.audio = ref; q.youtube = '';
    rerender();
  });
  $('#ytUrl') && ($('#ytUrl').onchange = e => {
    const u = e.target.value.trim();
    if (u && !parseYouTube(u)) return toast("That doesn't look like a YouTube video link");
    q.youtube = u;
    if (u) q.audio = '';
    const yt = u && parseYouTube(u);
    if (yt?.start && !q.clipStart) q.clipStart = yt.start;
    rerender();
  });
  $('#showVid') && ($('#showVid').onchange = e => { q.showVideo = e.target.checked; touch(); });
  $('#clipDel') && ($('#clipDel').onclick = () => { q.audio = ''; q.youtube = ''; rerender(); });
  // Test plays exactly the clip the game will play (from the start point, for the length).
  $('#clipTest') && ($('#clipTest').onclick = async () => {
    const start = Number(q.clipStart) || 0, len = Number(q.clipLen) || 0;
    if (q.audio) {
      const a = $('#clipPlayer');
      if (!a.paused) { a.pause(); return; }
      a.src = await store.mediaURL(q.audio);
      a.onloadedmetadata = () => { a.currentTime = start; a.play(); };
      if (len) setTimeout(() => a.pause(), len * 1000 + 600);
    } else {
      // Same player as the game: any ad plays muted and hidden, then the clip plays.
      const yt = parseYouTube(q.youtube);
      const box = $('#ytPreview'), note = $('#ytNote');
      if (!yt || !box) return;
      clearInterval(box._timer);
      box._cp?.destroy(); box._cp = null;
      if (!box.classList.contains('hidden')) { box.classList.add('hidden'); note.textContent = ''; return; }
      const from = start || yt.start;
      box.classList.remove('hidden');
      const cp = box._cp = new ClipPlayer(box, { id: yt.id, start: from, controls: true });
      note.textContent = 'Loading…';
      const waiting = setTimeout(() => { if (box._cp === cp && !cp.ready) note.textContent = '⏳ YouTube is playing an ad first (muted and hidden). The clip plays as soon as it ends. In the game the ads play during the lobby instead.'; }, 2500);
      cp.onlive = () => {
        clearTimeout(waiting);
        cp.el.classList.add('shown');
        note.textContent = `▶ Playing from ${fmtTime(from)}${len ? ` for ${fmtTime(len)}` : ''}`;
        box._timer = setInterval(() => { if (len && cp.time() >= from + len) { clearInterval(box._timer); cp.pause(); note.textContent = '✔ That is the clip the game will play'; } }, 200);
      };
      cp.onerror = () => { clearTimeout(waiting); note.textContent = "✖ This video can't be played on other websites. Pick another upload of the song."; };
      cp.play();
    }
  });
  $('#imgFile').onchange = async e => { const ref = await upload(e.target.files[0], 1600); if (ref) { q.image = ref; rerender(); } };
  $('#imgUrl').onchange = e => { q.image = e.target.value.trim(); rerender(); };
  $('#imgDel') && ($('#imgDel').onclick = () => { q.image = ''; rerender(); });
  $('#imgThumb') && store.mediaURL(q.image).then(u => { $('#imgThumb') && ($('#imgThumb').style.backgroundImage = `url("${u}")`); });
  wireBgPicker($('#qBg'), () => q.bg, (bg, live) => { q.bg = bg; touch(); if (!live) renderEdit(); else drawPreview(); });
  $('#upBtn').onclick = () => { Q.questions.splice(idx, 1); Q.questions.splice(idx - 1, 0, q); rerender(); };
  $('#downBtn').onclick = () => { Q.questions.splice(idx, 1); Q.questions.splice(idx + 1, 0, q); rerender(); };
  $('#dupBtn').onclick = () => { const c = JSON.parse(JSON.stringify(q)); c.id = rid(8); Q.questions.splice(idx + 1, 0, c); sel = c.id; rerender(); };
  $('#delBtn').onclick = () => {
    if ((q.text || q.options?.some(Boolean)) && !confirm('Delete this question?')) return;
    Q.questions.splice(idx, 1);
    sel = Q.questions[Math.min(idx, Q.questions.length - 1)]?.id || 'settings';
    rerender();
  };
  drawPreview();
}

// Layout of the big screen: show/hide and size the label and question text, size the picture.
// Moving is done by dragging in the preview (see wirePreviewDrag).
const LAYOUT_ROWS = [['tag', 'Header'], ['text', 'Question text'], ['img', 'Picture']];
function layoutHTML(q) {
  const L = q.layout || {};
  return `<div class="layout-ctl">
    <div class="small-note" style="opacity:1;font-weight:700">Drag the header/question or the picture in the preview to move them.</div>
    ${LAYOUT_ROWS.filter(([k]) => k !== 'img' || q.image).map(([k, name]) => `<div class="row wrap" style="gap:10px">
      <label class="row small-note" style="gap:6px;opacity:1;font-weight:700;cursor:pointer;min-width:150px">${k === 'img' ? name : `<input type="checkbox" data-lshow="${k}" ${L[k + 'Hide'] ? '' : 'checked'}> ${name}`}</label>
      <input type="range" min="30" max="250" step="5" data-lsize="${k}" value="${L[k + 'Size'] || 100}" style="flex:1;max-width:260px">
      <span class="small-note" style="opacity:1;font-weight:700;width:48px" data-lsizeval="${k}">${L[k + 'Size'] || 100}%</span>
    </div>`).join('')}
    <div><button class="btn btn-xs btn-white" id="layoutReset">Reset layout</button></div>
  </div>`;
}
function wireLayout(q, rerender) {
  const lay = () => (q.layout ||= {});
  $$('[data-lshow]').forEach(c => c.onchange = () => { lay()[c.dataset.lshow + 'Hide'] = !c.checked; touch(); drawPreview(); });
  $$('[data-lsize]').forEach(r => r.oninput = () => {
    const k = r.dataset.lsize, v = Number(r.value);
    lay()[k + 'Size'] = v;
    $(`[data-lsizeval="${k}"]`).textContent = v + '%';
    touch(); drawPreview();
  });
  $('#layoutReset') && ($('#layoutReset').onclick = () => { delete q.layout; rerender(); });
}
// Drag a [data-move] block around the preview; offsets are stored as % of the screen.
function wirePreviewDrag(box, stage) {
  stage.addEventListener('pointerdown', e => {
    const mv = e.target.closest('[data-move]');
    const q = sel === 'settings' ? null : qById(sel);
    if (!mv || !q) return;
    e.preventDefault();
    const [kx, ky] = mv.dataset.move === 'img' ? ['imgX', 'imgY'] : ['x', 'y'];
    const L = (q.layout ||= {});
    const x0 = Number(L[kx]) || 0, y0 = Number(L[ky]) || 0;
    const clamp = v => Math.max(-50, Math.min(50, Math.round(v * 2) / 2));
    const onMove = ev => {
      L[kx] = clamp(x0 + (ev.clientX - e.clientX) / box.clientWidth * 100);
      L[ky] = clamp(y0 + (ev.clientY - e.clientY) / box.clientHeight * 100);
      mv.style.setProperty('--mx', L[kx]);
      mv.style.setProperty('--my', L[ky]);
    };
    const onUp = () => { removeEventListener('pointermove', onMove); removeEventListener('pointerup', onUp); touch(); };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
  });
}

function previewShell() {
  return `<div class="preview-box" id="pv"><div class="bg-layer" id="pvBg"></div><div class="preview-scale" id="pvStage"></div></div>
    <div class="row" style="margin-top:8px;gap:8px"><label class="row small-note" style="gap:6px;font-weight:700;cursor:pointer;opacity:1"><input type="checkbox" id="pvReveal"> Show answer</label></div>`;
}

let pvSeq = 0;
async function drawPreview() {
  const box = $('#pv');
  if (!box) return;
  const seq = ++pvSeq;
  const q = sel === 'settings' ? null : qById(sel);
  const reveal = $('#pvReveal')?.checked;
  const bg = q?.bg?.kind ? q.bg : Q.bg;
  const bgURL = bg?.kind === 'image' ? await store.mediaURL(bg.value) : null;
  const img = q?.image ? await store.mediaURL(q.image) : '';
  if (seq !== pvSeq) return;
  applyBg($('#pvBg'), bgURL !== null ? { kind: 'image', value: bgURL } : bg);
  const stage = $('#pvStage');
  stage.innerHTML = q
    ? stageHTML({ ...q, image: img }, { correct: reveal && optionCount(q) ? Number(q.correct) || 0 : undefined, showAnswer: reveal, footerHTML: reveal && q.explain?.trim() ? explainHTML(q) : '' })
    : `<div class="stage"><h1 class="logo" style="font-size:110px">FriendMas<span class="l2">Trivia</span></h1><div class="display" style="font-size:60px">${esc(Q.title)}</div></div>`;
  const fit = () => { stage.style.transform = `scale(${box.clientWidth / 1600})`; };
  fit();
  if (!box._ro) { box._ro = new ResizeObserver(fit); box._ro.observe(box); wirePreviewDrag(box, stage); }
  const cb = $('#pvReveal');
  if (cb && !cb._wired) { cb._wired = true; cb.onchange = drawPreview; }
}
