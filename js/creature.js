// Procedural cartoon creatures. A creature is a small object of trait indexes
// (plus a name for the hand-made presets), so it can be sent over the network
// and redrawn identically anywhere.

const INK = '#1d1137';
export const COLORS = ['#ff4f9a', '#ffd23f', '#2ee6d6', '#ff8a1f', '#a26bff', '#3ddc84', '#3d7bff', '#ff5e5e', '#b6f24a', '#ff9de0', '#5ee0ff', '#ffb35c'];
const SW = `stroke="${INK}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"`;

// ---------- bodies: [path, x1, x2, top, bottom, eyeOffset, floats] ----------
const BODIES = [
  [`<path d="M60 26 C92 26 102 52 102 74 C102 98 84 108 60 108 C36 108 18 98 18 74 C18 52 28 26 60 26 Z"/>`, 18, 102, 26, 108, 30],
  [`<rect x="30" y="20" width="60" height="88" rx="30"/>`, 30, 90, 20, 108, 30],
  [`<path d="M22 66 C22 40 38 22 60 22 C82 22 98 40 98 66 L98 104 Q90 96 82 104 Q74 112 66 104 Q60 98 54 104 Q46 112 38 104 Q30 96 22 104 Z"/>`, 22, 98, 22, 108, 30, true],
  [`<rect x="20" y="34" width="80" height="74" rx="20"/>`, 20, 100, 34, 108, 26],
  [`<path d="M60 22 C84 22 86 50 92 70 C100 96 84 108 60 108 C36 108 20 96 28 70 C34 50 36 22 60 22 Z"/>`, 24, 96, 22, 108, 30],
  [`<path d="M60 24 l8 6 10-3 4 9 10 2 0 10 8 7-5 9 4 10-8 6 0 10-10 3-4 9-10-2-7 7-7-7-10 2-4-9-10-3 0-10-8-6 4-10-5-9 8-7 0-10 10-2 4-9 10 3 Z"/>`, 20, 100, 24, 108, 30],
  [`<path d="M60 20 C84 20 96 58 96 80 C96 98 80 108 60 108 C40 108 24 98 24 80 C24 58 36 20 60 20 Z"/>`, 24, 96, 20, 108, 34],
  [`<rect x="24" y="30" width="72" height="78" rx="9"/>`, 24, 96, 30, 108, 28],
  [`<path d="M60 16 C70 38 98 56 98 82 C98 100 82 108 60 108 C38 108 22 100 22 82 C22 56 50 38 60 16 Z"/>`, 22, 98, 30, 108, 30],
  [`<path d="M14 92 C14 56 34 38 60 38 C86 38 106 56 106 92 C106 104 96 108 60 108 C24 108 14 104 14 92 Z"/>`, 14, 106, 38, 108, 26],
  [`<circle cx="60" cy="64" r="40"/>`, 20, 100, 24, 104, 32, true],
  [`<rect x="36" y="16" width="48" height="92" rx="24"/>`, 36, 84, 16, 108, 30],
];

// ---------- eyes ----------
function eye(x, y, r, pupil = INK) {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="${INK}" stroke-width="3"/><circle cx="${x + r * .25}" cy="${y + r * .1}" r="${r * .48}" fill="${pupil}"/><circle cx="${x + r * .45}" cy="${y - r * .2}" r="${r * .16}" fill="#fff"/>`;
}
const EYES = [
  (cx, cy) => eye(cx - 13, cy, 9) + eye(cx + 13, cy, 9),
  (cx, cy) => eye(cx, cy - 2, 15),
  (cx, cy) => eye(cx - 18, cy + 2, 7) + eye(cx, cy - 6, 8) + eye(cx + 18, cy + 2, 7),
  (cx, cy) => eye(cx - 14, cy, 11) + eye(cx + 14, cy + 2, 7),
  (cx, cy) => `<path d="M${cx - 22} ${cy} q8 -9 16 0 M${cx + 6} ${cy} q8 -9 16 0" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>`,
  (cx, cy) => eye(cx - 12, cy, 8) + eye(cx + 12, cy, 8) + `<path d="M${cx - 21} ${cy - 11} l14 4 M${cx + 21} ${cy - 11} l-14 4" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>`,
  // 6 angry glowing red
  (cx, cy) => `<g><path d="M${cx - 22} ${cy - 4} L${cx - 5} ${cy + 1} L${cx - 7} ${cy + 8} Q${cx - 18} ${cy + 9} ${cx - 22} ${cy - 4} Z M${cx + 22} ${cy - 4} L${cx + 5} ${cy + 1} L${cx + 7} ${cy + 8} Q${cx + 18} ${cy + 9} ${cx + 22} ${cy - 4} Z" fill="#ffe14d" ${SW}/><circle cx="${cx - 11}" cy="${cy + 3}" r="2.6" fill="#e8172f"/><circle cx="${cx + 11}" cy="${cy + 3}" r="2.6" fill="#e8172f"/></g>`,
  // 7 big sparkly
  (cx, cy) => [-13, 13].map(d => `<ellipse cx="${cx + d}" cy="${cy}" rx="8" ry="11" fill="${INK}"/><circle cx="${cx + d + 3}" cy="${cy - 5}" r="3.6" fill="#fff"/><circle cx="${cx + d - 3}" cy="${cy + 5}" r="1.8" fill="#fff"/>`).join(''),
  // 8 robot LEDs
  (cx, cy) => [-13, 13].map(d => `<rect x="${cx + d - 7}" y="${cy - 5}" width="14" height="10" rx="3" fill="#5ef2ff" ${SW}/><rect x="${cx + d - 4}" y="${cy - 2}" width="5" height="3" fill="#fff" opacity=".8"/>`).join(''),
  // 9 cyclops red lens
  (cx, cy) => `<circle cx="${cx}" cy="${cy - 2}" r="13" fill="#3a0d14" ${SW}/><circle cx="${cx}" cy="${cy - 2}" r="7" fill="#ff2b3d"/><circle cx="${cx + 3}" cy="${cy - 5}" r="2.4" fill="#fff"/>`,
  // 10 pixel
  (cx, cy) => `<rect x="${cx - 17}" y="${cy - 5}" width="8" height="10" fill="${INK}"/><rect x="${cx + 9}" y="${cy - 5}" width="8" height="10" fill="${INK}"/>`,
  // 11 dots
  (cx, cy) => `<circle cx="${cx - 12}" cy="${cy}" r="4.5" fill="${INK}"/><circle cx="${cx + 12}" cy="${cy}" r="4.5" fill="${INK}"/><circle cx="${cx - 11}" cy="${cy - 1.5}" r="1.4" fill="#fff"/><circle cx="${cx + 13}" cy="${cy - 1.5}" r="1.4" fill="#fff"/>`,
  // 12 sleepy
  (cx, cy) => [-13, 13].map(d => `<path d="M${cx + d - 9} ${cy} a9 9 0 0 0 18 0 Z" fill="#fff" ${SW}/><circle cx="${cx + d}" cy="${cy + 3}" r="3.2" fill="${INK}"/>`).join(''),
  // 13 star eyes
  (cx, cy) => [-13, 13].map(d => `<path transform="translate(${cx + d} ${cy})" d="M0 -10 L3 -3 L10 -3 L4.5 1.5 L6.5 9 L0 4.5 L-6.5 9 L-4.5 1.5 L-10 -3 L-3 -3 Z" fill="#ffd23f" ${SW}/>`).join(''),
];

// ---------- mouths ----------
const MOUTHS = [
  (cx, cy) => `<path d="M${cx - 12} ${cy} Q${cx} ${cy + 12} ${cx + 12} ${cy}" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>`,
  (cx, cy) => `<path d="M${cx - 14} ${cy - 2} Q${cx} ${cy + 20} ${cx + 14} ${cy - 2} Z" fill="#7a1035" ${SW}/><path d="M${cx - 6} ${cy + 8} Q${cx} ${cy + 4} ${cx + 6} ${cy + 8}" fill="#ff7aa8"/>`,
  (cx, cy) => `<path d="M${cx - 13} ${cy} Q${cx} ${cy + 10} ${cx + 13} ${cy}" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round"/><path d="M${cx - 8} ${cy + 3} l3 7 3 -6 M${cx + 8} ${cy + 3} l-3 7 -3 -6" fill="#fff" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`,
  (cx, cy) => `<ellipse cx="${cx}" cy="${cy + 3}" rx="6" ry="7" fill="#7a1035" ${SW}/>`,
  (cx, cy) => `<path d="M${cx - 17} ${cy - 2} Q${cx} ${cy + 16} ${cx + 17} ${cy - 2} Z" fill="#fff" ${SW}/><path d="M${cx - 15} ${cy + 2} H${cx + 15}" stroke="${INK}" stroke-width="2"/>`,
  (cx, cy) => `<path d="M${cx - 12} ${cy + 2} q6 -6 12 0 q6 6 12 0" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round"/><path d="M${cx + 2} ${cy + 4} q4 10 9 0" fill="#ff7aa8" stroke="${INK}" stroke-width="2.5"/>`,
  // 6 robot grille
  (cx, cy) => `<rect x="${cx - 13}" y="${cy - 3}" width="26" height="11" rx="3" fill="#2b2b3a" ${SW}/><path d="M${cx - 7} ${cy - 2} v9 M${cx} ${cy - 2} v9 M${cx + 7} ${cy - 2} v9" stroke="#8a8aa8" stroke-width="2"/>`,
  // 7 beak
  (cx, cy) => `<path d="M${cx - 10} ${cy - 3} L${cx + 10} ${cy - 3} L${cx} ${cy + 9} Z" fill="#ff8a1f" ${SW}/>`,
  // 8 vampire smile
  (cx, cy) => `<path d="M${cx - 13} ${cy} Q${cx} ${cy + 9} ${cx + 13} ${cy}" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round"/><path d="M${cx - 8} ${cy + 3} l2 8 3 -7 M${cx + 8} ${cy + 3} l-2 8 -3 -7" fill="#fff" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`,
  // 9 tongue out
  (cx, cy) => `<path d="M${cx - 13} ${cy} Q${cx} ${cy + 8} ${cx + 13} ${cy}" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round"/><path d="M${cx - 5} ${cy + 3} q5 14 10 0" fill="#ff5e8a" stroke="${INK}" stroke-width="2.5"/>`,
  // 10 big toothy grin
  (cx, cy) => `<path d="M${cx - 22} ${cy - 4} Q${cx} ${cy + 22} ${cx + 22} ${cy - 4} Z" fill="#5a0a1a" ${SW}/><path d="M${cx - 18} ${cy - 2} l4 7 4 -6 4 7 3 -7 3 7 4 -7 4 7 4 -7 M${cx - 10} ${cy + 11} l3 -6 4 6 3 -6 4 6" fill="#fff" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>`,
  // 11 none
  () => '',
  // 12 pixel line
  (cx, cy) => `<rect x="${cx - 8}" y="${cy + 1}" width="16" height="4" fill="${INK}"/>`,
  // 13 cat :3
  (cx, cy) => `<path d="M${cx - 10} ${cy} q5 6 10 0 q5 6 10 0" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/>`,
];

