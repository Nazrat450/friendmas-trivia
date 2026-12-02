// Site-wide settings.

export const GAME_NAME = 'FriendMas Trivia';

// Admin login. The password is stored only as SHA-256("email:password"), and it is
// also the key that encrypts data/ — see README before changing it.
// New hash, from a browser console:
//   crypto.subtle.digest('SHA-256', new TextEncoder().encode('you@example.com:newpass'))
//     .then(b => console.log([...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('')))
export const ADMIN_EMAIL = 'matthewryanhill95@gmail.com';
export const ADMIN_HASH = 'c736a2dff9cdb8973ccffa4294e549f3257bcf95d822b3179b2c6721db52640c';

// Where trivia sets are saved when the site is live (GitHub Pages).
export const GITHUB_REPO = 'Nazrat450/friendmas-trivia';
export const GITHUB_BRANCH = 'main';
export const CRYPTO_SALT = 'friendmas-trivia/v1';

// Player icons: 'photo' = players take a selfie when they join, 'creature' = the original creatures.
export const AVATARS = 'photo';

export const MAX_PLAYERS = 20;
export const NAME_MAX = 14;

// Scoring defaults: correct answers get BASE + STEP * (number correct - speed rank).
export const DEFAULT_POINTS = 100;
export const DEFAULT_STEP = 10;
export const DEFAULT_TIME = 20;

// Live games go through this room server (room-server/, a Cloudflare Worker).
export const ROOM_SERVER = 'wss://friendmas-trivia-rooms.nazrat450.workers.dev';
// Room IDs on the room server are namespaced with this prefix.
export const PEER_PREFIX = 'friendmas-trivia-v1-';
export const CODE_LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
