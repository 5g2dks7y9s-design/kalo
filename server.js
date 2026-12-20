'use strict';
var express = require('express');
var Database = require('better-sqlite3');
var bcrypt = require('bcryptjs');
var crypto = require('crypto');
var path = require('path');

var PORT = process.env.PORT || 3000;
var ADMIN_USERNAME = (process.env.ADMIN_USERNAME || '').toLowerCase();
var DB_FILE = process.env.DB_FILE || path.join(__dirname, 'data.sqlite');
var SECURE = process.env.NODE_ENV === 'production';

var db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');
db.exec(
  'CREATE TABLE IF NOT EXISTS users(' +
  ' id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL,' +
  ' pass_hash TEXT NOT NULL, balance INTEGER NOT NULL DEFAULT 0,' +
  ' is_admin INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);' +
  'CREATE TABLE IF NOT EXISTS sessions(' +
  ' token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created INTEGER NOT NULL);' +
  'CREATE TABLE IF NOT EXISTS roulettes(' +
  ' id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, cost INTEGER NOT NULL,' +
  ' active INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL);' +
  'CREATE TABLE IF NOT EXISTS wishes(' +
  ' id INTEGER PRIMARY KEY AUTOINCREMENT, roulette_id INTEGER NOT NULL, text TEXT NOT NULL);' +
  'CREATE TABLE IF NOT EXISTS spins(' +
  ' id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,' +
  ' roulette_name TEXT NOT NULL, wish TEXT NOT NULL, cost INTEGER NOT NULL, created INTEGER NOT NULL);' +
  'CREATE TABLE IF NOT EXISTS topups(' +
  ' id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, admin_id INTEGER NOT NULL,' +
  ' amount INTEGER NOT NULL, created INTEGER NOT NULL);'
);
// ID пользователей начинаются с 1001
if (!db.prepare('SELECT 1 FROM sqlite_sequence WHERE name = ?').get('users')) {
  db.prepare('INSERT INTO sqlite_sequence(name, seq) VALUES(?, ?)').run('users', 1000);
}

var app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '50kb' }));
app.use(function (req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  // Защита от CSRF: изменяющие запросы только как JSON
  if (req.method !== 'GET' && req.method !== 'HEAD' && !req.is('application/json')) {
    return res.status(415).json({ error: 'Нужен JSON' });
  }
  next();
});

// ---- простой ограничитель попыток ----
var hits = {};
function limit(max, windowMs) {
  return function (req, res, next) {
    var key = req.ip + req.path, now = Date.now();
    var h = hits[key] = (hits[key] || []).filter(function (t) { return now - t < windowMs; });
    if (h.length >= max) return res.status(429).json({ error: 'Слишком много попыток, подождите немного' });
    h.push(now);
    next();
  };
}
setInterval(function () { hits = {}; }, 3600000).unref();

