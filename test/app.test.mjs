import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { deriveRoom, generateCode, open, randomId, seal } from '../public/crypto.js';
import { openRelay, packet, parse } from '../public/relay.js';

test('cifratura: stesso codice legge, codice o ID diversi no', async () => {
  const code = generateCode();
  const one = await deriveRoom(code);
  const two = await deriveRoom(code.toLowerCase().replaceAll('-', ' '));
  const other = await deriveRoom(generateCode());
  assert.equal(one.roomId, two.roomId);
  const sealed = await seal(one, randomId(), { t: 'segreto' });
  assert.equal((await open(two, sealed)).t, 'segreto');
  assert.ok(!JSON.stringify(sealed).includes('segreto'));
  await assert.rejects(open(other, sealed));
  await assert.rejects(open(one, { ...sealed, mid: randomId() }));
});

test('MQTT: pacchetti lunghi, spezzati e troppo grandi', () => {
  const body = new Array(20000).fill(7);
  const bytes = packet(0x30, body);
  assert.equal(parse(bytes).packets[0].body.length, 20000);
  const partial = parse(bytes.slice(0, 100));
  assert.equal(partial.packets.length, 0);
  assert.equal(partial.rest.length, 100);
  assert.equal(parse(new Uint8Array([...packet(0xd0), ...packet(0xd0)])).packets.length, 2);
  assert.throws(() => parse(packet(0x30, new Array(40000).fill(0))));
});

test('MQTT: connessione, iscrizione, ricezione; i messaggi "retained" sono ignorati', () => {
  let socket;
  class Fake {
    constructor() { socket = this; this.readyState = 1; this.sent = []; }
    send(data) { this.sent.push(data); }
    close() {}
  }
  const got = [];
  let ready = false;
  const relay = openRelay({ topic: 't', onReady: () => (ready = true), onMessage: (m) => got.push(m), onClose() {}, WebSocketImpl: Fake });
  const feed = (bytes) => socket.onmessage({ data: bytes.buffer });
  socket.onopen();
  assert.equal(socket.sent[0][0], 0x10);
  assert.equal(relay.publish('troppo presto'), false);
  feed(packet(0x20, [0, 0]));
  assert.equal(socket.sent[1][0], 0x82);
  feed(packet(0x90, [0, 1, 0]));
  assert.ok(ready);
  feed(packet(0x31, [0, 1, 116, 120]));
  feed(packet(0x30, [0, 1, 116, 121]));
  assert.deepEqual(got, ['y']);
  assert.ok(relay.publish('ciao'));
  assert.equal(socket.sent.at(-1)[0], 0x30);
  relay.close();
});

test('statico: percorsi relativi e file del service worker presenti', () => {
  const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  assert.doesNotMatch(read('index.html'), /(href|src)="\//);
  assert.doesNotMatch(read('manifest.webmanifest'), /"(src|start_url|scope)": "\//);
  const shell = read('sw.js').match(/const SHELL = \[(.*?)\]/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
  for (const f of shell.filter((f) => f !== './')) assert.ok(existsSync(new URL(`../public/${f}`, import.meta.url)), f);
});
