// Client MQTT 3.1.1 minimo su WebSocket: solo ciò che serve alla chat
// (QoS 0, nessun messaggio "retained", sessione pulita: il broker non conserva nulla).
const enc = new TextEncoder();
const dec = new TextDecoder();
const MAX_PACKET = 32768;

// Broker pubblico di terzi. Tutti i partecipanti devono usare lo stesso.
export const BROKER = 'wss://test.mosquitto.org:8081/';

const str = (s) => {
  const b = enc.encode(s);
  return [b.length >> 8, b.length & 255, ...b];
};

export function packet(header, body = []) {
  const length = [];
  let n = body.length;
  do {
    length.push((n % 128) | (n >= 128 ? 128 : 0));
    n = Math.floor(n / 128);
  } while (n);
  return new Uint8Array([header, ...length, ...body]);
}

// Estrae i pacchetti completi; restituisce anche i byte ancora incompleti.
export function parse(buffer) {
  const packets = [];
  let at = 0;
  while (buffer.length - at >= 2) {
    let length = 0;
    let i = at + 1;
    let shift = 0;
    let byte;
    do {
      if (i >= buffer.length) return { packets, rest: buffer.slice(at) };
      byte = buffer[i++];
      length += (byte & 127) * 128 ** shift++;
      if (shift > 4) throw new Error('lunghezza non valida');
    } while (byte & 128);
    if (length > MAX_PACKET) throw new Error('pacchetto troppo grande');
    if (i + length > buffer.length) break;
    packets.push({ header: buffer[at], body: buffer.slice(i, i + length) });
    at = i + length;
  }
  return { packets, rest: buffer.slice(at) };
}

export function openRelay({ url = BROKER, topic, onReady, onMessage, onClose, WebSocketImpl = WebSocket }) {
  const socket = new WebSocketImpl(url, 'mqtt');
  socket.binaryType = 'arraybuffer';
  let buffer = new Uint8Array();
  let ready = false;
  let closed = false;
  let pingTimer;
  let pongTimer;
  let setupTimer = setTimeout(() => fail(), 10000);

  const write = (data) => socket.readyState === 1 && socket.send(data);

  function stop() {
    closed = true;
    ready = false;
    clearTimeout(setupTimer);
    clearTimeout(pongTimer);
    clearInterval(pingTimer);
    socket.onopen = socket.onmessage = socket.onclose = null;
    socket.close();
  }

  function fail() {
    if (closed) return;
    stop();
    onClose();
  }

  function ping() {
    write(packet(0xc0));
    clearTimeout(pongTimer);
    pongTimer = setTimeout(fail, 8000);
  }

  function handle({ header, body }) {
    const type = header >> 4;
    if (type === 2) { // CONNACK
      if (body[1] !== 0) return fail();
      write(packet(0x82, [0, 1, ...str(topic), 0]));
    } else if (type === 9) { // SUBACK
      if (body[2] === 0x80) return fail();
      clearTimeout(setupTimer);
      ready = true;
      pingTimer = setInterval(ping, 25000);
      onReady();
    } else if (type === 3) { // PUBLISH
      // Ignoriamo i "retained" (bit 1) e tutto ciò che non è QoS 0.
      if (header & 0x07) return;
      const n = (body[0] << 8) | body[1];
      if (dec.decode(body.slice(2, 2 + n)) === topic) onMessage(dec.decode(body.slice(2 + n)));
    } else if (type === 13) { // PINGRESP
      clearTimeout(pongTimer);
    }
  }

  socket.onopen = () => {
    const clientId = `c${[...crypto.getRandomValues(new Uint8Array(10))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    write(packet(0x10, [...str('MQTT'), 4, 0x02, 0, 120, ...str(clientId)]));
  };
  socket.onmessage = ({ data }) => {
    const chunk = new Uint8Array(data);
    const joined = new Uint8Array(buffer.length + chunk.length);
    joined.set(buffer);
    joined.set(chunk, buffer.length);
    try {
      const { packets, rest } = parse(joined);
      buffer = rest;
      for (const p of packets) if (!closed) handle(p);
    } catch {
      fail();
    }
  };
  socket.onclose = fail;

  return {
    publish(text) {
      if (!ready || socket.readyState !== 1) return false;
      socket.send(packet(0x30, [...str(topic), ...enc.encode(text)]));
      return true;
    },
    check: () => ready && ping(),
    close() {
      if (closed) return;
      write(packet(0xe0));
      stop();
    },
  };
}
