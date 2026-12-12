// Questions-and-answers PDF of a trivia set, built in the browser and saved straight to this
// computer. Uses pdfmake, which is only loaded the first time someone asks for a PDF.
import { TYPE_LABEL, CATEGORIES, acceptedAnswers, optionCount } from './stage.js';

const CDN = 'https://cdn.jsdelivr.net/npm/pdfmake@0.2.23/build/';
let loading = null;
const loadScript = src => new Promise((res, rej) => {
  const s = document.createElement('script');
  s.src = src; s.onload = res;
  s.onerror = () => { loading = null; rej(new Error('Could not load the PDF maker. Check the internet connection.')); };
  document.head.appendChild(s);
});
const loadPdfMake = () => loading ||= loadScript(CDN + 'pdfmake.min.js').then(() => loadScript(CDN + 'vfs_fonts.js'));

// pdfmake only takes JPEG/PNG, so redraw every picture as a JPEG. Pictures that can't be
// read (e.g. a link to another site that blocks it) are left out.
async function toJPEG(url) {
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, 900 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } catch { return null; }
}

const fmtTime = v => { v = Number(v) || 0; if (!v) return ''; const m = Math.floor(v / 60), s = Math.round((v % 60) * 10) / 10; return `${m}:${s < 10 ? '0' : ''}${s}`; };
const box = (content, fill) => ({ table: { widths: ['*'], body: [[{ ...content, fillColor: fill, margin: [5, 3, 5, 3] }]] }, layout: 'noBorders', margin: [0, 2, 0, 2] });

function answersBlock(x) {
  const n = optionCount(x);
  if (n) {
    const c = Number(x.correct) || 0;
    return { table: { widths: ['*'], body: (x.options || []).slice(0, n).map((o, i) => [{
      text: `${'ABCD'[i]}.  ${o || ''}${i === c ? '      CORRECT' : ''}`, bold: i === c,
      fillColor: i === c ? '#d8f5dd' : null, margin: [5, 2, 5, 2],
    }]) }, layout: 'noBorders', margin: [0, 2, 0, 2] };
  }
  const a = acceptedAnswers(x);
  const out = [box({ text: [{ text: 'Answer: ' }, { text: a[0] || '(none set)', bold: true }] }, '#d8f5dd')];
  if (a.length > 1) out.push({ text: 'Also accepted: ' + a.slice(1).join(', '), fontSize: 9, color: '#555' });
  return { stack: out };
}

// quiz: the saved trivia set; imageURL(ref) -> something an <img> can load.
export async function quizPDF(quiz, imageURL) {
  const content = [
    { text: `FriendMas Trivia: ${quiz.title || 'Untitled'}`, fontSize: 22, bold: true, color: '#5b2bd1' },
  ];
  const body = [];
  let n = 0, rounds = 0;
  for (const x of quiz.questions || []) {
    if (x.type === 'slide') {
      if (x.round) {
        rounds++;
        body.push({ ...box({ text: `Round ${rounds}${x.text ? ': ' + x.text : ''}`, color: '#fff', bold: true, fontSize: 14 }, '#5b2bd1'), margin: [0, 14, 0, 4] });
        if (x.body) body.push({ text: x.body, color: '#444', margin: [0, 0, 0, 4] });
      } else body.push({ text: [{ text: 'Slide: ' }, { text: x.text || '', bold: true }, x.body ? '\n' + x.body : ''], color: '#555', fontSize: 10, margin: [0, 4, 0, 4] });
      continue;
    }
    n++;
    let label = TYPE_LABEL[x.type] || x.type;
    if (x.type === 'type') label += ' · ' + (x.category === 'custom' ? (x.label || CATEGORIES.custom) : (CATEGORIES[x.category] || ''));
    const meta = [label, `${x.points ?? 100} pts`];
    if (x.time) meta.push(`${x.time}s`);
    if (x.type === 'buzzer' && x.penalty) meta.push(`-${x.penalty} if wrong`);
    const q = [
      { text: [{ text: `Q${n}   `, bold: true, fontSize: 13, color: '#e0347c' }, { text: meta.join(' · '), fontSize: 9, color: '#777' }] },
      { text: x.text || '(no question text)', bold: true, fontSize: 12, margin: [0, 3, 0, 4] },
    ];
    if (x.audio || x.youtube) {
      const win = [x.clipStart && `from ${fmtTime(x.clipStart)}`, x.clipLen && `for ${fmtTime(x.clipLen)}`].filter(Boolean).join(', ');
      q.push({ text: `Music: ${x.audio ? 'uploaded MP3' : 'YouTube ' + x.youtube}${win ? ` (${win})` : ''}${x.listenFirst ? ' · plays before the question' : ''}`, fontSize: 9, color: '#5b2bd1', margin: [0, 0, 0, 3] });
    }
    if (x.image) {
      const jpg = await toJPEG(await imageURL(x.image));
      q.push(jpg ? { image: jpg, fit: [300, 180], margin: [0, 2, 0, 4] } : { text: '[picture could not be included]', italics: true, color: '#999' });
    }
    q.push(answersBlock(x));
    if (x.explain?.trim()) q.push(box({ text: [{ text: 'Explanation: ', bold: true }, x.explain], fontSize: 10 }, '#fff6d6'));
    if (x.bonus) {
      const b = x.bonus;
      q.push({ text: [{ text: `Bonus (${TYPE_LABEL[b.type] || b.type}, ${b.points ?? 50} pts): `, bold: true }, b.text || ''], fontSize: 10, margin: [0, 5, 0, 1] });
      q.push(answersBlock(b));
    }
    q.push({ canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 0.5, lineColor: '#ccc' }], margin: [0, 6, 0, 6] });
    body.push({ stack: q, unbreakable: true });
  }
  content.push({ text: `Questions and answers · ${n} questions, ${rounds} rounds · ${new Date().toLocaleDateString()}`, color: '#666', margin: [0, 2, 0, 10] }, ...body);

  await loadPdfMake();
  const name = `FriendMas Trivia ${quiz.title || 'Untitled'} - Questions and Answers.pdf`.replace(/[\\/:*?"<>|]+/g, '-');
  window.pdfMake.createPdf({ pageSize: 'A4', pageMargins: [40, 40, 40, 40], content, defaultStyle: { fontSize: 11 } }).download(name);
}
