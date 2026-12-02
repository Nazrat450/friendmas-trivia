// Player icons: the selfie each player takes when they join (or a coloured initial if they
// skip it). The original creatures are still here: set AVATARS to 'creature' in config.js.
import { AVATARS } from './config.js';
import { creatureSVG } from './creature.js';
import { esc } from './util.js';

export const usePhotos = AVATARS === 'photo';

const BG = ['#ff5fa2', '#7c5cff', '#22c1dc', '#ffb020', '#2ecc71', '#ff6b4a', '#3b82f6', '#e056fd'];
const MOOD_EMOJI = { happy: '😄', sad: '😢', buzz: '🔔' };

// p: { name, photo, creature }. opts: { mood, still } like creatureSVG.
export function avatarHTML(p, opts = {}) {
  if (!usePhotos) return creatureSVG(p?.creature, opts);
  const name = String(p?.name || '?');
  const bg = BG[[...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % BG.length];
  const face = p?.photo
    ? `<img src="${esc(p.photo)}" alt="">`
    : `<svg class="av-initial" viewBox="0 0 100 100"><circle cx="50" cy="50" r="47" fill="${bg}"/><text x="50" y="53" text-anchor="middle" dominant-baseline="middle" font-size="52" font-weight="800" fill="#fff">${esc(name.trim()[0]?.toUpperCase() || '?')}</text></svg>`;
  const mood = MOOD_EMOJI[opts.mood] ? `<span class="av-mood">${MOOD_EMOJI[opts.mood]}</span>` : '';
  return `<span class="avatar ${opts.mood ? 'mood-' + opts.mood : ''} ${opts.still ? 'still' : ''}">${face}${mood}</span>`;
}

// A selfie from the camera → a small square JPEG, so it stays quick to send to the host.
export function photoFromFile(file, size = 240) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(img.naturalWidth, img.naturalHeight);
      const c = document.createElement('canvas');
      c.width = c.height = size;
      c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.75));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Couldn't read that photo, try again")); };
    img.src = url;
  });
}