// ---------- top pieces (hats, hair, horns, ears). [layer, fn(cx, top, d)] ----------
// d = { c: main colour, c2: secondary colour, x1, x2 }
const TOPS = [
  ['front', () => ''],
  ['back', (cx, t) => `<path d="M${cx - 22} ${t + 8} q-10 -18 -4 -26 q6 12 14 22 Z M${cx + 22} ${t + 8} q10 -18 4 -26 q-6 12 -14 22 Z" fill="#fff4d6" ${SW}/>`],
  ['back', (cx, t, d) => `<path d="M${cx} ${t + 4} Q${cx + 6} ${t - 10} ${cx + 2} ${t - 20}" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round"/><circle cx="${cx + 2}" cy="${t - 24}" r="7" fill="${d.c2}" ${SW}/>`],
  ['back', (cx, t, d) => `<path d="M${cx - 30} ${t + 14} L${cx - 26} ${t - 14} L${cx - 8} ${t + 4} Z M${cx + 30} ${t + 14} L${cx + 26} ${t - 14} L${cx + 8} ${t + 4} Z" fill="${d.c}" ${SW}/>`],
  ['front', (cx, t) => `<path d="M${cx - 10} ${t + 4} Q${cx - 14} ${t - 14} ${cx - 2} ${t - 18} Q${cx - 4} ${t - 8} ${cx + 4} ${t - 16} Q${cx + 6} ${t - 6} ${cx + 14} ${t - 10} Q${cx + 12} ${t} ${cx + 10} ${t + 4} Z" fill="${INK}"/>`],
  ['front', (cx, t) => `<path d="M${cx - 18} ${t + 6} L${cx} ${t - 30} L${cx + 18} ${t + 6} Z" fill="#ffd23f" ${SW}/><path d="M${cx - 9} ${t - 12} l18 0 M${cx - 13} ${t - 3} l26 0" stroke="#ff4f9a" stroke-width="4"/><circle cx="${cx}" cy="${t - 32}" r="5" fill="#2ee6d6" stroke="${INK}" stroke-width="3"/>`],
  ['front', (cx, t) => `<path d="M${cx - 24} ${t + 8} Q${cx - 18} ${t - 22} ${cx + 8} ${t - 24} Q${cx + 26} ${t - 22} ${cx + 32} ${t - 6}" fill="#ff4d5e" ${SW}/><path d="M${cx - 26} ${t + 10} Q${cx} ${t} ${cx + 26} ${t + 10}" fill="none" stroke="${INK}" stroke-width="12" stroke-linecap="round"/><path d="M${cx - 26} ${t + 10} Q${cx} ${t} ${cx + 26} ${t + 10}" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round"/><circle cx="${cx + 33}" cy="${t - 4}" r="7" fill="#fff" stroke="${INK}" stroke-width="3"/>`],
  ['front', (cx, t) => `<path d="M${cx - 20} ${t + 6} L${cx - 22} ${t - 16} L${cx - 10} ${t - 6} L${cx} ${t - 20} L${cx + 10} ${t - 6} L${cx + 22} ${t - 16} L${cx + 20} ${t + 6} Z" fill="#ffd23f" ${SW}/><circle cx="${cx}" cy="${t - 4}" r="3.5" fill="#ff4f9a"/>`],
  // 8 armoured helmet
  ['front', (cx, t, d) => `<path d="M${d.x1 + 1} ${t + 26} C${d.x1 + 1} ${t - 12} ${d.x2 - 1} ${t - 12} ${d.x2 - 1} ${t + 26} L${d.x2 - 8} ${t + 26} L${d.x2 - 10} ${t + 14} L${d.x1 + 10} ${t + 14} L${d.x1 + 8} ${t + 26} Z" fill="${d.c2}" ${SW}/><path d="M${cx - 6} ${t - 4} h12" stroke="#fff" stroke-opacity=".5" stroke-width="4" stroke-linecap="round"/>`],
  // 9 long pointy ears, dark tips
  ['back', (cx, t, d) => `<path d="M${cx - 14} ${t + 8} L${cx - 34} ${t - 30} L${cx - 26} ${t + 12} Z M${cx + 14} ${t + 8} L${cx + 34} ${t - 30} L${cx + 26} ${t + 12} Z" fill="${d.c}" ${SW}/><path d="M${cx - 34} ${t - 30} L${cx - 29} ${t - 16} L${cx - 25} ${t - 18} Z M${cx + 34} ${t - 30} L${cx + 29} ${t - 16} L${cx + 25} ${t - 18} Z" fill="${INK}"/>`],
  // 10 spiky golden hair
  ['front', (cx, t) => `<path d="M${cx - 32} ${t + 16} L${cx - 40} ${t - 6} L${cx - 26} ${t - 2} L${cx - 30} ${t - 26} L${cx - 14} ${t - 12} L${cx - 8} ${t - 36} L${cx + 2} ${t - 14} L${cx + 14} ${t - 34} L${cx + 16} ${t - 10} L${cx + 32} ${t - 22} L${cx + 28} ${t - 2} L${cx + 42} ${t - 4} L${cx + 32} ${t + 16} Q${cx} ${t + 4} ${cx - 32} ${t + 16} Z" fill="#ffd23f" ${SW}/>`],
  // 11 spiky black hair
  ['front', (cx, t) => `<path d="M${cx - 30} ${t + 16} L${cx - 38} ${t - 2} L${cx - 24} ${t} L${cx - 26} ${t - 20} L${cx - 10} ${t - 8} L${cx - 4} ${t - 28} L${cx + 6} ${t - 8} L${cx + 20} ${t - 24} L${cx + 20} ${t - 2} L${cx + 36} ${t - 6} L${cx + 30} ${t + 16} Q${cx} ${t + 6} ${cx - 30} ${t + 16} Z" fill="#20142e" ${SW}/>`],
  // 12 fez
  ['front', (cx, t) => `<path d="M${cx - 12} ${t + 4} L${cx - 9} ${t - 16} L${cx + 9} ${t - 16} L${cx + 12} ${t + 4} Z" fill="#c8102e" ${SW}/><path d="M${cx} ${t - 16} q8 2 8 14" fill="none" stroke="${INK}" stroke-width="2.5"/><circle cx="${cx + 8}" cy="${t - 1}" r="2.5" fill="${INK}"/>`],
  // 13 glass dome
  ['front', (cx, t) => `<path d="M${cx - 22} ${t + 8} A22 22 0 0 1 ${cx + 22} ${t + 8} Z" fill="#bff6ff" fill-opacity=".6" ${SW}/><path d="M${cx - 10} ${t + 2} q4 -8 10 -4 q6 -6 10 2" fill="none" stroke="#ff7ab8" stroke-width="3.5" stroke-linecap="round"/><path d="M${cx - 12} ${t - 4} q4 -8 12 -9" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`],
  // 14 ram/demon horns
  ['back', (cx, t) => `<path d="M${cx - 18} ${t + 8} C${cx - 40} ${t} ${cx - 44} ${t - 24} ${cx - 26} ${t - 28} C${cx - 34} ${t - 14} ${cx - 26} ${t - 6} ${cx - 10} ${t + 4} Z M${cx + 18} ${t + 8} C${cx + 40} ${t} ${cx + 44} ${t - 24} ${cx + 26} ${t - 28} C${cx + 34} ${t - 14} ${cx + 26} ${t - 6} ${cx + 10} ${t + 4} Z" fill="#e8dcc0" ${SW}/>`],
  // 15 leaf sprout
  ['back', (cx, t) => `<path d="M${cx} ${t + 4} v-14" stroke="${INK}" stroke-width="4" stroke-linecap="round"/><path d="M${cx} ${t - 10} q-18 -4 -20 -18 q16 0 20 18 Z M${cx} ${t - 10} q16 -6 22 -16 q-16 -2 -22 16 Z" fill="#3ddc84" ${SW}/>`],
  // 16 flame
  ['back', (cx, t) => `<path d="M${cx - 16} ${t + 8} Q${cx - 24} ${t - 14} ${cx - 8} ${t - 22} Q${cx - 8} ${t - 10} ${cx} ${t - 34} Q${cx + 8} ${t - 16} ${cx + 12} ${t - 24} Q${cx + 26} ${t - 8} ${cx + 16} ${t + 8} Z" fill="#ff8a1f" ${SW}/><path d="M${cx - 8} ${t + 6} Q${cx - 10} ${t - 8} ${cx} ${t - 16} Q${cx + 10} ${t - 6} ${cx + 8} ${t + 6} Z" fill="#ffe14d"/>`],
  // 17 halo
  ['front', (cx, t) => `<ellipse cx="${cx}" cy="${t - 12}" rx="20" ry="6" fill="none" stroke="${INK}" stroke-width="8"/><ellipse cx="${cx}" cy="${t - 12}" rx="20" ry="6" fill="none" stroke="#ffe14d" stroke-width="4"/>`],
  // 18 propeller cap
  ['front', (cx, t) => `<path d="M${cx - 18} ${t + 6} A18 16 0 0 1 ${cx + 18} ${t + 6} Z" fill="#3d7bff" ${SW}/><path d="M${cx} ${t - 10} v-8" stroke="${INK}" stroke-width="3"/><path d="M${cx - 18} ${t - 18} q18 -8 36 0 q-18 8 -36 0 Z" fill="#ff4f9a" ${SW}/>`],
  // 19 viking helmet
  ['front', (cx, t) => `<path d="M${cx - 24} ${t + 10} C${cx - 24} ${t - 16} ${cx + 24} ${t - 16} ${cx + 24} ${t + 10} Z" fill="#b8bcc8" ${SW}/><path d="M${cx - 24} ${t + 2} C${cx - 38} ${t - 2} ${cx - 40} ${t - 16} ${cx - 34} ${t - 26} C${cx - 32} ${t - 14} ${cx - 28} ${t - 8} ${cx - 20} ${t - 6} Z M${cx + 24} ${t + 2} C${cx + 38} ${t - 2} ${cx + 40} ${t - 16} ${cx + 34} ${t - 26} C${cx + 32} ${t - 14} ${cx + 28} ${t - 8} ${cx + 20} ${t - 6} Z" fill="#fff4d6" ${SW}/><path d="M${cx - 24} ${t + 8} H${cx + 24}" stroke="#8a6a2b" stroke-width="5"/>`],
  // 20 wizard hat
  ['front', (cx, t) => `<path d="M${cx - 30} ${t + 8} Q${cx} ${t - 2} ${cx + 30} ${t + 8} Q${cx + 12} ${t + 2} ${cx + 12} ${t - 4} L${cx + 6} ${t - 44} L${cx - 14} ${t - 2} Q${cx - 14} ${t + 4} ${cx - 30} ${t + 8} Z" fill="#5b2bd1" ${SW}/><path transform="translate(${cx - 2} ${t - 16}) scale(.5)" d="M0 -10 L3 -3 L10 -3 L4.5 1.5 L6.5 9 L0 4.5 L-6.5 9 L-4.5 1.5 L-10 -3 L-3 -3 Z" fill="#ffd23f"/>`],
  // 21 bug antennae
  ['back', (cx, t, d) => `<path d="M${cx - 8} ${t + 6} Q${cx - 14} ${t - 14} ${cx - 24} ${t - 22} M${cx + 8} ${t + 6} Q${cx + 14} ${t - 14} ${cx + 24} ${t - 22}" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round"/><circle cx="${cx - 25}" cy="${t - 23}" r="5" fill="${d.c2}" ${SW}/><circle cx="${cx + 25}" cy="${t - 23}" r="5" fill="${d.c2}" ${SW}/>`],
  // 22 mohawk
  ['back', (cx, t) => `<path d="M${cx - 12} ${t + 8} L${cx - 14} ${t - 16} L${cx - 6} ${t - 6} L${cx - 4} ${t - 26} L${cx + 2} ${t - 8} L${cx + 6} ${t - 26} L${cx + 8} ${t - 6} L${cx + 16} ${t - 18} L${cx + 12} ${t + 8} Z" fill="#ff4f9a" ${SW}/>`],
  // 23 headphones
  ['front', (cx, t, d) => `<path d="M${d.x1 + 4} ${t + 30} C${d.x1 + 2} ${t - 14} ${d.x2 - 2} ${t - 14} ${d.x2 - 4} ${t + 30}" fill="none" stroke="${INK}" stroke-width="7"/><path d="M${d.x1 + 4} ${t + 30} C${d.x1 + 2} ${t - 14} ${d.x2 - 2} ${t - 14} ${d.x2 - 4} ${t + 30}" fill="none" stroke="#ff4f9a" stroke-width="3"/><rect x="${d.x1 - 4}" y="${t + 22}" width="14" height="22" rx="6" fill="#ff4f9a" ${SW}/><rect x="${d.x2 - 10}" y="${t + 22}" width="14" height="22" rx="6" fill="#ff4f9a" ${SW}/>`],
  // 24 top hat
  ['front', (cx, t) => `<path d="M${cx - 26} ${t + 6} H${cx + 26}" stroke="${INK}" stroke-width="7" stroke-linecap="round"/><rect x="${cx - 15}" y="${t - 30}" width="30" height="34" rx="3" fill="#20142e" ${SW}/><path d="M${cx - 15} ${t - 4} H${cx + 15}" stroke="#e8384f" stroke-width="5"/>`],
  // 25 pirate hat
  ['front', (cx, t) => `<path d="M${cx - 34} ${t + 8} Q${cx - 26} ${t - 22} ${cx} ${t - 22} Q${cx + 26} ${t - 22} ${cx + 34} ${t + 8} Q${cx} ${t - 4} ${cx - 34} ${t + 8} Z" fill="#20142e" ${SW}/><circle cx="${cx}" cy="${t - 9}" r="5" fill="#fff"/><path d="M${cx - 5} ${t - 2} l10 0" stroke="#fff" stroke-width="2.5"/>`],
  // 26 cowboy hat
  ['front', (cx, t) => `<path d="M${cx - 36} ${t + 2} Q${cx - 30} ${t + 12} ${cx} ${t + 10} Q${cx + 30} ${t + 12} ${cx + 36} ${t + 2} Q${cx + 30} ${t + 2} ${cx + 18} ${t + 2} L${cx + 14} ${t - 22} Q${cx} ${t - 16} ${cx - 14} ${t - 22} L${cx - 18} ${t + 2} Q${cx - 30} ${t + 2} ${cx - 36} ${t + 2} Z" fill="#b5733a" ${SW}/><path d="M${cx - 17} ${t - 4} H${cx + 17}" stroke="#6b3d14" stroke-width="4"/>`],
  // 27 space bubble helmet
  ['front', (cx, t, d) => `<circle cx="${cx}" cy="${t + 26}" r="${Math.min(46, (d.x2 - d.x1) / 2 + 8)}" fill="#bff6ff" fill-opacity=".28" ${SW}/><path d="M${cx - 26} ${t + 4} q10 -14 26 -16" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".8"/>`],
  // 28 chef hat
  ['front', (cx, t) => `<path d="M${cx - 16} ${t + 6} L${cx - 16} ${t - 6} Q${cx - 30} ${t - 14} ${cx - 18} ${t - 26} Q${cx - 10} ${t - 38} ${cx} ${t - 28} Q${cx + 10} ${t - 38} ${cx + 18} ${t - 26} Q${cx + 30} ${t - 14} ${cx + 16} ${t - 6} L${cx + 16} ${t + 6} Z" fill="#fff" ${SW}/>`],
  // 29 bunny ears
  ['back', (cx, t, d) => `<path d="M${cx - 16} ${t + 8} C${cx - 30} ${t - 30} ${cx - 10} ${t - 40} ${cx - 6} ${t + 4} Z M${cx + 16} ${t + 8} C${cx + 30} ${t - 30} ${cx + 10} ${t - 40} ${cx + 6} ${t + 4} Z" fill="${d.c}" ${SW}/><path d="M${cx - 14} ${t} C${cx - 22} ${t - 24} ${cx - 12} ${t - 30} ${cx - 10} ${t}" fill="#ff9dc0"/><path d="M${cx + 14} ${t} C${cx + 22} ${t - 24} ${cx + 12} ${t - 30} ${cx + 10} ${t}" fill="#ff9dc0"/>`],
  // 30 ninja headband
  ['front', (cx, t, d) => `<path d="M${d.x1 + 2} ${t + 12} Q${cx} ${t + 4} ${d.x2 - 2} ${t + 12} L${d.x2 - 2} ${t + 20} Q${cx} ${t + 12} ${d.x1 + 2} ${t + 20} Z" fill="#e8384f" ${SW}/><path d="M${d.x2 - 2} ${t + 15} l14 -6 l-2 12 Z M${d.x2 - 2} ${t + 17} l12 8" fill="#e8384f" ${SW}/>`],
  // 31 mushroom cap
  ['front', (cx, t, d) => `<path d="M${d.x1 - 6} ${t + 18} C${d.x1 - 6} ${t - 22} ${d.x2 + 6} ${t - 22} ${d.x2 + 6} ${t + 18} Q${cx} ${t + 8} ${d.x1 - 6} ${t + 18} Z" fill="#e8384f" ${SW}/><circle cx="${cx - 16}" cy="${t - 2}" r="6" fill="#fff"/><circle cx="${cx + 12}" cy="${t - 8}" r="5" fill="#fff"/><circle cx="${cx + 28}" cy="${t + 6}" r="4" fill="#fff"/>`],
  // 32 unicorn horn
  ['back', (cx, t) => `<path d="M${cx - 8} ${t + 6} L${cx} ${t - 30} L${cx + 8} ${t + 6} Z" fill="#ffd23f" ${SW}/><path d="M${cx - 5} ${t - 4} l9 -4 M${cx - 3} ${t - 14} l7 -3" stroke="${INK}" stroke-width="2"/>`],
  // 33 dragon frill
  ['back', (cx, t, d) => `<path d="M${cx - 26} ${t + 14} L${cx - 30} ${t - 8} L${cx - 16} ${t + 2} L${cx - 12} ${t - 20} L${cx} ${t - 2} L${cx + 12} ${t - 20} L${cx + 16} ${t + 2} L${cx + 30} ${t - 8} L${cx + 26} ${t + 14} Z" fill="${d.c2}" ${SW}/>`],
];

