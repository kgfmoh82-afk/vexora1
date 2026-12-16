'use strict';
/* VEXORA - بطاقة ولاء رقمية للمحلات. Node 22+ (node:sqlite) + Express. */
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const QRCode = require('qrcode');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const OWNER_PHONE = (process.env.OWNER_PHONE || '0784190789').trim();
const OWNER_PASSWORD = process.env.OWNER_PASSWORD || '';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const TRIAL_DAYS = Number(process.env.TRIAL_DAYS || 7);
const SALES_PHONE = process.env.SALES_PHONE || '0784190789';
const STAMP_COOLDOWN_MIN = Number(process.env.STAMP_COOLDOWN_MIN || 120);
const SECURE_COOKIE = process.env.NODE_ENV === 'production';

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'vexora.db'));
db.exec(`
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, role TEXT NOT NULL CHECK(role IN('owner','admin')),
  phone TEXT NOT NULL UNIQUE, name TEXT NOT NULL, pass_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS businesses(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, city TEXT NOT NULL DEFAULT '',
  stamps_required INTEGER NOT NULL DEFAULT 8, reward TEXT NOT NULL DEFAULT 'حلاقة مجانية',
  status TEXT NOT NULL DEFAULT 'trial' CHECK(status IN('trial','active','suspended')),
  plan_ends_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS customers(
  id INTEGER PRIMARY KEY, business_id INTEGER NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL, phone TEXT NOT NULL, token TEXT NOT NULL UNIQUE,
  stamps INTEGER NOT NULL DEFAULT 0, rewards_ready INTEGER NOT NULL DEFAULT 0,
  total_visits INTEGER NOT NULL DEFAULT 0, last_stamp_at INTEGER, created_at INTEGER NOT NULL,
  UNIQUE(business_id, phone));
CREATE TABLE IF NOT EXISTS stamp_requests(
  id INTEGER PRIMARY KEY, business_id INTEGER NOT NULL REFERENCES businesses(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected')),
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_cust_b ON customers(business_id);
CREATE INDEX IF NOT EXISTS idx_req_b ON stamp_requests(business_id, status);
CREATE TABLE IF NOT EXISTS stamp_log(
  id INTEGER PRIMARY KEY, business_id INTEGER NOT NULL, customer_id INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS bookings(
  id INTEGER PRIMARY KEY, business_id INTEGER NOT NULL REFERENCES businesses(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id), slot_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','confirmed','cancelled')), created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_stl_b ON stamp_log(business_id, created_at);
CREATE INDEX IF NOT EXISTS idx_bk_b ON bookings(business_id, slot_at);
`);

const now = () => Date.now();
const DAY = 86400000;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const rand = n => crypto.randomBytes(n).toString('hex');

function hashPass(p) {
  const salt = crypto.randomBytes(16);
  return salt.toString('hex') + ':' + crypto.scryptSync(p, salt, 64).toString('hex');
}
function checkPass(p, stored) {
  const [s, h] = String(stored).split(':');
  if (!s || !h) return false;
  const a = crypto.scryptSync(p, Buffer.from(s, 'hex'), 64);
  const b = Buffer.from(h, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const normPhone = p => String(p || '').replace(/[\s.\-]/g, '').replace(/^\+213/, '0').replace(/^00213/, '0');
const validPhone = p => /^0[567]\d{8}$/.test(p);
const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);

/* ---- owner bootstrap ---- */
(function ensureOwner() {
  const phone = normPhone(OWNER_PHONE);
  const exists = db.prepare("SELECT id FROM users WHERE role='owner'").get();
  if (exists) return;
  let pw = OWNER_PASSWORD;
  let generated = false;
  if (!pw) { pw = rand(6); generated = true; }
  db.prepare('INSERT INTO users(role,phone,name,pass_hash,created_at) VALUES(?,?,?,?,?)')
    .run('owner', phone, 'VEXORA Owner', hashPass(pw), now());
  console.log('==== حساب الأونر تصنع ====');
  console.log('الهاتف:', phone);
  if (generated) console.log('كلمة السر (احفظها، ما تظهرش مرة أخرى):', pw);
})();

/* ---- helpers ---- */
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '20kb' }));
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; frame-ancestors 'none'",
  });
  next();
});

