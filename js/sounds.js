// Buzzer sounds (files listed in sounds/sounds.json) plus a few synthesized game SFX.

let manifest = null;
const cache = new Map();

export async function loadSounds() {
  if (manifest) return manifest;
  try {
    const res = await fetch('sounds/sounds.json', { cache: 'no-cache' });
    manifest = res.ok ? await res.json() : [];
  } catch { manifest = []; }
  return manifest;
}

export const soundById = id => (manifest || []).find(s => s.id === id);

export function preloadAll() {
  (manifest || []).forEach(s => getAudio(s.id));
}

function getAudio(id) {
  const s = soundById(id);
  if (!s) return null;
  if (!cache.has(id)) {
    const a = new Audio(s.file);
    a.preload = 'auto';
    cache.set(id, a);
  }
  return cache.get(id);
}

// iPhones only allow audio started from a tap. Calling this inside the tap
// unlocks that sound so it can be played later (e.g. when the host confirms you won).
export function primeSound(id) {
  const a = getAudio(id);
  if (!a || a._primed) return;
  a._primed = true;
  a.muted = true;
  a.play().then(() => { a.pause(); a.currentTime = 0; a.muted = false; }).catch(() => { a.muted = false; a._primed = false; });
}

let current = null;
export function playSound(id, volume = 1) {
  const a = getAudio(id);
  if (!a) { sfx('buzz'); return; }
  if (current && current !== a) { current.pause(); current.currentTime = 0; }
  current = a;
  a.volume = volume;
  a.currentTime = 0;
  a.play().catch(() => {});
}
export function stopSound() {
  if (current) { current.pause(); current.currentTime = 0; current = null; }
}

// ---------- Synth SFX ----------
let ctx;
let muted = false;
export const setMuted = m => { muted = m; };
export const isMuted = () => muted;

function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
export const unlockAudio = () => { try { ac(); } catch {} };

function tone(freq, start, dur, type = 'square', vol = .12, slide = 0) {
  const c = ac();
  const o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, c.currentTime + start);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), c.currentTime + start + dur);
  g.gain.setValueAtTime(0.0001, c.currentTime + start);
  g.gain.exponentialRampToValueAtTime(vol, c.currentTime + start + .01);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + dur);
  o.connect(g).connect(c.destination);
  o.start(c.currentTime + start);
  o.stop(c.currentTime + start + dur + .05);
}

export function sfx(name) {
  if (muted) return;
  try {
    switch (name) {
      case 'tick': tone(1200, 0, .05, 'square', .05); break;
      case 'join': tone(660, 0, .08, 'triangle', .15); tone(990, .08, .12, 'triangle', .15); break;
      case 'whoosh': tone(784, 0, .16, 'sine', .14); tone(1175, .1, .4, 'sine', .12); break; // new question: soft two-note chime
      case 'reveal': tone(523, 0, .1, 'triangle', .18); tone(659, .1, .1, 'triangle', .18); tone(784, .2, .25, 'triangle', .18); break;
      case 'timeup': tone(440, 0, .18, 'square', .1); tone(330, .2, .35, 'square', .1); break;
      case 'correct': tone(784, 0, .1, 'triangle', .2); tone(1046, .1, .3, 'triangle', .2); break;
      case 'wrong': tone(220, 0, .25, 'sawtooth', .12, -80); tone(160, .25, .4, 'sawtooth', .12, -60); break;
      case 'buzz': tone(140, 0, .5, 'sawtooth', .2); break;
      case 'fanfare': [523, 659, 784, 1046, 784, 1046].forEach((f, i) => tone(f, i * .14, i === 5 ? .6 : .14, 'triangle', .2)); break;
      case 'answer': tone(880, 0, .06, 'sine', .12); break;
    }
  } catch {}
}
