export { Room } from './room.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/config') {
      return Response.json({ vapidPublic: env.VAPID_PUBLIC || '' }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (url.pathname === '/api/ws') {
      const room = url.searchParams.get('room') || '';
      if (!/^[0-9a-f]{32}$/.test(room)) return new Response('Stanza non valida', { status: 400 });
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Serve un WebSocket', { status: 426 });
      if (request.headers.get('Origin') !== url.origin) return new Response('Origine non consentita', { status: 403 });
      return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};
