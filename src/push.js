// Web Push senza contenuto: la notifica non trasporta testo né mittente,
// quindi Apple e gli altri servizi push non vedono nulla della chat.

const enc = new TextEncoder();

export const b64u = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const unb64u = (s) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

const PUSH_HOSTS = ['.push.apple.com', 'fcm.googleapis.com', '.push.services.mozilla.com', '.notify.windows.com'];

// Il server contatta l'endpoint indicato dal client: accettiamo solo servizi push noti.
export function allowedEndpoint(endpoint, extraHosts = '') {
  let url;
  try { url = new URL(endpoint); } catch { return false; }
  if (extraHosts.split(',').filter(Boolean).includes(url.host)) return true;
  if (url.protocol !== 'https:' || url.port) return false;
  return PUSH_HOSTS.some((h) => (h.startsWith('.') ? url.hostname.endsWith(h) : url.hostname === h));
}

export async function vapidHeader(endpoint, { publicKey, privateKey, subject }) {
  const pub = unb64u(publicKey);
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), d: privateKey },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const part = (o) => b64u(enc.encode(JSON.stringify(o)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: subject,
  })}`;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned));
  return `vapid t=${unsigned}.${b64u(signature)}, k=${publicKey}`;
}

export async function sendPush(endpoint, vapid) {
  const res = await fetch(endpoint, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      Authorization: await vapidHeader(endpoint, vapid),
      TTL: '300',
      Urgency: 'high',
      'Content-Length': '0',
    },
  });
  return res.status;
}
