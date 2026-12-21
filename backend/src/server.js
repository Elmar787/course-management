'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const cors = require('cors');
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL
    ? { rejectUnauthorized: false }
    : false,
  max: 10,
});
const q = (text, params) => pool.query(text, params);

async function tx(fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

// ---------- köməkçilər ----------
class HttpError extends Error {
  constructor(status, code) { super(code); this.status = status; }
}
const need = (cond, code) => { if (!cond) throw new HttpError(400, code); };
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const num = (v) => Number(String(v ?? '').replace(',', '.'));
const pid = (req) => {
  const n = parseInt(req.params.id, 10);
  need(Number.isInteger(n), 'INVALID');
  return n;
};
const wrap = (fn) => (req, res, next) => fn(req).then((r) => res.json(r), next);

const FIN_RE = /^[A-Z0-9]{7}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE_RE = /^\+?[0-9\s\-()]{7,20}$/;
const STATUSES = ['Aktiv', 'Tamamlandı', 'Ləğv edildi'];
const METHODS = ['Kart', 'Nağd', 'Bank Transfer'];

// ---------- müəllim şifrəsi ilə icazə ----------
// Başlıqlar: X-Teacher-Id və X-Teacher-Password (encodeURIComponent ilə, çünki ə, ı kimi hərflər ola bilər)
async function requireTeacher(req, res, next) {
  try {
    const id = parseInt(req.get('X-Teacher-Id'), 10);
    let pw = '';
    try { pw = decodeURIComponent(req.get('X-Teacher-Password') || ''); } catch { /* boş qalır */ }
    if (!Number.isInteger(id) || !pw) throw new HttpError(401, 'AUTH_REQUIRED');
    const { rows } = await q('SELECT sifre_hash FROM muellimler WHERE muellim_id=$1', [id]);
    const ok = rows.length > 0 && (await bcrypt.compare(pw, rows[0].sifre_hash));
    if (!ok) throw new HttpError(403, 'AUTH_FAILED');
    req.teacherId = id;
    next();
  } catch (e) { next(e); }
}

// Heç bir müəllim yoxdursa, ilk müəllimi şifrəsiz əlavə etməyə icazə verilir (bootstrap)
async function teacherOrFirst(req, res, next) {
  try {
    const { rows } = await q('SELECT count(*)::int AS c FROM muellimler');
    if (rows[0].c === 0) return next();
    return requireTeacher(req, res, next);
  } catch (e) { next(e); }
}

// ---------- tətbiq ----------
const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(cors({
  origin: [
    'https://course-management-frontend-xzz8.onrender.com'
  ],
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'X-Teacher-Id',
    'X-Teacher-Password'
  ]
}));

app.use(express.json({ limit: '100kb' }));

// Şifrə sınaqlarını məhdudlaşdır (yalnız yazma əməliyyatları, yalnız uğursuz cavablar sayılır)
app.use('/api', rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 60,
  skip: (req) => req.method === 'GET',
  skipSuccessfulRequests: true,
  keyGenerator: (req) => req.get('X-Real-IP') || req.ip,
  validate: false,
  handler: (req, res) => res.status(429).json({ error: 'TOO_MANY' }),
}));

app.get('/api/health', wrap(async () => { await q('SELECT 1'); return { ok: true }; }));

// ---------- fənnlər ----------
app.get('/api/fennler', wrap(async () =>
  (await q('SELECT fenn_id, ad, ad_en FROM fennler ORDER BY ad')).rows));

// ---------- müəllimlər ----------
function teacherBody(b, isNew) {
  const o = {
    tam_ad: text(b.tam_ad, 100),
    telefon: text(b.telefon, 20),
    email: text(b.email, 100) || null,
    sifre: String(b.sifre ?? ''),
    fenn_idler: [...new Set((Array.isArray(b.fenn_idler) ? b.fenn_idler : []).map(Number))],
  };
  need(o.tam_ad && o.telefon, 'REQUIRED');
  need(PHONE_RE.test(o.telefon), 'PHONE_INVALID');
  need(!o.email || EMAIL_RE.test(o.email), 'EMAIL_INVALID');
  need(o.fenn_idler.length > 0 && o.fenn_idler.every(Number.isInteger), 'SUBJECT_REQUIRED');
  if (isNew || o.sifre) need(o.sifre.length >= 6 && o.sifre.length <= 72, 'PASSWORD_SHORT');
  return o;
}
async function setSubjects(c, id, ids) {
  await c.query('DELETE FROM muellim_fennleri WHERE muellim_id=$1', [id]);
  for (const f of ids) await c.query('INSERT INTO muellim_fennleri VALUES ($1,$2)', [id, f]);
}