// ---------- face extras (drawn over the eyes/mouth) ----------
const FACES = [
  () => '',
  // 1 gold visor
  (cx, ey) => `<path d="M${cx - 26} ${ey - 9} Q${cx} ${ey - 14} ${cx + 26} ${ey - 9} L${cx + 22} ${ey + 9} Q${cx} ${ey + 13} ${cx - 22} ${ey + 9} Z" fill="#ffb21f" ${SW}/><path d="M${cx - 16} ${ey - 6} q10 -3 20 -2" stroke="#fff" stroke-width="3.5" stroke-linecap="round" opacity=".85"/>`,
  // 2 dark visor
  (cx, ey) => `<path d="M${cx - 26} ${ey - 9} Q${cx} ${ey - 14} ${cx + 26} ${ey - 9} L${cx + 22} ${ey + 9} Q${cx} ${ey + 13} ${cx - 22} ${ey + 9} Z" fill="#1a1a2a" ${SW}/><path d="M${cx - 16} ${ey - 6} q10 -3 20 -2" stroke="#7fd8ff" stroke-width="3" stroke-linecap="round" opacity=".8"/>`,
  // 3 sunglasses
  (cx, ey) => `<path d="M${cx - 25} ${ey - 6} H${cx + 25}" stroke="${INK}" stroke-width="4"/><path d="M${cx - 24} ${ey - 6} h18 q0 14 -9 14 q-9 0 -9 -14 Z M${cx + 6} ${ey - 6} h18 q0 14 -9 14 q-9 0 -9 -14 Z" fill="#1a1a2a" ${SW}/>`,
  // 4 eyepatch
  (cx, ey) => `<path d="M${cx - 30} ${ey - 14} L${cx + 26} ${ey + 8}" stroke="${INK}" stroke-width="3"/><ellipse cx="${cx - 13}" cy="${ey}" rx="10" ry="9" fill="#1a1a2a" ${SW}/>`,
  // 5 monocle
  (cx, ey) => `<circle cx="${cx + 13}" cy="${ey}" r="11" fill="#bff6ff" fill-opacity=".3" stroke="#d4a017" stroke-width="3.5"/><path d="M${cx + 22} ${ey + 6} q4 16 -2 26" fill="none" stroke="#d4a017" stroke-width="2"/>`,
  // 6 scouter
  (cx, ey) => `<path d="M${cx + 26} ${ey - 10} v18" stroke="${INK}" stroke-width="6"/><path d="M${cx + 2} ${ey - 10} H${cx + 26} V${ey + 6} H${cx + 2} Z" fill="#3ddc84" fill-opacity=".6" ${SW}/>`,
  // 7 mustache
  (cx, ey) => `<path d="M${cx} ${ey + 18} q-8 -6 -16 0 q-8 6 -12 -2 q4 10 14 8 q10 -2 14 -6 q4 4 14 6 q10 2 14 -8 q-4 8 -12 2 q-8 -6 -16 0 Z" fill="#5a3410" ${SW}/>`,
  // 8 goggles
  (cx, ey) => `<path d="M${cx - 34} ${ey} H${cx + 34}" stroke="#6b3d14" stroke-width="6"/><circle cx="${cx - 13}" cy="${ey}" r="10" fill="#bff6ff" fill-opacity=".5" stroke="#b5733a" stroke-width="4"/><circle cx="${cx + 13}" cy="${ey}" r="10" fill="#bff6ff" fill-opacity=".5" stroke="#b5733a" stroke-width="4"/>`,
  // 9 bow tie
  (cx, ey) => `<path d="M${cx} ${ey + 42} l-14 -7 v14 Z M${cx} ${ey + 42} l14 -7 v14 Z" fill="#c8102e" ${SW}/><circle cx="${cx}" cy="${ey + 42}" r="3.5" fill="#c8102e" ${SW}/>`,
  // 10 ninja mask (covers mouth)
  (cx, ey) => `<path d="M${cx - 30} ${ey + 12} Q${cx} ${ey + 8} ${cx + 30} ${ey + 12} L${cx + 26} ${ey + 34} Q${cx} ${ey + 40} ${cx - 26} ${ey + 34} Z" fill="#20142e" ${SW}/>`,
  // 11 freckles
  (cx, ey) => `<g fill="#b5733a"><circle cx="${cx - 22}" cy="${ey + 14}" r="1.8"/><circle cx="${cx - 18}" cy="${ey + 18}" r="1.8"/><circle cx="${cx - 25}" cy="${ey + 19}" r="1.8"/><circle cx="${cx + 22}" cy="${ey + 14}" r="1.8"/><circle cx="${cx + 18}" cy="${ey + 18}" r="1.8"/><circle cx="${cx + 25}" cy="${ey + 19}" r="1.8"/></g>`,
  // 12 war paint
  (cx, ey) => `<path d="M${cx - 28} ${ey + 12} l10 0 M${cx - 28} ${ey + 18} l10 0 M${cx + 18} ${ey + 12} l10 0 M${cx + 18} ${ey + 18} l10 0" stroke="#e8384f" stroke-width="3.5" stroke-linecap="round"/>`,
  // 13 long beard
  (cx, ey) => `<path d="M${cx - 22} ${ey + 16} Q${cx - 26} ${ey + 50} ${cx} ${ey + 62} Q${cx + 26} ${ey + 50} ${cx + 22} ${ey + 16} Q${cx + 10} ${ey + 28} ${cx} ${ey + 22} Q${cx - 10} ${ey + 28} ${cx - 22} ${ey + 16} Z" fill="#f4f4f4" ${SW}/>`,
  // 14 round glasses
  (cx, ey) => `<circle cx="${cx - 13}" cy="${ey}" r="11" fill="none" stroke="${INK}" stroke-width="3.5"/><circle cx="${cx + 13}" cy="${ey}" r="11" fill="none" stroke="${INK}" stroke-width="3.5"/><path d="M${cx - 2} ${ey} h4" stroke="${INK}" stroke-width="3"/>`,
  // 15 electric cheeks
  (cx, ey) => `<circle cx="${cx - 25}" cy="${ey + 16}" r="7" fill="#ff4d5e" ${SW}/><circle cx="${cx + 25}" cy="${ey + 16}" r="7" fill="#ff4d5e" ${SW}/>`,
  // 16 bandolier
  (cx, ey) => `<path d="M${cx - 28} ${ey + 22} L${cx + 26} ${ey + 66}" stroke="#5a3410" stroke-width="9" stroke-linecap="round"/><path d="M${cx - 16} ${ey + 31} l4 4 M${cx - 4} ${ey + 41} l4 4 M${cx + 8} ${ey + 51} l4 4" stroke="#c0c6d4" stroke-width="5"/>`,
  // 17 scarf
  (cx, ey) => `<path d="M${cx - 28} ${ey + 34} Q${cx} ${ey + 44} ${cx + 28} ${ey + 34} L${cx + 28} ${ey + 42} Q${cx} ${ey + 52} ${cx - 28} ${ey + 42} Z" fill="#e8384f" ${SW}/><path d="M${cx + 14} ${ey + 44} l4 26 l10 -2 l-4 -26 Z" fill="#e8384f" ${SW}/><path d="M${cx - 20} ${ey + 38} h8 M${cx} ${ey + 42} h8" stroke="#ffd23f" stroke-width="3"/>`,
];

