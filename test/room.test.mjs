import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Room } from '../src/room.js';
import { allowedEndpoint, b64u, unb64u } from '../src/push.js';
import { deriveRoom, generateCode, open, randomId, seal } from '../public/crypto.js';
import { fakeCtx } from './fake-ctx.mjs';

function client(room, ctx, device) {
  let attachment = { origin: 'https://chat.example', times: [] };
  const ws = {
    inbox: [],
    send: (t) => ws.inbox.push(JSON.parse(t)),
    close() {},
    serializeAttachment: (a) => (attachment = a),
    deserializeAttachment: () => attachment,
    say: (o) => room.webSocketMessage(ws, JSON.stringify(o)),
    of: (type) => ws.inbox.filter((m) => m.type === type),
  };
  ctx.acceptWebSocket(ws);
  return ws.say({ type: 'hello', device }).then(() => ws);
}

const A = 'a'.repeat(22), B = 'b'.repeat(22), C = 'c'.repeat(22);

function setup(env = {}, limits = {}) {
  const ctx = fakeCtx();
  const room = new Room(ctx, env);
  Object.assign(room.limits, { ACK_WAIT_MS: 20, BACKLOG_MS: 200 }, limits);
  return { ctx, room };
}

test('cifratura: stesso codice legge, codice o ID diversi no', async () => {
  const code = generateCode();
  assert.match(code, /^([A-Z2-9]{4}-){4}[A-Z2-9]{4}$/);
  const one = await deriveRoom(code);
  const two = await deriveRoom(code.toLowerCase().replaceAll('-', ' '));
  const other = await deriveRoom(generateCode());
  assert.equal(one.roomId, two.roomId);
  assert.notEqual(one.roomId, other.roomId);
  const sealed = await seal(one, randomId(), { t: 'segreto' });
  assert.equal((await open(two, sealed)).t, 'segreto');
  assert.ok(!JSON.stringify(sealed).includes('segreto'));
  await assert.rejects(open(other, sealed));
  await assert.rejects(open(one, { ...sealed, mid: randomId() }));
});

test('inoltro, memoria a scadenza e niente messaggi su disco', async () => {
  const { ctx, room } = setup();
  const a = await client(room, ctx, A);
  const b = await client(room, ctx, B);
  assert.equal(b.of('presence').at(-1).online, 2);
  const msg = { type: 'msg', mid: randomId(), iv: 'A'.repeat(16), data: 'Q2lmcmF0bw' };
  await a.say(msg);
  assert.deepEqual(b.of('msg'), [msg]);
  assert.deepEqual((await client(room, ctx, C)).of('welcome')[0].backlog, [msg]);
  assert.equal(ctx.data.size, 0);
  await new Promise((r) => setTimeout(r, 260));
  assert.equal(room.backlog.length, 0);
  assert.equal(room.timer, null);
});

test('limite di frequenza', async () => {
  const { ctx, room } = setup({}, { RATE_COUNT: 2 });
  const a = await client(room, ctx, A);
  for (let i = 0; i < 3; i++) await a.say({ type: 'msg', mid: randomId(), iv: 'A'.repeat(16), data: 'eA' });
  assert.equal(a.of('msg').length, 2);
  assert.equal(a.of('error')[0].reason, 'rate');
});

test('push: solo a chi non ha visto, firmato VAPID, iscrizioni scadute rimosse', async (t) => {
  const hits = [];
  const push = createServer((req, res) => {
    hits.push({ url: req.url, headers: req.headers });
    res.writeHead(req.url === '/gone' ? 410 : 201).end();
  });
  await new Promise((r) => push.listen(0, '127.0.0.1', r));
  t.after(() => push.close());
  const host = `127.0.0.1:${push.address().port}`;

  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const { ctx, room } = setup({
    VAPID_PUBLIC: b64u(await crypto.subtle.exportKey('raw', pair.publicKey)),
    VAPID_PRIVATE: (await crypto.subtle.exportKey('jwk', pair.privateKey)).d,
    PUSH_TEST_HOSTS: host,
  });
  const a = await client(room, ctx, A);
  const b = await client(room, ctx, B);
  await a.say({ type: 'subscribe', endpoint: `http://${host}/sender` });
  await b.say({ type: 'subscribe', endpoint: `http://${host}/seen` });
  ctx.data.set(`sub:${C}`, `http://${host}/away`);
  ctx.data.set(`sub:${'d'.repeat(22)}`, `http://${host}/gone`);

  const mid = randomId();
  await a.say({ type: 'msg', mid, iv: 'A'.repeat(16), data: 'eA' });
  await b.say({ type: 'ack', mid });
  await Promise.all(ctx.pending);

  assert.deepEqual(hits.map((h) => h.url).sort(), ['/away', '/gone']);
  assert.equal(ctx.data.has(`sub:${'d'.repeat(22)}`), false);
  const [, jwt] = hits[0].headers.authorization.match(/^vapid t=([^,]+), k=/);
  const [head, body, sig] = jwt.split('.');
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, unb64u(sig), new TextEncoder().encode(`${head}.${body}`)));
  assert.equal(JSON.parse(new TextDecoder().decode(unb64u(body))).aud, `http://${host}`);
  assert.equal(hits[0].headers['content-length'], '0');
  room.backlog = [];
  clearTimeout(room.timer);
});

test('endpoint push: solo servizi noti', () => {
  assert.ok(allowedEndpoint('https://web.push.apple.com/abc'));
  assert.ok(allowedEndpoint('https://fcm.googleapis.com/fcm/send/x'));
  assert.ok(!allowedEndpoint('http://web.push.apple.com/abc'));
  assert.ok(!allowedEndpoint('https://push.apple.com.evil.example/x'));
  assert.ok(!allowedEndpoint('https://127.0.0.1/x'));
});