app.get('/api/muellimler', wrap(async () => (await q(`
  SELECT m.muellim_id, m.tam_ad, m.telefon, m.email,
         COALESCE(array_agg(mf.fenn_id ORDER BY mf.fenn_id) FILTER (WHERE mf.fenn_id IS NOT NULL), '{}') AS fenn_idler
  FROM muellimler m
  LEFT JOIN muellim_fennleri mf ON mf.muellim_id = m.muellim_id
  GROUP BY m.muellim_id
  ORDER BY m.muellim_id DESC`)).rows));

app.post('/api/muellimler', teacherOrFirst, wrap(async (req) => {
  const o = teacherBody(req.body, true);
  const hash = await bcrypt.hash(o.sifre, 10);
  const id = await tx(async (c) => {
    const r = await c.query(
      'INSERT INTO muellimler (tam_ad, telefon, email, sifre_hash) VALUES ($1,$2,$3,$4) RETURNING muellim_id',
      [o.tam_ad, o.telefon, o.email, hash]);
    await setSubjects(c, r.rows[0].muellim_id, o.fenn_idler);
    return r.rows[0].muellim_id;
  });
  return { ok: true, id };
}));

// Müəllimin öz məlumatını yalnız özü (öz şifrəsi ilə) dəyişə bilər
app.put('/api/muellimler/:id', requireTeacher, wrap(async (req) => {
  const id = pid(req);
  if (id !== req.teacherId) throw new HttpError(403, 'NOT_OWNER');
  const o = teacherBody(req.body, false);
  await tx(async (c) => {
    await c.query('UPDATE muellimler SET tam_ad=$2, telefon=$3, email=$4 WHERE muellim_id=$1',
      [id, o.tam_ad, o.telefon, o.email]);
    if (o.sifre) {
      await c.query('UPDATE muellimler SET sifre_hash=$2 WHERE muellim_id=$1', [id, await bcrypt.hash(o.sifre, 10)]);
    }
    await setSubjects(c, id, o.fenn_idler);
  });
  return { ok: true };
}));

app.delete('/api/muellimler/:id', requireTeacher, wrap(async (req) => {
  const id = pid(req);
  const { rows } = await q('SELECT count(*)::int AS c FROM muellimler');
  need(rows[0].c > 1, 'LAST_TEACHER'); // sonuncu müəllim silinsə, bootstrap yenidən açılar
  const r = await q('DELETE FROM muellimler WHERE muellim_id=$1', [id]);
  if (!r.rowCount) throw new HttpError(404, 'NOT_FOUND');
  return { ok: true };
}));

// ---------- tələbələr ----------
function studentBody(b) {
  const o = {
    ad: text(b.ad, 50), soyad: text(b.soyad, 50),
    fin: text(b.fin, 7).toUpperCase(),
    telefon: text(b.telefon, 20), email: text(b.email, 100) || null,
  };
  need(o.ad && o.soyad && o.telefon, 'REQUIRED');
  need(FIN_RE.test(o.fin), 'FIN_INVALID');
  need(PHONE_RE.test(o.telefon), 'PHONE_INVALID');
  need(!o.email || EMAIL_RE.test(o.email), 'EMAIL_INVALID');
  return o;
}