// ---------- things behind the body ----------
const BACKS = [
  () => '',
  // 1 bat wings
  (d) => `<path d="M${d.x1 + 6} ${d.t + 40} L${d.x1 - 26} ${d.t + 18} L${d.x1 - 20} ${d.t + 36} L${d.x1 - 30} ${d.t + 44} L${d.x1 - 14} ${d.t + 50} L${d.x1 - 16} ${d.t + 62} Z M${d.x2 - 6} ${d.t + 40} L${d.x2 + 26} ${d.t + 18} L${d.x2 + 20} ${d.t + 36} L${d.x2 + 30} ${d.t + 44} L${d.x2 + 14} ${d.t + 50} L${d.x2 + 16} ${d.t + 62} Z" fill="#4a3aa8" ${SW}/>`,
  // 2 angel wings
  (d) => `<path d="M${d.x1 + 8} ${d.t + 36} C${d.x1 - 20} ${d.t + 12} ${d.x1 - 34} ${d.t + 30} ${d.x1 - 24} ${d.t + 44} C${d.x1 - 30} ${d.t + 50} ${d.x1 - 20} ${d.t + 62} ${d.x1 + 6} ${d.t + 56} Z M${d.x2 - 8} ${d.t + 36} C${d.x2 + 20} ${d.t + 12} ${d.x2 + 34} ${d.t + 30} ${d.x2 + 24} ${d.t + 44} C${d.x2 + 30} ${d.t + 50} ${d.x2 + 20} ${d.t + 62} ${d.x2 - 6} ${d.t + 56} Z" fill="#fff" ${SW}/>`,
  // 3 lightning tail
  (d) => `<path d="M${d.x2 - 8} ${d.b - 16} L${d.x2 + 8} ${d.b - 26} L${d.x2 + 2} ${d.b - 36} L${d.x2 + 18} ${d.b - 46} L${d.x2 + 12} ${d.b - 58} L${d.x2 + 28} ${d.b - 64} L${d.x2 + 22} ${d.b - 46} L${d.x2 + 12} ${d.b - 38} L${d.x2 + 18} ${d.b - 28} L${d.x2} ${d.b - 10} Z" fill="#ffd23f" ${SW}/>`,
  // 4 cape
  (d) => `<path d="M${d.x1 + 6} ${d.t + 36} Q${d.x1 - 12} ${d.b} ${d.x1 - 10} ${d.b + 2} L${d.x2 + 10} ${d.b + 2} Q${d.x2 + 12} ${d.b} ${d.x2 - 6} ${d.t + 36} Z" fill="${d.c2 === d.c ? '#c8102e' : d.c2}" ${SW}/>`,
  // 5 jetpack
  (d) => `<rect x="${d.x1 - 10}" y="${d.t + 34}" width="16" height="36" rx="7" fill="#b8bcc8" ${SW}/><rect x="${d.x2 - 6}" y="${d.t + 34}" width="16" height="36" rx="7" fill="#b8bcc8" ${SW}/><path d="M${d.x1 - 6} ${d.t + 70} q4 10 8 0 M${d.x2 - 2} ${d.t + 70} q4 10 8 0" fill="#ff8a1f" stroke="#ff8a1f" stroke-width="3"/>`,
  // 6 back spikes
  (d) => `<path d="M${d.x1 + 4} ${d.t + 30} l-12 4 8 6 -12 6 10 6 -10 8 14 2 Z M${d.x2 - 4} ${d.t + 30} l12 4 -8 6 12 6 -10 6 10 8 -14 2 Z" fill="${d.c2}" ${SW}/>`,
  // 7 flame tail
  (d) => `<path d="M${d.x2 - 8} ${d.b - 12} Q${d.x2 + 16} ${d.b - 10} ${d.x2 + 18} ${d.b - 34}" fill="none" stroke="${INK}" stroke-width="10" stroke-linecap="round"/><path d="M${d.x2 - 8} ${d.b - 12} Q${d.x2 + 16} ${d.b - 10} ${d.x2 + 18} ${d.b - 34}" fill="none" stroke="${d.c}" stroke-width="5" stroke-linecap="round"/><path d="M${d.x2 + 10} ${d.b - 34} Q${d.x2 + 8} ${d.b - 52} ${d.x2 + 18} ${d.b - 60} Q${d.x2 + 20} ${d.b - 48} ${d.x2 + 28} ${d.b - 50} Q${d.x2 + 30} ${d.b - 38} ${d.x2 + 24} ${d.b - 32} Z" fill="#ff8a1f" ${SW}/>`,
  // 8 fins
  (d) => `<path d="M${d.x1 + 4} ${d.t + 44} L${d.x1 - 18} ${d.t + 36} L${d.x1 - 10} ${d.t + 60} Z M${d.x2 - 4} ${d.t + 44} L${d.x2 + 18} ${d.t + 36} L${d.x2 + 10} ${d.t + 60} Z M60 ${d.t + 2} L70 ${d.t - 16} L76 ${d.t + 8} Z" fill="#5ee0ff" ${SW}/>`,
  // 9 turtle shell
  (d) => `<ellipse cx="60" cy="${d.t + 52}" rx="${(d.x2 - d.x1) / 2 + 8}" ry="${(d.b - d.t) / 2 + 2}" fill="#6b4a2b" ${SW}/><ellipse cx="60" cy="${d.t + 52}" rx="${(d.x2 - d.x1) / 2 + 2}" ry="${(d.b - d.t) / 2 - 4}" fill="#3ddc84" stroke="#2a8a4a" stroke-width="3"/>`,
  // 10 butterfly wings
  (d) => `<path d="M${d.x1 + 8} ${d.t + 40} C${d.x1 - 30} ${d.t + 6} ${d.x1 - 34} ${d.t + 44} ${d.x1 - 6} ${d.t + 48} C${d.x1 - 26} ${d.t + 68} ${d.x1 + 2} ${d.t + 72} ${d.x1 + 8} ${d.t + 54} Z M${d.x2 - 8} ${d.t + 40} C${d.x2 + 30} ${d.t + 6} ${d.x2 + 34} ${d.t + 44} ${d.x2 + 6} ${d.t + 48} C${d.x2 + 26} ${d.t + 68} ${d.x2 - 2} ${d.t + 72} ${d.x2 - 8} ${d.t + 54} Z" fill="#ff9de0" ${SW}/><circle cx="${d.x1 - 14}" cy="${d.t + 34}" r="4" fill="#fff"/><circle cx="${d.x2 + 14}" cy="${d.t + 34}" r="4" fill="#fff"/>`,
  // 11 dragon wings
  (d) => `<path d="M${d.x1 + 8} ${d.t + 38} L${d.x1 - 14} ${d.t + 4} L${d.x1 - 20} ${d.t + 30} L${d.x1 - 32} ${d.t + 30} L${d.x1 - 22} ${d.t + 46} L${d.x1 - 26} ${d.t + 58} L${d.x1 + 6} ${d.t + 56} Z M${d.x2 - 8} ${d.t + 38} L${d.x2 + 14} ${d.t + 4} L${d.x2 + 20} ${d.t + 30} L${d.x2 + 32} ${d.t + 30} L${d.x2 + 22} ${d.t + 46} L${d.x2 + 26} ${d.t + 58} L${d.x2 - 6} ${d.t + 56} Z" fill="${d.c2}" ${SW}/>`,
  // 12 fluffy tail
  (d) => `<circle cx="${d.x2 + 4}" cy="${d.b - 16}" r="12" fill="#fff" ${SW}/>`,
];

