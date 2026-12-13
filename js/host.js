import { MAX_PLAYERS, PEER_PREFIX, DEFAULT_POINTS, DEFAULT_STEP, DEFAULT_TIME, NAME_MAX } from './config.js';
import { Peer } from './net.js';
import { $, $$, esc, toast, genCode, applyBg, bgSwatchStyle, scoreCorrect, confetti, syncChildren, renderLogin, keepAwake, answerMatches } from './util.js';
import * as store from './store.js';
import { COLORS } from './creature.js';
import { loadSounds, soundById, playSound, stopSound, preloadAll, sfx, unlockAudio, setMuted, isMuted } from './sounds.js';
import { stageHTML, explainHTML, optionCount, acceptedAnswers, tagLabel, parseYouTube, WORDLE_TRIES, wordleWord, wordleMark, wordleMini, wordList } from './stage.js';
import { ClipPlayer } from './yt.js';
import { avatarHTML } from './avatar.js';

const app = $('#app');
const bgEl = $('#bg');
const SAVE_KEY = 'fm_host_game';

let quiz = null;        // quiz with media resolved to displayable URLs
let G = null;           // the whole game state (host is the source of truth)
let peer = null;
const conns = new Map(); // pid -> DataConnection
const lastSeen = new Map(); // pid -> Date.now() of their last message (heartbeat)
const OFFLINE_AFTER = 9000;
let renderedKey = '';
let tickInt = null, buzzTimer = null, introTimer = null, lastTickSec = -1, lastBuzzSec = -1;
// After a buzz: a beat to show who buzzed, then this long to answer before the host is asked right or wrong.
const BUZZ_GRACE = 1000, BUZZ_ANSWER = 5000;

// ============================================================ boot
(async function boot() {
  await store.init();
  if (await store.restoreSession()) showPicker();
  else showLogin();
})();

function showLogin() {
  applyBg(bgEl, { kind: 'preset', value: 'party' });
  renderLogin(app, 'Host a game', store.login, showPicker, store);
}

// ============================================================ picker
async function showPicker() {
  applyBg(bgEl, { kind: 'preset', value: 'party' });
  app.innerHTML = `<div class="center-wrap"><div class="card quiz-pick"><h2 class="center">Loading trivia…</h2></div></div>`;
  let list = [];
  try { list = await store.listQuizzes(); } catch (e) { toast(e.message, 5000); }
  const saved = loadSaved();
  app.innerHTML = `<div class="center-wrap"><div class="card quiz-pick tilt-l">
    <div class="row wrap">
      <h1 class="logo logo-sm" style="transform:rotate(-2deg)">Pick a Trivia!</h1>
      <div class="grow"></div>
      <a class="btn btn-sm btn-cyan" href="admin.html">✏️ Edit Trivia</a>
      <button class="btn btn-sm btn-white" id="logoutBtn">Log out</button>
    </div>
    ${saved ? `<div class="card row wrap" style="background:var(--yellow);margin-top:16px;padding:12px 16px;box-shadow:var(--shadow-sm)">
      <div class="grow"><b>Game in progress:</b> ${esc(saved.title)} · room <b>${esc(saved.code)}</b> · ${Object.keys(saved.players || {}).length} players</div>
      <button class="btn btn-sm btn-green" id="resumeBtn">Resume</button>
      <button class="btn btn-sm btn-white" id="discardBtn">Discard</button>
    </div>` : ''}
    ${list.length ? `<div class="quiz-grid">${list.map(m => `
      <button class="quiz-card" data-id="${esc(m.id)}">
        <div class="swatch ${m.bg?.kind === 'preset' ? 'bg-preset-' + esc(m.bg.value) : 'bg-preset-party'}" style="${bgSwatchStyle(m.bg)}"></div>
        <h3>${esc(m.title)}</h3>
        <div class="meta">${m.count} question${m.count === 1 ? '' : 's'}${m.slides > m.count ? ` · ${m.slides - m.count} slide${m.slides - m.count === 1 ? '' : 's'}` : ''}</div>
      </button>`).join('')}</div>`
    : `<p style="font-size:18px;font-weight:600;margin-top:22px">No trivia yet! Head to <a href="admin.html">Edit Trivia</a> to make your first one.</p>`}
  </div></div>`;
  $('#logoutBtn').onclick = () => { store.logout(); showLogin(); };
  $$('.quiz-card').forEach(b => b.onclick = () => newGame(b.dataset.id));
  if (saved) {
    $('#resumeBtn').onclick = () => resumeGame(saved);
    $('#discardBtn').onclick = () => { localStorage.removeItem(SAVE_KEY); showPicker(); };
  }
}

function loadSaved() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (s && Date.now() - s.savedAt < 8 * 3600e3) return s;
  } catch {}
  return null;
}
const persist = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify({ ...G, savedAt: Date.now() })); } catch {} };

async function loadQuiz(id) {
  app.innerHTML = `<div class="center-wrap"><h1 class="display splash-title">Loading…</h1></div>`;
  const raw = await store.getQuiz(id);
  if (!raw) throw new Error('Could not find that trivia');
  quiz = await store.resolveQuiz(raw);
  quiz.questions = quiz.questions || [];
  // Preload images so they pop in instantly.
  quiz.questions.forEach(q => { [q.image, q.bg?.kind === 'image' && q.bg.value].forEach(u => { if (u) new Image().src = u; }); });
  quiz.questions.forEach(q => { if (q.type === 'wordle') wordList(wordleWord(q).length); });
}

async function newGame(id) {
  unlockAudio();
  try { await loadQuiz(id); } catch (e) { toast(e.message); return showPicker(); }
  if (!quiz.questions.length) { toast('That trivia has no questions yet'); return showPicker(); }
  G = {
    code: genCode(), quizId: id, title: quiz.title || 'Trivia', phase: 'lobby', qi: -1,
    players: {}, order: [], q: null, reveal: null, settings: { showScores: true }, createdAt: Date.now()
  };
  await startRoom();
}

async function resumeGame(saved) {
  unlockAudio();
  try { await loadQuiz(saved.quizId); } catch (e) { toast(e.message); return showPicker(); }
  G = saved;
  delete G.savedAt;
  Object.values(G.players).forEach(p => p.connected = false);
  await startRoom();
}

async function startRoom() {
  await loadSounds();
  preloadAll();
  keepAwake();
  persist();
  renderedKey = '';
  render();
  openPeer();
  document.addEventListener('keydown', onKey);
  if (!tickInt) tickInt = setInterval(tick, 200);
}

// ============================================================ networking
function openPeer() {
  if (!G) return;
  if (peer) { try { peer.destroy(); } catch {} }
  peer = new Peer(PEER_PREFIX + G.code, { debug: 1 });
  peer.on('open', () => { setNet('ok'); render(); });
  peer.on('connection', setupConn);
  peer.on('disconnected', () => { setNet('reconnecting'); setTimeout(() => { if (peer && !peer.destroyed && peer.disconnected) peer.reconnect(); }, 1500); });
  peer.on('error', err => {
    console.warn('peer error', err.type, err);
    if (err.type === 'unavailable-id') {
      if (G.phase === 'lobby' && !Object.keys(G.players).length) { G.code = genCode(); persist(); renderedKey = ''; render(); openPeer(); }
      else { setNet('reclaiming'); setTimeout(openPeer, 4000); }
    } else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
      setNet('reconnecting');
      setTimeout(() => { if (peer?.destroyed || !peer?.open) openPeer(); }, 4000);
    }
  });
}

let netState = 'connecting';
function setNet(s) { netState = s; const el = $('#netState'); if (el) el.textContent = netLabel(); }
const netLabel = () => ({ ok: '', connecting: '⏳ opening room…', reconnecting: '⚠️ reconnecting…', reclaiming: '⏳ reopening room…' }[netState] || '');

function setupConn(conn) {
  let pid = null;
  conn.on('data', msg => {
    if (!G || !msg || typeof msg !== 'object') return;
    if (msg.t === 'hello') {
      pid = String(msg.pid || '').slice(0, 40);
      if (!pid) return;
      const old = conns.get(pid);
      if (old && old !== conn) { try { old.close(); } catch {} }
      conns.set(pid, conn);
      lastSeen.set(pid, Date.now());
      if (G.players[pid]) { G.players[pid].connected = true; changed(); }
      else sendState(pid);
      return;
    }
    if (pid && conns.get(pid) === conn) {
      lastSeen.set(pid, Date.now());
      const p = G.players[pid];
      if (p && !p.connected) { p.connected = true; changed(); }
      if (msg.t !== 'ping') handle(pid, msg);
    }
  });
  const gone = () => {
    if (G && pid && conns.get(pid) === conn) {
      conns.delete(pid);
      lastSeen.delete(pid);
      if (G.players[pid]) { G.players[pid].connected = false; changed(); }
      const q = cur();
      if (G.phase === 'question' && isTimed(q) && allAnswered()) revealTimed(q);
    }
  };
  conn.on('close', gone);
  conn.on('error', gone);
}

function send(pid, msg) {
  const c = conns.get(pid);
  if (c && c.open) { try { c.send(msg); } catch {} }
}
function broadcast() { for (const pid of conns.keys()) sendState(pid); }
function sendState(pid) { send(pid, { t: 'state', s: publicState(pid) }); }

function changed() { if (!G) return; persist(); broadcast(); render(); }

const cur = () => (G && G.qi >= 0 ? quiz.questions[G.qi] : null);
const pts = q => ({ base: num(q.points, DEFAULT_POINTS), step: num(q.step, DEFAULT_STEP) });
function num(v, d) { const n = Number(v); return Number.isFinite(n) && v !== '' && v !== null && v !== undefined ? n : d; }
const playerList = () => G.order.map(id => G.players[id]).filter(Boolean);
const activePlayers = () => playerList().filter(p => p.connected);
const qNumber = i => quiz.questions.slice(0, i + 1).filter(q => q.type !== 'slide').length;
const qTotal = () => quiz.questions.filter(q => q.type !== 'slide').length;
// Questions everyone answers on their phone against the clock.
const isTimed = q => !!q && (optionCount(q) > 0 || q.type === 'type' || q.type === 'wordle');
const revealTimed = q => (q.type === 'wordle' ? revealWordle() : q.type === 'type' ? revealType() : revealMC());
// Countdowns of a minute or more show as m:ss.
const clock = sec => (sec >= 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : String(sec));