app.get('/api/telebeler', wrap(async (req) => {
  const fin = req.query.fin ? text(req.query.fin, 7).toUpperCase() : null;
  const s = text(req.query.q, 100);
  const like = s ? `%${s.replace(/[\\%_]/g, '\\$&')}%` : null;
  return (await q(`
    SELECT telebe_id, ad, soyad, fin, telefon, email, qeydiyyat_tarixi
    FROM telebeler
    WHERE ($1::text IS NULL OR fin = $1)
      AND ($2::text IS NULL OR ad ILIKE $2 OR soyad ILIKE $2 OR fin ILIKE $2 OR telefon ILIKE $2 OR email ILIKE $2)
    ORDER BY telebe_id DESC`, [fin, like])).rows;
}));
app.post('/api/telebeler', requireTeacher, wrap(async (req) => {
  const o = studentBody(req.body);
  const r = await q('INSERT INTO telebeler (ad, soyad, fin, telefon, email) VALUES ($1,$2,$3,$4,$5) RETURNING telebe_id',
    [o.ad, o.soyad, o.fin, o.telefon, o.email]);
  return { ok: true, id: r.rows[0].telebe_id };
}));
app.put('/api/telebeler/:id', wrap(async (req) => {
  const o = studentBody(req.body);
  const r = await q('UPDATE telebeler SET ad=$2, soyad=$3, fin=$4, telefon=$5, email=$6 WHERE telebe_id=$1',
    [pid(req), o.ad, o.soyad, o.fin, o.telefon, o.email]);
  if (!r.rowCount) throw new HttpError(404, 'NOT_FOUND');
  return { ok: true };
}));

// ---------- kurslar ----------
function courseBody(b) {
  const o = {
    kurs_adi: text(b.kurs_adi, 100), tesvir: text(b.tesvir, 500) || null,
    qiymet: num(b.qiymet), muddet_ay: num(b.muddet_ay), muellim_id: num(b.muellim_id),
  };
  need(o.kurs_adi, 'REQUIRED');
  need(Number.isFinite(o.qiymet) && o.qiymet >= 0 && o.qiymet < 1e8, 'NUMBER_INVALID');
  need(Number.isInteger(o.muddet_ay) && o.muddet_ay > 0 && o.muddet_ay < 120, 'NUMBER_INVALID');
  need(Number.isInteger(o.muellim_id), 'REQUIRED');
  return o;
}
app.get('/api/kurslar', wrap(async () => (await q(`
  SELECT k.kurs_id, k.kurs_adi, k.tesvir, k.qiymet::float8 AS qiymet, k.muddet_ay, k.muellim_id, m.tam_ad AS muellim
  FROM kurslar k JOIN muellimler m ON m.muellim_id = k.muellim_id
  ORDER BY k.kurs_id DESC`)).rows));
app.post('/api/kurslar', requireTeacher, wrap(async (req) => {
  const o = courseBody(req.body);
  const r = await q('INSERT INTO kurslar (kurs_adi, tesvir, qiymet, muddet_ay, muellim_id) VALUES ($1,$2,$3,$4,$5) RETURNING kurs_id',
    [o.kurs_adi, o.tesvir, o.qiymet, o.muddet_ay, o.muellim_id]);
  return { ok: true, id: r.rows[0].kurs_id };
}));
app.put('/api/kurslar/:id', wrap(async (req) => {
  const o = courseBody(req.body);
  const r = await q('UPDATE kurslar SET kurs_adi=$2, tesvir=$3, qiymet=$4, muddet_ay=$5, muellim_id=$6 WHERE kurs_id=$1',
    [pid(req), o.kurs_adi, o.tesvir, o.qiymet, o.muddet_ay, o.muellim_id]);
  if (!r.rowCount) throw new HttpError(404, 'NOT_FOUND');
  return { ok: true };
}));

