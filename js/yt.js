// YouTube music clips.
//
// YouTube often plays one or more ads before a video. While an ad runs the player reports
// "unstarted" and the ad's own play position; only the song itself reports PLAYING. A
// ClipPlayer starts muted and hidden, lets any ads play out, then parks the song at its start
// point. After that, play() starts the song straight away with sound and no ad.

let apiReady = null;
export function loadYouTubeAPI() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  return apiReady ||= new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { apiReady = null; reject(new Error('YouTube did not load')); };
    document.head.appendChild(s);
    setTimeout(() => { if (!window.YT?.Player) { apiReady = null; reject(new Error('YouTube did not load')); } }, 15000);
  });
}

const PLAYING = 1, ENDED = 0;

export class ClipPlayer {
  // holder: element the (hidden) player lives in. Callbacks: onlive, onended, onerror.
  constructor(holder, { id, start = 0, controls = false }) {
    this.start = start;
    this.ready = false;   // ads are over and the song is parked at `start`
    this.failed = false;
    this.wantPlay = false;
    this.el = document.createElement('div');
    this.el.className = 'yt-park';
    const slot = document.createElement('div');
    this.el.appendChild(slot);
    holder.appendChild(this.el);
    loadYouTubeAPI().then(YT => {
      if (this.dead) return;
      // youtube.com rather than youtube-nocookie so a YouTube Premium sign-in on this computer counts.
      this.p = new YT.Player(slot, {
        videoId: id,
        playerVars: { autoplay: 1, mute: 1, start, controls: controls ? 1 : 0, rel: 0, playsinline: 1 },
        events: {
          onReady: e => { e.target.mute(); e.target.playVideo(); },
          onStateChange: e => this.state(e.data),
          onError: e => { this.failed = true; this.onerror?.(e.data); },
        },
      });
    }).catch(() => { this.failed = true; this.onerror?.('api'); });
  }

  state(s) {
    if (s === PLAYING && !this.ready) {
      this.ready = true;
      if (this.wantPlay) this.goLive();
      else { this.p.pauseVideo(); this.p.seekTo(this.start, true); }
    }
    if (s === ENDED && this.wantPlay) this.onended?.();
  }

  goLive() {
    try { this.p.unMute(); this.p.setVolume(100); } catch {}
    this.onlive?.();
  }

  // Plays from the start point with sound. If ads are still running it starts as soon as
  // they finish; returns false in that case.
  play() {
    this.wantPlay = true;
    if (!this.ready) return false;
    try { this.p.seekTo(this.start, true); this.p.playVideo(); } catch {}
    this.goLive();
    return true;
  }

  pause() {
    this.wantPlay = false;
    this.onlive = this.onended = null;
    try { this.p?.mute(); if (this.ready) this.p?.pauseVideo(); } catch {}
  }

  time() { try { return this.p.getCurrentTime(); } catch { return 0; } }

  destroy() {
    this.dead = true;
    try { this.p?.destroy(); } catch {}
    this.el.remove();
  }
}
