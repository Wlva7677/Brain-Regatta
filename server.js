// Serves the game page and passes each player's live state to the others.
// Nothing is saved: when a player leaves, their state is gone.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PAGE = fs.readFileSync(path.join(__dirname, 'index.html'));
const MAX_PLAYERS = 200, MAX_BYTES = 4096, MAX_PER_SECOND = 40;

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/healthz') { res.end('ok'); return; }
  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(PAGE); return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found');
});

const players = new Map(); // id -> { ws, state }
const wss = new WebSocketServer({ server, path: '/live', maxPayload: MAX_BYTES });
const tellOthers = (id, msg) => { const s = JSON.stringify(msg); for (const [k, p] of players) if (k !== id && p.ws.readyState === 1) p.ws.send(s); };

wss.on('connection', ws => {
  if (players.size >= MAX_PLAYERS) { ws.close(1013, 'full'); return; }
  const id = crypto.randomBytes(8).toString('hex');
  let count = 0, second = 0;
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.send(JSON.stringify({ t: 'hi', id, peers: [...players].map(([k, p]) => [k, p.state]) }));
  players.set(id, { ws, state: {} });
  tellOthers(id, { t: 'p', id, p: {} });
  ws.on('message', raw => {
    const now = Math.floor(Date.now() / 1000);
    if (now !== second) { second = now; count = 0; }
    if (++count > MAX_PER_SECOND) { ws.close(1008, 'too fast'); return; }
    let state; try { state = JSON.parse(raw); } catch { return; }
    if (!state || typeof state !== 'object' || Array.isArray(state)) return;
    players.get(id).state = state;
    tellOthers(id, { t: 'p', id, p: state });
  });
  ws.on('close', () => { players.delete(id); tellOthers(id, { t: 'bye', id }); });
});

// Drop players whose connection died without saying so.
setInterval(() => { for (const { ws } of players.values()) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); } }, 20000);

const port = process.env.PORT || 3000;
server.listen(port, '0.0.0.0', () => console.log('Brain Regatta is running on port ' + port));
