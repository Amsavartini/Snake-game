// Snake Arena v2 backend: static server + REST API (no npm install needed)
// Endpoints: POST /api/start, GET|POST /api/scores?mode=, GET /api/stats
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const DB = path.join(__dirname, 'scores.json');
const MODES = ['classic', 'wrap', 'maze'];
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

let db = { classic: [], wrap: [], maze: [], games: 0 };
try {
  const d = JSON.parse(fs.readFileSync(DB, 'utf8'));
  db = Array.isArray(d) ? { ...db, classic: d } : { ...db, ...d }; // also reads the v1 file format
} catch { /* first run */ }
const save = () => fs.writeFile(DB, JSON.stringify(db), () => {});

const tokens = new Map();   // one-time session tokens issued when a game starts
const hits = new Map();     // per-IP request timestamps for rate limiting
setInterval(() => { const n = Date.now(); for (const [k, v] of tokens) if (n - v.t0 > 3600000) tokens.delete(k); hits.clear(); }, 60000).unref();
const limited = ip => { const n = Date.now(), a = (hits.get(ip) || []).filter(t => n - t < 10000); a.push(n); hits.set(ip, a); return a.length > 25; };

const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
const body = req => new Promise((ok, no) => {
  let b = ''; req.on('data', c => { b += c; if (b.length > 2000) { req.destroy(); no(); } });
  req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch { no(); } });
});

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const ip = req.socket.remoteAddress;

  if (url.pathname.startsWith('/api/')) {
    if (limited(ip)) return send(res, 429, { error: 'Slow down a little' });
    try {
      if (url.pathname === '/api/stats' && req.method === 'GET')
        return send(res, 200, { games: db.games, best: Object.fromEntries(MODES.map(m => [m, db[m][0]?.score || 0])) });

      if (url.pathname === '/api/start' && req.method === 'POST') {
        const { mode } = await body(req);
        if (!MODES.includes(mode)) return send(res, 400, { error: 'Unknown mode' });
        const token = crypto.randomBytes(12).toString('hex');
        tokens.set(token, { t0: Date.now(), mode });
        db.games++; save();
        return send(res, 201, { token });
      }

      if (url.pathname === '/api/scores') {
        if (req.method === 'GET') {
          const m = MODES.includes(url.searchParams.get('mode')) ? url.searchParams.get('mode') : 'classic';
          return send(res, 200, db[m].slice(0, 10));
        }
        if (req.method === 'POST') {
          const { name, score, mode, token } = await body(req);
          const s = Math.floor(Number(score)), t = tokens.get(token);
          if (!MODES.includes(mode)) return send(res, 400, { error: 'Unknown mode' });
          if (!t || t.mode !== mode) return send(res, 400, { error: 'Invalid or expired game session' });
          const secs = (Date.now() - t.t0) / 1000;
          // basic anti-cheat: a score must be plausible for the time that actually elapsed
          if (!Number.isFinite(s) || s < 0 || s > 50000 || s > secs * 400 + 100) return send(res, 400, { error: 'Score rejected' });
          tokens.delete(token); // each game session can submit once
          const clean = String(name || 'Anon').replace(/[<>&"']/g, '').trim().slice(0, 12) || 'Anon';
          db[mode].push({ name: clean, score: s, at: Date.now() });
          db[mode].sort((a, b) => b.score - a.score);
          db[mode] = db[mode].slice(0, 100);
          save();
          return send(res, 201, db[mode].slice(0, 10));
        }
      }
      return send(res, 404, { error: 'Not found' });
    } catch { return send(res, 400, { error: 'Bad request' }); }
  }

  let p;
  try { p = path.normalize(decodeURIComponent(url.pathname)); } catch { res.writeHead(400); return res.end(); }
  if (p === '/' || p === '\\') p = '/index.html';
  const file = path.join(PUB, p);
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(PORT, () => console.log('Snake Arena v2 running at http://localhost:' + PORT));