function cookies(req) {
  const o = {};
  (req.headers.cookie || '').split(';').forEach(c => {
    const i = c.indexOf('=');
    if (i > 0) o[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim());
  });
  return o;
}
function setSession(res, userId) {
  const token = rand(32);
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(sha(token), userId, now() + 14 * DAY);
  res.cookie('vx', token, { httpOnly: true, sameSite: 'lax', secure: SECURE_COOKIE, maxAge: 14 * DAY, path: '/' });
}
function auth(req, _res, next) {
  const t = cookies(req).vx;
  req.user = null;
  if (t) {
    const row = db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').get(sha(t), now());
    if (row) req.user = row;
  }
  next();
}
app.use(auth);
const need = role => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'لازم تسجل الدخول' });
  if (req.user.role !== role) return res.status(403).json({ error: 'ما عندكش صلاحية' });
  next();
};
// same-origin guard for state-changing requests
app.use((req, res, next) => {
  if (['POST', 'PATCH', 'DELETE', 'PUT'].includes(req.method)) {
    const o = req.headers.origin;
    if (o && new URL(o).host !== req.headers.host) return res.status(403).json({ error: 'طلب مرفوض' });
  }
  next();
});

/* tiny in-memory rate limiter */
const hits = new Map();
function limit(key, max, windowMs) {
  const t = now();
  const arr = (hits.get(key) || []).filter(x => t - x < windowMs);
  arr.push(t); hits.set(key, arr);
  return arr.length > max;
}
setInterval(() => { const t = now(); for (const [k, v] of hits) if (!v.some(x => t - x < 3600000)) hits.delete(k); }, 600000).unref();
const rl = (name, max, ms) => (req, res, next) =>
  limit(name + ':' + req.ip, max, ms) ? res.status(429).json({ error: 'محاولات كثيرة، استنى شوية' }) : next();

const bizActive = b => b.status !== 'suspended' && b.plan_ends_at > now();
const bizState = b => b.status === 'suspended' ? 'suspended' : (b.plan_ends_at <= now() ? 'expired' : b.status);
function slugify(name) {
  let base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
  if (!base) base = 'shop';
  let slug;
  do { slug = base + '-' + rand(2); } while (db.prepare('SELECT 1 FROM businesses WHERE slug=?').get(slug));
  return slug;
}
const baseUrl = req => PUBLIC_URL || (req.protocol + '://' + req.get('host'));

