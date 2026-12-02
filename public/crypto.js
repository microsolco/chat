// Cifratura end-to-end: la chiave nasce dal codice stanza sul dispositivo
// e non viene mai inviata. Il server conosce solo l'ID stanza derivato.
const enc = new TextEncoder();
const dec = new TextDecoder();
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const MIN_CODE = 12;

export const b64u = (bytes) => {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const unb64u = (s) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const randomId = () => b64u(crypto.getRandomValues(new Uint8Array(16)));

export const normalizeCode = (code) => code.normalize('NFKC').toUpperCase().replace(/[\s-]/g, '');

export function generateCode() {
  let out = '';
  while (out.length < 20) {
    const [b] = crypto.getRandomValues(new Uint8Array(1));
    if (b < 248) out += ALPHABET[b % ALPHABET.length]; // 248 = 31 * 8, niente distorsioni
  }
  return out.match(/.{4}/g).join('-');
}

export async function deriveRoom(code) {
  const material = await crypto.subtle.importKey('raw', enc.encode(normalizeCode(code)), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('chat-cifrata/v1'), iterations: 600000 },
      material,
      512,
    ),
  );
  const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const roomId = [...bits.slice(32, 48)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { key, roomId };
}

// L'ID stanza e l'ID messaggio sono autenticati: un messaggio non si può
// spostare in un'altra stanza né ripresentare con un altro ID.
const aad = (roomId, mid) => enc.encode(`${roomId}|${mid}`);

export async function seal({ key, roomId }, mid, payload) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad(roomId, mid) },
    key,
    enc.encode(JSON.stringify(payload)),
  );
  return { mid, iv: b64u(iv), data: b64u(data) };
}

export async function open({ key, roomId }, { mid, iv, data }) {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: unb64u(iv), additionalData: aad(roomId, mid) },
    key,
    unb64u(data),
  );
  return JSON.parse(dec.decode(plain));
}
