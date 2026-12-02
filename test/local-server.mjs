// Server di prova senza dipendenze: esegue la vera classe Room con Node.
// Solo per sviluppo in locale; in produzione si usa Cloudflare.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Room } from '../src/room.js';
import { fakeCtx } from './fake-ctx.mjs';

const root = fileURLToPath(new URL('../public', import.meta.url));
const port = Number(process.env.PORT || 8787);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const rooms = new Map();

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname === '/api/config') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ vapidPublic: process.env.VAPID_PUBLIC || '' }));
  }
  const file = join(root, normalize(pathname === '/' ? '/index.html' : pathname));
  try {
    const body = await readFile(file);
    const headers = { 'Content-Type': types[extname(file)] || 'application/octet-stream' };
    const rules = await readFile(join(root, '_headers'), 'utf8');
    for (const line of rules.split('\n').slice(1).filter((l) => l.includes(':'))) {
      const i = line.indexOf(':');
      headers[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    res.writeHead(200, headers);
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});

function frame(opcode, payload) {
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, n]) : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255]) : null;
  if (head) return Buffer.concat([head, payload]);
  const long = Buffer.alloc(10);
  long[0] = 0x80 | opcode;
  long[1] = 127;
  long.writeBigUInt64BE(BigInt(n), 2);
  return Buffer.concat([long, payload]);
}

server.on('upgrade', (req, socket) => {
  const id = new URL(req.url, 'http://localhost').searchParams.get('room') || '';
  if (!/^[0-9a-f]{32}$/.test(id)) return socket.destroy();
  const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);

  if (!rooms.has(id)) {
    const ctx = fakeCtx();
    rooms.set(id, { ctx, room: new Room(ctx, process.env) });
  }
  const { ctx, room } = rooms.get(id);
  let attachment = { origin: `http://${req.headers.host}`, times: [] };
  const ws = {
    send: (text) => socket.write(frame(1, Buffer.from(text))),
    close: () => socket.end(frame(8, Buffer.alloc(0))),
    serializeAttachment: (a) => (attachment = a),
    deserializeAttachment: () => attachment,
  };
  ctx.acceptWebSocket(ws);

  let buffer = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 6) {
      let n = buffer[1] & 127;
      let at = 2;
      if (n === 126) { if (buffer.length < 4) return; n = buffer.readUInt16BE(2); at = 4; }
      else if (n === 127) return socket.destroy();
      if (buffer.length < at + 4 + n) return;
      const mask = buffer.subarray(at, at + 4);
      const payload = Buffer.from(buffer.subarray(at + 4, at + 4 + n).map((b, i) => b ^ mask[i % 4]));
      const opcode = buffer[0] & 15;
      buffer = buffer.subarray(at + 4 + n);
      if (opcode === 1) room.webSocketMessage(ws, payload.toString());
      else if (opcode === 8) socket.end(frame(8, Buffer.alloc(0)));
    }
  });
  socket.on('error', () => {});
  socket.on('close', () => {
    ctx.sockets.delete(ws);
    room.webSocketClose(ws, 1000);
  });
});

server.listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