// ---------- held items (in the right hand, pointing up) ----------
const saber = col => (x, y) => `<rect x="${x - 3}" y="${y - 6}" width="6" height="14" rx="2" fill="#b8bcc8" ${SW}/><rect x="${x - 4}" y="${y - 46}" width="8" height="40" rx="4" fill="${col}" opacity=".45"/><rect x="${x - 2}" y="${y - 44}" width="4" height="38" rx="2" fill="#fff"/>`;
const HOLDS = [
  () => '',
  saber('#3d9bff'), saber('#ff2b3d'), saber('#3ddc84'),
  // 4 blaster
  (x, y) => `<path d="M${x - 4} ${y + 4} v-10 h22 v8 h-12 v8 Z" fill="#6a6f80" ${SW}/><rect x="${x + 4}" y="${y - 10}" width="12" height="4" fill="#ff4d5e"/>`,
  // 5 gadget wand
  (x, y) => `<rect x="${x - 3}" y="${y - 24}" width="6" height="30" rx="2" fill="#c0c6d4" ${SW}/><circle cx="${x}" cy="${y - 27}" r="5" fill="#3ddc84" ${SW}/><circle cx="${x}" cy="${y - 27}" r="9" fill="#3ddc84" opacity=".35"/>`,
  // 6 staff
  (x, y) => `<path d="M${x} ${y + 14} V${y - 34}" stroke="${INK}" stroke-width="7" stroke-linecap="round"/><path d="M${x} ${y + 14} V${y - 34}" stroke="#8a5a2b" stroke-width="3.5" stroke-linecap="round"/><circle cx="${x}" cy="${y - 38}" r="7" fill="#a26bff" ${SW}/>`,
  // 7 shield
  (x, y) => `<path d="M${x - 12} ${y - 14} H${x + 12} V${y} Q${x + 12} ${y + 12} ${x} ${y + 18} Q${x - 12} ${y + 12} ${x - 12} ${y} Z" fill="#3d7bff" ${SW}/><path d="M${x} ${y - 10} v24 M${x - 8} ${y - 2} h16" stroke="#ffd23f" stroke-width="3"/>`,
  // 8 energy orb
  (x, y) => `<circle cx="${x + 4}" cy="${y - 12}" r="14" fill="#5ee0ff" opacity=".35"/><circle cx="${x + 4}" cy="${y - 12}" r="9" fill="#bff6ff" stroke="#3d9bff" stroke-width="3"/>`,
  // 9 virtual pet device
  (x, y) => `<path d="M${x} ${y - 22} C${x + 14} ${y - 22} ${x + 16} ${y + 6} ${x} ${y + 6} C${x - 16} ${y + 6} ${x - 14} ${y - 22} ${x} ${y - 22} Z" fill="#ff9de0" ${SW}/><rect x="${x - 7}" y="${y - 14}" width="14" height="10" rx="2" fill="#c8e6a0" stroke="${INK}" stroke-width="2"/><rect x="${x - 2}" y="${y - 11}" width="4" height="4" fill="${INK}"/><circle cx="${x - 5}" cy="${y}" r="1.8" fill="${INK}"/><circle cx="${x}" cy="${y + 1}" r="1.8" fill="${INK}"/><circle cx="${x + 5}" cy="${y}" r="1.8" fill="${INK}"/>`,
  // 10 microphone
  (x, y) => `<rect x="${x - 2.5}" y="${y - 16}" width="5" height="22" fill="#3a3a48" ${SW}/><circle cx="${x}" cy="${y - 20}" r="7" fill="#b8bcc8" ${SW}/>`,
  // 11 trophy
  (x, y) => `<path d="M${x - 10} ${y - 24} H${x + 10} Q${x + 10} ${y - 6} ${x} ${y - 6} Q${x - 10} ${y - 6} ${x - 10} ${y - 24} Z M${x - 3} ${y - 6} h6 v8 h-6 Z M${x - 8} ${y + 2} h16 v5 h-16 Z" fill="#ffd23f" ${SW}/>`,
  // 12 star wand
  (x, y) => `<path d="M${x} ${y + 8} V${y - 20}" stroke="${INK}" stroke-width="4"/><path transform="translate(${x} ${y - 26})" d="M0 -10 L3 -3 L10 -3 L4.5 1.5 L6.5 9 L0 4.5 L-6.5 9 L-4.5 1.5 L-10 -3 L-3 -3 Z" fill="#ffd23f" ${SW}/>`,
  // 13 hammer
  (x, y) => `<path d="M${x} ${y + 10} V${y - 24}" stroke="${INK}" stroke-width="7" stroke-linecap="round"/><path d="M${x} ${y + 10} V${y - 24}" stroke="#8a5a2b" stroke-width="3.5"/><rect x="${x - 14}" y="${y - 36}" width="28" height="14" rx="3" fill="#b8bcc8" ${SW}/>`,
  // 14 game controller
  (x, y) => `<path d="M${x - 14} ${y - 12} H${x + 14} Q${x + 20} ${y - 12} ${x + 20} ${y} Q${x + 20} ${y + 6} ${x + 14} ${y + 4} L${x + 8} ${y - 2} H${x - 8} L${x - 14} ${y + 4} Q${x - 20} ${y + 6} ${x - 20} ${y} Q${x - 20} ${y - 12} ${x - 14} ${y - 12} Z" fill="#4a4a5a" ${SW}/><path d="M${x - 12} ${y - 6} h6 M${x - 9} ${y - 9} v6" stroke="#fff" stroke-width="2"/><circle cx="${x + 9}" cy="${y - 7}" r="2" fill="#ff4d5e"/><circle cx="${x + 13}" cy="${y - 4}" r="2" fill="#3ddc84"/>`,
  // 15 lollipop
  (x, y) => `<path d="M${x} ${y + 8} V${y - 14}" stroke="#fff" stroke-width="4" /><circle cx="${x}" cy="${y - 22}" r="10" fill="#ff4f9a" ${SW}/><path d="M${x - 5} ${y - 24} q5 -6 10 0 q-2 6 -6 4" fill="none" stroke="#fff" stroke-width="2.5"/>`,
  // 16 trident / spear
  (x, y) => `<path d="M${x} ${y + 12} V${y - 30}" stroke="${INK}" stroke-width="6" stroke-linecap="round"/><path d="M${x} ${y + 12} V${y - 30}" stroke="#c0c6d4" stroke-width="3"/><path d="M${x - 8} ${y - 26} V${y - 38} M${x} ${y - 28} V${y - 44} M${x + 8} ${y - 26} V${y - 38} M${x - 8} ${y - 26} H${x + 8}" stroke="${INK}" stroke-width="3.5" stroke-linecap="round" fill="none"/>`,
  // 17 plasma rifle
  (x, y) => `<path d="M${x - 10} ${y + 6} v-12 h30 v10 h-14 v6 Z" fill="#5d7a3a" ${SW}/><rect x="${x + 4}" y="${y - 12}" width="20" height="6" rx="2" fill="#3a3a48" ${SW}/><circle cx="${x + 26}" cy="${y - 9}" r="3" fill="#5ef2ff"/>`,
  // 18 balloon
  (x, y) => `<path d="M${x} ${y + 4} q-4 -16 2 -30" fill="none" stroke="${INK}" stroke-width="2"/><ellipse cx="${x + 2}" cy="${y - 38}" rx="10" ry="12" fill="#ff4d5e" ${SW}/>`,
];