/* ================= AUTH ================= */
app.post('/api/signup', rl('signup', 8, 3600000), (req, res) => {
  const b = req.body || {};
  const name = clean(b.name, 60), shop = clean(b.shop, 60), city = clean(b.city, 40);
  const phone = normPhone(b.phone), password = String(b.password || '');
  if (!name || !shop) return res.status(400).json({ error: 'عمّر الاسم واسم المحل' });
  if (!validPhone(phone)) return res.status(400).json({ error: 'رقم الهاتف ماشي صحيح (مثال 0555123456)' });
  if (password.length < 6) return res.status(400).json({ error: 'كلمة السر لازم 6 أحرف على الأقل' });
  if (db.prepare('SELECT 1 FROM users WHERE phone=?').get(phone)) return res.status(409).json({ error: 'هذا الرقم عندو حساب، دخل بيه' });
  db.exec('BEGIN');
  try {
    const u = db.prepare('INSERT INTO users(role,phone,name,pass_hash,created_at) VALUES(?,?,?,?,?)').run('admin', phone, name, hashPass(password), now());
    db.prepare('INSERT INTO businesses(user_id,name,slug,city,status,plan_ends_at,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(u.lastInsertRowid, shop, slugify(shop), city, 'trial', now() + TRIAL_DAYS * DAY, now());
    db.exec('COMMIT');
    setSession(res, Number(u.lastInsertRowid));
    res.json({ ok: true });
  } catch (e) { db.exec('ROLLBACK'); console.error(e); res.status(500).json({ error: 'صرات مشكلة' }); }
});

app.post('/api/login', rl('login', 10, 600000), (req, res) => {
  const phone = normPhone(req.body && req.body.phone), pw = String((req.body && req.body.password) || '');
  const u = db.prepare('SELECT * FROM users WHERE phone=?').get(phone);
  if (!u || !checkPass(pw, u.pass_hash)) return res.status(401).json({ error: 'الرقم ولا كلمة السر غالطين' });
  setSession(res, u.id);
  res.json({ ok: true, role: u.role });
});
app.post('/api/logout', (req, res) => {
  const t = cookies(req).vx;
  if (t) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha(t));
  res.clearCookie('vx', { path: '/' });
  res.json({ ok: true });
});
app.get('/api/me', (req, res) => {
  if (!req.user) return res.json({ user: null, salesPhone: SALES_PHONE });
  res.json({ user: { role: req.user.role, name: req.user.name, phone: req.user.phone }, salesPhone: SALES_PHONE });
});
app.post('/api/password', need('admin'), (req, res) => {
  const { current, next: nw } = req.body || {};
  if (!checkPass(String(current || ''), req.user.pass_hash)) return res.status(400).json({ error: 'كلمة السر الحالية غالطة' });
  if (String(nw || '').length < 6) return res.status(400).json({ error: 'كلمة السر الجديدة قصيرة' });
  db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(hashPass(String(nw)), req.user.id);
  res.json({ ok: true });
});
app.post('/api/owner/password', need('owner'), (req, res) => {
  const { current, next: nw } = req.body || {};
  if (!checkPass(String(current || ''), req.user.pass_hash)) return res.status(400).json({ error: 'كلمة السر الحالية غالطة' });
  if (String(nw || '').length < 8) return res.status(400).json({ error: 'كلمة السر الجديدة لازم 8 أحرف' });
  db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(hashPass(String(nw)), req.user.id);
  res.json({ ok: true });
});

/* ================= ADMIN (محل) ================= */
const myBiz = req => db.prepare('SELECT * FROM businesses WHERE user_id=?').get(req.user.id);
const bizOut = (b, req) => ({
  id: b.id, name: b.name, slug: b.slug, city: b.city, stamps_required: b.stamps_required, reward: b.reward,
  state: bizState(b), plan_ends_at: b.plan_ends_at, link: baseUrl(req) + '/b/' + b.slug,
});

app.get('/api/admin/business', need('admin'), (req, res) => {
  const b = myBiz(req);
  const c = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(total_visits),0) v, COALESCE(SUM(rewards_ready),0) r FROM customers WHERE business_id=?').get(b.id);
  const pending = db.prepare("SELECT COUNT(*) n FROM stamp_requests WHERE business_id=? AND status='pending'").get(b.id).n;
  res.json({ business: bizOut(b, req), stats: { customers: c.n, visits: c.v, rewards_ready: c.r, pending } });
});
app.patch('/api/admin/business', need('admin'), (req, res) => {
  const b = myBiz(req), x = req.body || {};
  const name = clean(x.name, 60) || b.name, city = clean(x.city, 40), reward = clean(x.reward, 60) || b.reward;
  let sr = Math.round(Number(x.stamps_required));
  if (!(sr >= 3 && sr <= 20)) sr = b.stamps_required;
  db.prepare('UPDATE businesses SET name=?, city=?, reward=?, stamps_required=? WHERE id=?').run(name, city, reward, sr, b.id);
  res.json({ ok: true });
});
app.get('/api/admin/customers', need('admin'), (req, res) => {
  const b = myBiz(req);
  const rows = db.prepare('SELECT id,name,phone,stamps,rewards_ready,total_visits,last_stamp_at,created_at FROM customers WHERE business_id=? ORDER BY COALESCE(last_stamp_at,created_at) DESC LIMIT 1000').all(b.id);
  res.json({ customers: rows, stamps_required: b.stamps_required });
});
app.get('/api/admin/requests', need('admin'), (req, res) => {
  const b = myBiz(req);
  const rows = db.prepare(`SELECT r.id, r.created_at, c.name, c.phone, c.stamps FROM stamp_requests r JOIN customers c ON c.id=r.customer_id
    WHERE r.business_id=? AND r.status='pending' ORDER BY r.id`).all(b.id);
  res.json({ requests: rows });
});

