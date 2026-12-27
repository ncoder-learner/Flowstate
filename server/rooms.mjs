// FLOWSTATE rooms: turns a five-letter invite code into a connection between two browsers.
// It passes one note each way and keeps nothing: no accounts, no game traffic, all in memory, gone after a few minutes.
//   POST /rooms                      -> { code, key }
//   GET  /rooms/CODE                 -> {} if it is open
//   POST /rooms/CODE/offer {offer}   -> { ticket }        the joiner (409 while someone else is joining)
//   GET  /rooms/CODE/offer?key=      -> { offer? }        the host, polling: also keeps the room alive
//   POST /rooms/CODE/answer {key, answer}                 the host
//   GET  /rooms/CODE/answer?ticket=  -> { answer? }       the joiner, polling
//   POST /rooms/CODE/again {key}                          the host: that one failed, let the next one in
// `npm run dev` and `npm run preview` serve it themselves (vite.config.ts). On its own: node server/rooms.mjs [port]
import { createServer } from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', IDLE = 60_000, JOINING = 30_000, MAX_ROOMS = 5000, MAX_BODY = 20_000, PER_MINUTE = 240;

export function createRooms(now = () => Date.now()) {
  const rooms = new Map(), hits = new Map();
  const sweep = () => { const t = now(); for (const [c, r] of rooms) if (t - r.seen > IDLE) rooms.delete(c); for (const [ip, h] of hits) if (t - h.at > 60_000) hits.delete(ip); };
  const busy = ip => { const t = now(), h = hits.get(ip); if (!h || t - h.at > 60_000) { hits.set(ip, { at: t, n: 1 }); return false; } return ++h.n > PER_MINUTE; };
  const text = v => typeof v === 'string' && v.length > 0 && v.length < MAX_BODY ? v : null;

  function answer(method, path, query, body) {
    if (!path.length) {
      if (method !== 'POST') return [405, {}];
      if (rooms.size >= MAX_ROOMS) return [503, {}];
      let code; do code = Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); while (rooms.has(code));
      const key = randomBytes(12).toString('hex');
      rooms.set(code, { key, seen: now(), offer: null, ticket: null, answer: null, joinedAt: 0 });
      return [200, { code, key }];
    }
    const r = rooms.get(path[0]);
    if (!r) return [404, {}];
    const mine = (method === 'GET' ? query.get('key') : body.key) === r.key;
    // Someone who started joining and vanished does not block the room.
    if (r.offer && !r.answer && now() - r.joinedAt > JOINING) r.offer = r.ticket = null;
    switch (method + ' ' + (path[1] ?? '')) {
      case 'GET ': return [200, {}];
      case 'POST offer': {
        const offer = text(body.offer);
        if (!offer) return [400, {}];
        if (r.offer) return [409, {}];
        Object.assign(r, { offer, ticket: randomBytes(12).toString('hex'), answer: null, joinedAt: now() });
        return [200, { ticket: r.ticket }];
      }
      case 'GET offer': if (!mine) return [403, {}]; r.seen = now(); return [200, r.offer && !r.answer ? { offer: r.offer } : {}];
      case 'POST answer': { const a = text(body.answer); if (!mine) return [403, {}]; if (!a) return [400, {}]; r.answer = a; r.seen = now(); return [200, {}]; }
      case 'GET answer': return query.get('ticket') === r.ticket && r.ticket ? [200, r.answer ? { answer: r.answer } : {}] : [403, {}];
      case 'POST again': if (!mine) return [403, {}]; Object.assign(r, { offer: null, ticket: null, answer: null, seen: now() }); return [200, {}];
      default: return [405, {}];
    }
  }

  /** Handles /rooms requests; returns false for anything else. */
  return function handle(req, res) {
    const url = new URL(req.url, 'http://x'), path = url.pathname.split('/').filter(Boolean);
    if (path[0] !== 'rooms') return false;
    const reply = (status, data) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' }); res.end(JSON.stringify(data)); };
    if (req.method === 'OPTIONS') { reply(200, {}); return true; }
    sweep();
    // Behind a proxy or a tunnel on this machine everyone has its address: go by the one it passes on.
    const from = req.socket?.remoteAddress ?? '', local = /^(::1|127\.|::ffff:127\.)/.test(from), passed = String(req.headers?.['cf-connecting-ip'] ?? req.headers?.['x-forwarded-for'] ?? '').split(',').pop().trim();
    if (busy(local && passed ? passed : from)) { reply(429, {}); return true; }
    if (req.method === 'GET') { reply(...answer('GET', path.slice(1), url.searchParams, {})); return true; }
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', d => { raw += d; if (raw.length > MAX_BODY) { reply(413, {}); req.destroy(); } });
    req.on('end', () => {
      if (res.writableEnded) return;
      let body = null; try { body = JSON.parse(raw || '{}'); } catch { /* not JSON */ }
      if (!body || typeof body !== 'object') reply(400, {}); else reply(...answer(req.method, path.slice(1), url.searchParams, body));
    });
    return true;
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2] || process.env.PORT || 8787), handle = createRooms();
  createServer((req, res) => { if (!handle(req, res)) { res.writeHead(404); res.end(); } }).listen(port, () => console.log('FLOWSTATE rooms on port ' + port));
}
