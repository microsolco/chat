// Genera la coppia di chiavi VAPID per le notifiche.
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
const pub = Buffer.from(await crypto.subtle.exportKey('raw', publicKey)).toString('base64url');
const { d } = await crypto.subtle.exportKey('jwk', privateKey);
console.log(`VAPID_PUBLIC=${pub}\nVAPID_PRIVATE=${d}`);
