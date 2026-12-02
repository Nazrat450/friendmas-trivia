// FriendMas Trivia room server (Cloudflare Worker).
//
// One Durable Object per room code. The host screen and every phone connect here over a
// WebSocket and the room passes messages between them, so nobody has to reach anybody's
// home network directly.
//
//   wss://…/room/<room id>?role=host
//   wss://…/room/<room id>?role=player&id=<connection id>
//
// Server → host:   {sys:'ready'} {sys:'join',id} {sys:'leave',id} {sys:'data',from,d} {sys:'error',type}
// Host → server:   {to, d} or {to, close:true}
// Server → player: {sys:'open'} {sys:'error',type} {d}
// Player → server: the message itself (JSON)
// Either side may send the text 'ping'; the room answers 'pong' without waking up.

import { DurableObject } from 'cloudflare:workers';

const ALLOWED_ORIGINS = [
  /^https:\/\/nazrat450\.github\.io$/,
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
  /^http:\/\/192\.168\.\d+\.\d+(:\d+)?$/,
];
const HOST_STALE_MS = 20000; // a host socket that hasn't pinged for this long can be taken over
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/room\/([^/]+)$/);
    if (!m || !ID_RE.test(m[1])) return new Response('FriendMas Trivia room server', { status: 404 });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    if (!ALLOWED_ORIGINS.some(r => r.test(req.headers.get('Origin') || ''))) return new Response('Forbidden', { status: 403 });
    return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(req) {
    const url = new URL(req.url);
    const role = url.searchParams.get('role');
    const [client, server] = Object.values(new WebSocketPair());

    if (role === 'host') {
      if (this.liveHost()) return this.refuse(server, client, 'unavailable-id');
      for (const ws of this.ctx.getWebSockets('host')) this.quietClose(ws, 4003, 'replaced');
      // Phones still attached from an earlier host session have to say hello again.
      for (const ws of this.ctx.getWebSockets('player')) this.quietClose(ws, 4000, 'host changed');
      this.ctx.acceptWebSocket(server, ['host']);
      server.serializeAttachment({ role: 'host', at: Date.now() });
      server.send(JSON.stringify({ sys: 'ready' }));
    } else if (role === 'player') {
      const id = url.searchParams.get('id') || '';
      if (!ID_RE.test(id)) return new Response('Bad id', { status: 400 });
      const host = this.liveHost();
      if (!host) return this.refuse(server, client, 'peer-unavailable');
      for (const ws of this.ctx.getWebSockets('p:' + id)) this.quietClose(ws, 4004, 'replaced');
      this.ctx.acceptWebSocket(server, ['player', 'p:' + id]);
      server.serializeAttachment({ role: 'player', id });
      host.send(JSON.stringify({ sys: 'join', id }));
      server.send(JSON.stringify({ sys: 'open' }));
    } else {
      return new Response('Bad role', { status: 400 });
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, msg) {
    if (typeof msg !== 'string') return;
    const me = ws.deserializeAttachment();
    if (me?.role === 'host') {
      let m;
      try { m = JSON.parse(msg); } catch { return; }
      const target = this.ctx.getWebSockets('p:' + m.to)[0];
      if (!target) return;
      if (m.close) this.quietClose(target, 4001, 'closed by host');
      else try { target.send(JSON.stringify({ d: m.d })); } catch {}
    } else if (me?.role === 'player') {
      const host = this.liveHost();
      if (host) try { host.send(`{"sys":"data","from":${JSON.stringify(me.id)},"d":${msg}}`); } catch {}
    }
  }

  webSocketClose(ws) { this.gone(ws); }
  webSocketError(ws) { this.gone(ws); }

  gone(ws) {
    const me = ws.deserializeAttachment();
    this.quietClose(ws, 1000, 'bye');
    if (me?.role === 'host') {
      // Only drop the phones if this was the room's current host (not one that was replaced).
      if (!this.ctx.getWebSockets('host').some(h => h !== ws)) {
        for (const p of this.ctx.getWebSockets('player')) this.quietClose(p, 4000, 'host left');
      }
    } else if (me?.role === 'player') {
      const still = this.ctx.getWebSockets('p:' + me.id).some(p => p !== ws);
      const host = this.liveHost();
      if (host && !still) try { host.send(JSON.stringify({ sys: 'leave', id: me.id })); } catch {}
    }
  }

  liveHost() {
    const now = Date.now();
    return this.ctx.getWebSockets('host').find(ws => {
      if (ws.readyState !== WebSocket.OPEN) return false;
      const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() || 0;
      return now - Math.max(pinged, ws.deserializeAttachment()?.at || 0) < HOST_STALE_MS;
    }) || null;
  }

  refuse(server, client, type) {
    server.accept();
    server.send(JSON.stringify({ sys: 'error', type }));
    server.close(4002, type);
    return new Response(null, { status: 101, webSocket: client });
  }

  quietClose(ws, code, reason) {
    try { ws.close(code, reason); } catch {}
  }
}