function addStamp(b, customerId) {
  const c = db.prepare('SELECT * FROM customers WHERE id=? AND business_id=?').get(customerId, b.id);
  if (!c) return null;
  let stamps = c.stamps + 1, rewards = c.rewards_ready, earned = false;
  if (stamps >= b.stamps_required) { stamps -= b.stamps_required; rewards += 1; earned = true; }
  db.prepare('UPDATE customers SET stamps=?, rewards_ready=?, total_visits=total_visits+1, last_stamp_at=? WHERE id=?').run(stamps, rewards, now(), c.id);
  db.prepare('INSERT INTO stamp_log(business_id,customer_id,created_at) VALUES(?,?,?)').run(b.id, c.id, now());
  return { stamps, rewards_ready: rewards, earned };
}
app.post('/api/admin/requests/:id/:action', need('admin'), (req, res) => {
  const b = myBiz(req);
  if (!bizActive(b)) return res.status(402).json({ error: 'اشتراكك سالا. تواصل معانا باش تجدد.' });
  const r = db.prepare("SELECT * FROM stamp_requests WHERE id=? AND business_id=? AND status='pending'").get(Number(req.params.id), b.id);
  if (!r) return res.status(404).json({ error: 'الطلب ما بقاش' });
  if (req.params.action === 'approve') {
    db.exec('BEGIN');
    try {
      const out = addStamp(b, r.customer_id);
      db.prepare("UPDATE stamp_requests SET status='approved' WHERE id=?").run(r.id);
      db.exec('COMMIT'); return res.json({ ok: true, ...out });
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  if (req.params.action === 'reject') {
    db.prepare("UPDATE stamp_requests SET status='rejected' WHERE id=?").run(r.id);
    return res.json({ ok: true });
  }
  res.status(400).json({ error: 'عملية غير معروفة' });
});
app.post('/api/admin/customers/:id/stamp', need('admin'), (req, res) => {
  const b = myBiz(req);
  if (!bizActive(b)) return res.status(402).json({ error: 'اشتراكك سالا. تواصل معانا باش تجدد.' });
  const out = addStamp(b, Number(req.params.id));
  if (!out) return res.status(404).json({ error: 'الزبون ما لقيناهش' });
  res.json({ ok: true, ...out });
});
app.post('/api/admin/customers/:id/redeem', need('admin'), (req, res) => {
  const b = myBiz(req);
  const c = db.prepare('SELECT * FROM customers WHERE id=? AND business_id=?').get(Number(req.params.id), b.id);
  if (!c) return res.status(404).json({ error: 'الزبون ما لقيناهش' });
  if (c.rewards_ready < 1) return res.status(400).json({ error: 'ما عندوش مكافأة جاهزة' });
  db.prepare('UPDATE customers SET rewards_ready=rewards_ready-1 WHERE id=?').run(c.id);
  res.json({ ok: true });
});
app.get('/api/admin/qr.svg', need('admin'), async (req, res) => {
  const b = myBiz(req);
  const svg = await QRCode.toString(baseUrl(req) + '/b/' + b.slug, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  res.type('image/svg+xml').send(svg);
});

app.get('/api/admin/stats', need('admin'), (req, res) => {
  const b = myBiz(req), d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const start = d0.getTime() - 6 * DAY, days = [];
  for (let i = 0; i < 7; i++) days.push({ day: start + i * DAY, stamps: 0, customers: 0 });
  const put = (rows, k) => rows.forEach(r => { const i = Math.floor((r.t - start) / DAY); if (days[i]) days[i][k]++; });
  put(db.prepare('SELECT created_at t FROM stamp_log WHERE business_id=? AND created_at>=?').all(b.id, start), 'stamps');
  put(db.prepare('SELECT created_at t FROM customers WHERE business_id=? AND created_at>=?').all(b.id, start), 'customers');
  const v = db.prepare('SELECT SUM(total_visits>=1) a, SUM(total_visits>=2) r FROM customers WHERE business_id=?').get(b.id);
  const top = db.prepare('SELECT name,total_visits FROM customers WHERE business_id=? AND total_visits>0 ORDER BY total_visits DESC LIMIT 5').all(b.id);
  res.json({ days, week_stamps: days.reduce((a, x) => a + x.stamps, 0), week_customers: days.reduce((a, x) => a + x.customers, 0),
    return_rate: v.a ? Math.round(100 * (v.r || 0) / v.a) : 0, top });
});
app.get('/api/admin/bookings', need('admin'), (req, res) => {
  const b = myBiz(req);
  res.json({ bookings: db.prepare(`SELECT k.id,k.slot_at,k.status,c.name,c.phone FROM bookings k JOIN customers c ON c.id=k.customer_id
    WHERE k.business_id=? AND k.status!='cancelled' AND k.slot_at>? ORDER BY k.slot_at LIMIT 100`).all(b.id, now() - 2 * 3600000) });
});
app.post('/api/admin/bookings/:id/:action', need('admin'), (req, res) => {
  const b = myBiz(req), st = { confirm: 'confirmed', cancel: 'cancelled' }[req.params.action];
  if (!st) return res.status(400).json({ error: 'عملية غير معروفة' });
  const r = db.prepare('UPDATE bookings SET status=? WHERE id=? AND business_id=?').run(st, Number(req.params.id), b.id);
  if (!r.changes) return res.status(404).json({ error: 'الموعد ما لقيناهش' });
  res.json({ ok: true });
});

/* ================= OWNER ================= */
app.get('/api/owner/overview', need('owner'), (req, res) => {
  const rows = db.prepare(`SELECT b.*, u.name admin_name, u.phone admin_phone,
      (SELECT COUNT(*) FROM customers c WHERE c.business_id=b.id) customers,
      (SELECT COALESCE(SUM(total_visits),0) FROM customers c WHERE c.business_id=b.id) visits
    FROM businesses b JOIN users u ON u.id=b.user_id ORDER BY b.id DESC`).all();
  const list = rows.map(b => ({
    id: b.id, name: b.name, city: b.city, slug: b.slug, state: bizState(b), plan_ends_at: b.plan_ends_at,
    admin_name: b.admin_name, admin_phone: b.admin_phone, customers: b.customers, visits: b.visits, created_at: b.created_at,
  }));
  const tot = { businesses: list.length, active: list.filter(x => x.state === 'active').length,
    trial: list.filter(x => x.state === 'trial').length, expired: list.filter(x => x.state === 'expired' || x.state === 'suspended').length,
    customers: list.reduce((a, x) => a + x.customers, 0) };
  res.json({ totals: tot, businesses: list });
});
app.post('/api/owner/businesses/:id/activate', need('owner'), (req, res) => {
  const months = Math.round(Number((req.body || {}).months));
  if (![1, 3, 6, 12].includes(months)) return res.status(400).json({ error: 'مدة غير صحيحة' });
  const b = db.prepare('SELECT * FROM businesses WHERE id=?').get(Number(req.params.id));
  if (!b) return res.status(404).json({ error: 'المحل ما لقيناهش' });
  const from = Math.max(now(), b.plan_ends_at);
  db.prepare("UPDATE businesses SET status='active', plan_ends_at=? WHERE id=?").run(from + months * 30 * DAY, b.id);
  res.json({ ok: true });
});
app.post('/api/owner/businesses/:id/deactivate', need('owner'), (req, res) => {
  const b = db.prepare('SELECT * FROM businesses WHERE id=?').get(Number(req.params.id));
  if (!b) return res.status(404).json({ error: 'المحل ما لقيناهش' });
  // نحّي الاشتراك: يرجع غير مشترك (سالا) فوراً. الحساب الموقوف يبقى موقوف.
  db.prepare("UPDATE businesses SET status=CASE WHEN status='active' THEN 'trial' ELSE status END, plan_ends_at=? WHERE id=?").run(now(), b.id);
  res.json({ ok: true });
});
app.delete('/api/owner/businesses/:id', need('owner'), (req, res) => {
  const b = db.prepare('SELECT * FROM businesses WHERE id=?').get(Number(req.params.id));
  if (!b) return res.status(404).json({ error: 'المحل ما لقيناهش' });
  db.exec('BEGIN');
  try {
    for (const t of ['bookings', 'stamp_requests', 'stamp_log', 'customers'])
      db.prepare('DELETE FROM ' + t + ' WHERE business_id=?').run(b.id);
    db.prepare('DELETE FROM businesses WHERE id=?').run(b.id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(b.user_id);
    db.prepare("DELETE FROM users WHERE id=? AND role='admin'").run(b.user_id);
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (e) { db.exec('ROLLBACK'); throw e; }
});
app.post('/api/owner/businesses/:id/suspend', need('owner'), (req, res) => {
  db.prepare("UPDATE businesses SET status='suspended' WHERE id=?").run(Number(req.params.id));
  res.json({ ok: true });
});
app.post('/api/owner/businesses/:id/unsuspend', need('owner'), (req, res) => {
  const b = db.prepare('SELECT * FROM businesses WHERE id=?').get(Number(req.params.id));
  if (!b) return res.status(404).json({ error: 'المحل ما لقيناهش' });
  db.prepare("UPDATE businesses SET status=? WHERE id=?").run(b.plan_ends_at > now() + 30 * DAY ? 'active' : 'trial', b.id);
  res.json({ ok: true });
});
app.post('/api/owner/businesses/:id/reset-password', need('owner'), (req, res) => {
  const b = db.prepare('SELECT * FROM businesses WHERE id=?').get(Number(req.params.id));
  if (!b) return res.status(404).json({ error: 'المحل ما لقيناهش' });
  const pw = rand(4);
  db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(hashPass(pw), b.user_id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(b.user_id);
  res.json({ ok: true, password: pw });
});

/* ================= CUSTOMER (بدون حساب، من QR) ================= */
const bizBySlug = slug => db.prepare('SELECT * FROM businesses WHERE slug=?').get(String(slug));
app.get('/api/b/:slug', (req, res) => {
  const b = bizBySlug(req.params.slug);
  if (!b) return res.status(404).json({ error: 'المحل ما لقيناهش' });
  res.json({ name: b.name, stamps_required: b.stamps_required, reward: b.reward, active: bizActive(b) });
});
app.post('/api/b/:slug/join', rl('join', 20, 3600000), (req, res) => {
  const b = bizBySlug(req.params.slug);
  if (!b) return res.status(404).json({ error: 'المحل ما لقيناهش' });
  if (!bizActive(b)) return res.status(403).json({ error: 'هذا المحل موقّف البطاقة مؤقتاً' });
  const name = clean(req.body && req.body.name, 40), phone = normPhone(req.body && req.body.phone);
  if (!name) return res.status(400).json({ error: 'كتب سميتك' });
  if (!validPhone(phone)) return res.status(400).json({ error: 'رقم الهاتف ماشي صحيح (مثال 0555123456)' });
  let c = db.prepare('SELECT * FROM customers WHERE business_id=? AND phone=?').get(b.id, phone);
  if (!c) {
    const token = rand(24);
    db.prepare('INSERT INTO customers(business_id,name,phone,token,created_at) VALUES(?,?,?,?,?)').run(b.id, name, phone, token, now());
    c = { token };
  }
  res.json({ ok: true, token: c.token });
});
function cust(req, res) {
  const b = bizBySlug(req.params.slug);
  if (!b) { res.status(404).json({ error: 'المحل ما لقيناهش' }); return null; }
  const c = db.prepare('SELECT * FROM customers WHERE token=? AND business_id=?').get(String(req.headers['x-token'] || ''), b.id);
  if (!c) { res.status(401).json({ error: 'سجل من جديد' }); return null; }
  return { b, c };
}
app.get('/api/b/:slug/card', (req, res) => {
  const x = cust(req, res); if (!x) return;
  const { b, c } = x;
  const pending = db.prepare("SELECT 1 FROM stamp_requests WHERE customer_id=? AND status='pending'").get(c.id);
  const wait = c.last_stamp_at ? Math.max(0, Math.ceil((c.last_stamp_at + STAMP_COOLDOWN_MIN * 60000 - now()) / 60000)) : 0;
  res.json({ name: c.name, shop: b.name, reward: b.reward, stamps: c.stamps, stamps_required: b.stamps_required,
    rewards_ready: c.rewards_ready, total_visits: c.total_visits, pending: !!pending, wait_minutes: wait, active: bizActive(b) });
});
app.post('/api/b/:slug/request-stamp', rl('rs', 60, 3600000), (req, res) => {
  const x = cust(req, res); if (!x) return;
  const { b, c } = x;
  if (!bizActive(b)) return res.status(403).json({ error: 'هذا المحل موقّف البطاقة مؤقتاً' });
  if (db.prepare("SELECT 1 FROM stamp_requests WHERE customer_id=? AND status='pending'").get(c.id))
    return res.status(409).json({ error: 'طلبك راهو ينتظر، اعطي الحلاق يوافق' });
  if (c.last_stamp_at && now() - c.last_stamp_at < STAMP_COOLDOWN_MIN * 60000)
    return res.status(429).json({ error: 'خذيت ختم قريب، جرب من بعد' });
  db.prepare('INSERT INTO stamp_requests(business_id,customer_id,created_at) VALUES(?,?,?)').run(b.id, c.id, now());
  res.json({ ok: true });
});

app.get('/api/b/:slug/bookings', (req, res) => {
  const x = cust(req, res); if (!x) return;
  res.json({ bookings: db.prepare("SELECT id,slot_at,status FROM bookings WHERE customer_id=? AND status!='cancelled' AND slot_at>? ORDER BY slot_at").all(x.c.id, now() - 3600000) });
});
app.post('/api/b/:slug/book', rl('book', 20, 3600000), (req, res) => {
  const x = cust(req, res); if (!x) return;
  const { b, c } = x, at = Math.round(Number(req.body && req.body.at));
  if (!bizActive(b)) return res.status(403).json({ error: 'هذا المحل موقّف الحجز مؤقتاً' });
  if (!(at > now() + 600000 && at < now() + 30 * DAY)) return res.status(400).json({ error: 'اختار وقت صحيح في الأيام الجاية (خلال 30 يوم)' });
  if (db.prepare("SELECT COUNT(*) n FROM bookings WHERE customer_id=? AND status!='cancelled' AND slot_at>?").get(c.id, now()).n >= 2)
    return res.status(409).json({ error: 'عندك موعدين، لغي واحد باش تحجز جديد' });
  if (db.prepare("SELECT 1 FROM bookings WHERE business_id=? AND status!='cancelled' AND ABS(slot_at-?)<1800000").get(b.id, at))
    return res.status(409).json({ error: 'هذا الوقت محجوز، اختار وقت آخر' });
  db.prepare('INSERT INTO bookings(business_id,customer_id,slot_at,created_at) VALUES(?,?,?,?)').run(b.id, c.id, at, now());
  res.json({ ok: true });
});
app.post('/api/b/:slug/bookings/:id/cancel', (req, res) => {
  const x = cust(req, res); if (!x) return;
  db.prepare("UPDATE bookings SET status='cancelled' WHERE id=? AND customer_id=?").run(Number(req.params.id), x.c.id);
  res.json({ ok: true });
});

/* ================= pages ================= */
const pub = path.join(__dirname, 'public');
app.get('/b/:slug', (_req, res) => res.sendFile(path.join(pub, 'b.html')));
app.get('/app', (_req, res) => res.sendFile(path.join(pub, 'app.html')));
app.get('/admin', (_req, res) => res.set('Cache-Control', 'no-store').sendFile(path.join(pub, 'admin.html')));
app.get('/qr/:slug.svg', async (req, res) => {
  if (!bizBySlug(req.params.slug)) return res.status(404).end();
  res.type('image/svg+xml').send(await QRCode.toString(baseUrl(req) + '/b/' + req.params.slug, { type: 'svg', margin: 1 }));
});
app.use(express.static(pub, { extensions: ['html'], maxAge: '5m' }));
app.use((req, res) => res.status(404).json({ error: 'ما لقيناهاش' }));
app.use((err, _req, res, _next) => { console.error(err); res.status(500).json({ error: 'صرات مشكلة في السيرفر' }); });

if (require.main === module) app.listen(PORT, () => console.log('VEXORA يخدم على المنفذ ' + PORT));
module.exports = app;
