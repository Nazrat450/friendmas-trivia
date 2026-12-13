import { PEER_PREFIX, NAME_MAX } from './config.js';
import { Peer } from './net.js';
import { $, $$, esc, toast, rid, ordinal, keepAwake, applyBg, bgEdgeColor } from './util.js';
import { creatureSVG, randomCreature } from './creature.js';
import { loadSounds, playSound, primeSound } from './sounds.js';
import { SHAPES, WORDLE_TRIES } from './stage.js';
import { avatarHTML, usePhotos, photoFromFile } from './avatar.js';

const app = $('#app');
const SESSION = 'fm_play';

let pid = sessionStorage.getItem('fm_pid');
if (!pid) { pid = rid(16); sessionStorage.setItem('fm_pid', pid); }

let me = JSON.parse(sessionStorage.getItem(SESSION) || 'null') || {
  code: '', name: localStorage.getItem('fm_name') || '', creature: null, sound: '',
};
let peer = null, conn = null;
let S = null;               // latest state from the host
let sounds = [];
let wantConnected = false;  // false after kick / game end
let viewSig = '';
let shownAt = {};           // question key -> performance.now() when first shown
let deadline = null;        // performance.now() when the timer hits 0
let pendingAnswer = null;   // { key, choice } sent but not yet confirmed
let pendingBuzz = null;
let buzzSoundFor = null;     // question key we already played our buzzer sound for
let reconnectTimer = null;
let joinError = '';
let pendingBonus = null;     // { key, value } bonus answer sent but not yet confirmed
let pendingGuess = null;     // { key, n, w } Wordle guess sent but not yet coloured by the host
let wd = { key: null, typed: '', shown: 0 }; // Wordle: letters typed in the current row
me.photo = me.photo || localStorage.getItem('fm_photo') || '';

// This phone's own icon (the host never sends photos back, to keep updates small).
const selfAvatar = p => ({ name: p?.name || me.name, photo: me.photo, creature: p?.creature || me.creature });
async function useSelfie(file, after) {
  if (!file) return;
  try {
    me.photo = await photoFromFile(file);
    try { localStorage.setItem('fm_photo', me.photo); } catch {}
    saveMe();
    after?.();
  } catch (e) { toast(e.message); }
}

const takenCreatures = () => (S?.players || []).filter(p => p.pid !== pid).map(p => p.creature?.name).filter(Boolean);
const saveMe = () => sessionStorage.setItem(SESSION, JSON.stringify(me));

// ============================================================ boot
(async function boot() {
  sounds = await loadSounds();
  const urlCode = new URLSearchParams(location.search).get('code');
  if (urlCode) me.code = urlCode.toUpperCase().slice(0, 4);
  if (me.code && me.joinedCode === me.code) connect(); // reload mid-game: hop straight back in
  else showJoin();
})();

// ============================================================ join screen
function showJoin(err = '') {
  viewSig = '';
  app.innerHTML = `<div class="phone">
    <h1 class="logo">FriendMas<span class="l2">Trivia</span></h1>
    <form class="card tilt-l" id="joinForm" style="display:flex;flex-direction:column;gap:14px" autocomplete="off">
      <div><label class="lbl" for="code">Room code</label>
        <input class="input input-code" id="code" maxlength="4" inputmode="text" autocapitalize="characters" spellcheck="false" placeholder="ABCD" value="${esc(me.code)}"></div>
      <div><label class="lbl" for="name">Your name</label>
        <input class="input" id="name" maxlength="${NAME_MAX}" placeholder="Enter your name" value="${esc(me.name)}" autocapitalize="words"></div>
      <div class="err" id="err">${esc(err)}</div>
      <button class="btn btn-pink btn-block btn-huge" id="playBtn" type="submit">Play!</button>
    </form>
    <div class="footer-links"><a href="host.html">🖥️ Host a game</a><a href="admin.html">✏️ Admin</a></div>
  </div>`;
  const code = $('#code'), name = $('#name');
  code.addEventListener('input', () => { code.value = code.value.toUpperCase().replace(/[^A-Z]/g, ''); });
  (me.code.length === 4 ? name : code).focus();
  $('#joinForm').onsubmit = e => {
    e.preventDefault();
    const c = code.value.trim().toUpperCase(), n = name.value.replace(/\s+/g, ' ').trim();
    if (c.length !== 4) return $('#err').textContent = 'Room codes are 4 letters';
    if (!n) return $('#err').textContent = 'Pick a name!';
    me.code = c; me.name = n.slice(0, NAME_MAX);
    localStorage.setItem('fm_name', me.name);
    saveMe();
    $('#playBtn').disabled = true;
    $('#playBtn').textContent = 'Finding room…';
    connect();
  };
}

