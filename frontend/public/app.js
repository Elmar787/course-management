'use strict';

/* ================= Əsas köməkçilər ================= */
const $ = (s, r = document) => r.querySelector(s);

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (['value', 'checked', 'disabled'].includes(k)) e[k] = v;
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
const store = {
  get: (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};

let lang = store.get('lang', 'az');
let theme = store.get('theme', 'dark');
const t = (k) => I18N[lang][k] ?? I18N.en[k] ?? k;
const money = (v) => Number(v).toFixed(2) + ' ₼';
const subjName = (s) => (lang === 'en' ? s.ad_en : s.ad);
let SUBJECTS = [];

/* ================= API ================= */
class ApiError extends Error { constructor(code) { super(code); this.code = code; } }
const errText = (e) => t('err.' + (e && e.code ? e.code : 'SERVER'));

async function api(method, url, body, auth) {
  const h = {};

  if (body) {
    h['Content-Type'] = 'application/json';
  }

  if (auth) {
    h['X-Teacher-Id'] = auth.id;
    h['X-Teacher-Password'] = encodeURIComponent(auth.password);
  }

  const API_URL = 'https://course-management-backend-13k3.onrender.com';

  let res;

  try {
    res = await fetch(API_URL + '/api' + url, {
      method: method,
      headers: h,
      body: body ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new ApiError('SERVER');
  }

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new ApiError(data.error || 'SERVER');
  }

  return data;
}

function toast(msg, bad) {
  const n = $('#toast');
  n.textContent = msg;
  n.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.tm);
  toast.tm = setTimeout(() => { n.className = ''; }, 4000);
}

/* ================= Kiçik UI hissələri ================= */
const field = (text, input) => el('label', { class: 'field' }, el('span', {}, text), input);
const btn = (text, fn, cls = '') => el('button', { class: 'btn ' + cls, type: 'button', onclick: fn }, text);

function modal(content) {
  const m = $('#modal');
  m.replaceChildren(el('div', { class: 'dialog' }, content));
  m.classList.remove('hidden');
  return () => m.classList.add('hidden');
}

// Müəllim seçimi + şifrə pəncərəsi. Nəticə: {id, password} və ya ləğv olunubsa null.
function promptTeacher(teachers, hint) {
  return new Promise((resolve) => {
    const sel = el('select', {}, teachers.map((x) => el('option', { value: x.muellim_id }, x.tam_ad)));
    const pw = el('input', { type: 'password', autocomplete: 'off' });
    let close = () => {};
    const done = (v) => { close(); resolve(v); };
    const ok = () => { if (!pw.value) { pw.focus(); return; } done({ id: sel.value, password: pw.value }); };
    pw.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    close = modal([
      el('h3', {}, t('auth.title')),
      el('p', { class: 'muted' }, hint || t('auth.hint')),
      field(t('auth.teacher'), sel),
      field(t('col.sifre'), pw),
      el('div', { class: 'row' }, btn(t('confirm'), ok, 'primary'), btn(t('cancel'), () => done(null))),
    ]);
    pw.focus();
  });
}

// Əlavə etmək / silmək əməliyyatını müəllim şifrəsi ilə icra edir.
async function withTeacher(action, { bootstrap = false, only = null, hint = '' } = {}) {
  let list = await api('GET', '/muellimler');
  if (bootstrap && list.length === 0) return action(null);
  if (only != null) list = list.filter((x) => x.muellim_id === only);
  if (!list.length) throw new ApiError('NO_TEACHERS');
  const auth = await promptTeacher(list, hint);
  return auth ? action(auth) : null;
}

/* ================= Cədvəl ================= */
function cell(c, r) {
  const v = r[c];
  if (c === 'fennler') return (r.fenn_idler || []).map((id) => { const s = SUBJECTS.find((x) => x.fenn_id === id); return s ? subjName(s) : ''; }).join(', ');
  if (v == null) return '';
  if (c === 'status') return t('status.' + v);
  if (c === 'odenis_usulu') return t('method.' + v);
  if (c.endsWith('_tarixi')) return new Date(v).toLocaleDateString(lang === 'az' ? 'az-AZ' : 'en-GB');
  if (['qiymet', 'mebleg', 'umumi_odenis', 'umumi_mebleg'].includes(c)) return money(v);
  return v;
}

function table(cols, rows, onRow, pk, selId) {
  const body = rows.length
    ? rows.map((r) => {
        const tr = el('tr', { class: pk && r[pk] === selId ? 'sel' : '', 'data-click': onRow ? '1' : null }, cols.map((c) => el('td', {}, cell(c, r))));
        if (onRow) tr.addEventListener('click', () => onRow(r));
        return tr;
      })
    : [el('tr', {}, el('td', { colspan: cols.length, class: 'muted' }, t('empty')))];
  return el('div', { class: 'tablewrap' }, el('table', {},
    el('thead', {}, el('tr', {}, cols.map((c) => el('th', {}, t('col.' + c))))),
    el('tbody', {}, body)));
}

/* ================= Formalar ================= */
const STATUSES = ['Aktiv', 'Tamamlandı', 'Ləğv edildi'];
const METHODS = ['Kart', 'Nağd', 'Bank Transfer'];

const FIELDS = {
  telebeler: [
    { k: 'fin', max: 7, upper: true }, { k: 'ad' }, { k: 'soyad' }, { k: 'telefon' }, { k: 'email' },
  ],
  muellimler: [
    { k: 'tam_ad' }, { k: 'telefon' }, { k: 'email' }, { k: 'sifre', type: 'password' },
    { k: 'fenn_idler', type: 'checks' },
  ],
  kurslar: [
    { k: 'kurs_adi' }, { k: 'tesvir' }, { k: 'qiymet', num: true }, { k: 'muddet_ay', num: true },
    { k: 'muellim_id', type: 'select', load: '/muellimler', val: 'muellim_id', txt: 'tam_ad' },
  ],
  qeydiyyatlar: [
    { k: 'fin', max: 7, upper: true, lookup: true },
    { k: 'kurs_id', type: 'select', load: '/kurslar', val: 'kurs_id', txt: 'kurs_adi' },
    { k: 'status', type: 'select', options: STATUSES, tkey: 'status' },
  ],
  odenisler: [
    { k: 'fin', max: 7, upper: true, lookup: true },
    { k: 'qeydiyyat_id', type: 'select', dynamic: true },
    { k: 'mebleg', num: true },
    { k: 'odenis_usulu', type: 'select', options: METHODS, tkey: 'method' },
    { k: 'kart_son4', max: 4, showWhen: ['odenis_usulu', 'Kart'] },
  ],
};

async function buildForm(entity) {
  const defs = FIELDS[entity];
  const ctl = {};
  const wrap = el('div', { class: 'formgrid' });
  const hint = el('div', { class: 'hint' });
  const refreshVisibility = () => {
    for (const d of defs) {
      if (d.showWhen) ctl[d.k].box.style.display = ctl[d.showWhen[0]].get() === d.showWhen[1] ? '' : 'none';
    }
  };

  for (const d of defs) {
    let input, get, set, setOptions;
    if (d.type === 'checks') {
      input = el('div', { class: 'checks' }, SUBJECTS.map((s) =>
        el('label', { class: 'chk' }, el('input', { type: 'checkbox', value: s.fenn_id }), subjName(s))));
      get = () => [...input.querySelectorAll('input:checked')].map((i) => Number(i.value));
      set = (v) => input.querySelectorAll('input').forEach((i) => { i.checked = (v || []).includes(Number(i.value)); });
    } else if (d.type === 'select') {
      input = el('select', {});
      setOptions = (list, placeholder = true) => {
        input.replaceChildren(...(placeholder ? [el('option', { value: '' }, t('select_placeholder'))] : []),
          ...list.map((o) => el('option', { value: o.v }, o.t)));
      };
      if (d.options) setOptions(d.options.map((o) => ({ v: o, t: t(d.tkey + '.' + o) })), false);
      else if (d.load) setOptions((await api('GET', d.load)).map((r) => ({ v: r[d.val], t: r[d.txt] })));
      else setOptions([]);
      get = () => input.value;
      set = (v) => { input.value = v == null ? '' : String(v); };
    } else {
      input = el('input', { type: d.type || 'text', maxlength: d.max, autocomplete: d.type === 'password' ? 'new-password' : 'off', inputmode: d.num ? 'decimal' : null });
      get = () => input.value.trim();
      set = (v) => { input.value = v == null ? '' : v; };
      if (d.upper) input.addEventListener('input', () => { input.value = input.value.toUpperCase(); });
    }
    const label = t('col.' + d.k);
    const box = field(label, input);
    if (d.k === 'sifre') box.append(el('small', { class: 'muted', 'data-pwhint': '1' }, ''));
    wrap.append(box);
    ctl[d.k] = { input, get, set, setOptions, box };
    if (d.lookup) box.append(hint);
  }

  // FİN yazılanda tələbəni tapır; ödənişlərdə həmin tələbənin qeydiyyatlarını siyahıya yığır.
  async function onFin() {
    const fin = ctl.fin.get().toUpperCase();
    hint.className = 'hint'; hint.textContent = '';
    const enr = ctl.qeydiyyat_id;
    if (enr) enr.setOptions([]);
    if (fin.length !== 7) return;
    try {
      const s = (await api('GET', '/telebeler?fin=' + encodeURIComponent(fin)))[0];
      if (!s) { hint.className = 'hint bad'; hint.textContent = t('err.STUDENT_NOT_FOUND'); return; }
      hint.textContent = s.ad + ' ' + s.soyad;
      if (enr) {
        const list = await api('GET', '/qeydiyyatlar?fin=' + encodeURIComponent(fin));
        enr.setOptions(list.map((e) => ({ v: e.qeydiyyat_id, t: e.kurs_adi + ' (' + t('status.' + e.status) + ')' })));
        if (!list.length) { hint.className = 'hint bad'; hint.textContent += ' — ' + t('err.NO_ENROLLMENTS'); }
        else if (list.length === 1) enr.set(list[0].qeydiyyat_id);
      }
    } catch (e) { hint.className = 'hint bad'; hint.textContent = errText(e); }
  }
  if (ctl.fin && defs.find((d) => d.k === 'fin').lookup) ctl.fin.input.addEventListener('input', onFin);
  if (ctl.odenis_usulu) ctl.odenis_usulu.input.addEventListener('change', refreshVisibility);

  const api2 = {
    node: wrap,
    get() {
      const o = {};
      for (const d of defs) {
        if (d.showWhen && ctl[d.showWhen[0]].get() !== d.showWhen[1]) continue;
        o[d.k] = ctl[d.k].get();
      }
      return o;
    },
    async set(row) {
      for (const d of defs) if (d.k !== 'qeydiyyat_id' && d.k !== 'sifre') ctl[d.k].set(row[d.k]);
      if (ctl.sifre) ctl.sifre.set('');
      if (ctl.fin && ctl.fin.input && defs.find((d) => d.k === 'fin').lookup) await onFin();
      if (ctl.qeydiyyat_id) ctl.qeydiyyat_id.set(row.qeydiyyat_id);
      refreshVisibility();
    },
    clear() {
      for (const d of defs) {
        if (d.options) ctl[d.k].set(d.options[0]);
        else ctl[d.k].set(d.type === 'checks' ? [] : '');
        if (d.type === 'select' && d.dynamic) ctl[d.k].setOptions([]);
      }
      hint.textContent = '';
      refreshVisibility();
    },
    setPwHint(on) {
      const s = wrap.querySelector('[data-pwhint]');
      if (s) s.textContent = on ? t('hint.pw_edit') : '';
    },
  };
  refreshVisibility();
  return api2;
}

/* ================= Standart CRUD səhifəsi ================= */
const CFG = {
  telebeler:    { url: '/telebeler',    pk: 'telebe_id',    cols: ['fin', 'ad', 'soyad', 'telefon', 'email', 'qeydiyyat_tarixi'], search: true },
  muellimler:   { url: '/muellimler',   pk: 'muellim_id',   cols: ['tam_ad', 'telefon', 'email', 'fennler'], own: true },
  kurslar:      { url: '/kurslar',      pk: 'kurs_id',      cols: ['kurs_adi', 'tesvir', 'qiymet', 'muddet_ay', 'muellim'] },
  qeydiyyatlar: { url: '/qeydiyyatlar', pk: 'qeydiyyat_id', cols: ['fin', 'telebe', 'kurs_adi', 'status', 'qeydiyyat_tarixi'] },
  odenisler:    { url: '/odenisler',    pk: 'odenis_id',    cols: ['fin', 'telebe', 'kurs_adi', 'mebleg', 'odenis_usulu', 'kart_son4', 'odenis_tarixi'] },
};

async function crudPage(entity) {
  const cfg = CFG[entity];
  const form = await buildForm(entity);
  let rows = [], sel = null, query = '';
  const grid = el('div');
  const info = el('span', { class: 'muted' }, t('none_selected'));

  const draw = () => grid.replaceChildren(
    table(cfg.cols, rows, pick, cfg.pk, sel && sel[cfg.pk]),
    el('p', { class: 'muted' }, t('total') + ': ' + rows.length));
  async function load() {
    rows = await api('GET', cfg.url + (query ? '?q=' + encodeURIComponent(query) : ''));
    draw();
  }
  async function pick(r) {
    sel = r; draw();
    await form.set(r);
    form.setPwHint(entity === 'muellimler');
    info.textContent = t('selected') + ' #' + r[cfg.pk];
  }
  function clear() {
    sel = null; form.clear(); form.setPwHint(false);
    info.textContent = t('none_selected');
    draw();
  }
  const run = (fn) => async () => { try { await fn(); } catch (e) { toast(errText(e), true); } };
  const needRow = () => { if (!sel) { toast(t('msg.select_row'), true); return false; } return true; };

  const add = run(async () => {
    const res = await withTeacher((a) => api('POST', cfg.url, form.get(), a), { bootstrap: entity === 'muellimler', hint: entity === 'muellimler' ? null : '' });
    if (!res) return;
    toast(t('msg.added')); clear(); await load();
  });
  const upd = run(async () => {
    if (!needRow()) return;
    const call = (a) => api('PUT', cfg.url + '/' + sel[cfg.pk], form.get(), a);
    const res = cfg.own ? await withTeacher(call, { only: sel[cfg.pk], hint: t('auth.own') }) : await call();
    if (!res) return;
    toast(t('msg.updated')); clear(); await load();
  });
  const del = run(async () => {
    if (!needRow()) return;
    const res = await withTeacher((a) => api('DELETE', cfg.url + '/' + sel[cfg.pk], null, a), { hint: t('msg.confirm_delete') });
    if (!res) return;
    toast(t('msg.deleted')); clear(); await load();
  });

  let searchBox = null;
  if (cfg.search) {
    searchBox = el('input', { class: 'search', placeholder: t('search'), type: 'search' });
    searchBox.addEventListener('input', () => {
      clearTimeout(searchBox.tm);
      searchBox.tm = setTimeout(run(async () => { query = searchBox.value.trim(); await load(); }), 300);
    });
  }

  await load();
  return el('div', { class: 'layout' },
    el('div', { class: 'panel' }, form.node,
      el('div', { class: 'row' }, btn(t('add'), add, 'primary'), btn(t('update'), upd), btn(t('delete'), del, 'danger'), btn(t('clear'), clear)),
      el('p', {}, info)),
    el('div', { class: 'panel' }, searchBox, grid,
      el('div', { class: 'row' }, btn(t('refresh'), run(load)))));
}

/* ================= Digər səhifələr ================= */
async function pageDashboard() {
  const d = await api('GET', '/dashboard');
  const max = Math.max(1, ...d.chart.map((x) => x.say));
  const stat = (key, val, cls) => el('div', { class: 'stat ' + cls }, t('dash.' + key), el('b', {}, val));
  return el('div', {},
    el('div', { class: 'cards' },
      stat('telebeler', d.counts.telebeler, 's1'), stat('muellimler', d.counts.muellimler, 's2'),
      stat('kurslar', d.counts.kurslar, 's3'), stat('qeydiyyatlar', d.counts.qeydiyyatlar, 's4'),
      stat('gelir', money(d.counts.gelir), 's5')),
    el('div', { class: 'panel' }, el('h2', {}, t('dash.activity')),
      d.chart.length
        ? el('div', { class: 'bars' }, d.chart.map((x) => el('div', { class: 'bar' },
            el('span', { class: 'n' }, x.say),
            el('i', { style: 'height:' + Math.max(3, Math.round(140 * x.say / max)) + 'px' }),
            el('span', { class: 'l' }, x.kurs_adi))))
        : el('p', { class: 'muted' }, t('empty'))),
    el('div', { class: 'panel' }, el('h2', {}, t('dash.recent')), table(['fin', 'telebe', 'kurs_adi', 'status'], d.recent)));
}

async function pageReports() {
  const COLS = {
    1: ['kurs_adi', 'qeydiyyat_sayi', 'umumi_odenis'],
    2: ['odenis_usulu', 'odenis_sayi', 'umumi_mebleg'],
    3: ['fin', 'telebe', 'kurs_adi', 'status'],
  };
  const sel = el('select', { style: 'max-width:300px' }, [1, 2, 3].map((i) => el('option', { value: i }, t('rep.' + i))));
  const out = el('div');
  const show = async () => {
    try { out.replaceChildren(table(COLS[sel.value], await api('GET', '/hesabatlar/' + sel.value))); }
    catch (e) { toast(errText(e), true); }
  };
  sel.addEventListener('change', show);
  await show();
  return el('div', { class: 'panel' }, el('div', { class: 'row', style: 'margin-bottom:14px' }, sel, btn(t('rep.show'), show, 'primary')), out);
}

function pageSettings() {
  const themeSel = el('select', {}, [['dark', t('set.dark')], ['light', t('set.light')]].map(([v, l]) => el('option', { value: v }, l)));
  themeSel.value = theme;
  themeSel.addEventListener('change', () => { theme = themeSel.value; store.set('theme', theme); render(); });
  const langSel = el('select', {}, [['az', 'Azərbaycan dili'], ['en', 'English']].map(([v, l]) => el('option', { value: v }, l)));
  langSel.value = lang;
  langSel.addEventListener('change', () => { lang = langSel.value; store.set('lang', lang); render(); });
  const name = el('input', { value: store.get('pname', 'Administrator'), maxlength: 40 });
  const role = el('input', { value: store.get('prole', 'System Manager'), maxlength: 40 });
  const save = () => { store.set('pname', name.value.trim() || 'Administrator'); store.set('prole', role.value.trim()); renderWho(); toast(t('msg.saved')); };
  return el('div', { class: 'panel', style: 'max-width:420px' },
    el('div', { class: 'formgrid' },
      field(t('set.theme'), themeSel), field(t('set.language'), langSel),
      el('h2', {}, t('set.profile')), field(t('set.name'), name), field(t('set.role'), role)),
    el('div', { class: 'row' }, btn(t('update'), save, 'primary')),
    el('p', { class: 'muted' }, t('set.info')));
}

/* ================= Naviqasiya və render ================= */
const PAGES = {
  dashboard: pageDashboard,
  telebeler: () => crudPage('telebeler'),
  muellimler: () => crudPage('muellimler'),
  kurslar: () => crudPage('kurslar'),
  qeydiyyatlar: () => crudPage('qeydiyyatlar'),
  odenisler: () => crudPage('odenisler'),
  hesabatlar: pageReports,
  settings: pageSettings,
};
let page = 'dashboard';
let renderId = 0;

function renderWho() {
  $('#who').replaceChildren(store.get('pname', 'Administrator'), el('small', {}, store.get('prole', 'System Manager')));
}

async function render() {
  const me = ++renderId;
  const h = (location.hash || '#dashboard').slice(1);
  page = PAGES[h] ? h : 'dashboard';
  document.documentElement.dataset.theme = theme;
  document.documentElement.lang = lang;
  $('#nav').replaceChildren(...Object.keys(PAGES).map((p) =>
    el('a', { href: '#' + p, class: p === page ? 'active' : '' }, t('nav.' + p))));
  $('#title').textContent = t('nav.' + page);
  document.title = t('nav.' + page) + ' · Course Management';
  renderWho();
  const view = $('#view');
  view.replaceChildren(el('p', { class: 'muted' }, t('loading')));
  try {
    if (!SUBJECTS.length) SUBJECTS = await api('GET', '/fennler');
    const node = await PAGES[page]();
    if (me === renderId) view.replaceChildren(node);
  } catch (e) {
    if (me === renderId) view.replaceChildren(el('p', { class: 'error' }, errText(e)));
  }
}

window.addEventListener('hashchange', render);
render();
