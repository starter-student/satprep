const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const FILES = {
  cards: path.join(DATA_DIR, 'flashcards.json'),
  reviews: path.join(DATA_DIR, 'reviews.json'),
  users: path.join(DATA_DIR, 'users.json'),
  sessions: path.join(DATA_DIR, 'sessions.json'),
  attempts: path.join(DATA_DIR, 'attempts.json')
};
const ADMIN_API_KEY = process.env.ADMIN_API_KEY || '';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;

fs.mkdirSync(DATA_DIR, { recursive: true });
for (const file of Object.values(FILES)) if (!fs.existsSync(file)) fs.writeFileSync(file, '{}');
function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function send(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(payload));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; if (raw.length > 32_000) { reject(new Error('Request body too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error('Invalid JSON body')); } });
    req.on('error', reject);
  });
}
function cleanText(value, max = 180) { return typeof value === 'string' ? value.trim().slice(0, max) : ''; }
function validCard(card) { return card && /^[a-zA-Z0-9_-]{1,64}$/.test(card.id || '') && ['vocab','math','rw','algebra','data','geometry'].includes(card.cat) && cleanText(card.front,120) && cleanText(card.back,240); }
function requireAdmin(req, res) {
  if (!ADMIN_API_KEY || req.headers['x-admin-key'] !== ADMIN_API_KEY) { send(res, 403, { error: 'Admin API key required.' }); return false; }
  return true;
}
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}
function verifyPassword(password, record) {
  const actual = crypto.scryptSync(password, record.salt, 64);
  const expected = Buffer.from(record.hash, 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(actual, expected);
}
function bearer(req) { const value = req.headers.authorization || ''; return value.startsWith('Bearer ') ? value.slice(7) : ''; }
function currentUser(req) {
  const token = bearer(req); if (!token) return null;
  const sessions = readJson(FILES.sessions, {}); const session = sessions[crypto.createHash('sha256').update(token).digest('hex')];
  if (!session || session.expiresAt < Date.now()) return null;
  const users = readJson(FILES.users, {}); const user = users[session.userId];
  return user ? { id: user.id, email: user.email, name: user.name, createdAt: user.createdAt } : null;
}
function issueSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const sessions = readJson(FILES.sessions, {});
  sessions[crypto.createHash('sha256').update(token).digest('hex')] = { userId, expiresAt: Date.now() + SESSION_TTL_MS };
  writeJsonAtomic(FILES.sessions, sessions); return token;
}
function requireUser(req, res) { const user = currentUser(req); if (!user) send(res, 401, { error: 'Please sign in to continue.' }); return user; }
const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.ico':'image/x-icon' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { ok: true, service: 'satprep-api', features: ['guest-practice','student-accounts','progress','mock-attempts','admin-api'], timestamp: new Date().toISOString() });
    if (req.method === 'GET' && url.pathname === '/api/flashcards') { const cards = readJson(FILES.cards, []); return send(res, 200, { count: cards.length, cards }); }

    if (req.method === 'POST' && url.pathname === '/api/auth/signup') {
      const body = await readBody(req); const email = cleanText(body.email, 254).toLowerCase(); const name = cleanText(body.name, 80); const password = typeof body.password === 'string' ? body.password : '';
      if (!/^\S+@\S+\.\S+$/.test(email) || !name || password.length < 10 || password.length > 200) return send(res, 400, { error: 'Enter a valid email, name, and password of at least 10 characters.' });
      const users = readJson(FILES.users, {}); if (Object.values(users).some(u => u.email === email)) return send(res, 409, { error: 'An account with this email already exists.' });
      const id = crypto.randomUUID(); users[id] = { id, email, name, ...hashPassword(password), createdAt: new Date().toISOString() }; writeJsonAtomic(FILES.users, users);
      const token = issueSession(id); return send(res, 201, { ok: true, token, user: { id, email, name, createdAt: users[id].createdAt } });
    }
    if (req.method === 'POST' && url.pathname === '/api/auth/login') {
      const body = await readBody(req); const email = cleanText(body.email, 254).toLowerCase(); const password = typeof body.password === 'string' ? body.password : '';
      const users = readJson(FILES.users, {}); const user = Object.values(users).find(u => u.email === email);
      if (!user || !verifyPassword(password, user)) return send(res, 401, { error: 'Email or password is incorrect.' });
      const token = issueSession(user.id); return send(res, 200, { ok: true, token, user: { id: user.id, email: user.email, name: user.name, createdAt: user.createdAt } });
    }
    if (req.method === 'GET' && url.pathname === '/api/auth/me') { const user = requireUser(req, res); if (!user) return; return send(res, 200, { user }); }
    if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
      const token = bearer(req); const sessions = readJson(FILES.sessions, {}); if (token) delete sessions[crypto.createHash('sha256').update(token).digest('hex')]; writeJsonAtomic(FILES.sessions, sessions); return send(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/account/progress') {
      const user = requireUser(req, res); if (!user) return;
      const reviews = readJson(FILES.reviews, {}); const attempts = readJson(FILES.attempts, {});
      return send(res, 200, { reviews: reviews[user.id] || [], attempts: attempts[user.id] || [] });
    }
    if (req.method === 'POST' && url.pathname === '/api/account/reviews') {
      const user = requireUser(req, res); if (!user) return; const body = await readBody(req);
      const cardId = cleanText(body.cardId, 64); if (!/^[a-zA-Z0-9_-]{1,64}$/.test(cardId) || !['learning','mastered'].includes(body.status)) return send(res, 400, { error: 'Invalid card review.' });
      if (!readJson(FILES.cards, []).some(c => c.id === cardId)) return send(res, 404, { error: 'Flashcard not found.' });
      const store = readJson(FILES.reviews, {}); const list = store[user.id] || []; const record = { cardId, status: body.status, reviewedAt: new Date().toISOString() }; const index = list.findIndex(r => r.cardId === cardId);
      if (index >= 0) list[index] = record; else list.push(record); store[user.id] = list; writeJsonAtomic(FILES.reviews, store); return send(res, 200, { ok: true, review: record });
    }
    if (req.method === 'POST' && url.pathname === '/api/account/attempts') {
      const user = requireUser(req, res); if (!user) return; const body = await readBody(req);
      const score = Number(body.score); const total = Number(body.total); const section = cleanText(body.section, 40);
      if (!Number.isFinite(score) || !Number.isFinite(total) || total < 1 || total > 200 || score < 0 || score > total) return send(res, 400, { error: 'Invalid attempt score.' });
      const store = readJson(FILES.attempts, {}); const list = store[user.id] || []; const attempt = { id: crypto.randomUUID(), section: section || 'Full Digital SAT', score, total, completedAt: new Date().toISOString() };
      list.push(attempt); store[user.id] = list.slice(-100); writeJsonAtomic(FILES.attempts, store); return send(res, 201, { ok: true, attempt });
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/overview') {
      if (!requireAdmin(req, res)) return; const users = readJson(FILES.users, {}); const reviews = readJson(FILES.reviews, {}); const attempts = readJson(FILES.attempts, {});
      return send(res, 200, { users: Object.keys(users).length, flashcards: readJson(FILES.cards, []).length, learnersWithReviews: Object.keys(reviews).length, mockAttempts: Object.values(attempts).reduce((n,a) => n + a.length, 0) });
    }
    if (req.method === 'GET' && url.pathname === '/api/reviews') {
      const learnerId = cleanText(url.searchParams.get('learnerId'), 100); if (!/^[a-zA-Z0-9_-]{8,100}$/.test(learnerId)) return send(res, 400, { error: 'A valid learnerId is required.' });
      const store = readJson(FILES.reviews, {}); return send(res, 200, { learnerId, reviews: store[learnerId] || [] });
    }
    if (req.method === 'POST' && url.pathname === '/api/reviews') {
      const body = await readBody(req); const learnerId = cleanText(body.learnerId, 100); const cardId = cleanText(body.cardId, 64);
      if (!/^[a-zA-Z0-9_-]{8,100}$/.test(learnerId) || !/^[a-zA-Z0-9_-]{1,64}$/.test(cardId) || !['learning','mastered'].includes(body.status)) return send(res, 400, { error: 'learnerId, cardId, or status is invalid.' });
      const cards = readJson(FILES.cards, []); if (!cards.some(c => c.id === cardId)) return send(res, 404, { error: 'Flashcard not found.' });
      const store = readJson(FILES.reviews, {}); const list = store[learnerId] || []; const index = list.findIndex(r => r.cardId === cardId); const record = { cardId, status: body.status, reviewedAt: new Date().toISOString() };
      if (index >= 0) list[index] = record; else list.push(record); store[learnerId] = list; writeJsonAtomic(FILES.reviews, store); return send(res, 200, { ok: true, review: record });
    }
    if (req.method === 'POST' && url.pathname === '/api/flashcards') {
      if (!requireAdmin(req, res)) return; const body = await readBody(req); if (!validCard(body)) return send(res, 400, { error: 'Invalid flashcard.' });
      const cards = readJson(FILES.cards, []); if (cards.some(c => c.id === body.id)) return send(res, 409, { error: 'Card id already exists.' });
      const card = { id: body.id, cat: body.cat, front: cleanText(body.front,120), back: cleanText(body.back,240), example: cleanText(body.example,240) }; cards.push(card); writeJsonAtomic(FILES.cards, cards); return send(res, 201, { ok: true, card, count: cards.length });
    }
    const cardMatch = url.pathname.match(/^\/api\/flashcards\/([a-zA-Z0-9_-]+)$/);
    if (cardMatch && req.method === 'PATCH') {
      if (!requireAdmin(req, res)) return; const body = await readBody(req); const cards = readJson(FILES.cards, []); const index = cards.findIndex(c => c.id === cardMatch[1]);
      if (index < 0) return send(res, 404, { error: 'Flashcard not found.' }); const updated = { ...cards[index], ...body, id: cards[index].id }; if (!validCard(updated)) return send(res, 400, { error: 'Invalid flashcard fields.' });
      cards[index] = { id: updated.id, cat: updated.cat, front: cleanText(updated.front,120), back: cleanText(updated.back,240), example: cleanText(updated.example,240) }; writeJsonAtomic(FILES.cards, cards); return send(res, 200, { ok: true, card: cards[index] });
    }
    if (cardMatch && req.method === 'DELETE') {
      if (!requireAdmin(req, res)) return; const cards = readJson(FILES.cards, []); const next = cards.filter(c => c.id !== cardMatch[1]); if (next.length === cards.length) return send(res, 404, { error: 'Flashcard not found.' }); writeJsonAtomic(FILES.cards, next); return send(res, 200, { ok: true, count: next.length });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed.' });
    let requested = decodeURIComponent(url.pathname); if (requested === '/') requested = '/index.html';
    const resolved = path.resolve(PUBLIC_DIR, `.${requested}`); if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== path.join(PUBLIC_DIR, 'index.html')) return send(res, 403, { error: 'Forbidden.' });
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return send(res, 404, { error: 'Not found.' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(resolved)] || 'application/octet-stream', 'X-Content-Type-Options':'nosniff' }); if (req.method === 'HEAD') return res.end(); fs.createReadStream(resolved).pipe(res);
  } catch (error) { console.error(error); if (!res.headersSent) send(res, 500, { error: error.message === 'Request body too large' ? error.message : 'Internal server error.' }); }
});
server.listen(PORT, HOST, () => console.log(`SATPrep server listening on ${HOST}:${PORT}`));