// The background on the big screen right now: the question's own, or the trivia's.
const bgOwner = () => { const q = cur(); return ['listen', 'question', 'bonus', 'reveal', 'explain'].includes(G.phase) && q?.bg?.kind ? q : null; };
const screenBg = () => bgOwner()?.bg || quiz.bg;
// Phones show the same background. Pictures go separately, once per phone, by id: uploaded ones
// are stored encrypted, so the host sends a smaller copy; picture links are passed straight on.
const bgId = () => `${G.quizId}:${bgOwner()?.id || 'quiz'}`;
function phoneBg() {
  const b = screenBg();
  if (b?.kind !== 'image' || /^https?:/.test(b.value || '')) return b?.kind ? b : null;
  return { kind: 'image', id: bgId() };
}
const bgCopies = new Map(); // id -> Promise of a JPEG data URL
function bgCopy(id) {
  const [quizId, qid] = id.split(':');
  const url = quizId === G.quizId ? (qid === 'quiz' ? quiz.bg : quiz.questions.find(q => q.id === qid)?.bg)?.value : null;
  if (!url) return Promise.resolve('');
  if (!bgCopies.has(id)) bgCopies.set(id, new Promise(res => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1000 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      try { res(c.toDataURL('image/jpeg', 0.75)); } catch { res(''); }
    };
    img.onerror = () => res('');
    img.src = url;
  }));
  return bgCopies.get(id);
}

function publicState(pid) {
  const q = cur();
  const now = G.pausedAt || Date.now(); // countdowns stand still while paused
  // Phones keep showing their result while the big screen shows the explanation.
  const phase = G.phase === 'explain' ? 'reveal' : G.phase;
  const s = {
    code: G.code, title: G.title, phase, qi: G.qi, paused: !!G.pausedAt, finalShown: !!G.finalShown, bg: phoneBg(),
    qnum: q ? qNumber(G.qi) : 0, qtotal: qTotal(), listenLabel: G.phase === 'listen' && q ? tagLabel(q) : null,
    players: playerList().map(p => ({ pid: p.pid, name: p.name, creature: p.creature, sound: p.sound, score: p.score, delta: p.delta || 0, connected: p.connected })),
    joined: !!G.players[pid], full: playerList().length >= MAX_PLAYERS,
  };
  if (q && G.q && (phase === 'question' || phase === 'reveal')) {
    s.q = {
      key: G.q.key, type: q.type, text: q.text || '', options: (q.options || []).slice(0, optionCount(q)),
      label: tagLabel(q), category: q.category || null, round: !!q.round,
      remaining: G.q.endsAt ? Math.max(0, G.q.endsAt - now) : null,
    };
    const a = G.q.answers[pid];
    s.myAnswer = a ? (a.text ?? a.choice ?? null) : null;
    if (q.type === 'wordle') {
      s.q.len = wordleWord(q).length;
      const w = G.q.wordle?.[pid];
      s.myWordle = { guesses: w?.guesses || [], solved: !!w?.solved };
    }
    if (q.type === 'buzzer') {
      const b = G.q.buzz;
      s.buzz = { current: b.current, queue: b.queue.map(x => x.pid), locked: b.locked, resolved: b.resolved };
    }
  }
  const bq = bonusOf(q);
  if (bq && G.q && ((G.phase === 'question' && q.type !== 'buzzer' && G.q.answers[pid]) || (G.phase === 'bonus' && G.q.bonusFor === pid))) {
    s.bonus = {
      key: G.q.key, type: bq.type, text: bq.text, options: (bq.options || []).slice(0, optionCount(bq)), points: num(bq.points, 50),
      remaining: G.phase === 'bonus' ? Math.max(0, G.q.bonusEnds - now) : null,
    };
    const ba = G.q.bonus?.[pid];
    s.myBonus = ba ? (ba.text ?? ba.choice) : null;
  }
  if (bq && G.phase === 'question') s.hasBonus = true;
  if (G.phase === 'bonus') s.bonusFor = G.players[G.q.bonusFor]?.name || '';
  if (phase === 'reveal' && G.reveal) {
    s.reveal = {
      bonusText: G.reveal.bonusText || null,
      correctText: q.type === 'buzzer' ? (q.answer || '') : q.type === 'type' ? (acceptedAnswers(q)[0] || '') : q.type === 'wordle' ? wordleWord(q) : (q.options?.[G.reveal.correct] ?? ''),
      correct: G.reveal.correct ?? null,
      mine: G.reveal.results?.[pid] || null,
      fastest: G.reveal.fastest || null, winner: G.reveal.winner || null,
      correctCount: G.reveal.correctCount || 0,
    };
  }
  return s;
}