// ---------- qeydiyyatlar (tələbə FİN ilə seçilir) ----------
async function enrollmentBody(b) {
  const fin = text(b.fin, 7).toUpperCase();
  need(FIN_RE.test(fin), 'FIN_INVALID');
  const s = await q('SELECT telebe_id FROM telebeler WHERE fin=$1', [fin]);
  if (!s.rowCount) throw new HttpError(404, 'STUDENT_NOT_FOUND');
  const kurs_id = num(b.kurs_id);
  need(Number.isInteger(kurs_id), 'REQUIRED');
  const status = text(b.status, 30) || 'Aktiv';
  need(STATUSES.includes(status), 'INVALID');
  return { telebe_id: s.rows[0].telebe_id, kurs_id, status };
}
app.get('/api/qeydiyyatlar', wrap(async (req) => {
  const fin = req.query.fin ? text(req.query.fin, 7).toUpperCase() : null;
  return (await q(`
    SELECT e.qeydiyyat_id, t.fin, t.ad || ' ' || t.soyad AS telebe, e.kurs_id, k.kurs_adi, e.status, e.qeydiyyat_tarixi
    FROM qeydiyyatlar e
    JOIN telebeler t ON t.telebe_id = e.telebe_id
    JOIN kurslar k ON k.kurs_id = e.kurs_id
    WHERE ($1::text IS NULL OR t.fin = $1)
    ORDER BY e.qeydiyyat_id DESC`, [fin])).rows;
}));
app.post('/api/qeydiyyatlar', requireTeacher, wrap(async (req) => {
  const o = await enrollmentBody(req.body);
  const r = await q('INSERT INTO qeydiyyatlar (telebe_id, kurs_id, status) VALUES ($1,$2,$3) RETURNING qeydiyyat_id',
    [o.telebe_id, o.kurs_id, o.status]);
  return { ok: true, id: r.rows[0].qeydiyyat_id };
}));
app.put('/api/qeydiyyatlar/:id', wrap(async (req) => {
  const o = await enrollmentBody(req.body);
  const r = await q('UPDATE qeydiyyatlar SET telebe_id=$2, kurs_id=$3, status=$4 WHERE qeydiyyat_id=$1',
    [pid(req), o.telebe_id, o.kurs_id, o.status]);
  if (!r.rowCount) throw new HttpError(404, 'NOT_FOUND');
  return { ok: true };
}));

// ---------- ödənişlər (qeydiyyat FİN vasitəsilə seçilir, kartın yalnız son 4 rəqəmi) ----------
function paymentBody(b) {
  const o = {
    qeydiyyat_id: num(b.qeydiyyat_id), mebleg: num(b.mebleg),
    odenis_usulu: text(b.odenis_usulu, 50), kart_son4: text(b.kart_son4, 4) || null,
  };
  need(Number.isInteger(o.qeydiyyat_id), 'REQUIRED');
  need(Number.isFinite(o.mebleg) && o.mebleg > 0 && o.mebleg < 1e8, 'NUMBER_INVALID');
  need(METHODS.includes(o.odenis_usulu), 'INVALID');
  if (o.odenis_usulu !== 'Kart') o.kart_son4 = null;
  need(!o.kart_son4 || /^[0-9]{4}$/.test(o.kart_son4), 'INVALID');
  return o;
}
app.get('/api/odenisler', wrap(async () => (await q(`
  SELECT o.odenis_id, o.qeydiyyat_id, t.fin, t.ad || ' ' || t.soyad AS telebe, k.kurs_adi,
         o.mebleg::float8 AS mebleg, o.odenis_usulu, o.kart_son4, o.odenis_tarixi
  FROM odenisler o
  JOIN qeydiyyatlar e ON e.qeydiyyat_id = o.qeydiyyat_id
  JOIN telebeler t ON t.telebe_id = e.telebe_id
  JOIN kurslar k ON k.kurs_id = e.kurs_id
  ORDER BY o.odenis_id DESC`)).rows));
app.post('/api/odenisler', requireTeacher, wrap(async (req) => {
  const o = paymentBody(req.body);
  const r = await q('INSERT INTO odenisler (qeydiyyat_id, mebleg, odenis_usulu, kart_son4) VALUES ($1,$2,$3,$4) RETURNING odenis_id',
    [o.qeydiyyat_id, o.mebleg, o.odenis_usulu, o.kart_son4]);
  return { ok: true, id: r.rows[0].odenis_id };
}));
app.put('/api/odenisler/:id', wrap(async (req) => {
  const o = paymentBody(req.body);
  const r = await q('UPDATE odenisler SET qeydiyyat_id=$2, mebleg=$3, odenis_usulu=$4, kart_son4=$5 WHERE odenis_id=$1',
    [pid(req), o.qeydiyyat_id, o.mebleg, o.odenis_usulu, o.kart_son4]);
  if (!r.rowCount) throw new HttpError(404, 'NOT_FOUND');
  return { ok: true };
}));