// ============================================================ networking
function connect() {
  wantConnected = true;
  clearTimeout(reconnectTimer);
  if (!peer || peer.destroyed) {
    peer = new Peer({ debug: 1 });
    peer.on('open', openConn);
    peer.on('error', err => {
      console.warn('peer error', err.type);
      if (err.type === 'peer-unavailable') {
        if (S) return scheduleReconnect(); // host is probably reloading
        wantConnected = false;
        me.joinedCode = null; saveMe();
        showJoin(`Couldn't find room ${me.code}. Check the code!`);
      } else if (['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected'].includes(err.type)) scheduleReconnect();
    });
    peer.on('disconnected', () => { if (wantConnected && !peer.destroyed) setTimeout(() => { try { peer.reconnect(); } catch {} }, 1000); });
  } else if (peer.open) openConn();
}

function openConn() {
  if (!wantConnected) return;
  try { conn?.close(); } catch {}
  const c = peer.connect(PEER_PREFIX + me.code, { reliable: true });
  conn = c;
  const failTimer = setTimeout(() => { if (!c.open && conn === c) { if (S) scheduleReconnect(); else { wantConnected = false; showJoin(`Couldn't reach room ${me.code}.`); } } }, 12000);
  c.on('open', () => { clearTimeout(failTimer); setOverlay(false); c.send({ t: 'hello', pid }); });
  c.on('data', onMessage);
  c.on('close', () => { if (conn === c) scheduleReconnect(); });
  c.on('error', () => { if (conn === c) scheduleReconnect(); });
}

function scheduleReconnect() {
  if (!wantConnected) return;
  setOverlay(true);
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    if (!wantConnected) return;
    if (!peer || peer.destroyed) connect();
    else if (peer.disconnected) { try { peer.reconnect(); } catch { peer.destroy(); connect(); } }
    else openConn();
  }, 2500);
}

function send(msg) { if (conn?.open) conn.send(msg); }

function onMessage(m) {
  if (!m || typeof m !== 'object') return;
  if (m.t === 'state') {
    S = m.s;
    deadline = S.paused ? null // the countdown stands still; the next state after resuming restarts it
      : S.q && S.q.remaining !== null && S.phase === 'question' ? performance.now() + S.q.remaining
      : S.phase === 'bonus' && S.bonus && S.bonus.remaining !== null ? performance.now() + S.bonus.remaining : null;
    onState();
  }
  else if (m.t === 'bgImg') { bgImgs[m.id] = typeof m.data === 'string' && m.data.startsWith('data:image/') ? m.data : ''; syncBg(); }
  else if (m.t === 'error') {
    joinError = m.msg;
    if (m.field === 'sound') me.sound = '';
    if (m.field === 'creature') { me.creature = randomCreature(takenCreatures()); saveMe(); }
    viewSig = '';
    onState();
    toast(m.msg);
  } else if (m.t === 'wordleBad') {
    if (pendingGuess?.key !== m.key || pendingGuess.n !== m.n) return;
    wd.typed = pendingGuess.w;
    pendingGuess = null;
    viewSig = ''; onState();
    toast('Not in the word list');
    shake();
  } else if (m.t === 'kicked') { leave('You were removed from the game.'); }
  else if (m.t === 'ended') { leave('The host ended the game. Thanks for playing!'); }
}

function leave(msg) {
  wantConnected = false;
  me.joinedCode = null; saveMe();
  try { conn?.close(); } catch {}
  S = null;
  syncPaused();
  syncBg();
  showJoin(msg);
}

function setOverlay(on) {
  let o = $('#reconnect');
  if (on && !o && S) {
    o = document.createElement('div');
    o.id = 'reconnect';
    o.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:100;background:var(--ink);color:#fff;padding:8px 16px;border-radius:99px;font-weight:700';
    o.textContent = 'Reconnecting…';
    document.body.appendChild(o);
  } else if (!on && o) o.remove();
}

// ============================================================ state → screen
// Same background as the big screen. Pictures arrive separately, once each (see bgReq on the host);
// until one has arrived the background stays as it was.
const bgLayer = $('#bg');
const bgImgs = {};          // picture id -> data URL ('' while waiting)
let bgSig = '';
function syncBg() {
  let b = S?.bg || null;
  if (b?.kind === 'image' && b.id) {
    if (!(b.id in bgImgs)) { bgImgs[b.id] = ''; send({ t: 'bgReq', id: b.id }); }
    if (!bgImgs[b.id]) return;
    b = { kind: 'image', value: bgImgs[b.id] };
  }
  const sig = JSON.stringify(b);
  if (sig === bgSig) return;
  bgSig = sig;
  applyBg(bgLayer, b);
  // Match the page colour (and the browser's toolbar tint) behind the background layer.
  const edge = bgEdgeColor(b);
  document.documentElement.style.background = document.body.style.background = edge;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', edge);
}