function sanitizeCreature(c) {
  c = c && typeof c === 'object' ? c : {};
  const n = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
  const out = { color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : COLORS[0] };
  for (const k of ['body', 'eyes', 'mouth', 'top', 'pattern', 'face', 'back', 'hold', 'seed']) out[k] = n(c[k], 999);
  if (/^#[0-9a-f]{6}$/i.test(c.color2)) out.color2 = c.color2;
  if (c.name) out.name = String(c.name).slice(0, 30);
  return out;
}

function handle(pid, m) {
  const p = G.players[pid];
  switch (m.t) {
    case 'join': {
      const name = String(m.name || '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
      if (!name) return send(pid, { t: 'error', msg: 'Pick a name first!' });
      if (!p && playerList().length >= MAX_PLAYERS) return send(pid, { t: 'error', msg: `Room is full (${MAX_PLAYERS} players max)` });
      if (playerList().some(o => o.pid !== pid && o.name.toLowerCase() === name.toLowerCase())) return send(pid, { t: 'error', msg: 'Someone already has that name!' });
      const sound = String(m.sound || '');
      if (sound && playerList().some(o => o.pid !== pid && o.sound === sound)) return send(pid, { t: 'error', msg: 'That sound just got taken — pick another!', field: 'sound' });
      if (creatureTaken(pid, m.creature)) return send(pid, { t: 'error', msg: 'Someone just grabbed that creature — here’s another!', field: 'creature' });
      G.players[pid] = { pid, name, creature: sanitizeCreature(m.creature), photo: cleanPhoto(m.photo) ?? p?.photo ?? '', sound, score: p?.score || 0, delta: p?.delta || 0, connected: true, joinedAt: p?.joinedAt || Date.now() };
      if (!G.order.includes(pid)) G.order.push(pid);
      if (!p) { sfx('join'); }
      changed();
      break;
    }
    case 'profile': {
      if (!p) return;
      if (m.creature && !creatureTaken(pid, m.creature)) p.creature = sanitizeCreature(m.creature);
      if (m.sound && !playerList().some(o => o.pid !== pid && o.sound === m.sound)) p.sound = String(m.sound);
      if (cleanPhoto(m.photo)) p.photo = cleanPhoto(m.photo);
      changed();
      break;
    }
    case 'leave': if (p && G.phase === 'lobby') removePlayer(pid); break;
    case 'bgReq': bgCopy(String(m.id || '')).then(data => send(pid, { t: 'bgImg', id: m.id, data })); break;
  }
  if (G.pausedAt) return; // no answering or buzzing while paused
  switch (m.t) {
    case 'answer': return onAnswer(pid, m);
    case 'buzz': return onBuzz(pid, m);
    case 'bonus': return onBonus(pid, m);
    case 'wordle': return onWordle(pid, m);
  }
}

// Selfies arrive as small JPEG data URLs; anything else is ignored.
const cleanPhoto = v => (typeof v === 'string' && v.length < 150000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) ? v : null);

const creatureTaken = (pid, c) => !!c?.name && playerList().some(o => o.pid !== pid && o.creature?.name === c.name);

function kick(pid) {
  send(pid, { t: 'kicked' });
  removePlayer(pid);
}
function removePlayer(pid) {
  const c = conns.get(pid);
  setTimeout(() => { try { c?.close(); } catch {} }, 300);
  conns.delete(pid);
  delete G.players[pid];
  G.order = G.order.filter(x => x !== pid);
  changed();
}

// ============================================================ game flow
function primary() {
  if (!G) return;
  unlockAudio();
  if (G.pausedAt) return togglePause();
  const q = cur();
  switch (G.phase) {
    case 'lobby':
      if (!playerList().length) return toast('Wait for at least one player to join!');
      G.phase = 'intro';
      changed();
      break;
    case 'intro': startQuestion(0); break;
    case 'listen': beginQuestion(); break;
    case 'bonus': finishBuzzBonus(); break;
    case 'question':
      if (q.type === 'slide') advance();
      else if (isTimed(q)) revealTimed(q);
      else revealBuzzNone();
      break;
    case 'reveal':
      if (hasExplain(q)) { G.phase = 'explain'; changed(); }
      else advance();
      break;
    case 'explain': advance(); break;
    case 'scores':
      // the next round counts from here
      G.roundScored = false;
      G.roundBase = Object.fromEntries(playerList().map(p => [p.pid, p.score]));
      advance();
      break;
  }
}

// Scores and standings only come up at the end of a round: before the next round's title
// slide, and after the last question.
const isRound = q => q?.type === 'slide' && !!q.round;
const hasExplain = q => q?.type !== 'slide' && !!q?.explain?.trim();
function advance() {
  const next = G.qi + 1;
  if (G.phase !== 'scores' && G.roundScored && (next >= quiz.questions.length || isRound(quiz.questions[next]))) {
    G.phase = 'scores';
    for (const p of playerList()) p.delta = p.score - (G.roundBase?.[p.pid] ?? 0);
    return changed();
  }
  if (next < quiz.questions.length) startQuestion(next);
  else { G.phase = 'final'; G.q = null; changed(); }
}
const roundNumber = () => quiz.questions.slice(0, G.qi + 1).filter(isRound).length;
const roundTitle = n => quiz.questions.filter(isRound)[n - 1]?.text?.trim() || '';

function startQuestion(i) {
  const q = quiz.questions[i];
  boardShown = -1;
  G.finalShown = false;
  clearTimeout(buzzTimer); buzzTimer = null;
  stopSound();
  const time = q.type === 'slide' ? 0 : num(q.time, q.type === 'buzzer' ? 0 : DEFAULT_TIME);
  const listen = listenFirst(q);
  // Scores as they stood before this question, so Back can undo it.
  (G.hist ||= {})[i] = { scores: Object.fromEntries(playerList().map(p => [p.pid, p.score])), roundBase: G.roundBase ?? null, roundScored: !!G.roundScored };
  G.pausedAt = null;
  G.qi = i;
  G.phase = listen ? 'listen' : 'question';
  G.reveal = null;
  G.q = {
    key: `q${i}-${Date.now().toString(36)}`, startedAt: Date.now(),
    endsAt: time > 0 && !listen ? Date.now() + time * 1000 : 0, time,
    answers: {}, bonus: {}, wordle: {}, buzz: { queue: [], locked: [], current: null, resolved: null },
  };
  playerList().forEach(p => p.delta = 0);
  if (q.type !== 'slide') G.roundScored = true;
  lastTickSec = -1;
  if (q.type !== 'slide' && !listen) sfx('whoosh');
  changed();
}

// Music-first questions: the clip plays with the question hidden, then this shows it
// (when the clip ends, or when the host skips ahead) and starts the timer.
function beginQuestion() {
  if (G?.phase !== 'listen' || !G.q) return;
  G.phase = 'question';
  G.q.startedAt = Date.now();
  G.q.endsAt = G.q.time > 0 ? Date.now() + G.q.time * 1000 : 0;
  sfx('whoosh');
  changed();
}

// ---------- host controls: pause, back, edit points ----------
// Pause freezes the countdown (on the TV and phones), the music and answering.
const canPause = () => ['listen', 'question', 'bonus'].includes(G?.phase);
function togglePause() {
  if (!G) return;
  if (G.pausedAt) {
    const d = Date.now() - G.pausedAt;
    G.pausedAt = null;
    if (G.q) {
      if (G.q.endsAt) G.q.endsAt += d;
      if (G.q.bonusEnds) G.q.bonusEnds += d;
      G.q.startedAt += d;
      const b = G.q.buzz;
      if (b?.answerEnds) { b.answerAt += d; b.answerEnds += d; }
    }
    resumeClip();
  } else {
    if (!canPause()) return;
    G.pausedAt = Date.now();
    holdClip();
  }
  changed();
}

// Back restarts the question before the one on screen (from the scoreboard or the end,
// the last question played), with everyone's score put back to what it was before it.
const backTarget = () => (!G || G.qi < 0 ? -1 : ['scores', 'final'].includes(G.phase) ? G.qi : G.qi - 1);
function goBack() {
  const i = backTarget();
  if (i < 0) return toast('This is the first question');
  const snap = G.hist?.[i];
  if (snap) {
    for (const p of playerList()) if (p.pid in snap.scores) p.score = snap.scores[p.pid];
    G.roundBase = snap.roundBase;
    G.roundScored = snap.roundScored;
  }
  startQuestion(i);
}

function showPointsEditor() {
  if (!G || $('#ptsModal')) return;
  const el = document.createElement('div');
  el.id = 'ptsModal';
  el.className = 'pts-modal';
  el.innerHTML = `<div class="card pts-card">
    <h2 class="display" style="margin:0 0 12px">Edit points</h2>
    ${playerList().map(p => `<div class="pts-row">
      <span class="nm">${esc(p.name)}</span>
      <button class="btn btn-xs btn-white" data-adj="${esc(p.pid)}" data-by="-10">−10</button>
      <input class="input" type="number" step="10" data-pts="${esc(p.pid)}" value="${p.score}">
      <button class="btn btn-xs btn-white" data-adj="${esc(p.pid)}" data-by="10">+10</button>
    </div>`).join('') || '<p>No players yet</p>'}
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:14px">
      <button class="btn btn-sm btn-white" id="ptsCancel">Cancel</button>
      <button class="btn btn-sm btn-green" id="ptsSave">Save</button>
    </div>
  </div>`;
  document.body.appendChild(el);
  const close = () => el.remove();
  $$('[data-adj]', el).forEach(b => b.onclick = () => {
    const inp = $(`[data-pts="${CSS.escape(b.dataset.adj)}"]`, el);
    inp.value = (Math.round(Number(inp.value)) || 0) + Number(b.dataset.by);
  });
  $('#ptsCancel', el).onclick = close;
  el.onclick = e => { if (e.target === el) close(); };
  // Keys typed here mustn't reach the game's shortcuts (Enter/Space = next).
  el.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') close(); if (e.key === 'Enter') { e.preventDefault(); $('#ptsSave', el).click(); } };
  $('#ptsSave', el).onclick = () => {
    for (const inp of $$('[data-pts]', el)) {
      const p = G?.players[inp.dataset.pts], v = Math.round(Number(inp.value));
      if (!p || !Number.isFinite(v) || v === p.score) continue;
      const diff = v - p.score;
      p.score = v;
      p.delta = (p.delta || 0) + diff;
      // Keep the change if the host goes Back later.
      for (const snap of Object.values(G.hist || {})) if (p.pid in snap.scores) snap.scores[p.pid] += diff;
    }
    close();
    if (!canPause()) renderedKey = ''; // redraw screens that show scores (not mid-question: that restarts the music)
    changed();
  };
  $('[data-pts]', el)?.focus();
}

function sanitizeMs(m) {
  const elapsed = Date.now() - G.q.startedAt;
  const ms = Number(m.ms);
  return Math.round(Number.isFinite(ms) && ms >= 0 && ms <= elapsed + 2000 ? ms : elapsed);
}

function onAnswer(pid, m) {
  const q = cur();
  if (G.phase !== 'question' || !G.q || m.key !== G.q.key || !G.players[pid]) return;
  if (G.q.answers[pid]) return;
  if (q.type === 'type') {
    const text = String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    if (!text) return;
    G.q.answers[pid] = { text, ms: sanitizeMs(m) };
  } else {
    if (!optionCount(q)) return;
    const choice = Number(m.choice);
    if (!Number.isInteger(choice) || choice < 0 || choice >= optionCount(q)) return;
    G.q.answers[pid] = { choice, ms: sanitizeMs(m) };
  }
  sfx('answer');
  changed();
  if (allAnswered()) {
    const key = G.q.key;
    setTimeout(() => { if (G?.phase === 'question' && G.q?.key === key) revealTimed(q); }, 900);
  }
}
const allAnswered = () => {
  const a = activePlayers(), bq = bonusOf(cur());
  return a.length > 0 && a.every(p => G.q.answers[p.pid] && (!bq || G.q.bonus?.[p.pid]));
};

// ---------- bonus questions ----------
// Timed questions: anyone who answers gets the bonus question on their phone, on the same
// countdown. Buzzer questions: whoever gets it right gets the bonus, with its own timer.
// Each correct bonus answer is worth a flat number of points.
const bonusOf = q => (q && q.type !== 'slide' && q.type !== 'wordle' && q.bonus && String(q.bonus.text || '').trim() ? q.bonus : null);
const bonusAnswerText = bq => (bq.type === 'type' ? acceptedAnswers(bq)[0] || '' : bq.options?.[Number(bq.correct) || 0] ?? '');

function onBonus(pid, m) {
  const q = cur(), bq = bonusOf(q);
  if (!bq || !G.q || m.key !== G.q.key || !G.players[pid]) return;
  G.q.bonus ||= {};
  if (G.q.bonus[pid]) return;
  if (G.phase === 'question') { if (q.type === 'buzzer' || !G.q.answers[pid]) return; }
  else if (G.phase !== 'bonus' || G.q.bonusFor !== pid) return;
  let a;
  if (bq.type === 'type') {
    const text = String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    if (!text) return;
    a = { text };
  } else {
    const choice = Number(m.choice);
    if (!Number.isInteger(choice) || choice < 0 || choice >= optionCount(bq)) return;
    a = { choice };
  }
  G.q.bonus[pid] = a;
  sfx('answer');
  if (G.phase === 'bonus') return finishBuzzBonus();
  changed();
  if (allAnswered()) {
    const key = G.q.key;
    setTimeout(() => { if (G?.phase === 'question' && G.q?.key === key) revealTimed(q); }, 900);
  }
}

function scoreBonus(results) {
  const bq = bonusOf(cur());
  if (!bq) return;
  const worth = num(bq.points, 50);
  G.reveal.bonusText = bonusAnswerText(bq);
  for (const [pid, a] of Object.entries(G.q.bonus || {})) {
    const correct = bq.type === 'type' ? answerMatches(a.text, acceptedAnswers(bq)) : a.choice === (Number(bq.correct) || 0);
    const p = G.players[pid];
    if (correct && p) { p.score += worth; p.delta = (p.delta || 0) + worth; }
    (results[pid] ||= {}).bonus = { correct, given: a.text ?? bq.options?.[a.choice] ?? '' };
  }
}

function finishBuzzBonus() {
  if (G?.phase !== 'bonus') return;
  scoreBonus(G.reveal.results);
  G.phase = 'reveal';
  sfx('reveal');
  changed();
}

function revealMC() {
  const q = cur();
  const { base, step } = pts(q);
  const correct = Number(q.correct) || 0;
  const list = Object.entries(G.q.answers).map(([pid, a]) => ({ pid, ...a, correct: a.choice === correct }));
  const sc = scoreCorrect(list, base, step, playerList().length);
  const results = {};
  let fastest = null;
  for (const p of playerList()) {
    const a = G.q.answers[p.pid];
    const r = { choice: a ? a.choice : null, ms: a ? a.ms : null, correct: !!a && a.choice === correct, points: sc[p.pid]?.points || 0, rank: sc[p.pid]?.rank || 0 };
    results[p.pid] = r;
    p.score += r.points;
    p.delta = r.points;
    if (r.rank === 1) fastest = p.pid;
  }
  G.reveal = { correct, results, fastest, correctCount: list.filter(a => a.correct).length };
  scoreBonus(results);
  G.phase = 'reveal';
  sfx('reveal');
  changed();
}

// Type-in answers: auto-marked, then the host can click any answer to flip it.
function revealType() {
  const q = cur();
  const accepted = acceptedAnswers(q);
  const results = {};
  for (const p of playerList()) {
    const a = G.q.answers[p.pid];
    results[p.pid] = { text: a ? a.text : null, ms: a ? a.ms : null, correct: !!a && answerMatches(a.text, accepted), points: 0, rank: 0 };
  }
  G.reveal = { results, typed: true };
  G.phase = 'reveal';
  rescoreType();
  scoreBonus(results);
  sfx('reveal');
  changed();
}

function rescoreType() {
  const q = cur();
  const { base, step } = pts(q);
  const r = G.reveal.results;
  const list = Object.entries(r).filter(([, x]) => x.text !== null).map(([pid, x]) => ({ pid, correct: x.correct, ms: x.ms }));
  const sc = scoreCorrect(list, base, step, playerList().length);
  let fastest = null;
  for (const [pid, x] of Object.entries(r)) {
    const p = G.players[pid];
    const pointsNow = sc[pid]?.points || 0;
    if (p) { p.score += pointsNow - x.points; p.delta = pointsNow; }
    x.points = pointsNow;
    x.rank = sc[pid]?.rank || 0;
    if (x.rank === 1) fastest = pid;
  }
  G.reveal.fastest = fastest;
  G.reveal.correctCount = list.filter(a => a.correct).length;
}

function toggleTyped(pid) {
  const x = G.reveal?.results?.[pid];
  if (G.phase !== 'reveal' || !G.reveal.typed || !x || x.text === null) return;
  x.correct = !x.correct;
  rescoreType();
  sfx(x.correct ? 'correct' : 'wrong');
  renderedKey = '';
  changed();
}

// ---------- Wordle ----------
// Phones send each guess (already checked against the word list); the host colours it, so the
// word itself never leaves this screen until the reveal.
function onWordle(pid, m) {
  const q = cur();
  if (G.phase !== 'question' || q?.type !== 'wordle' || !G.q || m.key !== G.q.key || !G.players[pid]) return;
  const word = wordleWord(q), guess = String(m.guess || '').toUpperCase();
  if (!/^[A-Z]+$/.test(guess) || guess.length !== word.length) return;
  const w = (G.q.wordle ||= {})[pid] ||= { guesses: [], solved: false };
  if (w.solved || w.guesses.length >= WORDLE_TRIES || Number(m.n) !== w.guesses.length) return; // m.n stops a resent guess counting twice
  // Like Wordle, a guess has to be a real word (the answer always counts, even if the list hasn't got it).
  const words = wordList(word.length);
  if (guess !== word && words?.size && !words.has(guess)) return send(pid, { t: 'wordleBad', key: G.q.key, n: w.guesses.length });
  w.guesses.push({ w: guess, r: wordleMark(guess, word) });
  w.solved = guess === word;
  sfx(w.solved ? 'correct' : 'answer');
  if (w.solved || w.guesses.length >= WORDLE_TRIES) { w.ms = sanitizeMs(m); G.q.answers[pid] = { done: true, ms: w.ms }; }
  changed();
  if (allAnswered()) {
    const key = G.q.key;
    setTimeout(() => { if (G?.phase === 'question' && G.q?.key === key) revealWordle(); }, 1500);
  }
}

// Everyone who solved it is ranked by fewest guesses, then by time, and scored like any
// other question: best gets points + step × players, each next one a step less.
function revealWordle() {
  const q = cur();
  const { base, step } = pts(q);
  const W = G.q.wordle || {};
  const list = Object.entries(W).map(([pid, w]) => ({ pid, correct: w.solved, ms: w.guesses.length * 1e8 + (w.ms || 0) }));
  const sc = scoreCorrect(list, base, step, playerList().length);
  const results = {};
  let fastest = null;
  for (const p of playerList()) {
    const w = W[p.pid];
    const tries = w?.guesses.length || 0;
    const r = { correct: !!w?.solved, ms: tries ? (w.ms ?? 0) : null, tries, grid: (w?.guesses || []).map(g => g.r), points: sc[p.pid]?.points || 0, rank: sc[p.pid]?.rank || 0 };
    results[p.pid] = r;
    p.score += r.points;
    p.delta = r.points;
    if (r.rank === 1) fastest = p.pid;
  }
  G.reveal = { results, fastest, wordle: true, correctCount: Object.values(results).filter(r => r.correct).length };
  G.phase = 'reveal';
  sfx('reveal');
  changed();
}

function wordleFooter(r) {
  const players = playerList();
  const order = p => { const x = r.results[p.pid] || {}; return x.correct ? x.tries * 1e9 + (x.ms || 0) : 1e12 + (x.tries ? 0 : 1); };
  const ordered = players.slice().sort((a, b) => order(a) - order(b));
  return `<div class="fastest-banner pop-in">${r.correctCount ? `✔ ${r.correctCount} of ${players.length} solved it` : 'Nobody solved it! 😱'}</div>
    <div class="results-row ${ordered.length > 10 ? 'many' : ''}">${ordered.map((p, i) => {
      const x = r.results[p.pid] || {};
      return `<div class="res-card pop-in ${x.correct ? '' : 'wrong'}" style="animation-delay:${.6 + i * .07}s">
        <div class="c">${cr(p, { mood: x.correct ? 'happy' : 'sad' })}</div>
        <div class="nm">${esc(p.name)}</div>
        ${x.grid?.length ? wordleMini(x.grid) : ''}
        <div class="pt">${x.correct ? `✔ ${x.tries}/${WORDLE_TRIES}` : x.tries ? '✗' : 'No guesses'}</div>
      </div>`;
    }).join('')}</div>`;
}

function onBuzz(pid, m) {
  const q = cur();
  if (G.phase !== 'question' || !G.q || m.key !== G.q.key || q.type !== 'buzzer' || !G.players[pid]) return;
  const b = G.q.buzz;
  if (b.resolved || b.current === pid || b.locked.includes(pid) || b.queue.some(x => x.pid === pid)) return;
  b.queue.push({ pid, ms: sanitizeMs(m) });
  b.queue.sort((x, y) => x.ms - y.ms);
  // Wait a beat before picking a winner so a slightly-delayed but faster buzz still counts.
  if (!b.current && !buzzTimer) buzzTimer = setTimeout(decideBuzz, 350);
  changed();
}

function decideBuzz() {
  buzzTimer = null;
  const b = G.q?.buzz;
  if (!b || b.current || b.resolved || G.phase !== 'question') return;
  const next = b.queue.shift();
  if (!next) return;
  b.current = next.pid;
  b.answerAt = Date.now() + BUZZ_GRACE;
  b.answerEnds = b.answerAt + BUZZ_ANSWER;
  b.timeUp = false;
  lastBuzzSec = -1;
  playSound(G.players[next.pid]?.sound);
  changed();
}

function judge(right) {
  const q = cur();
  const b = G.q?.buzz;
  if (G.phase !== 'question' || q?.type !== 'buzzer' || !b?.current) return;
  const p = G.players[b.current];
  stopSound();
  if (right) {
    const { base, step } = pts(q);
    // Scores like the fastest correct answer with everyone in the game answering.
    const gain = base + step * Math.max(1, playerList().length);
    if (p) { p.score += gain; p.delta = (p.delta || 0) + gain; }
    b.resolved = 'correct';
    G.reveal = { winner: b.current, results: buzzResults(), correctCount: 1 };
    G.phase = 'reveal';
    const bq = bonusOf(q);
    if (bq) { G.phase = 'bonus'; G.q.bonusFor = b.current; G.q.bonusEnds = Date.now() + num(bq.time, 15) * 1000; }
    sfx('correct');
    confetti(2500);
  } else {
    const pen = num(q.penalty, 0);
    if (p && pen) { p.score -= pen; p.delta = (p.delta || 0) - pen; }
    b.locked.push(b.current);
    b.current = null;
    sfx('wrong');
    // Answer is already on screen, so nobody else gets a go.
    if (b.shown) { changed(); setTimeout(() => { if (G?.phase === 'question' && G.q?.buzz === b) revealBuzzNone(); }, 1200); return; }
    if (b.queue.length) buzzTimer = setTimeout(decideBuzz, 1100);
    else if (activePlayers().every(x => b.locked.includes(x.pid))) setTimeout(() => { if (G?.phase === 'question' && G.q?.buzz === b && !b.current) revealBuzzNone(); }, 1500);
  }
  changed();
}

function buzzResults() {
  const b = G.q.buzz;
  const out = {};
  for (const p of playerList()) {
    const won = b.resolved === 'correct' && G.reveal?.winner === p.pid || (b.resolved === 'correct' && b.current === p.pid);
    out[p.pid] = { correct: won, points: p.delta || 0, locked: b.locked.includes(p.pid) };
  }
  return out;
}

function showBuzzAnswer() {
  const b = G.q?.buzz;
  if (G.phase !== 'question' || cur()?.type !== 'buzzer' || !b?.current || b.shown) return;
  b.shown = true;
  sfx('reveal');
  changed();
}

function revealBuzzNone() {
  const b = G.q.buzz;
  clearTimeout(buzzTimer); buzzTimer = null;
  stopSound();
  b.resolved = 'none';
  b.current = null;
  G.reveal = { winner: null, results: buzzResults(), correctCount: 0 };
  G.phase = 'reveal';
  sfx('timeup');
  changed();
}

// Phones ping every few seconds; anyone silent for a while is treated as gone,
// so a dead phone doesn't hold up "everyone has answered".
let lastSweep = 0;
function sweepOffline() {
  if (Date.now() - lastSweep < 1000) return;
  lastSweep = Date.now();
  let dropped = false;
  for (const p of playerList()) {
    if (p.connected && Date.now() - (lastSeen.get(p.pid) || 0) > OFFLINE_AFTER) { p.connected = false; dropped = true; }
  }
  if (!dropped) return;
  changed();
  const q = cur();
  if (G.phase === 'question' && isTimed(q) && allAnswered()) revealTimed(q);
}

function tick() {
  if (!G || G.pausedAt) return;
  sweepOffline();
  if (G.phase === 'bonus' && G.q?.bonusEnds) {
    const left = G.q.bonusEnds - Date.now();
    const el = $('#bonusNum');
    if (el) el.textContent = Math.max(0, Math.ceil(left / 1000));
    if (left <= 0) finishBuzzBonus();
    return;
  }
  if (G.phase === 'question' && G.q?.buzz?.current) tickBuzz(G.q.buzz);
  if (G.phase !== 'question' || !G.q?.endsAt) return;
  const left = G.q.endsAt - Date.now();
  const sec = Math.max(0, Math.ceil(left / 1000));
  const bar = $('#timerBar'), numEl = $('#timerNum');
  if (bar) bar.style.transform = `scaleX(${Math.max(0, Math.min(1, left / (G.q.time * 1000)))})`;
  if (numEl) { numEl.textContent = clock(sec); numEl.classList.toggle('hurry', sec <= 5); }
  if (sec !== lastTickSec) { lastTickSec = sec; if (sec <= 5 && sec > 0) sfx('tick'); }
  if (left <= 0) {
    const q = cur();
    if (isTimed(q)) revealTimed(q);
    else if (q.type === 'buzzer' && !G.q.buzz.current && !buzzTimer) revealBuzzNone();
  }
}

function tickBuzz(b) {
  if (b.timeUp || !b.answerEnds) return;
  const now = Date.now();
  if (now < b.answerAt) return;
  const sec = Math.max(0, Math.ceil((b.answerEnds - now) / 1000));
  const el = $('#buzzCount');
  if (el) { el.hidden = false; el.textContent = sec; el.classList.toggle('hurry', sec <= 3); }
  if (sec !== lastBuzzSec) { lastBuzzSec = sec; if (sec > 0) sfx('tick'); }
  if (now >= b.answerEnds) { b.timeUp = true; sfx('timeup'); changed(); }
}

function onKey(e) {
  if (!G || e.target.matches('input, textarea, select')) return;
  const q = cur();
  if (e.code === 'Space' || e.code === 'Enter' || e.code === 'ArrowRight') { e.preventDefault(); primary(); }
  else if (q?.type === 'buzzer' && G.phase === 'question') {
    if (e.key === 'c' || e.key === 'C') judge(true);
    if (e.key === 'w' || e.key === 'W' || e.key === 'x' || e.key === 'X') judge(false);
    if (e.key === 'a' || e.key === 'A') showBuzzAnswer();
  }
  if (e.key === 'p' || e.key === 'P') showPeek(true);
  if (e.key === 'r' || e.key === 'R') replayClip();
}
document.addEventListener('keyup', e => { if (e.key === 'p' || e.key === 'P') showPeek(false); });

function showPeek(on) {
  const el = $('#peekBox');
  if (!el) return;
  el.classList.toggle('hidden', !on);
}

function endGame() {
  if (!confirmEnd()) return;
  for (const pid of conns.keys()) send(pid, { t: 'ended' });
  setTimeout(() => { try { peer?.destroy(); } catch {} peer = null; conns.clear(); }, 400);
  localStorage.removeItem(SAVE_KEY);
  document.removeEventListener('keydown', onKey);
  stopSound();
  stopClip();
  $('#pauseVeil')?.remove();
  $('#ptsModal')?.remove();
  G = null; quiz = null; renderedKey = '';
  clearYouTube();
  showPicker();
}
let endArmed = 0;
function confirmEnd() {
  if (G.phase === 'lobby' || G.phase === 'final') return true;
  if (Date.now() - endArmed < 3000) return true;
  endArmed = Date.now();
  toast('Click End again to stop the game');
  return false;
}

function playAgain() {
  playerList().forEach(p => { p.score = 0; p.delta = 0; });
  G.phase = 'lobby'; G.qi = -1; G.q = null; G.reveal = null; G.roundBase = null; G.roundScored = false; G.hist = {}; G.pausedAt = null; G.finalShown = false;
  changed();
}

async function switchQuiz(id) {
  try {
    const raw = await store.getQuiz(id);
    if (!raw?.questions?.length) return toast('That trivia has no questions yet');
    quiz = await store.resolveQuiz(raw);
    G.quizId = id; G.title = quiz.title || 'Trivia';
    renderedKey = '';
    changed();
  } catch (e) { toast(e.message); }
}

// ============================================================ rendering
// Shrink the big-screen content to fit if it's taller than the screen
// (long questions, 20 players, small TVs) instead of cutting it off.
let fitObserver = null;
function fitStage() {
  const main = $('.host-main');
  const el = main?.firstElementChild;
  if (!el) return;
  el.style.transform = '';
  const availH = main.clientHeight - 8, availW = main.clientWidth;
  const k = Math.min(1, availH / el.offsetHeight, availW / el.offsetWidth);
  if (k < 1) el.style.transform = `scale(${k})`;
}
function watchFit() {
  fitObserver?.disconnect();
  const el = $('.host-main')?.firstElementChild;
  if (!el) return;
  fitObserver = new ResizeObserver(() => requestAnimationFrame(fitStage));
  fitObserver.observe(el);
  fitStage();
}
window.addEventListener('resize', () => requestAnimationFrame(fitStage));

function joinBase() {
  const lan = store.getLanURL();
  if (lan && /^(localhost|127\.)/.test(location.hostname)) return lan;
  return new URL('./', location.href).href;
}
const prettyURL = u => u.replace(/^https?:\/\//, '').replace(/\/$/, '');
const cr = (p, opts) => avatarHTML(p, opts);

function render() {
  if (!G) return;
  warmYouTube();
  const key = `${G.phase}:${G.qi}:${G.quizId}`;
  if (key !== renderedKey) { renderedKey = key; renderScreen(); }
  update();
  syncPause();
}

function syncPause() {
  const b = $('#pauseBtn');
  if (b) b.textContent = G.pausedAt ? '▶ Resume' : '⏸ Pause';
  let v = $('#pauseVeil');
  if (G.pausedAt && !v) {
    v = document.createElement('div');
    v.id = 'pauseVeil';
    v.className = 'pause-veil';
    v.innerHTML = '<h1 class="display splash-title pop-in">⏸ Paused</h1>';
    document.body.appendChild(v);
  } else if (!G.pausedAt && v) v.remove();
}

function barHTML() {
  const q = cur();
  const showQ = q && q.type !== 'slide' && ['listen', 'question', 'bonus', 'reveal', 'explain'].includes(G.phase);
  return `<div class="host-bar">
    <div class="code-chip">${esc(prettyURL(joinBase()))} · <b>${esc(G.code)}</b></div>
    <span id="netState" style="opacity:.85">${netLabel()}</span>
    <div class="spacer"></div>
    ${showQ ? `<div class="q-chip">Q${qNumber(G.qi)} / ${qTotal()}</div>` : ''}
  </div>`;
}

function controlsHTML(inner) {
  return `<div class="host-controls">${inner}
    ${backTarget() >= 0 ? `<button class="btn btn-xs btn-white" id="backBtn" title="Go back to the previous question (scores from it are undone)">⏮ Back</button>` : ''}
    ${canPause() ? `<button class="btn btn-xs btn-white" id="pauseBtn">⏸ Pause</button>` : ''}
    ${G.phase !== 'lobby' ? `<button class="btn btn-xs btn-white" id="ptsBtn" title="Change anyone's points">✏️ Points</button>` : ''}
    <button class="btn btn-xs btn-white" id="muteBtn" title="Mute game sound effects">${isMuted() ? '🔇' : '🔊'}</button>
    <button class="btn btn-xs btn-white" id="endBtn">End</button>
  </div>`;
}

function wireCommon() {
  $('#muteBtn').onclick = () => { setMuted(!isMuted()); $('#muteBtn').textContent = isMuted() ? '🔇' : '🔊'; };
  $('#endBtn').onclick = endGame;
  $('#backBtn') && ($('#backBtn').onclick = goBack);
  $('#pauseBtn') && ($('#pauseBtn').onclick = togglePause);
  $('#ptsBtn') && ($('#ptsBtn').onclick = showPointsEditor);
  $$('[data-act=next]').forEach(b => b.onclick = primary);
}

function renderScreen() {
  const q = cur();
  stopClip();
  applyBg(bgEl, screenBg());
  const ph = G.phase;
  let main = '', ctrl = '';

  if (ph === 'lobby') {
    main = `<div class="lobby">
      <div>
        <h1 class="logo">FriendMas<span class="l2">Trivia</span></h1>
        <div class="card join-card tilt-l">
          <div class="how">On your phone, go to<br><span class="url">${esc(prettyURL(joinBase()))}</span><br>and enter the code</div>
          <div class="room-code">${[...G.code].map(c => `<span>${c}</span>`).join('')}</div>
          <div class="qr" id="qr"></div>
        </div>
      </div>
      <div>
        <div class="row" style="justify-content:center;margin-bottom:2vh">
          <div class="display" style="font-size:clamp(26px,2.6vw,50px);text-align:center">${esc(G.title)}</div>
        </div>
        <div class="slots" id="slots"></div>
        <div class="lobby-actions">
          <div class="lobby-status" id="lobbyStatus"></div>
          <button class="btn btn-huge btn-pink" data-act="next" id="startBtn">Everybody's In!</button>
          <div class="row wrap" style="justify-content:center;color:#fff;font-weight:600">
            <select class="input" id="quizSel" style="width:auto;font-size:15px;padding:6px 10px"><option>Loading…</option></select>
          </div>
        </div>
      </div>
    </div>`;
  } else if (ph === 'intro') {
    main = `<div class="stage">
      <div class="q-type-tag pop-in">Get Ready!</div>
      <h1 class="display splash-title pop-in">${esc(G.title)}</h1>
      <div class="splash-sub slide-up">${qTotal()} questions · grab your phones!</div>
    </div>`;
    ctrl = `<button class="btn btn-sm btn-green" data-act="next">Start ▶</button>`;
    clearTimeout(introTimer);
    introTimer = setTimeout(() => { if (G?.phase === 'intro') startQuestion(0); }, 4000);
    sfx('fanfare');
  } else if (ph === 'listen') {
    main = `<div class="stage listen-stage">
      <div class="q-type-tag pop-in">🎵 ${esc(tagLabel(q))}</div>
      <div class="listen-notes pop-in"><span>♪</span><span>♫</span><span>♪</span></div>
      <h1 class="display splash-title pop-in">Listen closely…</h1>
      <div class="splash-sub slide-up">The question appears when the music stops</div>
      ${clipHTML(q)}
    </div>`;
    ctrl = `<button class="btn btn-sm btn-white" id="clipBtn" title="Start the clip again (R)">🔁 Replay</button><button class="btn btn-sm btn-green" data-act="next">Show question ▶</button>`;
  } else if (ph === 'bonus') {
    const w = G.players[G.q.bonusFor];
    main = `<div class="stage">
      <div class="q-type-tag pop-in">🎁 Bonus question</div>
      <div class="buzz-winner pop-in"><div class="c">${cr(w, { mood: 'happy' })}</div><div><div class="nm">${esc(w?.name || '?')}</div><div class="sub">gets a bonus question on their phone!</div></div></div>
      <div class="timer-num" id="bonusNum">${num(bonusOf(q)?.time, 15)}</div>
    </div>`;
    ctrl = `<button class="btn btn-sm btn-white" data-act="next">Skip bonus ▶</button>`;
  } else if (ph === 'question' || ph === 'reveal') {
    main = questionScreen(q);
    if (q.type === 'slide') ctrl = `<button class="btn btn-sm btn-green" data-act="next">Next ▶</button>`;
    else if (ph === 'question' && q.type === 'buzzer') ctrl = `<span id="judgeCtl"></span>`;
    else if (ph === 'question') ctrl = `<span class="kbd">P = peek answer${hasClip(q) ? ' · R = replay clip' : ''}</span><button class="btn btn-sm btn-white" data-act="next">Reveal now</button>`;
    else ctrl = `<button class="btn btn-sm btn-green" data-act="next">${hasExplain(q) ? '💡 Explanation ▶' : 'Next ▶'}</button>`;
    if (hasClip(q)) ctrl = `<button class="btn btn-sm btn-white" id="clipBtn" title="Play the clip again (R)">🔁 Replay music</button>` + ctrl;
  } else if (ph === 'explain') {
    main = explainScreen(q);
    ctrl = `<button class="btn btn-sm btn-green" data-act="next">Next ▶</button>`;
  } else if (ph === 'scores') {
    const last = G.qi + 1 >= quiz.questions.length, n = roundNumber(), title = roundTitle(n);
    main = `<div class="stage"><h1 class="display splash-title" style="font-size:clamp(40px,4.5vw,90px)">${n ? `Round ${n} Scores` : 'Round Scores'}</h1>
      ${title && !/^round\s*\d+$/i.test(title) ? `<div class="splash-sub">${esc(title)}</div>` : ''}
      <div class="board ${playerList().length > 10 ? 'two-col' : ''}" id="board"></div></div>`;
    ctrl = `<button class="btn btn-sm btn-green" data-act="next">${last ? 'Final Results ▶' : 'Next Round ▶'}</button>`;
  } else if (ph === 'final') {
    main = finalScreen();
    ctrl = `${G.finalShown ? '' : '<button class="btn btn-sm btn-white" id="skipBtn" title="Show all the results now">⏩ Show all</button>'}
      <button class="btn btn-sm btn-cyan" id="againBtn">Play Again</button>`;
  }

  app.innerHTML = `<div class="host">${barHTML()}<div class="host-main">${main}</div>${controlsHTML(ctrl)}</div>`;
  wireCommon();
  watchFit();

  if (ph === 'lobby') {
    drawQR();
    fillQuizSelect();
  }
  if (ph === 'scores') animateBoard();
  if (ph === 'listen') {
    $('#clipBtn').onclick = replayClip;
    if (hasClip(q)) playClip(beginQuestion);
    else beginQuestion();
  }
  if ((ph === 'question' || ph === 'reveal') && hasClip(q)) {
    $('#clipBtn').onclick = replayClip;
    if (ph === 'question' && !listenFirst(q)) playClip();
  }
  $$('[data-toggle]').forEach(c => c.onclick = () => toggleTyped(c.dataset.toggle));
  $$('[data-award]').forEach(b => b.onclick = () => awardSlide(b.dataset.award));
  if (ph === 'final') {
    $('#againBtn').onclick = playAgain;
    $('#skipBtn') && ($('#skipBtn').onclick = () => finishFinal(true));
    revealFinal();
  }
}

async function fillQuizSelect() {
  const sel = $('#quizSel');
  try {
    const list = await store.listQuizzes();
    sel.innerHTML = list.map(m => `<option value="${esc(m.id)}" ${m.id === G.quizId ? 'selected' : ''}>Trivia: ${esc(m.title)}</option>`).join('');
    sel.onchange = () => switchQuiz(sel.value);
  } catch { sel.remove(); }
}

function drawQR() {
  const el = $('#qr');
  if (!el || typeof qrcode === 'undefined') return el?.remove();
  const qr = qrcode(0, 'M');
  qr.addData(joinBase() + '?code=' + G.code);
  qr.make();
  el.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

function questionScreen(q) {
  const reveal = G.phase === 'reveal';
  if (q.type === 'slide') return stageHTML(q, { footerHTML: awardHTML(q) });
  const peekText = q.type === 'buzzer' ? q.answer : q.type === 'type' ? acceptedAnswers(q).join(' / ') : q.type === 'wordle' ? wordleWord(q) : q.options?.[Number(q.correct) || 0];
  const timer = G.q.endsAt && !reveal ? `<div class="timer-wrap"><div class="timer-bar"><i id="timerBar"></i></div><div class="timer-num" id="timerNum">${clock(G.q.time)}</div></div>` : '';
  let pickersHTML;
  if (reveal && optionCount(q)) {
    pickersHTML = (q.options || []).slice(0, optionCount(q)).map((_, i) =>
      playerList().filter(p => G.reveal.results[p.pid]?.choice === i).map(p => `<span class="pk" title="${esc(p.name)}">${cr(p, { still: true })}</span>`).join(''));
  }
  const bonusHint = !reveal && bonusOf(q) ? `<div class="bonus-hint pop-in">🎁 ${q.type === 'buzzer' ? 'Get it right to unlock a bonus question!' : 'Answer to unlock a bonus question on your phone!'}</div>` : '';
  const footer = (reveal ? revealFooter(q)
    : q.type === 'wordle' ? `${timer}<div class="wd-boards ${playerList().length > 10 ? 'many' : ''}" id="wdBoards"></div>`
    : isTimed(q) ? `${timer}${bonusHint}<div class="answered-row" id="answered"></div>` : timer + bonusHint) + clipHTML(q);
  const peek = `<div class="peek-box hidden" id="peekBox" style="position:fixed;left:18px;bottom:18px;z-index:20">Answer: ${esc(peekText || '—')}</div>`;
  return stageHTML(reveal && q.type !== 'buzzer' ? { ...q, image: '' } : q, {
    correct: reveal && optionCount(q) ? G.reveal.correct : undefined,
    pickersHTML,
    showAnswer: reveal && (q.type === 'buzzer' || q.type === 'type' || q.type === 'wordle'),
    buzzHTML: q.type === 'buzzer' ? `<div id="buzzArea" class="buzz-stage"></div>` : '',
    footerHTML: footer,
  }) + peek;
}

// Page after the reveal: the right answer stays marked and the explanation shows under it.
function explainScreen(q) {
  return stageHTML(q.type !== 'buzzer' ? { ...q, image: '' } : q, {
    correct: optionCount(q) ? G.reveal?.correct : undefined,
    showAnswer: q.type === 'buzzer' || q.type === 'type' || q.type === 'wordle',
    footerHTML: explainHTML(q),
  });
}

// What everyone sees after a question: the answer and who got it right. Points, speed and
// standings stay hidden until the end of the round.
function revealFooter(q) {
  const r = G.reveal;
  const bq = bonusOf(q);
  const bonusLine = bq ? `<div class="bonus-reveal pop-in">🎁 Bonus answer: <b>${esc(r.bonusText || bonusAnswerText(bq))}</b></div>` : '';
  if (q.type === 'buzzer') return bonusLine;
  if (q.type === 'wordle') return wordleFooter(r);
  const typed = !!r.typed;
  const players = playerList();
  const ordered = players.slice().sort((a, b) => (r.results[b.pid]?.correct ? 1 : 0) - (r.results[a.pid]?.correct ? 1 : 0));
  return `<div class="fastest-banner pop-in">${r.correctCount ? `✔ ${r.correctCount} of ${players.length} got it right` : 'Nobody got it! 😱'}</div>
    ${bonusLine}
    <div class="results-row ${ordered.length > 10 ? 'many' : ''}">${ordered.map((p, i) => {
      const x = r.results[p.pid] || {};
      const b = x.bonus ? `<div class="ms">🎁 ${x.bonus.correct ? '✔' : '✗'}</div>` : '<div class="ms">&nbsp;</div>';
      return `<div class="res-card pop-in ${x.correct ? '' : 'wrong'} ${typed && x.text !== null ? 'toggle' : ''}" style="animation-delay:${.3 + i * .07}s" ${typed && x.text !== null ? `data-toggle="${esc(p.pid)}" title="Click to mark right/wrong"` : ''}>
        <div class="c">${cr(p, { mood: x.correct ? 'happy' : 'sad' })}</div>
        <div class="nm">${esc(p.name)}</div>
        ${typed ? `<div class="said">${x.text == null ? '—' : '“' + esc(x.text) + '”'}</div>` : ''}
        <div class="pt">${x.correct ? '✔' : x.ms == null ? 'No answer' : '✗'}</div>
        ${b}
      </div>`;
    }).join('')}</div>
    ${typed ? '<div class="splash-sub" style="font-size:clamp(13px,1vw,18px);opacity:.8">Host: click an answer to mark it right or wrong</div>' : ''}`;
}

// ---------- music clips (uploaded audio or YouTube) ----------
let clipAudio = null, clipYT = null, clipTimer = null, clipNote = null, clipSeq = 0;
const hasClip = q => !!(q && (q.audio || q.youtube));
// Questions with music play it first by default; the editor can switch that off per question.
const listenFirst = q => !!(q && q.listenFirst !== false && q.type !== 'slide' && hasClip(q));
function clipHTML(q) { return hasClip(q) ? `<div id="clipBox" class="clip-box ${q.showVideo ? 'show' : ''}"></div>` : ''; }

// Every YouTube song still to come gets a muted, hidden player as soon as the game is open,
// so YouTube's ads play out during the lobby and earlier questions. By the time a question
// comes up its song is parked at the start point and plays straight away.
const ytPool = new Map(); // key -> ClipPlayer
let ytHolder = null;
function ytKey(q) {
  const yt = q?.youtube && parseYouTube(q.youtube);
  if (!yt || q.type === 'slide') return null;
  return { key: `${q.id}|${yt.id}|${Number(q.clipStart) || yt.start || 0}|${q.showVideo ? 1 : 0}`, id: yt.id, start: Number(q.clipStart) || yt.start || 0 };
}
function warmYouTube() {
  if (!quiz || !G) return clearYouTube();
  if (!ytHolder) { ytHolder = document.createElement('div'); ytHolder.className = 'yt-holder'; document.body.appendChild(ytHolder); }
  const keep = new Set();
  quiz.questions.forEach((q, i) => {
    const k = i >= G.qi ? ytKey(q) : null;
    if (!k) return;
    keep.add(k.key);
    if (!ytPool.has(k.key)) ytPool.set(k.key, new ClipPlayer(ytHolder, { id: k.id, start: k.start, controls: q.showVideo }));
  });
  for (const [key, cp] of ytPool) if (!keep.has(key)) { cp.destroy(); ytPool.delete(key); }
}
function clearYouTube() { for (const cp of ytPool.values()) cp.destroy(); ytPool.clear(); }

function stopClip() {
  clipSeq++;
  if (clipAudio) { clipAudio.pause(); clipAudio = null; }
  if (clipYT) { clipYT.pause(); clipYT.el.classList.remove('shown'); clipYT = null; }
  clearInterval(clipTimer);
  clearTimeout(clipNote);
  const box = $('#clipBox');
  if (box) { box.innerHTML = ''; box.classList.remove('live'); }
}

// Pause/resume: only a clip that was actually playing starts again.
let clipHeld = false;
function holdClip() {
  clipHeld = !!(clipAudio && !clipAudio.paused) || clipYT?.p?.getPlayerState?.() === 1;
  clipAudio?.pause();
  try { clipYT?.p?.pauseVideo(); } catch {}
}
function resumeClip() {
  if (!clipHeld) return;
  clipHeld = false;
  clipAudio?.play().catch(() => {});
  try { clipYT?.p?.playVideo(); } catch {}
}

// Host's replay button / R key. While the song is playing first, the question then
// appears when the replayed clip ends.
function replayClip() { playClip(G?.phase === 'listen' ? beginQuestion : null); }

// Plays the current question's clip from its start point for its length, and runs onDone
// once it finishes.
function playClip(onDone) {
  const q = cur();
  const box = $('#clipBox');
  if (!hasClip(q) || !box) return;
  stopClip();
  const seq = clipSeq;
  const len = Number(q.clipLen) || 0;
  let finished = false;
  const finish = () => {
    if (finished || seq !== clipSeq) return;
    finished = true;
    clearInterval(clipTimer);
    if (clipAudio) clipAudio.pause();
    if (clipYT) { clipYT.pause(); clipYT.el.classList.remove('shown'); }
    onDone?.();
  };

  if (q.audio) {
    const start = Number(q.clipStart) || 0;
    const a = new Audio(q.audio);
    clipAudio = a;
    a.addEventListener('loadedmetadata', () => { if (start) a.currentTime = start; a.play().catch(() => toast('Press R or 🔁 to play the clip')); }, { once: true });
    if (len) a.addEventListener('timeupdate', () => { if (a.currentTime >= start + len) finish(); });
    a.addEventListener('ended', finish);
    a.addEventListener('error', () => { toast("That song couldn't load. Showing the question", 5000); finish(); });
    a.load();
    return;
  }

  warmYouTube();
  const k = ytKey(q);
  const cp = k && ytPool.get(k.key);
  if (!cp) return toast('That YouTube link looks wrong');
  if (cp.failed) return toast("That YouTube video won't play here. Press Show question to carry on", 6000);
  clipYT = cp;
  let live = false;
  const place = () => {
    const r = box.getBoundingClientRect();
    Object.assign(cp.el.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  };
  cp.onlive = () => {
    if (seq !== clipSeq) return;
    live = true;
    clearTimeout(clipNote);
    box.classList.add('live');
    if (q.showVideo) { place(); cp.el.classList.add('shown'); }
  };
  cp.onended = finish;
  cp.onerror = () => toast("That YouTube video won't play here. Press Show question to carry on", 6000);
  if (!cp.play()) clipNote = setTimeout(() => toast('⏳ YouTube is playing an ad first (muted). The song starts as soon as it ends', 8000), 2500);
  clipTimer = setInterval(() => {
    if (!live) return;
    if (q.showVideo) place();
    if (len && cp.time() >= k.start + len) finish();
  }, 200);
}

// The final results build up slowly: everyone from last place up to 4th, one at a time, then
// 3rd on the podium, then 1st and 2nd together. Phones only show their place once it's all out.
const rankedByTotal = () => playerList().slice().sort((a, b) => b.score - a.score);
function finalScreen() {
  const ranked = rankedByTotal();
  const place = p => 1 + ranked.filter(x => x.score > p.score).length;
  const [p1, p2, p3] = ranked;
  const rest = ranked.slice(3);
  const pod = (p, n) => p ? `<div class="pod p${n} hide" data-pod="${n}">
      <div class="c">${cr(p, { mood: n === 1 ? 'happy' : '' })}</div>
      <div class="nm">${esc(p.name)}</div>
      <div class="block"><div class="place">${place(p)}</div><div class="pts"><span class="sc" data-to="${p.score}">${p.score}</span> pts</div></div>
    </div>` : '';
  const rows = rest.map(p => `<div class="board-row hide" data-pid="${esc(p.pid)}">
      <span class="rk">${place(p)}</span><span class="c">${cr(p)}</span>
      <span class="nm">${esc(p.name)}</span><span class="sc" data-to="${p.score}">${p.score}</span></div>`).join('');
  const cols = rest.length > 8 ? 2 : 1;
  const win = !p1 ? 'Game Over' : p2 && p2.score === p1.score ? "It's a tie!" : `${p1.name} Wins!`;
  return `<div class="stage final-stage">
    <h1 class="display splash-title pop-in" id="finalTitle" data-win="${esc(win)}" style="font-size:clamp(40px,5vw,100px)">Final Results</h1>
    <div class="final-wrap ${rest.length ? 'with-list' : ''}" id="finalWrap">
      ${rest.length ? `<div class="final-list ${cols > 1 ? 'two' : ''}" style="--rows:${Math.ceil(rest.length / cols)}">${rows}</div>` : ''}
      <div class="podium">${pod(p2, 2)}${pod(p1, 1)}${pod(p3, 3)}</div>
    </div>
  </div>`;
}

let finalTimers = [];
const showPlace = el => {
  if (!el.classList.contains('hide')) return;
  el.classList.remove('hide');
  el.classList.add('pop-in');
  const sc = el.querySelector('.sc');
  if (sc) countUp(sc, 0, Number(sc.dataset.to) || 0);
};
function revealFinal() {
  finalTimers.forEach(clearTimeout);
  finalTimers = [];
  if (G.finalShown) return finishFinal(false); // already revealed (e.g. redrawn after editing points)
  const at = (ms, fn) => finalTimers.push(setTimeout(fn, ms));
  let t = 1800;
  for (const el of $$('#finalWrap .board-row').reverse()) { at(t, () => { showPlace(el); sfx('reveal'); }); t += 1700; }
  const third = $('[data-pod="3"]');
  if (third) { t += 800; at(t, () => { showPlace(third); sfx('correct'); }); t += 2600; }
  for (let k = 0; k < 2600; k += 130) at(t + k, () => sfx('tick')); // drumroll before the top two
  at(t + 2800, () => finishFinal(true));
}
function finishFinal(big) {
  finalTimers.forEach(clearTimeout);
  finalTimers = [];
  if (!G || G.phase !== 'final' || !$('#finalWrap')) return;
  $$('#finalWrap .hide').forEach(showPlace);
  const title = $('#finalTitle');
  title.textContent = title.dataset.win;
  title.classList.remove('pop-in'); void title.offsetWidth; title.classList.add('pop-in');
  $('#skipBtn')?.remove();
  if (big) { sfx('fanfare'); confetti(7000); }
  if (!G.finalShown) { G.finalShown = true; changed(); }
}

// Live parts of the current screen (no full re-render, so animations keep running).
function update() {
  const ph = G.phase;
  const q = cur();
  setNet(netState);
  if (ph === 'lobby') {
    const slots = $('#slots');
    if (!slots) return;
    const players = playerList();
    const items = players.map(p => ({
      key: p.pid, sig: JSON.stringify([p.name, p.creature, p.sound, p.connected]),
      html: `<div class="slot filled pop-in ${p.connected ? '' : 'offline'}">
        <button class="btn btn-xs btn-red kick" data-kick="${esc(p.pid)}" title="Remove player">✕</button>
        <div class="cr-box">${cr(p)}</div>
        <div class="nm">${esc(p.name)}</div>
        <div class="snd">${esc(soundLabel(p.sound))}${p.connected ? '' : ' · offline'}</div>
      </div>`
    }));
    const slotCount = Math.min(MAX_PLAYERS, Math.max(10, players.length + 1));
    slots.classList.toggle('many', slotCount > 10);
    for (let i = players.length; i < slotCount; i++) items.push({ key: 'empty' + i, sig: 'e', html: `<div class="slot"><span>${i === players.length ? 'Waiting…' : ''}</span></div>` });
    syncChildren(slots, items);
    $$('[data-kick]', slots).forEach(b => b.onclick = () => kick(b.dataset.kick));
    const st = $('#lobbyStatus');
    st.textContent = players.length ? `${players.length} / ${MAX_PLAYERS} players in` : 'Waiting for players to join…';
    $('#startBtn').disabled = !players.length;
  }
  if (ph === 'question' && q && (optionCount(q) || q.type === 'type')) {
    const row = $('#answered');
    row?.classList.toggle('many', playerList().length > 10);
    if (row) syncChildren(row, playerList().map(p => {
      const done = !!G.q.answers[p.pid], bonus = !!G.q.bonus?.[p.pid];
      return { key: p.pid, sig: String(done) + bonus + p.connected, html: `<div class="who ${done ? 'pop-in' : 'waiting'}"><div class="c">${cr(p, { still: !done })}</div><div class="n">${esc(p.name)}${bonus ? ' 🎁' : ''}</div></div>` };
    }));
  }
  if (q?.type === 'buzzer' && (ph === 'question' || ph === 'reveal')) updateBuzz(q);
  if (q?.type === 'wordle' && ph === 'question') {
    const boards = $('#wdBoards');
    const blank = '-'.repeat(wordleWord(q).length);
    if (boards) syncChildren(boards, playerList().map(p => {
      const w = G.q.wordle?.[p.pid], rows = (w?.guesses || []).map(g => g.r);
      const status = w?.solved ? '✔' : rows.length >= WORDLE_TRIES ? '✗' : '';
      return { key: p.pid, sig: JSON.stringify([rows, status, p.connected]), html: `<div class="wd-board ${status ? 'done' : ''} ${w?.solved ? 'solved' : ''}">
        <div class="who"><span class="c">${cr(p, { still: !status, mood: w?.solved ? 'happy' : '' })}</span><span class="n">${esc(p.name)}</span>${status ? `<b>${status}</b>` : ''}</div>
        ${wordleMini(rows.concat(Array(WORDLE_TRIES - rows.length).fill(blank)))}</div>` };
    }));
  }
}

function soundLabel(id) {
  const s = soundById(id);
  return s ? `${s.emoji || '🔊'} ${s.name}` : '';
}

function updateBuzz(q) {
  const area = $('#buzzArea');
  if (!area) return;
  const b = G.q.buzz;
  const sig = JSON.stringify([G.phase, b, playerList().map(p => p.score)]);
  if (area.dataset.sig === sig) return;
  area.dataset.sig = sig;
  const queue = b.queue.map(x => G.players[x.pid]).filter(Boolean);
  const locked = b.locked.map(id => G.players[id]).filter(Boolean);
  let html = '';
  if (G.phase === 'reveal') {
    const w = G.reveal.winner ? G.players[G.reveal.winner] : null;
    html = w ? `<div class="buzz-winner pop-in"><div class="c">${cr(w, { mood: 'happy' })}</div><div><div class="nm">${esc(w.name)}</div><div class="sub" style="color:var(--green)">Got it!</div></div></div>`
      : `<div class="buzz-hint" style="animation:none">Nobody got it!</div>`;
  } else if (b.current) {
    const p = G.players[b.current];
    const counting = !b.timeUp && b.answerAt && Date.now() >= b.answerAt;
    const left = Math.max(0, Math.ceil(((b.answerEnds || 0) - Date.now()) / 1000));
    html = `<div class="buzz-winner pop-in"><div class="c">${cr(p, { mood: 'buzz' })}</div><div><div class="nm">${esc(p?.name || '?')}</div><div class="sub">${b.timeUp ? "⏰ Time's up!" : `${b.locked.length ? "you're up!" : 'buzzed in first!'} Answer out loud…`}</div></div>
      <div class="timer-num buzz-count ${left <= 3 ? 'hurry' : ''}" id="buzzCount" ${counting ? '' : 'hidden'}>${left}</div></div>`;
    if (b.shown) html = `<div class="answer-reveal pop-in">${esc(q.answer || '—')}</div>` + html;
    if (b.timeUp && G.phase === 'question') html += `<div class="buzz-judge pop-in"><div class="ask">Did ${esc(p?.name || 'they')} get it right?</div>
      <div class="row" style="justify-content:center;gap:16px"><button class="btn btn-green" id="tuRight">✔ Right</button><button class="btn btn-red" id="tuWrong">✗ Wrong</button></div></div>`;
  } else {
    html = `<div class="buzz-hint">${b.locked.length ? 'Anyone else? BUZZ IN!' : 'BUZZ IN!'}</div>`;
  }
  if (G.phase === 'question' && queue.length) html += `<div class="buzz-queue">Up next: ${queue.map(p => `<span class="pk">${cr(p, { still: true })}</span>${esc(p.name)}`).join(' ')}</div>`;
  if (locked.length) html += `<div class="buzz-queue" style="opacity:.8">Locked out: ${locked.map(p => esc(p.name)).join(', ')}</div>`;
  area.innerHTML = html;
  $('#tuRight') && ($('#tuRight').onclick = () => judge(true));
  $('#tuWrong') && ($('#tuWrong').onclick = () => judge(false));

  const ctl = $('#judgeCtl');
  if (ctl && G.phase === 'question') {
    // Wrong before the answer is shown lets everyone else buzz in to steal it.
    ctl.innerHTML = b.current
      ? `<span class="kbd">C / W${!b.shown && q.answer ? ' / A' : ''} keys</span>
         <button class="btn btn-sm btn-green" id="rightBtn">✔ Correct</button>
         <button class="btn btn-sm btn-red" id="wrongBtn" title="${b.shown ? 'Answer is showing, so this ends the question' : 'Others can buzz in to steal'}">✗ Wrong${b.shown ? '' : ' (steal)'}</button>
         ${!b.shown && q.answer ? `<button class="btn btn-sm btn-yellow" id="showAnsBtn" title="Shows the answer on the big screen. After this, Wrong ends the question">👁 Show Answer</button>` : ''}`
      : `<span class="kbd">P = peek answer</span><button class="btn btn-sm btn-white" id="noneBtn">Reveal answer</button>`;
    $('#rightBtn') && ($('#rightBtn').onclick = () => judge(true));
    $('#wrongBtn') && ($('#wrongBtn').onclick = () => judge(false));
    $('#noneBtn') && ($('#noneBtn').onclick = revealBuzzNone);
    $('#showAnsBtn') && ($('#showAnsBtn').onclick = showBuzzAnswer);
  }
}

// The scoreboard ranks this round's points only (delta = points since the round began).
// Totals stay hidden until the final results.
// Slides set to "award points": the host clicks a player to give them the points
// (click them again to take it back, or someone else to move it).
function awardHTML(q) {
  const worth = num(q.award, 0);
  if (worth <= 0 || !G.q) return '';
  return `<div class="award-box pop-in"><div class="award-tag">🏅 Click a player to award ${worth} points</div>
    <div class="award-row">${playerList().map(p => {
      const won = G.q.award === p.pid;
      return `<button class="award-pk ${won ? 'won' : ''}" data-award="${esc(p.pid)}"><span class="c">${cr(p, { still: !won, mood: won ? 'happy' : '' })}</span><span class="nm">${esc(p.name)}</span>${won ? `<span class="plus">+${worth}</span>` : ''}</button>`;
    }).join('')}</div></div>`;
}
function awardSlide(pid) {
  const q = cur(), worth = num(q?.award, 0);
  if (G.phase !== 'question' || q?.type !== 'slide' || worth <= 0 || !G.players[pid]) return;
  const give = (id, d) => { const p = G.players[id]; if (p) { p.score += d; p.delta = (p.delta || 0) + d; } };
  if (G.q.award) give(G.q.award, -worth);
  G.q.award = G.q.award === pid ? null : pid;
  if (G.q.award) { give(pid, worth); sfx('correct'); }
  G.roundScored = true; // so these points get a scoreboard at the end of the round
  renderedKey = '';
  changed();
}

// Rows are revealed from last place up, one at a time, then 1st and 2nd together.
// Once a round's board has been revealed, redrawing it (e.g. after editing points) shows it all at once.
let boardShown = -1;
function animateBoard() {
  const board = $('#board');
  const pts = p => p.delta || 0;
  const ranked = playerList().sort((a, b) => pts(b) - pts(a));
  board.innerHTML = ranked.map(p => {
    const rank = 1 + ranked.filter(x => pts(x) > pts(p)).length;
    return `<div class="board-row r${rank}" data-pid="${esc(p.pid)}">
      <span class="rk">${rank}</span><span class="c">${cr(p, { mood: pts(p) > 0 ? 'happy' : '' })}</span>
      <span class="nm">${esc(p.name)}</span>
      <span class="sc">${pts(p)}</span></div>`;
  }).join('');
  const rows = $$('.board-row', board);
  if (!rows.length || boardShown === G.qi) return;
  boardShown = G.qi;
  rows.forEach(el => el.classList.add('hide'));
  const steps = rows.slice(2).reverse().map(el => [el]).concat([rows.slice(0, 2)]);
  let t = 900;
  steps.forEach((els, i) => {
    const top = i === steps.length - 1;
    if (top && i) t += 1200; // a longer pause before the top two
    setTimeout(() => {
      if (!board.isConnected) return;
      for (const el of els) {
        el.classList.remove('hide');
        el.classList.add('pop-in');
        countUp(el.querySelector('.sc'), 0, pts(G.players[el.dataset.pid] || {}));
      }
      sfx(top ? 'fanfare' : 'reveal');
      if (top) confetti(3000);
    }, t);
    t += 1400;
  });
}

function countUp(el, from, to) {
  const t0 = performance.now(), dur = 900;
  (function f(t) {
    const k = Math.min(1, (t - t0) / dur);
    el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(f);
  })(t0);
}
