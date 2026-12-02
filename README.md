# Chat cifrata

PWA per iPhone, iPad e Mac: chat in tempo reale cifrata end-to-end, senza account.

- Si entra con un **nickname** (modificabile toccandolo) e un **codice stanza**. Chi ha lo stesso codice è nella stessa chat.
- I messaggi sono cifrati sul dispositivo (AES-256-GCM, chiave derivata dal codice con PBKDF2). Il server non riceve né il codice né il nickname in chiaro.
- **Nessuna conversazione salvata**: il server tiene il testo cifrato solo in memoria per 5 minuti (massimo 100 messaggi), l'app solo finché è aperta.
- **Notifiche push** a chi non ha il messaggio a schermo. Sono senza contenuto: "Qualcuno ha scritto nella chat".

## Pubblicazione su Cloudflare

Servono un account Cloudflare e Node.js. I comandi `npx wrangler` scaricano Wrangler da npm la prima volta.

1. Genera le chiavi per le notifiche:

   ```bash
   npm run vapid
   ```

2. Copia il valore di `VAPID_PUBLIC` in `wrangler.jsonc`.
3. Accedi e pubblica:

   ```bash
   npx wrangler login
   ```

   ```bash
   npm run deploy
   ```

4. Salva la chiave privata come segreto (incolla il valore di `VAPID_PRIVATE` quando richiesto). Non metterla nel repository.

   ```bash
   npx wrangler secret put VAPID_PRIVATE
   ```

L'app è all'indirizzo `https://chat-cifrata.<tuo-sottodominio>.workers.dev`.

## Installazione sui dispositivi

| Dispositivo | Come |
| --- | --- |
| iPhone, iPad (iOS/iPadOS 16.4 o successivo) | Apri l'indirizzo in Safari, **Condividi → Aggiungi alla schermata Home** |
| Mac (macOS Sonoma o successivo) | Apri in Safari, **File → Aggiungi al Dock** |

Poi apri l'app **dall'icona**, entra nella stanza e tocca **Attiva notifiche**. Su iPhone e iPad le notifiche funzionano solo dall'app installata. L'app installata non condivide i dati con Safari: il codice va inserito lì.

## Sviluppo

```bash
npm test
```

```bash
npm run local
```

`npm run local` serve l'app su http://localhost:8787 con un server di prova solo Node, senza dipendenze e senza ibernazione. Per provare l'ambiente Cloudflare reale usa `npm run dev`, con `VAPID_PRIVATE=...` in un file `.dev.vars` (ignorato da git).

## Cosa protegge e cosa no

- Chiunque abbia il codice può leggere e scrivere, e il nickname non è verificato. Condividi il codice su un canale fidato e usa quello generato dall'app: un codice scelto a mano e debole si può indovinare.
- Non c'è *forward secrecy*: chi registrasse il traffico cifrato e in seguito ottenesse il codice potrebbe leggerlo. Cambia stanza se il codice si diffonde.
- Il server vede indirizzi IP, orari, dimensione dei messaggi e numero di collegati.
- Il server distribuisce anche il codice dell'app: chi controlla l'account Cloudflare potrebbe pubblicarne una versione malevola.
- Su disco il server conserva solo le iscrizioni push (indirizzo di consegna e ID casuale del dispositivo), rimosse all'uscita dalla stanza o quando scadono.
- Un riavvio o un aggiornamento del server cancella subito i messaggi in memoria.
- Il codice stanza resta sul dispositivo finché non tocchi **Esci**.