// Paused: cover the screen (without redrawing it, so a half-typed answer survives).
function syncPaused() {
  const on = !!(S?.paused && S.joined);
  let v = $('#pausedVeil');
  if (on && !v) {
    v = document.createElement('div');
    v.id = 'pausedVeil';
    v.className = 'pause-veil phone-veil';
    v.innerHTML = '<h2 class="display status-title">⏸ Paused</h2><p class="status-sub">The host paused the game</p>';
    document.body.appendChild(v);
  } else if (!on && v) v.remove();
}

function onState() {
  syncPaused();
  syncBg();
  if (!S) return;
  const joined = S.joined;
  if (joined && me.joinedCode !== me.code) { me.joinedCode = me.code; saveMe(); keepAwake(); }
  if (S.q && !shownAt[S.q.key]) shownAt[S.q.key] = performance.now();
  if (pendingAnswer && (S.q?.key !== pendingAnswer.key || S.myAnswer !== null)) pendingAnswer = S.myAnswer !== null ? null : pendingAnswer;

  // We were first to buzz: play our sound on the phone too.
  if (S.phase === 'question' && S.buzz?.current === pid && buzzSoundFor !== S.q?.key) {
    buzzSoundFor = S.q.key;
    playSound(myPlayer()?.sound);
  }

  const v = joined ? gameView() : setupView();
  const sig = v.sig + '|' + (joined ? topSig() : '');
  if (sig !== viewSig) {
    viewSig = sig;
    app.innerHTML = `<div class="phone">${joined ? topHTML() : ''}<div class="phone-screen">${v.html}</div></div>`;
    v.after?.();
  }
}

const myPlayer = () => S?.players.find(p => p.pid === pid);
// Totals stay secret until the big screen has revealed the final results.
const showScore = () => S?.phase === 'final' && S.finalShown;
const topSig = () => { const p = myPlayer(); return p ? JSON.stringify([p.name, showScore() && p.score, p.creature, me.photo.length]) : ''; };
function topHTML() {
  const p = myPlayer();
  if (!p) return '';
  return `<div class="phone-top"><span class="mini-cr">${avatarHTML(selfAvatar(p), { still: true })}</span><span class="nm">${esc(p.name)}</span><span class="sc">${showScore() ? p.score : ''}</span></div>`;
}

// ---------- creature + sound setup (before joining) ----------
function setupView() {
  // Each creature belongs to one player: roll again if ours got taken while we were choosing.
  if (!me.creature?.name || takenCreatures().includes(me.creature.name)) { me.creature = randomCreature(takenCreatures(), me.creature); saveMe(); }
  const taken = new Set(S.players.filter(p => p.pid !== pid).map(p => p.sound));
  if (me.sound && taken.has(me.sound)) me.sound = '';
  const sig = 'setup' + JSON.stringify([me.creature, me.photo.length, me.sound, [...taken], joinError, S.full]);
  if (S.full) return { sig, html: `<div class="card center"><h2>Room ${esc(S.code)} is full 😢</h2><p>Ask the host to make some room.</p></div>` };
  return {
    sig,
    html: `
      ${usePhotos ? `
      <h2 class="display status-title" style="font-size:34px">${me.photo ? 'Looking good!' : 'Take a selfie!'}</h2>
      <div class="big-creature" id="bigCr">${avatarHTML(selfAvatar(), { mood: me.photo ? 'happy' : '' })}</div>
      <label class="btn btn-sm btn-cyan" style="align-self:center;cursor:pointer">📸 ${me.photo ? 'Retake selfie' : 'Take a selfie'}<input type="file" accept="image/*" capture="user" id="selfieIn" hidden></label>
      <p class="status-sub" style="margin:0">${me.photo ? 'This is your icon for the game' : "It's your icon for the game (skip it and you'll get your initial)"}</p>` : `
      <h2 class="display status-title" style="font-size:34px">Meet your creature!</h2>
      <div class="big-creature" id="bigCr">${creatureSVG(me.creature, { mood: 'happy' })}</div>
      ${me.creature.name ? `<p class="cr-name">You're <b>${esc(/^[aeiou]/i.test(me.creature.name) ? 'an' : 'a')} ${esc(me.creature.name)}</b>!</p>` : ''}
      <button class="btn btn-sm btn-cyan" id="reroll" style="align-self:center">🎲 Give me another</button>`}
      <div class="card" style="padding:14px">
        <label class="lbl">Pick your buzzer sound <span class="muted" style="text-transform:none;letter-spacing:0">(tap to hear it)</span></label>
        <div class="sound-grid">${sounds.map(s => `<button class="sound-btn ${s.id === me.sound ? 'sel' : ''} ${taken.has(s.id) ? 'taken' : ''}" data-sound="${esc(s.id)}" ${taken.has(s.id) ? 'disabled' : ''}>
          <span class="em">${s.emoji || '🔊'}</span>${esc(s.name)}</button>`).join('')}</div>
      </div>
      <div class="err center" style="color:#fff;text-shadow:0 2px 0 var(--ink)">${esc(joinError)}</div>
      <button class="btn btn-pink btn-block btn-huge" id="ready" ${me.sound ? '' : 'disabled'}>${me.sound ? "I'm Ready!" : 'Pick a sound ☝️'}</button>`,
    after() {
      $('#reroll') && ($('#reroll').onclick = () => { me.creature = randomCreature(takenCreatures(), me.creature); saveMe(); viewSig = ''; onState(); });
      $('#selfieIn') && ($('#selfieIn').onchange = e => useSelfie(e.target.files[0], () => { viewSig = ''; onState(); }));
      $$('[data-sound]').forEach(b => b.onclick = () => {
        me.sound = b.dataset.sound; saveMe(); playSound(me.sound);
        $$('.sound-btn').forEach(x => x.classList.toggle('sel', x === b));
        const r = $('#ready'); r.disabled = false; r.textContent = "I'm Ready!";
      });
      $('#ready').onclick = () => {
        joinError = '';
        primeSound(me.sound);
        $('#ready').disabled = true; $('#ready').textContent = 'Joining…';
        send({ t: 'join', pid, name: me.name, creature: me.creature, sound: me.sound, photo: usePhotos && me.photo ? me.photo : undefined });
      };
    }
  };
}