// ---- сессии ----
function parseCookies(req) {
  var out = {}, raw = req.headers.cookie || '';
  raw.split(';').forEach(function (p) {
    var i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function setSession(res, userId) {
  var token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token, user_id, created) VALUES(?,?,?)').run(token, userId, Date.now());
  res.setHeader('Set-Cookie', 'sid=' + token + '; HttpOnly; Path=/; Max-Age=2592000; SameSite=Lax' + (SECURE ? '; Secure' : ''));
}
function auth(req, res, next) {
  var token = parseCookies(req).sid;
  var u = token && db.prepare(
    'SELECT u.id, u.username, u.balance, u.is_admin FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?'
  ).get(token);
  if (!u) return res.status(401).json({ error: 'Требуется вход' });
  req.user = u;
  next();
}
function adminOnly(req, res, next) {
  if (!req.user.is_admin) return res.status(403).json({ error: 'Только для админа' });
  next();
}

// ---- регистрация / вход ----
app.post('/api/register', limit(10, 3600000), function (req, res) {
  var username = String((req.body && req.body.username) || '').trim();
  var password = String((req.body && req.body.password) || '');
  if (!/^[A-Za-z0-9_А-Яа-яЁё]{3,20}$/.test(username)) return res.status(400).json({ error: 'Логин: 3–20 символов, буквы, цифры, _' });
  if (password.length < 6 || password.length > 72) return res.status(400).json({ error: 'Пароль: от 6 до 72 символов' });
  if (db.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').get(username)) return res.status(400).json({ error: 'Такой логин уже занят' });
  var isAdmin = ADMIN_USERNAME && username.toLowerCase() === ADMIN_USERNAME ? 1 : 0;
  var hash = bcrypt.hashSync(password, 10);
  var r = db.prepare('INSERT INTO users(username, pass_hash, is_admin, created) VALUES(?,?,?,?)').run(username, hash, isAdmin, Date.now());
  setSession(res, r.lastInsertRowid);
  res.json({ ok: true });
});

app.post('/api/login', limit(15, 600000), function (req, res) {
  var username = String((req.body && req.body.username) || '').trim();
  var password = String((req.body && req.body.password) || '');
  var u = db.prepare('SELECT id, pass_hash FROM users WHERE username = ? COLLATE NOCASE').get(username);
  if (!u || !bcrypt.compareSync(password, u.pass_hash)) return res.status(400).json({ error: 'Неверный логин или пароль' });
  setSession(res, u.id);
  res.json({ ok: true });
});

app.post('/api/logout', function (req, res) {
  var token = parseCookies(req).sid;
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/me', auth, function (req, res) {
  res.json({ id: req.user.id, username: req.user.username, balance: req.user.balance, is_admin: !!req.user.is_admin });
});

// ---- рулетки и вращение ----
function listRoulettes() {
  var rs = db.prepare('SELECT id, name, cost FROM roulettes WHERE active = 1 ORDER BY id').all();
  var q = db.prepare('SELECT text FROM wishes WHERE roulette_id = ? ORDER BY id');
  return rs.map(function (r) {
    r.wishes = q.all(r.id).map(function (w) { return w.text; });
    return r;
  });
}
app.get('/api/roulettes', auth, function (req, res) { res.json(listRoulettes()); });

var spinTx = db.transaction(function (userId, rouletteId) {
  var r = db.prepare('SELECT id, name, cost FROM roulettes WHERE id = ? AND active = 1').get(rouletteId);
  if (!r) return { error: 'Рулетка не найдена' };
  var wishes = db.prepare('SELECT text FROM wishes WHERE roulette_id = ? ORDER BY id').all(r.id);
  if (wishes.length < 2) return { error: 'В рулетке мало желаний' };
  var u = db.prepare('SELECT balance FROM users WHERE id = ?').get(userId);
  if (u.balance < r.cost) return { error: 'Недостаточно средств. Попросите админа пополнить баланс по вашему ID.' };
  var idx = crypto.randomInt(wishes.length);
  db.prepare('UPDATE users SET balance = balance - ? WHERE id = ?').run(r.cost, userId);
  db.prepare('INSERT INTO spins(user_id, roulette_name, wish, cost, created) VALUES(?,?,?,?,?)')
    .run(userId, r.name, wishes[idx].text, r.cost, Date.now());
  return { index: idx, wish: wishes[idx].text, balance: u.balance - r.cost };
});
app.post('/api/spin', auth, limit(30, 60000), function (req, res) {
  var result = spinTx(req.user.id, parseInt(req.body && req.body.roulette_id, 10));
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

app.get('/api/history', auth, function (req, res) {
  res.json(db.prepare('SELECT roulette_name, wish, created FROM spins WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(req.user.id));
});

// ---- админка ----
app.get('/api/admin/users', auth, adminOnly, function (req, res) {
  res.json(db.prepare('SELECT id, username, balance, is_admin FROM users ORDER BY id DESC LIMIT 500').all());
});

app.post('/api/admin/topup', auth, adminOnly, function (req, res) {
  var id = parseInt(req.body && req.body.user_id, 10);
  var amount = parseInt(req.body && req.body.amount, 10);
  if (!id || !amount || Math.abs(amount) > 1000000) return res.status(400).json({ error: 'Укажите ID и сумму' });
  var tx = db.transaction(function () {
    var u = db.prepare('SELECT id, username, balance FROM users WHERE id = ?').get(id);
    if (!u) return { error: 'Пользователь с таким ID не найден' };
    if (u.balance + amount < 0) return { error: 'Баланс не может быть отрицательным' };
    db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(amount, id);
    db.prepare('INSERT INTO topups(user_id, admin_id, amount, created) VALUES(?,?,?,?)').run(id, req.user.id, amount, Date.now());
    return { ok: true, username: u.username, balance: u.balance + amount };
  });
  var out = tx();
  if (out.error) return res.status(400).json(out);
  res.json(out);
});

app.post('/api/admin/roulettes', auth, adminOnly, function (req, res) {
  var name = String((req.body && req.body.name) || '').trim().slice(0, 40);
  var cost = parseInt(req.body && req.body.cost, 10);
  var wishes = (Array.isArray(req.body && req.body.wishes) ? req.body.wishes : [])
    .map(function (w) { return String(w).trim().slice(0, 100); })
    .filter(Boolean).slice(0, 40);
  if (!name || isNaN(cost) || cost < 0 || cost > 1000000 || wishes.length < 2) {
    return res.status(400).json({ error: 'Нужны название, цена и минимум 2 желания' });
  }
  var tx = db.transaction(function () {
    var r = db.prepare('INSERT INTO roulettes(name, cost, created) VALUES(?,?,?)').run(name, cost, Date.now());
    var ins = db.prepare('INSERT INTO wishes(roulette_id, text) VALUES(?,?)');
    wishes.forEach(function (w) { ins.run(r.lastInsertRowid, w); });
  });
  tx();
  res.json({ ok: true });
});

app.delete('/api/admin/roulettes/:id', auth, adminOnly, function (req, res) {
  db.prepare('UPDATE roulettes SET active = 0 WHERE id = ?').run(parseInt(req.params.id, 10));
  res.json({ ok: true });
});

app.use(express.static(path.join(__dirname, 'public')));
app.listen(PORT, function () { console.log('Сайт запущен на порту ' + PORT); });