function pattern(type, clipId, d) {
  const { x1, x2, t, b } = d;
  switch (type) {
    case 1: return `<g clip-path="url(#${clipId})" fill="#fff" opacity=".35"><circle cx="${x1 + 12}" cy="${t + 30}" r="7"/><circle cx="${x2 - 10}" cy="${t + 44}" r="9"/><circle cx="${x1 + 18}" cy="${b - 22}" r="6"/><circle cx="${x2 - 18}" cy="${b - 12}" r="5"/></g>`;
    case 2: return `<g clip-path="url(#${clipId})"><ellipse cx="60" cy="${b - 14}" rx="${(x2 - x1) * .3}" ry="20" fill="#fff4d6" stroke="${INK}" stroke-width="3"/></g>`;
    case 3: return `<g clip-path="url(#${clipId})" stroke="#000" stroke-opacity=".16" stroke-width="7"><path d="M0 ${t + 48} H120 M0 ${t + 64} H120 M0 ${t + 80} H120"/></g>`;
    case 4: return `<g clip-path="url(#${clipId})"><path d="M${x1} ${t + 66} H${x2} V${t + 74} H${x1} Z" fill="${d.c2}" stroke="${INK}" stroke-width="2.5"/><rect x="54" y="${t + 64}" width="12" height="12" rx="2" fill="#ffd23f" stroke="${INK}" stroke-width="2.5"/></g>`;
    case 5: return `<g clip-path="url(#${clipId})" fill="${d.c2}" opacity=".9"><circle cx="${x1 + 16}" cy="${b - 26}" r="3"/><circle cx="${x2 - 16}" cy="${b - 26}" r="3"/><rect x="${x1 + 10}" y="${t + 60}" width="${x2 - x1 - 20}" height="5" rx="2"/></g>`;
    default: return '';
  }
}