// ---------- in-game views ----------
function gameView() {
  const p = myPlayer();
  const cr = mood => `<div class="big-creature">${avatarHTML(selfAvatar(p), { mood })}</div>`;
  const ph = S.phase;

  if (ph === 'lobby') {
    return {
      sig: 'lobby' + S.players.length + JSON.stringify(p?.creature) + me.photo.length,
      html: `${cr('happy')}
        <h2 class="display status-title">You're in!</h2>
        <p class="status-sub">Waiting for the host to start…<br>${S.players.length} player${S.players.length === 1 ? '' : 's'} so far</p>
        ${usePhotos
          ? `<label class="btn btn-sm btn-white" style="align-self:center;cursor:pointer">📸 Retake selfie<input type="file" accept="image/*" capture="user" id="selfieIn" hidden></label>`
          : `<button class="btn btn-sm btn-white" id="reroll" style="align-self:center">🎲 New creature</button>`}
        <button class="btn btn-sm btn-red" id="leaveBtn" style="align-self:center">🚪 Leave game</button>`,
      after() {
        $('#leaveBtn').onclick = () => { $('#leaveBtn').disabled = true; send({ t: 'leave' }); setTimeout(() => leave('You left the game.'), 300); };
        $('#reroll') && ($('#reroll').onclick = () => { me.creature = randomCreature(takenCreatures(), me.creature); saveMe(); send({ t: 'profile', creature: me.creature }); });
        $('#selfieIn') && ($('#selfieIn').onchange = e => useSelfie(e.target.files[0], () => { send({ t: 'profile', photo: me.photo }); viewSig = ''; onState(); }));
      }
    };
  }
  if (ph === 'intro') return { sig: 'intro', html: `${cr('happy')}<h2 class="display status-title">Get ready!</h2><p class="status-sub">${esc(S.title)}</p>` };

  if (ph === 'listen') {
    return {
      sig: 'listen' + S.qi,
      html: `<div class="listen-notes"><span>♪</span><span>♫</span><span>♪</span></div>
        <h2 class="display status-title">Listen closely!</h2>
        <p class="status-sub">${esc(S.listenLabel || 'Music round')} · question ${S.qnum} of ${S.qtotal}<br>It shows up here when the music stops</p>`
    };
  }

  if (ph === 'question' && S.q) {
    const q = S.q;
    if (q.type === 'slide') return q.round
      ? { sig: 'round' + q.key, html: `${cr('happy')}<h2 class="display status-title">🏁 ${esc(q.text || 'New round!')}</h2><p class="status-sub">Eyes on the big screen!</p>` }
      : { sig: 'slide' + q.key, html: `${cr('')}<h2 class="display status-title">👀 Eyes on the big screen!</h2>` };
    if (q.type === 'buzzer') return buzzerView(q, p);
    if (q.type === 'wordle') return wordleView(q);
    if (S.bonus && S.myAnswer !== null) return bonusView(cr);
    if (q.type === 'type') return typeView(q, cr);
    const answered = S.myAnswer !== null ? S.myAnswer : (pendingAnswer?.key === q.key ? pendingAnswer.choice : null);
    if (answered !== null) {
      return {
        sig: 'locked' + q.key + answered,
        html: `<div class="q-phone">${esc(q.text)}</div>
          <div class="answer-grid n1"><div class="ans-btn o${answered}" style="min-height:110px"><span class="shape">${SHAPES[answered]}</span>${esc(q.options[answered])}</div></div>
          <h2 class="display status-title">Locked in! 🔒</h2><p class="status-sub">Waiting for everyone else…</p>`
      };
    }
    if (deadline !== null && deadline - performance.now() <= 0) return { sig: 'late' + q.key, html: `${cr('sad')}<h2 class="display status-title">Time's up!</h2>` };
    return {
      sig: 'q' + q.key,
      html: `<div class="timer-pill ${deadline === null ? 'hidden' : ''}" id="ptimer">…</div>
        <div class="q-phone">${esc(q.text)}</div>
        ${S.hasBonus ? '<div class="bonus-tag">🎁 Answer to unlock a bonus question</div>' : ''}
        <div class="answer-grid n${q.options.length}">${q.options.map((o, i) => `<button class="ans-btn o${i}" data-choice="${i}"><span class="shape">${SHAPES[i]}</span>${esc(o)}</button>`).join('')}</div>`,
      after() {
        $$('[data-choice]').forEach(b => b.onclick = () => {
          const choice = Number(b.dataset.choice);
          pendingAnswer = { key: q.key, choice };
          navigator.vibrate?.(40);
          send({ t: 'answer', key: q.key, choice, ms: Math.round(performance.now() - shownAt[q.key]) });
          viewSig = ''; onState();
        });
      }
    };
  }

  if (ph === 'bonus') {
    if (S.bonus) return bonusView(cr);
    return { sig: 'bwait' + S.bonusFor, html: `${cr('')}<h2 class="display status-title">🎁 Bonus!</h2><p class="status-sub">${esc(S.bonusFor)} is answering a bonus question…</p>` };
  }

  if (ph === 'reveal' && S.reveal && S.q) {
    const r = S.reveal, mine = r.mine || {};
    if (S.q.type === 'wordle') {
      const guesses = S.myWordle?.guesses || [];
      return {
        sig: 'rv' + S.q.key + mine.correct,
        html: `${mine.correct ? `<div class="result-banner good pop-in">Solved in ${mine.tries}!</div>` : `<div class="result-banner ${guesses.length ? 'bad' : 'meh'} pop-in">${guesses.length ? 'Not this time!' : 'No guesses!'}</div>`}
          <p class="status-sub">The word was</p>
          <div class="wd-grid" style="--len:${r.correctText.length}">${wdRow(r.correctText, 'g'.repeat(r.correctText.length), r.correctText.length)}</div>
          ${guesses.length ? `<div class="wd-grid small" style="--len:${r.correctText.length}">${guesses.map(g => wdRow(g.w, g.r, g.w.length)).join('')}</div>` : ''}`
      };
    }
    if (S.q.type === 'buzzer') {
      const w = S.players.find(x => x.pid === r.winner);
      let html;
      if (r.winner === pid) html = `<div class="result-banner good pop-in">You got it!</div>${cr('happy')}`;
      else if (mine.locked) html = `<div class="result-banner bad pop-in">Nope!</div>${cr('sad')}`;
      else html = `<div class="result-banner meh pop-in">${w ? `${esc(w.name)} got it!` : 'Nobody got it!'}</div>${cr('')}`;
      if (r.correctText) html += `<p class="status-sub">Answer: <b>${esc(r.correctText)}</b></p>`;
      html += bonusResult(r, mine);
      return { sig: 'rv' + S.q.key + JSON.stringify(mine.bonus || null), html };
    }
    let html;
    const said = mine.text ? `<p class="status-sub">You said: <b>“${esc(mine.text)}”</b></p>` : '';
    if (mine.correct) html = `<div class="result-banner good pop-in">Correct!</div>${cr('happy')}`;
    else if (mine.ms === null || mine.ms === undefined) html = `<div class="result-banner meh pop-in">Too slow!</div>${cr('sad')}<p class="status-sub">Answer: <b>${esc(r.correctText)}</b></p>`;
    else html = `<div class="result-banner bad pop-in">Wrong!</div>${cr('sad')}<p class="status-sub">Answer: <b>${esc(r.correctText)}</b></p>`;
    if (S.q.type === 'type') html += said;
    html += bonusResult(r, mine);
    return { sig: 'rv' + S.q.key + JSON.stringify(mine), html };
  }

  // The big screen reveals each round's places one by one, so phones don't give them away.
  if (ph === 'scores') return { sig: 'sc' + S.qi, html: `${cr('')}<div class="result-banner meh pop-in">Round over!</div><p class="status-sub">Eyes on the big screen 👀</p>` };
  if (ph === 'final' && !S.finalShown) return { sig: 'fwait', html: `${cr('')}<h2 class="display status-title">🥁 Final results!</h2><p class="status-sub">Eyes on the big screen 👀</p>` };
  if (ph === 'final') {
    const score = p?.score ?? 0;
    const place = 1 + S.players.filter(x => x.score > score).length;
    const last = place === S.players.length && S.players.length > 1;
    return {
      sig: ph + S.qi + place + score,
      html: `<h2 class="display status-title">${place === 1 ? '🏆 You win!' : 'Game over!'}</h2>
        ${cr(place === 1 ? 'happy' : last ? 'sad' : '')}
        <div class="result-banner ${place === 1 ? 'good' : 'meh'} pop-in">${ordinal(place)} place<span class="pts">${score} pts</span></div>
        <p class="status-sub">Thanks for playing! 🎉</p>`
    };
  }
  return { sig: 'wait' + ph, html: `${cr('')}<p class="status-sub">Hang tight…</p>` };
}

