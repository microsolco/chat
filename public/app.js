import { MIN_CODE, deriveRoom, generateCode, normalizeCode, open, randomId, seal } from './crypto.js';
import { openRelay } from './relay.js';

const $ = (id) => document.getElementById(id);

// Sul dispositivo restano solo preferenze: nickname, codice stanza, ID casuali.
// I messaggi vivono esclusivamente in memoria.
const store = {
  get: (k) => { try { return localStorage.getItem(`chat:${k}`) || ''; } catch { return ''; } },
  set: (k, v) => { try { localStorage.setItem(`chat:${k}`, v); } catch {} },
  del: (k) => { try { localStorage.removeItem(`chat:${k}`); } catch {} },
};
const persistentId = (k) => {
  const v = store.get(k) || randomId();
  store.set(k, v);
  return v;
};
const sender = persistentId('sender'); // dentro il testo cifrato, per riconoscere i propri messaggi

let nickname = store.get('nickname');
let session = null; // { code, key, roomId }
let relay = null;
let online = false;
let retry = 0;
let timers = {};
const seen = new Set();
const peers = new Map(); // mittente -> ultimo segnale di presenza
const FRESH_MS = 2 * 60 * 1000; // oltre, un messaggio è considerato ripresentato

const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const notificationsSupported = 'serviceWorker' in navigator && 'Notification' in window;

function show(screen) {
  $('join').hidden = screen !== 'join';
  $('chat').hidden = screen !== 'chat';
}

function notice(text) {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

function status(text, connected) {
  online = connected;
  $('status').textContent = text;
  $('send').disabled = !connected;
}

function addMessage({ s, n, t, ts }) {
  const list = $('messages');
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  const li = document.createElement('li');
  li.className = s === sender ? 'mine' : '';
  const who = document.createElement('span');
  who.className = 'who';
  const time = new Date(ts).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  who.textContent = s === sender ? time : `${n} · ${time}`;
  const body = document.createElement('p');
  body.textContent = t;
  li.append(who, body);
  li.dataset.ts = ts;
  list.append(li);
  if (atBottom || s === sender) list.scrollTop = list.scrollHeight;
  $('empty').hidden = true;
}

function showPresence() {
  const now = Date.now();
  for (const [id, last] of peers) if (now - last > 60000) peers.delete(id);
  if (online) status(peers.size ? `${peers.size + 1} collegati` : 'Sei l’unico collegato', true);
}

// Tutto ciò che passa dal relay è cifrato, presenza compresa.
async function publish(payload, current = session, link = relay) {
  if (!current || !link) return false;
  const sealed = await seal(current, randomId(), { ...payload, s: sender, ts: Date.now() });
  return link === relay && link.publish(JSON.stringify(sealed));
}

async function receive(raw, current) {
  let msg, payload;
  try {
    msg = JSON.parse(raw);
    if (seen.has(msg.mid)) return;
    payload = await open(current, msg);
  } catch {
    return; // sul broker pubblico chiunque può inviare spazzatura
  }
  if (current !== session || seen.has(msg.mid)) return;
  if (!(Math.abs(Date.now() - payload.ts) < FRESH_MS)) return;
  seen.add(msg.mid);
  const from = String(payload.s);

  if (from !== sender) {
    if (payload.k === 'bye') peers.delete(from);
    else peers.set(from, Date.now());
    if (payload.k === 'hi') publish({ k: 'here' });
    showPresence();
  }
  if (payload.k !== 'msg' || typeof payload.t !== 'string' || typeof payload.n !== 'string') return;
  const name = payload.n.slice(0, 24);
  addMessage({ s: from, n: name, t: payload.t.slice(0, 2000), ts: payload.ts });
  if (from !== sender && document.visibilityState !== 'visible') alertUser(name);
}

function disconnect() {
  clearTimeout(timers.retry);
  clearInterval(timers.presence);
  relay?.close();
  relay = null;
  online = false;
  peers.clear();
}

function connect() {
  disconnect();
  const current = session;
  if (!current) return;
  status('Connessione…', false);
  let queue = Promise.resolve(); // decifra nell'ordine di arrivo
  const link = openRelay({
    topic: `chat-cifrata/${current.roomId}`,
    onReady() {
      retry = 0;
      online = true;
      showPresence();
      publish({ k: 'hi' });
      timers.presence = setInterval(() => {
        publish({ k: 'here' });
        showPresence();
      }, 25000);
    },
    onMessage(raw) {
      queue = queue.then(() => receive(raw, current)).catch(() => {});
    },
    onClose() {
      clearInterval(timers.presence);
      peers.clear();
      relay = null;
      status('Non connesso, riprovo…', false);
      timers.retry = setTimeout(connect, Math.min(15000, 1000 * 2 ** retry++));
    },
  });
  relay = link;
}

async function enter(code) {
  const derived = await deriveRoom(code);
  session = { code, ...derived };
  store.set('code', code);
  seen.clear();
  $('messages').replaceChildren();
  $('empty').hidden = false;
  $('me').textContent = nickname;
  show('chat');
  updateNotifyUI();
  connect();
}

async function leave() {
  await publish({ k: 'bye' });
  disconnect();
  session = null;
  store.del('code');
  seen.clear();
  $('messages').replaceChildren();
  $('code').value = '';
  show('join');
}

// ---- Notifiche ----
// Senza un server proprio non esiste push: avvisiamo solo finché l'app è
// aperta (anche in secondo piano, se il sistema non l'ha sospesa).

function updateNotifyUI() {
  $('notify').hidden = !notificationsSupported || Notification.permission !== 'default';
  if (isIOS && !standalone) {
    $('notify').hidden = true;
    notice('Per le notifiche installa l’app: Condividi → Aggiungi alla schermata Home.');
  } else if (notificationsSupported && Notification.permission === 'denied') {
    notice('Notifiche bloccate: riattivale nelle impostazioni di sistema.');
  } else {
    notice('');
  }
}

async function alertUser(name) {
  navigator.setAppBadge?.().catch(() => {});
  if (!notificationsSupported || Notification.permission !== 'granted') return;
  try {
    const registration = await navigator.serviceWorker.ready;
    await registration.showNotification('Chat cifrata', {
      body: `${name} ha scritto nella chat`,
      icon: 'icons/icon-192.png',
      tag: 'chat',
      renotify: true,
    });
  } catch {}
}

$('notify').addEventListener('click', async () => {
  // Apple concede il permesso solo in risposta a un tocco.
  await Notification.requestPermission();
  updateNotifyUI();
});

// ---- Interfaccia ----

$('nickname').value = nickname;
$('generate').addEventListener('click', () => ($('code').value = generateCode()));

$('join-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('nickname').value.trim();
  const code = $('code').value.trim();
  const error = !name ? 'Scrivi un nickname.' : normalizeCode(code).length < MIN_CODE ? `Il codice deve avere almeno ${MIN_CODE} caratteri.` : '';
  $('join-error').textContent = error;
  if (error) return;
  nickname = name;
  store.set('nickname', nickname);
  $('enter').disabled = true;
  try { await enter(code); } finally { $('enter').disabled = false; }
});

