// Live game connections through the room server (room-server/, a Cloudflare Worker).
// Provides the small part of the PeerJS API the host and phones use, so everyone connects
// out to Cloudflare instead of straight to the host's computer, which fails as soon as a
// phone is on a different network.
//
//   new Peer(roomId)  – host: owns the room; emits 'open', 'connection', 'disconnected', 'error'
//   new Peer()        – phone; peer.connect(roomId) gives a connection with 'open', 'data', 'close'

import { ROOM_SERVER } from './config.js';

const STALE_MS = 20000; // no reply from the server for this long → treat the socket as dead

class Emitter {
  constructor() { this._h = {}; }
  on(ev, fn) { (this._h[ev] ||= []).push(fn); return this; }
  emit(ev, ...args) { for (const fn of (this._h[ev] || []).slice()) { try { fn(...args); } catch (e) { console.error(e); } } }
}

function openSocket(roomId, params, onMsg, onClose) {
  const ws = new WebSocket(`${ROOM_SERVER}/room/${encodeURIComponent(roomId)}?${new URLSearchParams(params)}`);
  let last = Date.now(), done = false;
  const finish = () => {
    if (done) return;
    done = true;
    clearInterval(beat);
    try { ws.close(); } catch {}
    onClose();
  };
  const beat = setInterval(() => {
    if (Date.now() - last > STALE_MS) return finish();
    if (ws.readyState === WebSocket.OPEN) ws.send('ping');
  }, 5000);
  ws.onopen = () => { last = Date.now(); };
  ws.onmessage = e => {
    last = Date.now();
    if (e.data === 'pong') return;
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    onMsg(m);
  };
  ws.onclose = finish;
  ws.onerror = finish;
  return {
    send: text => { if (!done && ws.readyState === WebSocket.OPEN) ws.send(text); },
    close: finish,
  };
}

export class Peer extends Emitter {
  constructor(id) {
    super();
    this.id = typeof id === 'string' ? id : null;
    this.open = false;
    this.destroyed = false;
    this.disconnected = false;
    this._conns = new Map(); // host: connection id -> HostConn
    this._cid = 'c' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
    if (this.id) this._connectHost();
    else setTimeout(() => { if (!this.destroyed) { this.open = true; this.emit('open', this._cid); } });
  }

  _connectHost() {
    this._refused = false;
    this._sock = openSocket(this.id, { role: 'host' }, m => this._onHostMsg(m), () => this._onHostClose());
  }

  _onHostMsg(m) {
    if (m.sys === 'ready') {
      this.open = true;
      this.disconnected = false;
      this.emit('open', this.id);
    } else if (m.sys === 'error') {
      this._refused = true;
      this.emit('error', { type: m.type });
    } else if (m.sys === 'join') {
      this._conns.get(m.id)?._closed();
      const c = new HostConn(this, m.id);
      this._conns.set(m.id, c);
      this.emit('connection', c);
    } else if (m.sys === 'leave') {
      this._conns.get(m.id)?._closed();
    } else if (m.sys === 'data') {
      this._conns.get(m.from)?.emit('data', m.d);
    }
  }

  _onHostClose() {
    const wasOpen = this.open;
    this.open = false;
    for (const c of [...this._conns.values()]) c._closed();
    if (this.destroyed || this._refused) return;
    if (wasOpen) { this.disconnected = true; this.emit('disconnected'); }
    else this.emit('error', { type: 'network' });
  }

  reconnect() {
    if (this.destroyed || !this.id) return;
    this.disconnected = false;
    this._connectHost();
  }

  connect(roomId) { return new PlayerConn(this, roomId); }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.open = false;
    this._sock?.close();
    for (const c of [...this._conns.values()]) c._closed();
  }
}

// The host's end of one phone's connection.
class HostConn extends Emitter {
  constructor(peer, id) { super(); this._p = peer; this.peer = id; this.open = true; }
  send(d) { if (this.open) this._p._sock.send(JSON.stringify({ to: this.peer, d })); }
  close() {
    if (!this.open) return;
    this._p._sock.send(JSON.stringify({ to: this.peer, close: true }));
    this._closed();
  }
  _closed() {
    if (!this.open) return;
    this.open = false;
    if (this._p._conns.get(this.peer) === this) this._p._conns.delete(this.peer);
    this.emit('close');
  }
}

// A phone's connection to a room.
class PlayerConn extends Emitter {
  constructor(peer, roomId) {
    super();
    this.peer = roomId;
    this.open = false;
    this._sock = openSocket(roomId, { role: 'player', id: peer._cid }, m => {
      if (m.sys === 'open') { this.open = true; this.emit('open'); }
      else if (m.sys === 'error') peer.emit('error', { type: m.type });
      else if ('d' in m) this.emit('data', m.d);
    }, () => { this.open = false; this.emit('close'); });
  }
  send(d) { if (this.open) this._sock.send(JSON.stringify(d)); }
  close() { this._sock.close(); }
}