const darker = hex => {
  const n = parseInt(hex.slice(1), 16);
  const f = v => Math.max(0, Math.round(v * .62)).toString(16).padStart(2, '0');
  return '#' + f(n >> 16) + f((n >> 8) & 255) + f(n & 255);
};

let uid = 0;
const pickIdx = (arr, i) => { const n = Math.floor(Number(i)) || 0; return arr[(n % arr.length + arr.length) % arr.length]; };

export function creatureSVG(c, { mood = '', still = false, cls = '' } = {}) {
  if (!c) c = { body: 0, color: COLORS[0], eyes: 0, mouth: 0, top: 0, pattern: 0 };
  const [bodyPath, x1, x2, t, b, eyeOff, floats] = pickIdx(BODIES, c.body);
  const color = /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : COLORS[0];
  if (c.color2 && !/^#[0-9a-f]{6}$/i.test(c.color2)) c = { ...c, color2: null };
  const d = { c: color, c2: c.color2 || darker(color), x1, x2, t, b };
  const id = 'crc' + (++uid);
  const eyeY = t + eyeOff;
  const mouthY = eyeY + 24;
  const delay = -((Math.abs(Math.floor(Number(c.seed))) || 0) % 17) / 10;
  const [topLayer, topFn] = pickIdx(TOPS, c.top);
  const top = topFn(60, t, d);
  const hx = x2 + 2, hy = t + 52;
  const hold = pickIdx(HOLDS, c.hold)(hx + 2, hy - 2);
  const feet = floats ? '' : `<ellipse cx="44" cy="${b + 1}" rx="10" ry="6" fill="${color}" ${SW}/><ellipse cx="76" cy="${b + 1}" rx="10" ry="6" fill="${color}" ${SW}/>`;
  return `<svg class="creature ${mood ? 'mood-' + mood : ''} ${still ? 'still' : ''} ${cls}" viewBox="-14 -26 148 148" aria-hidden="true">
  <defs><clipPath id="${id}">${bodyPath}</clipPath></defs>
  <ellipse cx="60" cy="116" rx="34" ry="5" fill="#000" opacity=".18"/>
  <g class="cr-all" style="animation-delay:${delay}s">
    ${pickIdx(BACKS, c.back)(d)}
    ${feet}
    <g class="cr-arm-l" style="animation-delay:${delay}s;transform-origin:${x1 + 4}px ${hy}px"><ellipse cx="${x1 - 2}" cy="${hy}" rx="9" ry="6" fill="${color}" ${SW}/></g>
    ${topLayer === 'back' ? `<g class="cr-top" style="animation-delay:${delay}s">${top}</g>` : ''}
    <g fill="${color}" ${SW} stroke-width="4">${bodyPath}</g>
    ${pattern(c.pattern, id, d)}
    <g fill="none" stroke="${INK}" stroke-width="4" stroke-linejoin="round">${bodyPath}</g>
    <circle cx="${60 - 24}" cy="${mouthY - 4}" r="5" fill="#ff6f9f" opacity=".45"/>
    <circle cx="${60 + 24}" cy="${mouthY - 4}" r="5" fill="#ff6f9f" opacity=".45"/>
    <g class="cr-eyes" style="animation-delay:${delay * 2}s">${pickIdx(EYES, c.eyes)(60, eyeY)}</g>
    ${pickIdx(MOUTHS, c.mouth)(60, mouthY)}
    ${pickIdx(FACES, c.face)(60, eyeY)}
    ${topLayer === 'front' && top ? `<g class="cr-top" style="animation-delay:${delay}s">${top}</g>` : ''}
    <g class="cr-arm-r" style="animation-delay:${delay}s;transform-origin:${x2 - 4}px ${hy}px">${hold}<ellipse cx="${hx}" cy="${hy}" rx="9" ry="6" fill="${color}" ${SW}/></g>
  </g>
</svg>`;
}

// ---------- 100 named characters ----------
// [name, body, colour, colour2, eyes, mouth, top, pattern, face, back, hold]
const P = [
  // Armoured space soldiers
  ['Visor Trooper', 3, '#6b8a3a', '#4a6127', 0, 11, 8, 0, 1, 5, 17],
  ['Blue Team Lead', 3, '#3d6fd1', '#27489a', 0, 11, 8, 0, 1, 0, 4],
  ['Red Team Rookie', 3, '#d8434c', '#9a2730', 0, 11, 8, 0, 1, 0, 4],
  ['Squeaky Grunt', 9, '#ff8a1f', '#8a5a2b', 6, 8, 21, 0, 0, 5, 4],
  ['Shadow Elite', 1, '#5b4ab8', '#2a1f6b', 6, 10, 14, 0, 0, 0, 2],
  ['Hell Hunter', 3, '#4f8a3a', '#2f5a22', 0, 11, 8, 3, 2, 0, 17],
  ['Horned Imp', 0, '#c0603a', '#7a3418', 6, 10, 1, 1, 0, 1, 0],
  ['Pinky Brute', 9, '#ff8fb0', '#b84a6a', 11, 10, 0, 0, 0, 0, 0],
  ['Floating Eyeball', 10, '#e8384f', '#8a1022', 9, 10, 1, 0, 0, 0, 0],
  ['Brimstone Baron', 1, '#e8a890', '#8a4a3a', 6, 8, 14, 2, 0, 0, 8],
  ['Flaming Skull', 10, '#e6e2d6', '#8a8a8a', 6, 10, 16, 0, 0, 0, 0],
  ['Cyber Brute', 3, '#9a5a44', '#5a3020', 9, 10, 14, 0, 0, 0, 17],
  // Pocket critters
  ['Sparkmouse', 0, '#ffd23f', '#1d1137', 7, 1, 9, 0, 15, 3, 0],
  ['Emberzard', 4, '#ff8a1f', '#c85a10', 7, 0, 0, 2, 0, 7, 0],
  ['Shellsquirt', 0, '#5ee0ff', '#2a8aa8', 7, 1, 0, 2, 0, 9, 0],
  ['Bulbsprout', 9, '#4fd49a', '#2a8a5a', 7, 0, 15, 1, 0, 0, 0],
  ['Gloomghost', 2, '#8a5ad8', '#4a2a8a', 6, 4, 0, 0, 0, 0, 0],
  ['Psy Kitty', 0, '#ff9de0', '#c860a8', 7, 13, 3, 0, 0, 12, 0],
  ['Pebble Golem', 5, '#9a8f84', '#5a524a', 0, 2, 0, 1, 0, 0, 0],
  ['Frost Fox', 4, '#c8fff4', '#5ec8d8', 7, 13, 9, 0, 0, 12, 0],
  ['Dozy Lump', 9, '#4f6f80', '#fff4d6', 12, 0, 3, 2, 0, 0, 0],
  ['Puffball Singer', 0, '#ffb0e0', '#c860a8', 7, 3, 4, 0, 0, 0, 10],
  ['Ducky Ducky', 0, '#ffd23f', '#c89a10', 11, 7, 4, 0, 0, 0, 0],
  ['Bolt Bunny', 1, '#ffe14d', '#c8a010', 7, 1, 29, 0, 15, 12, 0],
  ['Tubby Dragon', 0, '#ffb35c', '#3ddc84', 11, 0, 21, 2, 0, 11, 0],
  ['Gem Bat', 10, '#3d7bff', '#1a3a8a', 12, 8, 3, 0, 0, 1, 0],
  ['Magma Snail', 8, '#ff5e5e', '#8a2020', 11, 0, 16, 0, 0, 9, 0],
  ['Leaf Lizard', 1, '#3ddc84', '#1f8a4a', 7, 0, 15, 0, 0, 6, 0],
  // Digital monsters
  ['Byte Dino', 4, '#ff8a1f', '#c8a010', 7, 8, 0, 3, 0, 6, 0],
  ['Pixel Pup', 5, '#ffd23f', '#c89a10', 10, 12, 9, 0, 0, 0, 0],
  ['Data Dragon', 1, '#3d7bff', '#ffd23f', 6, 8, 33, 3, 0, 11, 0],
  ['Horn Hood', 0, '#5ee0ff', '#ffd23f', 7, 2, 32, 0, 0, 0, 0],
  ['Mega Circuit', 7, '#9aa3b5', '#e8384f', 8, 6, 13, 5, 0, 5, 17],
  ['Angel Byte', 0, '#fff4d6', '#ffd23f', 0, 0, 17, 0, 0, 2, 6],
  ['Virus Bat', 10, '#4a3aa8', '#1d1137', 6, 8, 14, 0, 0, 1, 0],
  ['Fluff Seed', 5, '#ff9de0', '#3ddc84', 11, 13, 15, 0, 0, 0, 0],
  ['Chrome Knight', 3, '#c0c6d4', '#e8384f', 0, 11, 8, 3, 2, 4, 1],
  // Virtual pets
  ['Eggling', 6, '#ffd23f', '#ff8a1f', 10, 12, 2, 0, 0, 0, 9],
  ['Blip Pet', 6, '#ff9de0', '#a26bff', 10, 12, 0, 1, 0, 0, 9],
  ['Pixel Blob', 0, '#b6f24a', '#5a8a10', 10, 12, 0, 0, 0, 0, 0],
  ['Beep Chick', 6, '#fff4d6', '#ffd23f', 10, 7, 4, 0, 0, 0, 9],
  ['Grandpa Pet', 6, '#5ee0ff', '#2a8aa8', 12, 12, 0, 0, 13, 0, 9],
  ['Bean Baby', 1, '#ffb35c', '#c8701f', 10, 12, 2, 0, 0, 0, 0],
  ['Ghost Pet', 2, '#ffffff', '#a8a8c8', 10, 12, 17, 0, 0, 2, 0],
  // Space opera
  ['Blue Blade Knight', 1, '#c8a27a', '#6b4a2b', 0, 0, 4, 0, 0, 4, 1],
  ['Dark Space Lord', 3, '#2b2b33', '#111118', 9, 6, 8, 5, 2, 4, 2],
  ['Bog Sage', 0, '#6ab0d3', '#3a6a8a', 12, 0, 9, 0, 0, 0, 6],
  ['Astro Droid', 7, '#f2f2f2', '#3d7bff', 9, 6, 13, 5, 0, 0, 0],
  ['Gold Etiquette Bot', 1, '#ffd23f', '#c89a10', 8, 6, 0, 0, 0, 0, 0],
  ['White Trooper', 3, '#f2f2f2', '#e6e6ee', 0, 11, 8, 0, 2, 0, 4],
  ['Furry Copilot', 5, '#8a5a2b', '#5a3410', 11, 4, 0, 0, 16, 0, 17],
  ['Bounty Rider', 3, '#5d7a3a', '#c8323c', 0, 11, 8, 0, 2, 5, 4],
  ['Green Blade Knight', 0, '#ffb35c', '#3a5a2b', 0, 0, 4, 0, 0, 4, 3],
  ['Sand Hood', 2, '#6b4a2b', '#3a2410', 8, 11, 0, 0, 0, 0, 0],
  ['Forest Furball', 5, '#8a5a2b', '#5a3410', 11, 0, 3, 2, 0, 0, 16],
  // Time travellers
  ['Time Traveller', 1, '#3d7bff', '#1a3a8a', 0, 0, 12, 0, 9, 0, 5],
  ['Bow Tie Boffin', 0, '#ffb35c', '#8a5a2b', 0, 0, 4, 0, 9, 0, 5],
  ['Scarf Wanderer', 1, '#c8a27a', '#6b4a2b', 7, 4, 4, 0, 17, 0, 5],
  ['Metal Marcher', 7, '#c0c6d4', '#6a6f80', 8, 6, 23, 3, 0, 0, 0],
  ['Stone Angel', 1, '#a8a8a8', '#6a6a6a', 12, 3, 0, 0, 0, 2, 0],
  ['Potato Soldier', 0, '#c8a27a', '#3a3a48', 11, 3, 8, 0, 0, 0, 4],
  ['Tin Dog', 7, '#c0c6d4', '#6a6f80', 8, 6, 21, 0, 0, 12, 0],
  ['Blue Box Keeper', 3, '#1a4ab8', '#0f2a6b', 0, 0, 4, 4, 14, 0, 5],
  // Energy fighters
  ['Super Spiky', 0, '#ffb35c', '#3d7bff', 7, 0, 10, 4, 0, 0, 8],
  ['Raging Spiky', 1, '#ffb35c', '#ff8a1f', 6, 4, 10, 4, 0, 0, 8],
  ['Spiky Prince', 3, '#3d7bff', '#f2f2f2', 6, 8, 11, 0, 0, 0, 0],
  ['Scouter Brute', 3, '#9a8f84', '#6b4a2b', 0, 0, 11, 0, 6, 0, 0],
  ['Green Antenna Sage', 1, '#3ddc84', '#a26bff', 6, 0, 21, 0, 0, 4, 0],
  ['Pink Blob Buddy', 0, '#ff9de0', '#ffd23f', 12, 1, 2, 4, 0, 4, 15],
  ['Frosty Tyrant', 1, '#f2f2f2', '#a26bff', 6, 8, 1, 2, 0, 0, 8],
  ['Turtle Hermit', 0, '#ffb35c', '#3ddc84', 0, 0, 0, 0, 13, 9, 6],
  ['Bald Monk', 0, '#ffb35c', '#ff8a1f', 11, 0, 0, 4, 0, 0, 8],
  ['Spotted Bug', 1, '#3ddc84', '#1f8a4a', 6, 8, 21, 1, 0, 1, 0],
  // Party crew
  ['Captain Patch', 0, '#ff8a1f', '#20142e', 0, 0, 25, 0, 4, 0, 16],
  ['Wizzy', 4, '#a26bff', '#5b2bd1', 0, 0, 20, 0, 13, 0, 6],
  ['Viking Vic', 3, '#ffb35c', '#8a5a2b', 0, 0, 19, 0, 13, 0, 13],
  ['Night Ninja', 1, '#2b2b3a', '#e8384f', 6, 11, 30, 0, 10, 0, 1],
  ['Astronaut Al', 3, '#f2f2f2', '#3d7bff', 0, 0, 27, 4, 0, 5, 0],
  ['Rock Star', 0, '#ff4f9a', '#20142e', 0, 9, 22, 0, 3, 0, 10],
  ['Cowpoke', 1, '#ffb35c', '#8a5a2b', 0, 0, 26, 0, 16, 0, 4],
  ['Chef Bon Bon', 0, '#fff4d6', '#e8384f', 0, 0, 28, 0, 7, 0, 0],
  ['DJ Drop', 3, '#3d7bff', '#ff4f9a', 0, 0, 23, 0, 3, 0, 14],
  ['Royal Blob', 0, '#a26bff', '#c8102e', 7, 0, 7, 0, 0, 4, 11],
  ['Mushroom Kid', 6, '#fff4d6', '#e8384f', 11, 0, 31, 0, 0, 0, 0],
  ['Sparkle Unicorn', 0, '#ffd1f0', '#ff9de0', 7, 0, 32, 0, 0, 10, 12],
  ['Party Monster', 5, '#ff4f9a', '#ffd23f', 0, 1, 5, 1, 0, 0, 18],
  ['Santa Blob', 0, '#e8384f', '#fff', 0, 0, 6, 4, 13, 0, 0],
  ['Elf Helper', 1, '#3ddc84', '#e8384f', 0, 0, 5, 4, 11, 0, 15],
  ['Snowy', 0, '#ffffff', '#5ee0ff', 11, 0, 24, 0, 17, 0, 0],
  ['Rudy Reindeer', 4, '#8a5a2b', '#5a3410', 0, 0, 14, 2, 0, 12, 0],
  ['Ginger Bread', 3, '#c87a3a', '#fff', 11, 0, 0, 5, 9, 0, 0],
  ['Robo Pal', 7, '#5ee0ff', '#2a8aa8', 8, 6, 2, 3, 0, 5, 0],
  ['Alien Visitor', 1, '#b6f24a', '#5a8a10', 7, 3, 21, 0, 0, 0, 4],
  ['Count Bitey', 1, '#e8e0ff', '#c8102e', 6, 8, 4, 0, 0, 4, 0],
  ['Wrapped Mummy', 1, '#f2ead3', '#c8b890', 6, 3, 0, 3, 0, 0, 0],
  ['Snack Zombie', 3, '#9ed36a', '#5a8a3a', 12, 9, 4, 1, 0, 0, 0],
  ['Dragon Hatchling', 6, '#3ddc84', '#1f8a4a', 7, 2, 1, 2, 0, 11, 0],
  ['Gamer Gremlin', 0, '#3ddc84', '#1d1137', 0, 9, 23, 0, 0, 0, 14],
  ['Sleepy Cloud', 5, '#ffffff', '#c8d8f0', 12, 0, 0, 0, 0, 0, 0],
  ['Fire Spirit', 8, '#ff8a1f', '#c8102e', 6, 4, 16, 0, 0, 7, 0],
  ['Ice Spirit', 8, '#5ee0ff', '#2a8aa8', 7, 3, 32, 0, 0, 10, 0],
];
export const PRESETS = P.map(([name, body, color, color2, eyes, mouth, top, pattern, face, back, hold], i) =>
  ({ name, body, color, color2, eyes, mouth, top, pattern, face, back, hold, seed: i * 7 % 100 }));

// A random named character that nobody else in the room has yet.
export function randomCreature(takenNames = [], current = null) {
  const taken = new Set(takenNames);
  let pool = PRESETS.filter(p => !taken.has(p.name) && p.name !== current?.name);
  if (!pool.length) pool = PRESETS.filter(p => !taken.has(p.name));
  if (!pool.length) pool = PRESETS;
  const p = pool[Math.floor(Math.random() * pool.length)];
  return { ...p, seed: Math.floor(Math.random() * 100) };
}