const bonusResult = (r, mine) => (mine.bonus
  ? `<p class="status-sub">🎁 Bonus: ${mine.bonus.correct ? '<b>correct!</b> ✔' : `wrong ✗ · it was <b>${esc(r.bonusText || '')}</b>`}</p>`
  : '');

// The bonus question: shown once you've answered, on the same countdown (or, after winning a
// buzzer question, on its own timer).
function bonusView(cr) {
  const b = S.bonus;
  const sent = S.myBonus !== null && S.myBonus !== undefined ? S.myBonus : (pendingBonus?.key === b.key ? pendingBonus.value : null);
  if (sent !== null) return { sig: 'bdone' + b.key, html: `${cr('happy')}<h2 class="display status-title">Locked in! 🔒</h2><p class="status-sub">🎁 Bonus answered · waiting for everyone else…</p>` };
  if (deadline !== null && deadline - performance.now() <= 0) return { sig: 'blate' + b.key, html: `${cr('sad')}<h2 class="display status-title">Time's up!</h2>` };
  const head = `<div class="timer-pill ${deadline === null ? 'hidden' : ''}" id="ptimer">…</div>
    <div class="bonus-tag big">🎁 Bonus question! +${b.points}</div>
    <div class="q-phone">${esc(b.text)}</div>`;
  const lock = value => {
    pendingBonus = { key: b.key, value };
    navigator.vibrate?.(40);
    send({ t: 'bonus', key: b.key, ...(typeof value === 'string' ? { text: value } : { choice: value }) });
    viewSig = ''; onState();
  };
  if (b.type === 'type') {
    return {
      sig: 'bq' + b.key,
      html: head + `<form id="bonusForm" class="card" style="display:flex;flex-direction:column;gap:12px;padding:14px" autocomplete="off">
        <input class="input" id="bonusIn" maxlength="140" placeholder="Type your answer…" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="send">
        <button class="btn btn-pink btn-block" type="submit">Lock it in!</button></form>`,
      after() {
        const inp = $('#bonusIn');
        setTimeout(() => inp.focus(), 60);
        $('#bonusForm').onsubmit = e => {
          e.preventDefault();
          const text = inp.value.replace(/\s+/g, ' ').trim();
          if (!text) return inp.focus();
          inp.blur();
          lock(text);
        };
      }
    };
  }
  return {
    sig: 'bq' + b.key,
    html: head + `<div class="answer-grid n${b.options.length}">${b.options.map((o, i) => `<button class="ans-btn o${i}" data-bchoice="${i}"><span class="shape">${SHAPES[i]}</span>${esc(o)}</button>`).join('')}</div>`,
    after() { $$('[data-bchoice]').forEach(btn => btn.onclick = () => lock(Number(btn.dataset.bchoice))); }
  };
}