$('composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('text');
  const text = input.value.trim();
  if (!text || !session || !online) return;
  if (await publish({ k: 'msg', n: nickname, t: text })) input.value = '';
  input.focus();
});

$('text').addEventListener('keydown', (e) => {
  // Su tastiera fisica Invio spedisce; su touch va a capo.
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) {
    e.preventDefault();
    $('composer').requestSubmit();
  }
});

$('me').addEventListener('click', () => {
  $('new-nickname').value = nickname;
  $('rename').showModal();
});
$('rename').addEventListener('close', () => {
  const name = $('new-nickname').value.trim();
  if ($('rename').returnValue !== 'save' || !name) return;
  nickname = name;
  store.set('nickname', nickname);
  $('nickname').value = nickname;
  $('me').textContent = nickname;
});

$('share').addEventListener('click', async () => {
  try {
    if (navigator.share) await navigator.share({ text: session.code });
    else {
      await navigator.clipboard.writeText(session.code);
      notice('Codice copiato. Invialo solo a chi deve entrare.');
      setTimeout(updateNotifyUI, 4000);
    }
  } catch {}
});

$('leave').addEventListener('click', () => {
  if (confirm('Uscire dalla stanza? Il codice verrà cancellato da questo dispositivo.')) leave();
});

function onVisible() {
  if (document.visibilityState !== 'visible') return;
  navigator.clearAppBadge?.().catch(() => {});
  navigator.serviceWorker?.ready.then((r) => r.getNotifications()).then((l) => l.forEach((n) => n.close())).catch(() => {});
  // iOS congela i socket in background: verifichiamo che sia ancora vivo.
  // Non si ricollega se non serve: i messaggi persi non tornano.
  if (!session) return;
  if (relay && online) relay.check();
  else connect();
}
document.addEventListener('visibilitychange', onVisible);
addEventListener('online', () => session && connect());
addEventListener('pagehide', () => publish({ k: 'bye' }));
addEventListener('pageshow', (e) => e.persisted && session && connect());

// La tastiera di iOS non ridimensiona la pagina: seguiamo la parte visibile.
const fit = () => document.documentElement.style.setProperty('--height', `${visualViewport.height}px`);
if (window.visualViewport) {
  visualViewport.addEventListener('resize', fit);
  fit();
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

if (!standalone) $('install-hint').hidden = false;

if (nickname && store.get('code')) enter(store.get('code'));
else show('join');
