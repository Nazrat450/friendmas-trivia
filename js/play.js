import { PEER_PREFIX, NAME_MAX } from './config.js';
import { Peer } from './net.js';
import { $, $$, esc, toast, rid, ordinal, keepAwake } from './util.js';
import { creatureSVG, randomCreature } from './creature.js';
import { loadSounds, playSound, primeSound } from './sounds.js';
import { SHAPES } from './stage.js';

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
    deadline = S.q && S.q.remaining !== null && S.phase === 'question' ? performance.now() + S.q.remaining : null;
    onState();
  }
  else if (m.t === 'error') {
    joinError = m.msg;
    if (m.field === 'sound') me.sound = '';
    if (m.field === 'creature') { me.creature = randomCreature(takenCreatures()); saveMe(); }
    viewSig = '';
    onState();
    toast(m.msg);
  } else if (m.t === 'kicked') { leave('You were removed from the game.'); }
  else if (m.t === 'ended') { leave('The host ended the game. Thanks for playing!'); }
}

function leave(msg) {
  wantConnected = false;
  me.joinedCode = null; saveMe();
  try { conn?.close(); } catch {}
  S = null;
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
function onState() {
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
const topSig = () => { const p = myPlayer(); return p ? JSON.stringify([p.name, p.score, p.creature]) : ''; };
function topHTML() {
  const p = myPlayer();
  if (!p) return '';
  return `<div class="phone-top"><span class="mini-cr">${creatureSVG(p.creature, { still: true })}</span><span class="nm">${esc(p.name)}</span><span class="sc">${p.score}</span></div>`;
}

// ---------- creature + sound setup (before joining) ----------
function setupView() {
  // Each creature belongs to one player: roll again if ours got taken while we were choosing.
  if (!me.creature?.name || takenCreatures().includes(me.creature.name)) { me.creature = randomCreature(takenCreatures(), me.creature); saveMe(); }
  const taken = new Set(S.players.filter(p => p.pid !== pid).map(p => p.sound));
  if (me.sound && taken.has(me.sound)) me.sound = '';
  const sig = 'setup' + JSON.stringify([me.creature, me.sound, [...taken], joinError, S.full]);
  if (S.full) return { sig, html: `<div class="card center"><h2>Room ${esc(S.code)} is full 😢</h2><p>Ask the host to make some room.</p></div>` };
  return {
    sig,
    html: `
      <h2 class="display status-title" style="font-size:34px">Meet your creature!</h2>
      <div class="big-creature" id="bigCr">${creatureSVG(me.creature, { mood: 'happy' })}</div>
      ${me.creature.name ? `<p class="cr-name">You're <b>${esc(/^[aeiou]/i.test(me.creature.name) ? 'an' : 'a')} ${esc(me.creature.name)}</b>!</p>` : ''}
      <button class="btn btn-sm btn-cyan" id="reroll" style="align-self:center">🎲 Give me another</button>
      <div class="card" style="padding:14px">
        <label class="lbl">Pick your buzzer sound <span class="muted" style="text-transform:none;letter-spacing:0">(tap to hear it)</span></label>
        <div class="sound-grid">${sounds.map(s => `<button class="sound-btn ${s.id === me.sound ? 'sel' : ''} ${taken.has(s.id) ? 'taken' : ''}" data-sound="${esc(s.id)}" ${taken.has(s.id) ? 'disabled' : ''}>
          <span class="em">${s.emoji || '🔊'}</span>${esc(s.name)}</button>`).join('')}</div>
      </div>
      <div class="err center" style="color:#fff;text-shadow:0 2px 0 var(--ink)">${esc(joinError)}</div>
      <button class="btn btn-pink btn-block btn-huge" id="ready" ${me.sound ? '' : 'disabled'}>${me.sound ? "I'm Ready!" : 'Pick a sound ☝️'}</button>`,
    after() {
      $('#reroll').onclick = () => { me.creature = randomCreature(takenCreatures(), me.creature); saveMe(); viewSig = ''; onState(); };
      $$('[data-sound]').forEach(b => b.onclick = () => {
        me.sound = b.dataset.sound; saveMe(); playSound(me.sound);
        $$('.sound-btn').forEach(x => x.classList.toggle('sel', x === b));
        const r = $('#ready'); r.disabled = false; r.textContent = "I'm Ready!";
      });
      $('#ready').onclick = () => {
        joinError = '';
        primeSound(me.sound);
        $('#ready').disabled = true; $('#ready').textContent = 'Joining…';
        send({ t: 'join', pid, name: me.name, creature: me.creature, sound: me.sound });
      };
    }
  };
}

// ---------- in-game views ----------
function gameView() {
  const p = myPlayer();
  const cr = mood => `<div class="big-creature">${creatureSVG(p?.creature, { mood })}</div>`;
  const ph = S.phase;

  if (ph === 'lobby') {
    return {
      sig: 'lobby' + S.players.length + JSON.stringify(p?.creature),
      html: `${cr('happy')}
        <h2 class="display status-title">You're in!</h2>
        <p class="status-sub">Waiting for the host to start…<br>${S.players.length} player${S.players.length === 1 ? '' : 's'} so far</p>
        <button class="btn btn-sm btn-white" id="reroll" style="align-self:center">🎲 New creature</button>`,
      after() {
        $('#reroll').onclick = () => { me.creature = randomCreature(takenCreatures(), me.creature); saveMe(); send({ t: 'profile', creature: me.creature }); };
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
    if (q.type === 'slide') return { sig: 'slide' + q.key, html: `${cr('')}<h2 class="display status-title">👀 Eyes on the big screen!</h2>` };
    if (q.type === 'buzzer') return buzzerView(q, p);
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

  if (ph === 'reveal' && S.reveal && S.q) {
    const r = S.reveal, mine = r.mine || {};
    if (S.q.type === 'buzzer') {
      const w = S.players.find(x => x.pid === r.winner);
      let html;
      if (r.winner === pid) html = `<div class="result-banner good pop-in">You got it!<span class="pts">+${mine.points}</span></div>${cr('happy')}`;
      else if (mine.locked) html = `<div class="result-banner bad pop-in">Nope!${mine.points < 0 ? `<span class="pts">${mine.points}</span>` : ''}</div>${cr('sad')}`;
      else html = `<div class="result-banner meh pop-in">${w ? `${esc(w.name)} got it!` : 'Nobody got it!'}</div>${cr('')}`;
      if (r.correctText) html += `<p class="status-sub">Answer: <b>${esc(r.correctText)}</b></p>`;
      return { sig: 'rv' + S.q.key, html };
    }
    let html;
    const said = mine.text ? `<p class="status-sub">You said: <b>“${esc(mine.text)}”</b></p>` : '';
    if (mine.correct) html = `<div class="result-banner good pop-in">Correct!<span class="pts">+${mine.points}</span></div>${cr('happy')}
      <p class="status-sub">${mine.rank === 1 ? '⚡ You were the fastest!' : `${ordinal(mine.rank)} fastest · ${(mine.ms / 1000).toFixed(2)}s`}</p>`;
    else if (mine.ms === null || mine.ms === undefined) html = `<div class="result-banner meh pop-in">Too slow!</div>${cr('sad')}<p class="status-sub">Answer: <b>${esc(r.correctText)}</b></p>`;
    else html = `<div class="result-banner bad pop-in">Wrong!</div>${cr('sad')}<p class="status-sub">Answer: <b>${esc(r.correctText)}</b></p>`;
    if (S.q.type === 'type') html += said;
    return { sig: 'rv' + S.q.key + JSON.stringify(mine), html };
  }

  if (ph === 'scores' || ph === 'final') {
    const ranked = S.players.slice().sort((a, b) => b.score - a.score);
    const place = ranked.findIndex(x => x.pid === pid) + 1;
    const final = ph === 'final';
    return {
      sig: ph + S.qi + place,
      html: `${final ? `<h2 class="display status-title">${place === 1 ? '🏆 You win!' : 'Game over!'}</h2>` : ''}
        ${cr(place === 1 ? 'happy' : place === ranked.length && ranked.length > 1 ? 'sad' : '')}
        <div class="result-banner ${place === 1 ? 'good' : 'meh'} pop-in">${ordinal(place)} place<span class="pts">${p?.score ?? 0} pts</span></div>
        ${final ? '<p class="status-sub">Thanks for playing! 🎉</p>' : '<p class="status-sub">Eyes on the big screen…</p>'}`
    };
  }
  return { sig: 'wait' + ph, html: `${cr('')}<p class="status-sub">Hang tight…</p>` };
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
  const cr = mood => `<div class="big-creature" style="width:min(40vw,160px);height:min(40vw,160px)">${creatureSVG(p?.creature, { mood })}</div>`;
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

// Heartbeat so the host knows we're still here; say goodbye when the tab closes.
setInterval(() => { if (S?.joined) send({ t: 'ping' }); }, 3000);
window.addEventListener('pagehide', e => { if (!e.persisted) { try { conn?.close(); } catch {} } });

// Countdown on the phone
setInterval(() => {
  const el = $('#ptimer');
  if (!el || deadline === null) return;
  const left = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
  el.textContent = left;
  // Out of time with something typed? Send it rather than lose it.
  const typed = $('#typeIn');
  if (typed && typed.value.trim() && deadline - performance.now() < 700) $('#typeForm').requestSubmit();
  if (left === 0 && S?.phase === 'question') onState();
}, 200);
