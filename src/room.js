// Una stanza = un Durable Object. Inoltra testo cifrato che non può leggere.
// I messaggi restano solo in memoria per BACKLOG_MS; su disco finiscono
// esclusivamente le iscrizioni push (nessuna conversazione).
import { allowedEndpoint, sendPush } from './push.js';

export const LIMITS = {
  BACKLOG_MS: 5 * 60 * 1000,
  BACKLOG_MAX: 100,
  ACK_WAIT_MS: 3000,
  FRAME_MAX: 20000,
  DATA_MAX: 16000,
  RATE_COUNT: 15,
  RATE_MS: 10000,
  SUBS_MAX: 50,
};

const ID = /^[A-Za-z0-9_-]{16,64}$/;
const B64 = /^[A-Za-z0-9_-]+$/;

export class Room {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.backlog = [];       // solo RAM
    this.acks = new Map();   // mid -> dispositivi che l'hanno visto a schermo
    this.timer = null;
    this.origin = '';
    this.limits = { ...LIMITS };
    if (typeof WebSocketRequestResponsePair !== 'undefined') {
      ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    }
  }

  async fetch(request) {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ origin: new URL(request.url).origin, times: [] });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > this.limits.FRAME_MAX) return ws.close(1009, 'troppo grande');
    if (raw === 'ping') return ws.send('pong');
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const state = ws.deserializeAttachment() || { times: [] };

    if (m.type === 'hello') {
      if (!ID.test(m.device)) return ws.close(1008, 'dispositivo non valido');
      ws.serializeAttachment({ ...state, device: m.device });
      this.purge();
      ws.send(JSON.stringify({ type: 'welcome', backlog: this.backlog.map(({ expires, ...msg }) => msg) }));
      return this.presence();
    }
    if (!state.device) return;

    if (m.type === 'msg') {
      if (!ID.test(m.mid) || !B64.test(m.iv) || m.iv.length !== 16) return;
      if (typeof m.data !== 'string' || !B64.test(m.data) || m.data.length > this.limits.DATA_MAX) return;
      const now = Date.now();
      const times = state.times.filter((t) => now - t < this.limits.RATE_MS);
      if (times.length >= this.limits.RATE_COUNT) {
        return ws.send(JSON.stringify({ type: 'error', reason: 'rate', mid: m.mid }));
      }
      ws.serializeAttachment({ ...state, times: [...times, now] });

      this.purge();
      if (this.backlog.some((b) => b.mid === m.mid)) return;
      const msg = { type: 'msg', mid: m.mid, iv: m.iv, data: m.data };
      this.backlog.push({ ...msg, expires: now + this.limits.BACKLOG_MS });
      if (this.backlog.length > this.limits.BACKLOG_MAX) this.backlog.shift();
      this.schedulePurge();

      this.acks.set(m.mid, new Set());
      this.broadcast(msg);
      this.ctx.waitUntil(this.notifyLater(m.mid, state.device, state.origin));
      return;
    }

    if (m.type === 'ack') {
      this.acks.get(m.mid)?.add(state.device);
      return;
    }

    if (m.type === 'subscribe') {
      const endpoint = m.endpoint;
      if (typeof endpoint !== 'string' || endpoint.length > 1000) return;
      if (!allowedEndpoint(endpoint, this.env.PUSH_TEST_HOSTS)) return;
      const key = `sub:${state.device}`;
      const subs = await this.ctx.storage.list({ prefix: 'sub:' });
      if (!subs.has(key) && subs.size >= this.limits.SUBS_MAX) return;
      await this.ctx.storage.put(key, endpoint);
      return ws.send(JSON.stringify({ type: 'subscribed' }));
    }

    if (m.type === 'unsubscribe') {
      await this.ctx.storage.delete(`sub:${state.device}`);
    }
  }

  async webSocketClose(ws, code) {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch {}
    this.presence(ws);
  }

  async webSocketError(ws) {
    this.presence(ws);
  }

  broadcast(obj, except) {
    const text = JSON.stringify(obj);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except || !ws.deserializeAttachment()?.device) continue;
      try { ws.send(text); } catch {}
    }
  }

  presence(leaving) {
    const devices = new Set(
      this.ctx.getWebSockets().filter((ws) => ws !== leaving).map((ws) => ws.deserializeAttachment()?.device).filter(Boolean),
    );
    this.broadcast({ type: 'presence', online: devices.size }, leaving);
  }

  purge() {
    const now = Date.now();
    this.backlog = this.backlog.filter((m) => m.expires > now);
  }

  // Il timer in sospeso tiene vivo l'oggetto finché ci sono messaggi da
  // conservare; a memoria vuota la stanza può tornare in ibernazione.
  schedulePurge() {
    if (this.timer || !this.backlog.length) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.purge();
      this.schedulePurge();
    }, Math.max(0, this.backlog[0].expires - Date.now()) + 10);
  }

  // Notifica chi non ha confermato di avere il messaggio a schermo.
  async notifyLater(mid, sender, origin) {
    await new Promise((r) => setTimeout(r, this.limits.ACK_WAIT_MS));
    const seen = this.acks.get(mid) || new Set();
    this.acks.delete(mid);
    const { VAPID_PUBLIC: publicKey, VAPID_PRIVATE: privateKey, VAPID_SUBJECT } = this.env;
    if (!publicKey || !privateKey) return;
    const vapid = { publicKey, privateKey, subject: VAPID_SUBJECT || origin };
    const subs = await this.ctx.storage.list({ prefix: 'sub:' });
    await Promise.all(
      [...subs].map(async ([key, endpoint]) => {
        const device = key.slice(4);
        if (device === sender || seen.has(device)) return;
        try {
          const status = await sendPush(endpoint, vapid);
          if (status === 404 || status === 410) await this.ctx.storage.delete(key);
          else if (status >= 400) console.log('push rifiutato', status);
        } catch {
          console.log('push non inviato');
        }
      }),
    );
  }
}
