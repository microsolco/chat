// Imita la parte di Durable Object usata da Room.
export function fakeCtx() {
  const sockets = new Set();
  const data = new Map();
  const pending = [];
  return {
    sockets,
    data,
    pending,
    acceptWebSocket: (ws) => sockets.add(ws),
    getWebSockets: () => [...sockets],
    waitUntil: (p) => pending.push(p),
    storage: {
      put: async (k, v) => void data.set(k, v),
      delete: async (k) => data.delete(k),
      list: async ({ prefix }) => new Map([...data].filter(([k]) => k.startsWith(prefix))),
    },
  };
}
