# Chat cifrata

PWA **statica** per iPhone, iPad e Mac: chat in tempo reale cifrata end-to-end, senza account e senza server proprio.

- Si entra con un **nickname** (modificabile toccandolo) e un **codice stanza**. Chi ha lo stesso codice è nella stessa chat.
- I messaggi sono cifrati sul dispositivo (AES-256-GCM, chiave derivata dal codice con PBKDF2). Anche nickname e presenza viaggiano cifrati.
- L'inoltro passa dal broker MQTT **pubblico** `test.mosquitto.org`, gestito da terzi. È un server **di prova**: può essere lento, riavviarsi o non rispondere. Per cambiarlo, modifica `BROKER` in `public/relay.js` e `connect-src` in `public/index.html`.
- L'app non salva conversazioni. Riceve i messaggi **solo chi è collegato** in quel momento.

## Notifiche: il limite di un'app statica

Non ci sono notifiche push. L'avviso arriva solo **finché l'app è aperta**, anche in secondo piano: su Mac in genere funziona, su iPhone e iPad il sistema sospende l'app poco dopo averla lasciata e non arriva più nulla. Con l'app chiusa non arriva mai. Per le push serve un server che le invii.

## Pubblicazione su GitHub Pages

1. Su GitHub: **Settings → Pages → Source: GitHub Actions**.
2. Invia il branch `main`. Il workflow esegue i test e pubblica la cartella `public/`.

L'indirizzo è https://microsolco.github.io/chat/

## Installazione

| Dispositivo | Come |
| --- | --- |
| iPhone, iPad (16.4 o successivo) | Apri l'indirizzo in Safari, **Condividi → Aggiungi alla schermata Home** |
| Mac (macOS Sonoma o successivo) | Apri in Safari, **File → Aggiungi al Dock** |

Apri l'app dall'icona, entra nella stanza e tocca **Attiva notifiche**.

## Sviluppo

```bash
npm test
```

```bash
npm run local
```

L'app è poi su http://localhost:8787.

## Cosa protegge e cosa no

- Chiunque abbia il codice può leggere e scrivere; il nickname non è verificato.
- Il broker è pubblico: chiunque può vedere il traffico **cifrato** e registrarlo. Usa il codice generato dall'app; un codice scelto a mano si può indovinare provando.
- Non c'è *forward secrecy*: se il codice trapela, il traffico registrato diventa leggibile.
- Il broker vede indirizzi IP, orari e dimensione dei messaggi, e non offre garanzie di disponibilità.
- Estranei possono disturbare il canale, ma senza codice non possono scrivere messaggi leggibili.
- I messaggi più vecchi di 2 minuti vengono scartati: gli orologi dei dispositivi devono essere corretti.
- I siti `microsolco.github.io/*` condividono la stessa origine: un altro sito dello stesso account può leggere il codice salvato sul dispositivo.
- Il codice resta sul dispositivo finché non tocchi **Esci**.