function typeView(q, cr) {
  const answered = S.myAnswer !== null ? S.myAnswer : (pendingAnswer?.key === q.key ? pendingAnswer.text : null);
  if (answered !== null) {
    return {
      sig: 'tlocked' + q.key,
      html: `${cr('')}<h2 class="display status-title">Locked in! 🔒</h2>
        <div class="q-phone">“${esc(answered)}”</div><p class="status-sub">Waiting for everyone else…</p>`
    };
  }
  if (deadline !== null && deadline - performance.now() <= 0) return { sig: 'late' + q.key, html: `${cr('sad')}<h2 class="display status-title">Time's up!</h2>` };
  const lyric = q.category === 'lyrics';
  return {
    sig: 'tq' + q.key,
    html: `<div class="timer-pill ${deadline === null ? 'hidden' : ''}" id="ptimer">…</div>
      <div class="q-type-tag" style="align-self:center">${['lyrics', 'song', 'artist'].includes(q.category) ? '🎵 ' : ''}${esc(q.label || 'Type your answer')}</div>
      <div class="q-phone">${esc(q.text)}${lyric && !/(\.\.\.|…)\s*$/.test(q.text) ? ' …' : ''}</div>
      ${S.hasBonus ? '<div class="bonus-tag">🎁 Answer to unlock a bonus question</div>' : ''}
      <form id="typeForm" class="card" style="display:flex;flex-direction:column;gap:12px;padding:14px" autocomplete="off">
        <input class="input" id="typeIn" maxlength="140" placeholder="${lyric ? 'Type the next line…' : 'Type your answer…'}" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="send">
        <button class="btn btn-pink btn-block" type="submit">Lock it in!</button>
      </form>`,
    after() {
      const inp = $('#typeIn');
      setTimeout(() => inp.focus(), 60);
      $('#typeForm').onsubmit = e => {
        e.preventDefault();
        const text = inp.value.replace(/\s+/g, ' ').trim();
        if (!text) return inp.focus();
        pendingAnswer = { key: q.key, text };
        navigator.vibrate?.(40);
        send({ t: 'answer', key: q.key, text, ms: Math.round(performance.now() - shownAt[q.key]) });
        inp.blur();
        viewSig = ''; onState();
      };
    }
  };
}

