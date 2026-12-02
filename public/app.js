import { MIN_CODE, deriveRoom, generateCode, normalizeCode, open, randomId, seal, unb64u } from './crypto.js';

const $ = (id) => document.getElementById(id);

// Sul dispositivo restano solo preferenze: nickname, codice stanza, ID casuali.
// I messaggi vivono esclusivamente in memoria.
const store = {
  get: (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};
const persistentId = (k) => {
  const v = store.get(k) || randomId();
  store.set(k, v);
  return v;
};
const device = persistentId('device'); // noto al server, per le notifiche
const sender = persistentId('sender'); // dentro il testo cifrato, per riconoscere i propri messaggi

let nickname = store.get('nickname');
let session = null; // { code, key, roomId }
let ws = null;
let retry = 0;
let timers = {};
const seen = new Set();

const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function show(screen) {
  $('join').hidden = screen !== 'join';
  $('chat').hidden = screen !== 'chat';
}

function notice(text) {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

function status(text, online) {
  $('status').textContent = text;
  $('send').disabled = !online;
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

async function receive(msg, current) {
  if (!seen.has(msg.mid)) {
    let payload;
    try { payload = await open(current, msg); } catch { return; }
    if (current !== session || seen.has(msg.mid)) return;
    if (typeof payload.t !== 'string' || typeof payload.n !== 'string') return;
    seen.add(msg.mid);
    addMessage({ s: String(payload.s), n: payload.n.slice(0, 24), t: payload.t, ts: Number(payload.ts) || Date.now() });
  }
  if (document.visibilityState === 'visible') transmit({ type: 'ack', mid: msg.mid });
}

const transmit = (obj) => {
  if (ws?.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify(obj));
  return true;
};

function disconnect() {
  clearTimeout(timers.retry);
  clearInterval(timers.ping);
  clearTimeout(timers.pong);
  if (!ws) return;
  ws.onopen = ws.onmessage = ws.onclose = null;
  ws.close();
  ws = null;
}

function connect() {
  disconnect();
  const current = session;
  if (!current) return;
  status('Connessione…', false);
  const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws?room=${current.roomId}`);
  ws = socket;
  let queue = Promise.resolve(); // decifra nell'ordine di arrivo

  socket.onopen = () => {
    transmit({ type: 'hello', device });
    timers.ping = setInterval(() => {
      socket.send('ping');
      timers.pong = setTimeout(connect, 8000);
    }, 25000);
  };
  socket.onmessage = ({ data }) => {
    if (data === 'pong') return clearTimeout(timers.pong);
    const m = JSON.parse(data);
    if (m.type === 'welcome') {
      retry = 0;
      status('Connesso', true);
      queue = queue.then(async () => {
        for (const msg of m.backlog) await receive(msg, current);
      });
      syncPush();
    } else if (m.type === 'msg') {
      queue = queue.then(() => receive(m, current));
    } else if (m.type === 'presence') {
      status(m.online === 1 ? 'Sei l’unico collegato' : `${m.online} collegati`, true);
    } else if (m.type === 'error' && m.reason === 'rate') {
      notice('Stai scrivendo troppo velocemente: l’ultimo messaggio non è stato inviato.');
      setTimeout(() => notice(''), 5000);
    }
  };
  socket.onclose = () => {
    clearInterval(timers.ping);
    clearTimeout(timers.pong);
    status('Non connesso, riprovo…', false);
    timers.retry = setTimeout(connect, Math.min(15000, 1000 * 2 ** retry++));
  };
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
  updatePushUI();
  connect();
}

async function leave() {
  transmit({ type: 'unsubscribe' });
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    await subscription?.unsubscribe();
  } catch {}
  disconnect();
  session = null;
  store.del('code');
  seen.clear();
  $('messages').replaceChildren();
  $('code').value = '';
  show('join');
}

// ---- Notifiche ----

function updatePushUI() {
  const button = $('notify');
  button.hidden = !pushSupported || Notification.permission !== 'default';
  if (isIOS && !standalone) {
    button.hidden = true;
    notice('Per ricevere le notifiche: Condividi → Aggiungi alla schermata Home, poi apri l’app da lì.');
  } else if (pushSupported && Notification.permission === 'denied') {
    notice('Notifiche bloccate: riattivale nelle impostazioni di sistema.');
  } else {
    notice('');
  }
}

async function syncPush() {
  if (!pushSupported || Notification.permission !== 'granted' || !session) return;
  try {
    const { vapidPublic } = await (await fetch('/api/config')).json();
    if (!vapidPublic) return notice('Il server non ha le chiavi per le notifiche.');
    const registration = await navigator.serviceWorker.ready;
    const subscription =
      (await registration.pushManager.getSubscription()) ||
      (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(vapidPublic) }));
    transmit({ type: 'subscribe', endpoint: subscription.endpoint });
  } catch {
    notice('Non riesco ad attivare le notifiche su questo dispositivo.');
  }
}

$('notify').addEventListener('click', async () => {
  // Apple concede il permesso solo in risposta a un tocco.
  await Notification.requestPermission();
  updatePushUI();
  syncPush();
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
  if (!text || !session || ws?.readyState !== WebSocket.OPEN) return;
  const sealed = await seal(session, randomId(), { s: sender, n: nickname, t: text, ts: Date.now() });
  if (transmit({ type: 'msg', ...sealed })) input.value = '';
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
      setTimeout(updatePushUI, 4000);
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
  // iOS congela i socket in background: meglio ricollegarsi sempre.
  if (session) connect();
}
document.addEventListener('visibilitychange', onVisible);
addEventListener('online', () => session && connect());

// La tastiera di iOS non ridimensiona la pagina: seguiamo la parte visibile.
const fit = () => document.documentElement.style.setProperty('--height', `${visualViewport.height}px`);
if (window.visualViewport) {
  visualViewport.addEventListener('resize', fit);
  fit();
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

if (!standalone) $('install-hint').hidden = false;

if (nickname && store.get('code')) enter(store.get('code'));
else show('join');