// ---------- silmə (müəllim şifrəsi tələb olunur; cədvəl adları sabitdir) ----------
for (const [path, table, pk] of [
  ['telebeler', 'telebeler', 'telebe_id'],
  ['kurslar', 'kurslar', 'kurs_id'],
  ['qeydiyyatlar', 'qeydiyyatlar', 'qeydiyyat_id'],
  ['odenisler', 'odenisler', 'odenis_id'],
]) {
  app.delete(`/api/${path}/:id`, requireTeacher, wrap(async (req) => {
    const r = await q(`DELETE FROM ${table} WHERE ${pk}=$1`, [pid(req)]);
    if (!r.rowCount) throw new HttpError(404, 'NOT_FOUND');
    return { ok: true };
  }));
}

// ---------- dashboard və hesabatlar ----------
app.get('/api/dashboard', wrap(async () => {
  const counts = (await q(`
    SELECT (SELECT count(*) FROM telebeler)::int AS telebeler,
           (SELECT count(*) FROM muellimler)::int AS muellimler,
           (SELECT count(*) FROM kurslar)::int AS kurslar,
           (SELECT count(*) FROM qeydiyyatlar)::int AS qeydiyyatlar,
           COALESCE((SELECT sum(mebleg) FROM odenisler), 0)::float8 AS gelir`)).rows[0];
  const chart = (await q(`
    SELECT k.kurs_id, k.kurs_adi, count(e.qeydiyyat_id)::int AS say
    FROM kurslar k LEFT JOIN qeydiyyatlar e ON e.kurs_id = k.kurs_id
    GROUP BY k.kurs_id ORDER BY say DESC, k.kurs_adi LIMIT 8`)).rows;
  const recent = (await q(`
    SELECT e.qeydiyyat_id, t.fin, t.ad || ' ' || t.soyad AS telebe, k.kurs_adi, e.status
    FROM qeydiyyatlar e JOIN telebeler t ON t.telebe_id = e.telebe_id JOIN kurslar k ON k.kurs_id = e.kurs_id
    ORDER BY e.qeydiyyat_id DESC LIMIT 8`)).rows;
  return { counts, chart, recent };
}));

// Hesabat 1 əvvəlki versiyadakı kimi JOIN ilə yox, alt sorğularla hesablanır:
// bir qeydiyyatın bir neçə ödənişi olanda qeydiyyat sayı təkrar sayılmasın.
const REPORTS = {
  1: `SELECT k.kurs_id, k.kurs_adi,
        (SELECT count(*) FROM qeydiyyatlar e WHERE e.kurs_id = k.kurs_id)::int AS qeydiyyat_sayi,
        COALESCE((SELECT sum(o.mebleg) FROM odenisler o JOIN qeydiyyatlar e ON e.qeydiyyat_id = o.qeydiyyat_id
                  WHERE e.kurs_id = k.kurs_id), 0)::float8 AS umumi_odenis
      FROM kurslar k ORDER BY k.kurs_adi`,
  2: `SELECT odenis_usulu, count(*)::int AS odenis_sayi, sum(mebleg)::float8 AS umumi_mebleg
      FROM odenisler GROUP BY odenis_usulu ORDER BY odenis_usulu`,
  3: `SELECT t.fin, t.ad || ' ' || t.soyad AS telebe, k.kurs_adi, e.status
      FROM qeydiyyatlar e JOIN telebeler t ON t.telebe_id = e.telebe_id JOIN kurslar k ON k.kurs_id = e.kurs_id
      ORDER BY t.ad, t.soyad`,
};
app.get('/api/hesabatlar/:id', wrap(async (req) => {
  const sql = REPORTS[pid(req)];
  if (!sql) throw new HttpError(404, 'NOT_FOUND');
  return (await q(sql)).rows;
}));

// ---------- xəta işləyicisi ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'NOT_FOUND' }));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'INVALID' });
  if (err.code === '23505') {
    return res.status(409).json({ error: err.table === 'telebeler' ? 'FIN_EXISTS' : 'ENROLLED_ALREADY' });
  }
  if (err.code === '23503') {
    return /still referenced/.test(err.detail || '')
      ? res.status(409).json({ error: 'IN_USE' })
      : res.status(400).json({ error: 'REF_NOT_FOUND' });
  }
  if (['23514', '22P02', '22003', '22001'].includes(err.code)) return res.status(400).json({ error: 'INVALID' });
  console.error(err);
  return res.status(500).json({ error: 'SERVER' });
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`API listening on :${port}`));
process.on('unhandledRejection', (e) => console.error('unhandledRejection', e));
