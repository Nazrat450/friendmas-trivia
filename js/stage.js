// Renders a question/slide for the big screen. Shared by the host and the admin preview.
import { esc } from './util.js';

export const SHAPES = ['▲', '◆', '●', '■'];
export const TYPE_LABEL = { mc4: 'Multiple Choice', mc2: 'This or That', buzzer: 'Buzzer Round', type: 'Type Answer', wordle: 'Wordle', slide: 'Slide' };
export const CATEGORIES = { lyrics: 'Finish the Lyrics', song: 'Name the Song', artist: 'Name the Artist', custom: 'Type Your Answer' };

export function optionCount(q) {
  return q.type === 'mc2' ? 2 : q.type === 'mc4' ? 4 : 0;
}

export function tagLabel(q) {
  if (q.type === 'type') return q.category === 'custom' ? (q.label || CATEGORIES.custom) : (CATEGORIES[q.category] || CATEGORIES.custom);
  return TYPE_LABEL[q.type] || '';
}

// Accepted answers for a type-in question (one per line or separated by "|").
export function acceptedAnswers(q) {
  return String(q.answer || '').split(/\n|\|/).map(s => s.trim()).filter(Boolean);
}

// ---------- Wordle ----------
export const WORDLE_TRIES = 6;
export const wordleWord = q => String(q.answer || '').toUpperCase().replace(/[^A-Z]/g, '');
// Colours for one guess, like Wordle: g = right place, y = in the word somewhere else, b = not in it.
// A repeated letter is only marked as many times as it appears in the word.
export function wordleMark(guess, word) {
  const r = [...guess].map(() => 'b'), left = {};
  [...guess].forEach((c, i) => { if (c === word[i]) r[i] = 'g'; else left[word[i]] = (left[word[i]] || 0) + 1; });
  [...guess].forEach((c, i) => { if (r[i] !== 'g' && left[c]) { r[i] = 'y'; left[c]--; } });
  return r.join('');
}
// Real-word check for guesses: words/<length>.txt, fetched once. null until it has loaded
// (guesses are accepted meanwhile, and if it can't load at all).
const wordSets = {};
export function wordList(n) {
  if (!wordSets[n]) {
    wordSets[n] = { set: null };
    fetch(`words/${n}.txt`).then(r => (r.ok ? r.text() : '')).then(t => { wordSets[n].set = new Set(t.split(/\r?\n/).filter(Boolean)); }).catch(() => {});
  }
  return wordSets[n].set;
}
// Coloured squares without letters, so the big screen shows progress without giving guesses away.
export const wordleMini = rows => `<div class="wd-mini">${rows.map(r => `<div>${[...r].map(c => `<i class="${c}"></i>`).join('')}</div>`).join('')}</div>`;

// opts: { correct, pickersHTML, showAnswer, buzzHTML, footerHTML }
export function stageHTML(q, opts = {}) {
  if (q.type === 'slide') {
    return `<div class="stage"><div class="slide-card pop-in">
      ${q.text ? `<h1 class="slide-title display">${esc(q.text)}</h1>` : ''}
      ${q.image ? `<img class="q-image" src="${esc(q.image)}" alt="">` : ''}
      ${q.body ? `<div class="slide-body" style="margin-top:2vh">${esc(q.body)}</div>` : ''}
    </div>${opts.footerHTML || ''}</div>`;
  }
  const n = optionCount(q);
  const reveal = opts.correct !== undefined && opts.correct !== null;
  const optsHTML = n ? `<div class="opts n${n}">${(q.options || []).slice(0, n).map((o, i) => `
      <div class="opt o${i} slide-up ${reveal ? (i === opts.correct ? 'right' : 'wrong') : ''}" style="animation-delay:${.15 + i * .08}s">
        <span class="shape">${SHAPES[i]}</span><span class="txt">${esc(o)}</span>
        ${opts.pickersHTML?.[i] ? `<span class="pickers">${opts.pickersHTML[i]}</span>` : ''}
      </div>`).join('')}</div>` : '';
  const answerText = q.type === 'type' ? acceptedAnswers(q)[0] : q.answer;
  const extra = (q.type === 'buzzer' || q.type === 'type')
    ? `<div class="buzz-area" style="display:flex;flex-direction:column;align-items:center;gap:2vh;width:100%">${opts.showAnswer && answerText ? `<div class="answer-reveal pop-in">${esc(answerText)}</div>` : ''}${opts.buzzHTML || ''}</div>`
    : q.type === 'wordle'
      ? `<div class="wd-word">${[...(wordleWord(q) || '?????')].map((c, i) => `<span class="wd-t ${opts.showAnswer ? 'g flip' : ''}" style="animation-delay:${i * .12}s">${opts.showAnswer ? c : ''}</span>`).join('')}</div>`
      : '';
  const lyric = q.type === 'type' && q.category === 'lyrics';
  // Per-question layout set in the editor: the label + question text move together (x/y), the
  // picture moves on its own (imgX/imgY); offsets are % of the screen, sizes are %.
  const L = q.layout || {};
  const zoom = v => v && v !== 100 ? ` style="zoom:${v / 100}"` : '';
  const move = (part, x, y) => `class="q-move" data-move="${part}" style="--mx:${Number(x) || 0};--my:${Number(y) || 0}"`;
  const head = (L.tagHide ? '' : `<div class="q-type-tag pop-in"${zoom(L.tagSize)}>${q.audio || q.youtube ? '🎵 ' : ''}${esc(tagLabel(q))}</div>`)
    + (L.textHide ? '' : `<div class="q-text pop-in ${lyric ? 'lyric' : ''}"${zoom(L.textSize)}>${esc(q.text || (lyric ? 'Lyrics…' : q.type === 'wordle' ? 'Guess the word!' : 'Question text…'))}${lyric && !/(\.\.\.|…)\s*$/.test(q.text || '') ? ' <span class="blank">…</span>' : ''}</div>`);
  return `<div class="stage">
    ${head ? `<div ${move('head', L.x, L.y)}>${head}</div>` : ''}
    ${q.image ? `<div ${move('img', L.imgX, L.imgY)}><img class="q-image pop-in" src="${esc(q.image)}" alt=""${zoom(L.imgSize)}></div>` : ''}
    ${optsHTML}
    ${extra}
    ${opts.footerHTML || ''}
  </div>`;
}

// The host's explanation, shown under the marked answer on the page after the reveal.
export function explainHTML(q) {
  return `<div class="explain-box pop-in" style="animation-delay:.25s"><div class="explain-tag">💡 Explanation</div>${esc(q.explain || '')}</div>`;
}

// YouTube link -> { id, start } (start may also come from the question settings)
export function parseYouTube(url) {
  try {
    const u = new URL(url);
    let id = '';
    if (u.hostname.includes('youtu.be')) id = u.pathname.slice(1);
    else if (u.pathname.startsWith('/watch')) id = u.searchParams.get('v');
    else if (u.pathname.startsWith('/embed/') || u.pathname.startsWith('/shorts/')) id = u.pathname.split('/')[2];
    const t = u.searchParams.get('t') || u.searchParams.get('start');
    let start = 0;
    if (t) { const m = String(t).match(/(?:(\d+)h)?(?:(\d+)m)?(\d+)s?/); if (m) start = (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0); }
    return id && /^[\w-]{6,}$/.test(id) ? { id, start } : null;
  } catch { return null; }
}