function buzzerView(q, p) {
  const b = S.buzz || { queue: [], locked: [] };
  const cr = mood => `<div class="big-creature" style="width:min(40vw,160px);height:min(40vw,160px)">${avatarHTML(selfAvatar(p), { mood })}</div>`;
  const current = S.players.find(x => x.pid === b.current);
  const myPos = b.queue.indexOf(pid);
  const pending = pendingBuzz === q.key && b.current !== pid && myPos < 0 && !b.locked.includes(pid);
  if (b.current === pid) return { sig: 'bz-up' + q.key, html: `${cr('buzz')}<div class="result-banner good pop-in">You're up!</div><h2 class="display status-title">Say your answer out loud!</h2>` };
  if (b.locked.includes(pid)) return { sig: 'bz-lock' + q.key, html: `${cr('sad')}<div class="result-banner bad pop-in">Locked out</div><p class="status-sub">${current ? `${esc(current.name)} is answering…` : 'Better luck next time!'}</p>` };
  if (myPos >= 0 || pending) return { sig: 'bz-q' + q.key + myPos + (current?.pid || ''), html: `${cr('')}<h2 class="display status-title">Buzzed!</h2><p class="status-sub">${current ? `${esc(current.name)} is answering…<br>` : ''}${myPos >= 0 ? `You're #${myPos + 1} in line` : 'Waiting…'}</p>` };
  return {
    sig: 'bz' + q.key + (current?.pid || ''),
    html: `<div class="q-phone">${esc(q.text)}</div>
      ${current ? `<p class="status-sub">${esc(current.name)} is answering… buzz to get in line!</p>` : ''}
      <div class="buzz-wrap"><button class="buzz-btn" id="buzz">BUZZ!</button></div>`,
    after() {
      const btn = $('#buzz');
      const go = e => {
        e.preventDefault();
        if (pendingBuzz === q.key) return;
        pendingBuzz = q.key;
        primeSound(myPlayer()?.sound);
        btn.classList.add('hit');
        navigator.vibrate?.([60, 30, 60]);
        send({ t: 'buzz', key: q.key, ms: Math.round(performance.now() - shownAt[q.key]) });
        setTimeout(() => { viewSig = ''; onState(); }, 150);
      };
      btn.addEventListener('pointerdown', go);
    }
  };
}

// ---------- Wordle ----------
// Typing stays on the phone until Enter; the host checks the guess is a real word and colours it.
const KB_ROWS = ['QWERTYUIOP', 'ASDFGHJKL', '+ZXCVBNM-']; // + = Enter, - = delete
const wdTiles = (letters, marks, len) => Array.from({ length: len }, (_, i) => `<span class="wd-t ${marks ? marks[i] : letters[i] ? 'on' : ''}" ${marks ? `style="animation-delay:${i * .2}s"` : ''}>${esc(letters[i] || '')}</span>`).join('');
const wdRow = (letters, marks, len, cls = '') => `<div class="wd-row ${cls}">${wdTiles(letters, marks, len)}</div>`;
const shake = () => { const r = $('#wdNow'); if (!r) return; r.classList.remove('shake'); void r.offsetWidth; r.classList.add('shake'); };

function wordleView(q) {
  const mine = S.myWordle || { guesses: [], solved: false };
  const len = q.len || 5, n = mine.guesses.length;
  if (wd.key !== q.key) wd = { key: q.key, typed: '', shown: n };
  if (pendingGuess && (pendingGuess.key !== q.key || n > pendingGuess.n)) pendingGuess = null;
  const late = deadline !== null && deadline - performance.now() <= 0;
  const over = mine.solved || n >= WORDLE_TRIES || late;
  const fresh = wd.shown; // rows from here on are new: flip them in
  wd.shown = n;
  const rows = mine.guesses.map((g, i) => wdRow(g.w, g.r, len, i >= fresh ? 'flip' : ''));
  if (!over) rows.push(pendingGuess ? wdRow(pendingGuess.w, null, len, 'wait') : `<div class="wd-row" id="wdNow">${wdTiles(wd.typed, null, len)}</div>`);
  while (rows.length < WORDLE_TRIES) rows.push(wdRow('', null, len));
  // Keyboard colours: the best each letter has had (green beats yellow beats grey).
  const best = {}, rank = { g: 3, y: 2, b: 1 };
  mine.guesses.forEach(g => [...g.w].forEach((c, i) => { if (rank[g.r[i]] > (rank[best[c]] || 0)) best[c] = g.r[i]; }));
  const kb = KB_ROWS.map(r => `<div class="wd-kr">${[...r].map(k => k === '+' ? '<button class="wd-k wide" data-k="Enter">Enter</button>'
    : k === '-' ? '<button class="wd-k wide" data-k="Backspace">⌫</button>'
    : `<button class="wd-k ${best[k] || ''}" data-k="${k}">${k}</button>`).join('')}</div>`).join('');
  const done = mine.solved ? `🎉 Solved in ${n}!` : late ? "⏰ Time's up!" : 'Out of guesses!';
  return {
    sig: 'wd' + q.key + n + (pendingGuess ? 'p' : '') + (over ? (late ? 'l' : 'o') : ''),
    html: `<div class="timer-pill ${deadline === null ? 'hidden' : ''}" id="ptimer">…</div>
      <div class="q-phone">${esc(q.text || 'Guess the word!')}</div>
      <div class="wd-grid" style="--len:${len}">${rows.join('')}</div>
      ${over ? `<div class="result-banner ${mine.solved ? 'good' : 'meh'} pop-in">${done}</div><p class="status-sub">Waiting for everyone else…</p>` : `<div class="wd-kb">${kb}</div>`}`,
    after() { $$('[data-k]').forEach(b => b.onclick = () => wordleKey(b.dataset.k)); }
  };
}

function wordleKey(k) {
  const q = S?.q, row = $('#wdNow');
  if (!row || q?.type !== 'wordle' || pendingGuess) return;
  if (k === 'Enter') {
    if (wd.typed.length < q.len) { toast('Not enough letters'); return shake(); }
    const n = S.myWordle?.guesses.length || 0;
    const sent = pendingGuess = { key: q.key, n, w: wd.typed };
    send({ t: 'wordle', key: q.key, guess: wd.typed, n, ms: Math.round(performance.now() - shownAt[q.key]) });
    wd.typed = '';
    navigator.vibrate?.(30);
    // No answer from the host (dropped connection)? Give the letters back so it can be sent again.
    setTimeout(() => { if (pendingGuess === sent) { pendingGuess = null; if ((S?.myWordle?.guesses.length || 0) === n) wd.typed = sent.w; viewSig = ''; onState(); } }, 6000);
    viewSig = ''; onState();
    return;
  }
  if (k === 'Backspace') wd.typed = wd.typed.slice(0, -1);
  else if (/^[a-z]$/i.test(k) && wd.typed.length < q.len) wd.typed += k.toUpperCase();
  else return;
  row.innerHTML = wdTiles(wd.typed, null, q.len);
}
document.addEventListener('keydown', e => {
  if (!$('#wdNow') || e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input, textarea')) return;
  if (e.key === 'Enter' || e.key === 'Backspace' || /^[a-z]$/i.test(e.key)) { e.preventDefault(); wordleKey(e.key); }
});

// Heartbeat so the host knows we're still here; say goodbye when the tab closes.
setInterval(() => { if (S?.joined) send({ t: 'ping' }); }, 3000);
window.addEventListener('pagehide', e => { if (!e.persisted) { try { conn?.close(); } catch {} } });

// Countdown on the phone
setInterval(() => {
  const el = $('#ptimer');
  if (!el || deadline === null) return;
  const left = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
  el.textContent = left >= 60 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : left;
  // Out of time with something typed? Send it rather than lose it.
  const typed = $('#typeIn');
  if (typed && typed.value.trim() && deadline - performance.now() < 700) $('#typeForm').requestSubmit();
  const typedBonus = $('#bonusIn');
  if (typedBonus && typedBonus.value.trim() && deadline - performance.now() < 700) $('#bonusForm').requestSubmit();
  if (left === 0 && (S?.phase === 'question' || S?.phase === 'bonus')) onState();
}, 200);
