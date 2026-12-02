import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('service worker: ogni push mostra una notifica senza contenuto della chat', async () => {
  const handlers = {};
  const shown = [];
  let badge = 0;
  const self = {
    addEventListener: (name, fn) => (handlers[name] = fn),
    registration: { showNotification: async (title, opts) => shown.push([title, opts.body]) },
    navigator: { setAppBadge: async () => badge++ },
  };
  vm.runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), { self, Promise, URL });
  let done;
  handlers.push({ waitUntil: (p) => (done = p) });
  await done;
  assert.deepEqual(shown, [['Chat cifrata', 'Qualcuno ha scritto nella chat']]);
  assert.equal(badge, 1);
});
