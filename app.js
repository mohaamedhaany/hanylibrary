import * as pdfjsLib from './vendor/pdf.min.js';

/* ---------- pdf.js setup ---------- */
const VENDOR = new URL('./vendor/', import.meta.url).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = VENDOR + 'pdf.worker.min.js';
const PDF_OPTS = {
  cMapUrl: VENDOR + 'cmaps/',
  cMapPacked: true,
  standardFontDataUrl: VENDOR + 'standard_fonts/',
  disableFontFace: true,
};

/* ---------- helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const uid = () => 'bk_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const AR = '٠١٢٣٤٥٦٧٨٩';
const arNum = (n) => String(n ?? '').replace(/\d/g, (d) => AR[+d]);
const fmtSize = (bytes) => {
  if (!bytes) return '—';
  const mb = bytes / 1048576;
  return mb >= 1 ? `${mb.toFixed(1)} ميجا` : `${Math.max(1, Math.round(bytes / 1024))} كيلو`;
};
const norm = (s) =>
  String(s || '').toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640\u200c\u200d]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').trim();

const STATUS = {
  reading: { label: 'بقرأه', cls: 'reading' },
  read: { label: 'قرأته', cls: 'read' },
  wishlist: { label: 'عايزه', cls: 'wishlist' },
};

/* ---------- IndexedDB (private shelf) ---------- */
const DB_NAME = 'book-archive';
let dbPromise = null;
function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}
async function tx(store, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    try { result = fn(s); } catch (err) { reject(err); return; }
    t.oncomplete = () => resolve(result && result.__req ? result.__req.result : result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const req = (r) => ({ __req: r });
const dbAll = (store) => tx(store, 'readonly', (s) => req(s.getAll()));
const dbGet = (store, key) => tx(store, 'readonly', (s) => req(s.get(key)));
const dbPut = (store, value, key) => tx(store, 'readwrite', (s) => (key === undefined ? s.put(value) : s.put(value, key)));
const dbDel = (store, key) => tx(store, 'readwrite', (s) => s.delete(key));

/* ---------- state ---------- */
const state = {
  books: [], writings: [], quotes: [],
  myBooks: [],
  q: '', status: 'all', tag: null, sort: 'recent',
  coverURLs: new Map(),
  theme: localStorage.getItem('ba-theme') || 'day',
  editing: null,
  loaded: { public: false, shelf: false },
};

const progress = {
  key: (id) => 'ba-progress:' + id,
  get(id) {
    try { return JSON.parse(localStorage.getItem(this.key(id)) || 'null'); } catch (_) { return null; }
  },
  set(id, page, pages) {
    try { localStorage.setItem(this.key(id), JSON.stringify({ page, pages, at: Date.now() })); } catch (_) {}
  },
};

/* ---------- toasts ---------- */
function toast(message, { action, onAction, error, duration = 4200 } = {}) {
  const wrap = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast' + (error ? ' err' : '');
  const span = document.createElement('span');
  span.textContent = message;
  el.appendChild(span);
  if (action && onAction) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = action;
    b.addEventListener('click', () => { onAction(); el.remove(); });
    el.appendChild(b);
  }
  wrap.appendChild(el);
  if (duration) setTimeout(() => el.remove(), duration);
  return el;
}

/* ---------- theme ---------- */
function applyTheme(t) {
  state.theme = t;
  document.documentElement.dataset.theme = t;
  localStorage.setItem('ba-theme', t);
  $('meta[name="theme-color"]').setAttribute('content', t === 'night' ? '#17150f' : '#f4eee2');
}

/* ---------- public data ---------- */
async function fetchJson(path, fallback) {
  try {
    const res = await fetch(path, { cache: 'no-cache' });
    if (!res.ok) return fallback;
    return await res.json();
  } catch (_) {
    return fallback;
  }
}
async function loadPublic() {
  const [b, w, q] = await Promise.all([
    fetchJson('books.json', { books: [] }),
    fetchJson('writings.json', { writings: [] }),
    fetchJson('quotes.json', { quotes: [] }),
  ]);
  state.books = (Array.isArray(b.books) ? b.books : []).map((x) => ({ ...x, _public: true }));
  state.writings = Array.isArray(w.writings) ? w.writings : [];
  state.quotes = Array.isArray(q.quotes) ? q.quotes : [];
  state.loaded.public = true;
}

/* ---------- private shelf data ---------- */
async function loadShelf() {
  const books = await dbAll('books');
  state.myBooks = books.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  state.loaded.shelf = true;
}
const saveMyBook = (book) => dbPut('books', book);

/* ---------- routing ---------- */
const VIEWS = ['books', 'book', 'novels', 'quotes', 'shelf'];
function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [seg, id] = raw.split('/');
  if (seg === 'book' && id) return { view: 'book', id: decodeURIComponent(id) };
  if (VIEWS.includes(seg)) return { view: seg };
  return { view: 'books' };
}
function currentView() {
  return parseRoute().view;
}
function route() {
  const r = parseRoute();
  VIEWS.forEach((v) => { const el = $('#view-' + v); if (el) el.hidden = v !== r.view; });
  const navKey = r.view === 'book' ? 'books' : r.view;
  $$('#nav a').forEach((a) => a.classList.toggle('is-active', a.dataset.route === navKey));
  if (r.view === 'books') renderBooks();
  if (r.view === 'book') renderBookDetail(r.id);
  if (r.view === 'novels') renderNovels();
  if (r.view === 'quotes') renderQuotes();
  if (r.view === 'shelf') renderShelf();
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  document.title = ({
    books: 'كتب — أرشيفي',
    book: 'كتاب — أرشيفي',
    novels: 'رواياتي — أرشيفي',
    quotes: 'اقتباسات — أرشيفي',
    shelf: 'مكتبتي الخاصة — أرشيفي',
  })[r.view] || 'أرشيفي';
}

/* ---------- books gallery ---------- */
const CATEGORY_ORDER = ['أدب بوليسي', 'خيال علمي', 'فلسفة', 'رحلات'];
function renderBooks() {
  const books = state.books;
  $('#statBooks').textContent = arNum(books.length);
  $('#statPages').textContent = arNum(books.reduce((s, b) => s + (b.pages || 0), 0));
  $('#statFree').textContent = arNum(books.length);
  const grid = $('#booksGrid');
  grid.textContent = '';
  const frag = document.createDocumentFragment();
  const groups = new Map();
  books.forEach((b) => {
    const key = b.category || 'قطع متفرقة';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(b);
  });
  const order = [...groups.keys()].sort((a, b) => {
    const ia = CATEGORY_ORDER.indexOf(a);
    const ib = CATEGORY_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  order.forEach((cat) => {
    const list = groups.get(cat).slice().sort((a, b) => (a.no || 0) - (b.no || 0));
    const group = document.createElement('section');
    group.className = 'cat-group';
    group.dataset.category = cat;
    const head = document.createElement('div');
    head.className = 'cat-head';
    const name = document.createElement('h2');
    name.className = 'cat-name';
    name.textContent = cat;
    const count = document.createElement('span');
    count.className = 'cat-count';
    count.textContent = arNum(list.length) + (list.length === 1 ? ' قطعة' : ' قطع');
    const line = document.createElement('span');
    line.className = 'cat-line';
    head.append(name, count, line);
    const row = document.createElement('div');
    row.className = 'pieces';
    list.forEach((b) => row.appendChild(pieceCard(b)));
    group.append(head, row);
    frag.appendChild(group);
  });
  grid.appendChild(frag);
}

function pieceCard(book) {
  const el = document.createElement('article');
  el.className = 'piece';
  const no = String(book.no || 0).padStart(2, '0');
  const st = STATUS[book.status] || STATUS.wishlist;

  const frame = document.createElement('a');
  frame.className = 'frame';
  frame.href = '#/book/' + encodeURIComponent(book.id);
  frame.setAttribute('aria-label', 'افتح ' + book.title);
  const inner = document.createElement('div');
  inner.className = 'frame-inner';
  if (book.cover) {
    const img = document.createElement('img');
    img.src = book.cover;
    img.alt = 'غلاف ' + book.title;
    img.loading = 'lazy';
    inner.appendChild(img);
  }
  const badge = document.createElement('span');
  badge.className = 'frame-badge';
  badge.textContent = st.label;
  inner.appendChild(badge);
  frame.appendChild(inner);

  const placard = document.createElement('div');
  placard.className = 'placard';

  const row = document.createElement('div');
  row.className = 'placard-no';
  const left = document.createElement('span');
  left.textContent = 'No. ' + no;
  const right = document.createElement('i');
  right.textContent = st.label;
  row.append(left, right);
  placard.appendChild(row);

  const h = document.createElement('h2');
  h.className = 'placard-title';
  h.textContent = book.title;
  placard.appendChild(h);

  const meta = document.createElement('p');
  meta.className = 'placard-meta';
  meta.textContent = [book.author, book.year].filter(Boolean).join(' · ');
  placard.appendChild(meta);

  if (book.note) {
    const note = document.createElement('p');
    note.className = 'placard-note';
    note.textContent = book.note;
    placard.appendChild(note);
  }

  if (Array.isArray(book.tags) && book.tags.length) {
    const tags = document.createElement('div');
    tags.className = 'placard-tags';
    book.tags.slice(0, 3).forEach((t) => {
      const s = document.createElement('span');
      s.className = 'mini-tag';
      s.textContent = t;
      tags.appendChild(s);
    });
    placard.appendChild(tags);
  }

  const actions = document.createElement('div');
  actions.className = 'placard-actions';
  const a1 = document.createElement('a');
  a1.href = '#/book/' + encodeURIComponent(book.id);
  a1.textContent = 'شوف القطعة';
  const a2 = document.createElement('a');
  a2.href = '#/book/' + encodeURIComponent(book.id);
  a2.className = 'primary';
  a2.textContent = 'اقرا';
  a2.addEventListener('click', (e) => {
    e.preventDefault();
    location.hash = '#/book/' + encodeURIComponent(book.id);
    setTimeout(() => openPublicBook(book), 60);
  });
  actions.append(a1, a2);
  placard.appendChild(actions);

  el.append(frame, placard);
  return el;
}

/* ---------- book detail ---------- */
function renderBookDetail(id) {
  const book = state.books.find((b) => b.id === id);
  const host = $('#bookDetail');
  host.textContent = '';
  if (!book) {
    const p = document.createElement('div');
    p.className = 'shelf-empty';
    p.innerHTML = '<h2>القطعة مش موجودة</h2><p>يمكن اللينك قديم أو القطعة اتشالت من القاعة.</p>';
    host.appendChild(p);
    return;
  }
  const no = String(book.no || 0).padStart(2, '0');
  const st = STATUS[book.status] || STATUS.wishlist;

  const wrap = document.createElement('div');
  wrap.className = 'piece-page';

  const stage = document.createElement('div');
  stage.className = 'stage';
  const frame = document.createElement('div');
  frame.className = 'frame';
  const inner = document.createElement('div');
  inner.className = 'frame-inner';
  if (book.cover) {
    const img = document.createElement('img');
    img.src = book.cover;
    img.alt = 'غلاف ' + book.title;
    inner.appendChild(img);
  }
  frame.appendChild(inner);
  stage.appendChild(frame);

  const body = document.createElement('div');
  body.className = 'detail-body';

  const eyebrow = document.createElement('p');
  eyebrow.className = 'detail-eyebrow';
  eyebrow.textContent = 'قاعة الكتب · ' + (book.category ? book.category + ' · ' : '') + 'القطعة رقم ' + no;

  const h1 = document.createElement('h1');
  h1.className = 'detail-title';
  h1.textContent = book.title;

  const au = document.createElement('p');
  au.className = 'detail-author';
  au.textContent = [book.author, book.year].filter(Boolean).join(' · ');

  const status = document.createElement('span');
  status.className = 'detail-status';
  status.textContent = 'حالة القراءة: ' + st.label;

  body.append(eyebrow, h1, au, status);
  if (book.note || !book._public) {
    const note = document.createElement('div');
    note.className = 'detail-note';
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = 'ليه الكتاب ده هنا';
    note.append(label, document.createTextNode(book.note || 'لسه مفيش تعليق مكتوب على القطعة دي.'));
    body.appendChild(note);
  }

  if (book.quote) {
    const q = document.createElement('blockquote');
    q.className = 'detail-quote';
    q.textContent = book.quote;
    const cite = document.createElement('cite');
    cite.textContent = 'من الكتاب';
    q.appendChild(cite);
    body.appendChild(q);
  }

  if (Array.isArray(book.tags) && book.tags.length) {
    const tags = document.createElement('div');
    tags.className = 'detail-tags';
    book.tags.forEach((t) => {
      const s = document.createElement('span');
      s.className = 'mini-tag';
      s.textContent = t;
      tags.appendChild(s);
    });
    body.appendChild(tags);
  }

  const metaRows = [
    ['الصفحات', arNum(book.pages)],
    ['المصدر', book.source],
    ['الترخيص', book.license],
  ].filter(([, v]) => v);
  if (metaRows.length) {
    const meta = document.createElement('div');
    meta.className = 'detail-meta';
    metaRows.forEach(([k, v]) => {
      const s = document.createElement('div');
      s.className = 'meta-item';
      const b = document.createElement('b');
      b.textContent = k;
      let val;
      if (k === 'المصدر' && book.sourceUrl) {
        val = document.createElement('a');
        val.className = 'meta-link';
        val.href = book.sourceUrl;
        val.target = '_blank';
        val.rel = 'noopener noreferrer';
        val.textContent = v;
      } else {
        val = document.createElement('span');
        val.textContent = v;
      }
      s.append(b, val);
      meta.appendChild(s);
    });
    body.appendChild(meta);
  }

  if (book.licenseNote) {
    const ln = document.createElement('p');
    ln.className = 'detail-license-note';
    ln.textContent = book.licenseNote;
    body.appendChild(ln);
  }

  const actions = document.createElement('div');
  actions.className = 'detail-actions';
  const readBtn = document.createElement('button');
  readBtn.type = 'button';
  readBtn.className = 'btn btn-primary btn-lg';
  const prog = progress.get(book.id);
  readBtn.textContent = prog && prog.page > 1 ? `كمّل من صفحة ${arNum(prog.page)}` : 'اقرا الكتاب';
  readBtn.addEventListener('click', () => openPublicBook(book));
  actions.appendChild(readBtn);
  if (prog && prog.page > 1) {
    const hint = document.createElement('span');
    hint.className = 'progress-hint';
    hint.textContent = `وقفت عند صفحة ${arNum(prog.page)} من ${arNum(book.pages)} — التقدّم محفوظ على جهازك.`;
    actions.appendChild(hint);
  }
  body.appendChild(actions);

  wrap.append(stage, body);
  host.appendChild(wrap);
}

/* ---------- novels ---------- */
function renderNovels() {
  const list = $('#novelsList');
  const empty = $('#novelsEmpty');
  list.textContent = '';
  if (!state.writings.length) {
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  state.writings.forEach((w) => {
    const el = document.createElement('article');
    el.className = 'release';
    const cov = document.createElement('div');
    cov.className = 'frame';
    const covInner = document.createElement('div');
    covInner.className = 'frame-inner';
    if (w.cover) {
      const img = document.createElement('img');
      img.src = w.cover;
      img.alt = 'غلاف ' + w.title;
      img.loading = 'lazy';
      covInner.appendChild(img);
    }
    cov.appendChild(covInner);
    const body = document.createElement('div');
    body.className = 'release-body';
    const kind = document.createElement('p');
    kind.className = 'release-kind';
    kind.textContent = w.kind || 'إصدار';
    const h = document.createElement('h2');
    h.textContent = w.title;
    const p = document.createElement('p');
    p.textContent = w.description || '';
    const meta = document.createElement('div');
    meta.className = 'release-meta';
    [w.year, w.pages ? arNum(w.pages) + ' صفحة' : '', (w.tags || []).join(' · ')].filter(Boolean).forEach((t) => {
      const s = document.createElement('span');
      s.textContent = t;
      meta.appendChild(s);
    });
    body.append(kind, h, p, meta);
    if (w.file) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-primary';
      b.textContent = 'اقرا';
      b.addEventListener('click', () => openPublicFile({ id: w.id, title: w.title, author: w.author || '', file: w.file, pages: w.pages }));
      body.appendChild(b);
    }
    el.append(cov, body);
    list.appendChild(el);
  });
}

/* ---------- quotes ---------- */
function renderQuotes() {
  const grid = $('#quotesGrid');
  const empty = $('#quotesEmpty');
  grid.textContent = '';
  if (!state.quotes.length) {
    empty.hidden = false;
    return;
  }
  empty.hidden = true;
  state.quotes.forEach((q, i) => {
    const card = document.createElement('figure');
    card.className = 'quote-card';
    const no = document.createElement('div');
    no.className = 'quote-no';
    no.textContent = 'No. ' + String(i + 1).padStart(2, '0') + ' · اقتباس';
    const p = document.createElement('blockquote');
    p.className = 'quote-text';
    p.textContent = q.text;
    const foot = document.createElement('figcaption');
    foot.className = 'quote-foot';
    const n = document.createElement('span');
    n.className = 'quote-note';
    n.textContent = [q.note, q.year ? arNum(q.year) : ''].filter(Boolean).join(' · ');
    const m = document.createElement('span');
    m.className = 'quote-mark';
    m.textContent = 'محمد هاني';
    foot.append(n, m);
    card.append(no, p, foot);
    grid.appendChild(card);
  });
}

/* ---------- private shelf ---------- */
function coverURL(book) {
  if (!book.cover) return null;
  let url = state.coverURLs.get(book.id);
  if (!url) { url = URL.createObjectURL(book.cover); state.coverURLs.set(book.id, url); }
  return url;
}
function matchesSearch(book, q) {
  if (!q) return true;
  const hay = norm([book.title, book.author, (book.tags || []).join(' '), book.note || ''].join(' '));
  return q.split(/\s+/).every((part) => hay.includes(part));
}
function visibleBooks() {
  const q = norm(state.q);
  let list = state.myBooks.filter((b) => matchesSearch(b, q) && (state.status === 'all' || b.status === state.status) && (!state.tag || (b.tags || []).includes(state.tag)));
  const s = state.sort;
  return list.slice().sort((a, b) => {
    if (s === 'title') return String(a.title).localeCompare(String(b.title), 'ar');
    if (s === 'pages') return (b.pages || 0) - (a.pages || 0);
    if (s === 'added') return (b.addedAt || 0) - (a.addedAt || 0);
    return (b.lastReadAt || b.addedAt || 0) - (a.lastReadAt || a.addedAt || 0);
  });
}
function renderShelf() {
  renderChips();
  renderTags();
  renderShelfGrid();
  updateStorageInfo();
}
function renderChips() {
  const q = norm(state.q);
  const base = state.myBooks.filter((b) => matchesSearch(b, q) && (!state.tag || (b.tags || []).includes(state.tag)));
  const counts = {
    all: base.length,
    reading: base.filter((b) => b.status === 'reading').length,
    read: base.filter((b) => b.status === 'read').length,
    wishlist: base.filter((b) => b.status === 'wishlist').length,
  };
  $$('#statusChips .chip').forEach((chip) => {
    chip.classList.toggle('is-active', chip.dataset.status === state.status);
    const n = $('.chip-n', chip);
    if (n) n.textContent = arNum(counts[chip.dataset.status] || 0);
  });
}
function renderTags() {
  const bar = $('#tagsBar');
  const row = $('#tagsRow');
  const counts = new Map();
  state.myBooks.forEach((b) => (b.tags || []).forEach((t) => counts.set(t, (counts.get(t) || 0) + 1)));
  row.textContent = '';
  if (!counts.size) { bar.hidden = true; return; }
  bar.hidden = false;
  const all = document.createElement('button');
  all.type = 'button';
  all.className = 'tag-chip' + (state.tag === null ? ' is-active' : '');
  all.textContent = 'الكل';
  all.addEventListener('click', () => { state.tag = null; renderShelf(); });
  row.appendChild(all);
  [...counts.entries()].sort((a, b) => b[1] - a[1]).forEach(([tag, n]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tag-chip' + (state.tag === tag ? ' is-active' : '');
    b.textContent = `${tag} · ${arNum(n)}`;
    b.addEventListener('click', () => { state.tag = state.tag === tag ? null : tag; renderShelf(); });
    row.appendChild(b);
  });
}
function renderShelfGrid() {
  const grid = $('#grid');
  const list = visibleBooks();
  grid.textContent = '';
  const frag = document.createDocumentFragment();
  list.forEach((book) => frag.appendChild(makeCard(book)));
  grid.appendChild(frag);
  const has = state.myBooks.length > 0;
  $('#emptyState').hidden = has;
  $('#noResults').hidden = !(has && list.length === 0);
  grid.hidden = list.length === 0;
  $('#searchClear').hidden = !state.q;
}
function makeCard(book) {
  const card = document.createElement('article');
  card.className = 'card';
  card.dataset.id = book.id;

  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'card-open';
  openBtn.setAttribute('aria-label', 'افتح ' + book.title);

  const cover = document.createElement('div');
  cover.className = 'cover';
  const url = coverURL(book);
  if (url) {
    const img = document.createElement('img');
    img.src = url; img.alt = 'غلاف ' + book.title; img.loading = 'lazy';
    cover.appendChild(img);
  } else {
    const fb = document.createElement('div');
    fb.className = 'cover-fallback';
    fb.textContent = book.title;
    cover.appendChild(fb);
  }
  const st = STATUS[book.status] || STATUS.wishlist;
  const badge = document.createElement('span');
  badge.className = 'status-badge status-' + st.cls;
  badge.textContent = st.label;
  cover.appendChild(badge);

  const pct = book.pages ? Math.min(100, Math.round(((book.lastPage || 0) / book.pages) * 100)) : 0;
  if (book.status === 'reading' && pct > 0) {
    const bar = document.createElement('div');
    bar.className = 'cover-progress';
    const fill = document.createElement('i');
    fill.style.width = pct + '%';
    bar.appendChild(fill);
    cover.appendChild(bar);
  }

  const body = document.createElement('div');
  body.className = 'card-body';
  const h3 = document.createElement('h3');
  h3.className = 'card-title';
  h3.textContent = book.title;
  body.appendChild(h3);
  if (book.author) {
    const p = document.createElement('p');
    p.className = 'card-author';
    p.textContent = book.author;
    body.appendChild(p);
  }
  const note = document.createElement('p');
  if (book.note) {
    note.className = 'card-note';
    note.textContent = book.note;
  } else {
    note.className = 'card-note missing';
    note.textContent = 'لسه مفيش ملاحظة — اضغط تعديل واكتب سطر.';
  }
  body.appendChild(note);

  if ((book.tags || []).length) {
    const tagWrap = document.createElement('div');
    tagWrap.className = 'card-tags';
    (book.tags || []).slice(0, 3).forEach((t) => {
      const s = document.createElement('span');
      s.className = 'mini-tag';
      s.textContent = t;
      tagWrap.appendChild(s);
    });
    if (book.tags.length > 3) {
      const more = document.createElement('span');
      more.className = 'mini-tag more';
      more.textContent = '+' + arNum(book.tags.length - 3);
      tagWrap.appendChild(more);
    }
    body.appendChild(tagWrap);
  }

  openBtn.append(cover, body);
  openBtn.addEventListener('click', () => openPrivateBook(book));
  card.appendChild(openBtn);

  const foot = document.createElement('div');
  foot.className = 'card-foot';
  const meta = document.createElement('span');
  meta.textContent = book.status === 'reading' && book.lastPage
    ? `صفحة ${arNum(book.lastPage)} من ${arNum(book.pages)}`
    : `${arNum(book.pages)} صفحة · ${fmtSize(book.size)}`;
  foot.appendChild(meta);

  const actions = document.createElement('div');
  actions.className = 'card-actions';
  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'mini-btn';
  editBtn.title = 'تعديل';
  editBtn.setAttribute('aria-label', 'تعديل ' + book.title);
  editBtn.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M4 20h4l10-10a2.8 2.8 0 0 0-4-4L4 16z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" fill="none"/></svg>';
  editBtn.addEventListener('click', (e) => { e.stopPropagation(); openEdit(book); });
  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'mini-btn danger';
  delBtn.title = 'حذف';
  delBtn.setAttribute('aria-label', 'حذف ' + book.title);
  delBtn.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M5 7h14M9 7V5h6v2M7 7l1 12h8l1-12" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>';
  delBtn.addEventListener('click', (e) => { e.stopPropagation(); confirmDelete(book); });
  actions.append(editBtn, delBtn);
  foot.appendChild(actions);
  card.appendChild(foot);
  return card;
}

/* ---------- adding files ---------- */
function filenameToTitle(name) {
  return name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').replace(/\s*-\s*/g, ' - ').replace(/\s+/g, ' ').trim();
}
async function renderCoverBlob(doc) {
  const page = await doc.getPage(1);
  const base = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: 420 / base.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width);
  canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  page.cleanup();
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.82));
}
async function processPdf(file) {
  const buf = await file.arrayBuffer();
  const doc = await pdfjsLib.getDocument({ data: buf.slice(0), ...PDF_OPTS }).promise;
  let info = {};
  try { const m = await doc.getMetadata(); info = m?.info || {}; } catch (_) {}
  const title = String(info.Title || '').trim() || filenameToTitle(file.name);
  const author = String(info.Author || '').trim();
  const pages = doc.numPages;
  let cover = null;
  try { cover = await renderCoverBlob(doc); } catch (err) { console.warn('cover failed', err); }
  await doc.destroy();
  const book = {
    id: uid(), title, author, tags: [], status: 'wishlist', note: '', quote: '',
    pages, lastPage: 0, addedAt: Date.now(), lastReadAt: 0,
    fileName: file.name, size: file.size, cover,
  };
  await dbPut('files', file, book.id);
  await saveMyBook(book);
  return book;
}
let addQueue = Promise.resolve();
function addFiles(fileList) {
  const files = [...fileList].filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
  if (!files.length) { toast('الملف ده مش PDF. ارفع ملفات PDF بس.', { error: true }); return; }
  const job = async () => {
    if (currentView() !== 'shelf') location.hash = '#/shelf';
    const bar = toast(`بيتضاف ١ من ${arNum(files.length)}…`, { duration: 0 });
    const added = [];
    for (let i = 0; i < files.length; i++) {
      bar.firstChild.textContent = `بيتضاف ${arNum(i + 1)} من ${arNum(files.length)}: ${files[i].name}`;
      try {
        const book = await processPdf(files[i]);
        state.myBooks.unshift(book);
        added.push(book);
      } catch (err) {
        console.error(err);
        toast(`مش قادر أفتح "${files[i].name}". يمكن الملف تالف أو محمي بكلمة سر.`, { error: true, duration: 7000 });
      }
    }
    bar.remove();
    if (!added.length) return;
    renderShelf();
    requestPersist();
    const last = added[added.length - 1];
    toast(added.length === 1 ? `«${last.title}» اتضاف لمكتبتك` : `${arNum(added.length)} كتب اتضافت لمكتبتك`,
      { action: 'تعديل', onAction: () => openEdit(last), duration: 7000 });
  };
  addQueue = addQueue.then(job).catch((e) => console.error(e));
  return addQueue;
}
async function requestPersist() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch (_) {}
}
async function updateStorageInfo() {
  const el = $('#storageInfo');
  if (!el) return;
  try {
    if (!navigator.storage?.estimate) return;
    const { usage } = await navigator.storage.estimate();
    el.textContent = usage ? `المساحة المستخدمة على جهازك: ${fmtSize(usage)}.` : '';
  } catch (_) {}
}

/* ---------- edit modal ---------- */
function openEdit(book) {
  state.editing = book;
  $('#fTitle').value = book.title || '';
  $('#fAuthor').value = book.author || '';
  $('#fNote').value = book.note || '';
  $('#fQuote').value = book.quote || '';
  $('#fTags').value = (book.tags || []).join('، ');
  setFormStatus(book.status || 'wishlist');
  $('#modal').hidden = false;
  $('#fTitle').focus({ preventScroll: true });
}
function setFormStatus(status) {
  $$('#fStatus button').forEach((b) => b.classList.toggle('is-active', b.dataset.status === status));
}
function closeEdit() { $('#modal').hidden = true; state.editing = null; }
function parseTags(value) {
  return [...new Set(String(value || '').split(/[,،\n]+/).map((t) => t.trim()).filter(Boolean))].slice(0, 12);
}
async function saveEdit(e) {
  e.preventDefault();
  const book = state.editing;
  if (!book) return;
  book.title = $('#fTitle').value.trim() || book.title;
  book.author = $('#fAuthor').value.trim();
  book.note = $('#fNote').value.trim();
  book.quote = $('#fQuote').value.trim();
  book.tags = parseTags($('#fTags').value);
  const active = $('#fStatus button.is-active');
  book.status = active ? active.dataset.status : book.status;
  await saveMyBook(book);
  closeEdit();
  renderShelf();
  toast('اتحفظ');
  if (readerState.book && readerState.book.id === book.id) {
    readerState.book = book;
    $('#rTitle').textContent = book.title;
    $('#rAuthor').textContent = book.author || '';
  }
}
async function deleteBook(book) {
  await dbDel('books', book.id);
  await dbDel('files', book.id);
  const url = state.coverURLs.get(book.id);
  if (url) { URL.revokeObjectURL(url); state.coverURLs.delete(book.id); }
  state.myBooks = state.myBooks.filter((b) => b.id !== book.id);
  if (state.editing && state.editing.id === book.id) closeEdit();
  renderShelf();
  toast(`«${book.title}» اتمسح`);
}
function confirmDelete(book) {
  const el = toast(`حذف «${book.title}» نهائي؟`, { action: 'أيوه، امسح', duration: 6000, onAction: () => deleteBook(book) });
  el.classList.add('err');
}

/* ---------- reader ---------- */
const readerState = { kind: null, book: null, doc: null, page: 1, zoom: 1, fitScale: 1, fitMode: 'page', task: null, saveTimer: null };

function openPublicBook(book) {
  openReader({ kind: 'public', book, title: book.title, author: book.author, source: { url: book.file }, pages: book.pages });
}
function openPublicFile(w) {
  openReader({ kind: 'public', book: { id: w.id, title: w.title, author: w.author }, title: w.title, author: w.author, source: { url: w.file }, pages: w.pages });
}
function openPrivateBook(book) {
  openReader({ kind: 'private', book, title: book.title, author: book.author, source: { id: book.id }, pages: book.pages });
}

async function openReader({ kind, book, title, author, source, pages }) {
  const reader = $('#reader');
  reader.hidden = false;
  document.body.style.overflow = 'hidden';
  readerState.kind = kind;
  readerState.book = book;
  const saved = kind === 'public' ? (progress.get(book.id)?.page || 1) : (book.lastPage || 1);
  readerState.page = Math.min(Math.max(1, saved), pages || 1);
  readerState.zoom = 1;
  readerState.fitMode = 'page';
  updateFitLabel();
  $('#rTitle').textContent = title;
  $('#rAuthor').textContent = author || '';
  $('#rPages').textContent = arNum(pages || '—');
  $('#rPageInput').value = readerState.page;
  $('#rSlider').max = pages || 1;
  $('#rLoading').hidden = false;
  $('#rEdit').hidden = kind !== 'private';
  setReaderTheme(localStorage.getItem('ba-rtheme') || 'day');

  try {
    if (readerState.doc) { try { readerState.doc.destroy(); } catch (_) {} readerState.doc = null; }
    let docSource;
    if (kind === 'public') {
      docSource = { url: source.url, ...PDF_OPTS };
    } else {
      const blob = await dbGet('files', source.id);
      if (!blob) throw new Error('file missing');
      docSource = { data: await blob.arrayBuffer(), ...PDF_OPTS };
    }
    readerState.doc = await pdfjsLib.getDocument(docSource).promise;
    $('#rPages').textContent = arNum(readerState.doc.numPages);
    $('#rSlider').max = readerState.doc.numPages;
    await renderPage(readerState.page, { resume: readerState.page > 1 });
  } catch (err) {
    console.error(err);
    $('#rLoading').hidden = true;
    toast('مش قادر أفتح الكتاب ده.', { error: true });
    closeReader();
  }
}

function closeReader() {
  flushPageSave();
  $('#reader').hidden = true;
  document.body.style.overflow = '';
  if (readerState.doc) { try { readerState.doc.destroy(); } catch (_) {} }
  readerState.doc = null;
  readerState.book = null;
  readerState.kind = null;
  if (currentView() === 'shelf') renderShelf();
  else if (currentView() === 'book') renderBookDetail(parseRoute().id);
}
function setReaderTheme(t) {
  $('#reader').dataset.rtheme = t;
  $$('#rThemes button').forEach((b) => b.classList.toggle('is-active', b.dataset.rtheme === t));
  localStorage.setItem('ba-rtheme', t);
}
async function renderPage(num, opts = {}) {
  const doc = readerState.doc;
  if (!doc) return;
  const n = Math.min(Math.max(1, num), doc.numPages);
  readerState.page = n;
  const stage = $('#rStage');
  const page = await doc.getPage(n);
  const base = page.getViewport({ scale: 1 });
  const availW = Math.max(200, stage.clientWidth - 44);
  const availH = Math.max(240, stage.clientHeight - 44);
  readerState.fitScale = readerState.fitMode === 'page'
    ? Math.min(availW / base.width, availH / base.height)
    : availW / base.width;
  const scale = readerState.fitScale * readerState.zoom;
  const vp = page.getViewport({ scale });
  const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1.5), 2.5);
  const canvas = $('#rCanvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  canvas.width = Math.round(vp.width * dpr);
  canvas.height = Math.round(vp.height * dpr);
  canvas.style.width = Math.round(vp.width) + 'px';
  canvas.style.height = Math.round(vp.height) + 'px';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (readerState.task) { try { readerState.task.cancel(); } catch (_) {} readerState.task = null; }
  $('#rLoading').hidden = false;
  const task = page.render({ canvasContext: ctx, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
  readerState.task = task;
  try { await task.promise; } catch (err) { if (err?.name !== 'RenderingCancelledException') console.warn(err); }
  readerState.task = null;
  page.cleanup();
  $('#rLoading').hidden = true;
  stage.scrollTop = 0;
  $('#rPageInput').value = n;
  $('#rSlider').value = n;
  const pct = doc.numPages ? Math.round((n / doc.numPages) * 100) : 0;
  $('#rProgressTxt').textContent = `${arNum(pct)}٪`;
  $('#rPrev').disabled = n <= 1;
  $('#rNext').disabled = n >= doc.numPages;
  $('#rZoomVal').textContent = `${arNum(Math.round(readerState.zoom * 100))}٪`;
  const book = readerState.book;
  if (readerState.kind === 'private') {
    book.lastPage = n;
    book.lastReadAt = Date.now();
    if (book.status === 'wishlist' && n > 1) book.status = 'reading';
  } else {
    progress.set(book.id, n, doc.numPages);
  }
  schedulePageSave();
  if (opts.resume) toast(`رجعتلك لصفحة ${arNum(n)}`, { duration: 2600 });
}
function schedulePageSave() {
  clearTimeout(readerState.saveTimer);
  readerState.saveTimer = setTimeout(flushPageSave, 400);
}
function flushPageSave() {
  clearTimeout(readerState.saveTimer);
  const book = readerState.book;
  if (!book) return;
  if (readerState.kind === 'private') {
    book.lastPage = readerState.page;
    book.lastReadAt = Date.now();
    saveMyBook(book).catch((e) => console.warn(e));
  } else {
    progress.set(book.id, readerState.page, readerState.doc?.numPages || book.pages);
  }
}
function goPage(delta) {
  if (!readerState.doc) return;
  const next = readerState.page + delta;
  if (next < 1 || next > readerState.doc.numPages) return;
  renderPage(next);
}
function updateFitLabel() {
  const b = $('#rFit');
  if (!b) return;
  b.textContent = readerState.fitMode === 'page' ? 'ملء العرض' : 'عرض الصفحة';
}
function setZoom(z) {
  readerState.zoom = Math.min(4, Math.max(0.5, z));
  renderPage(readerState.page);
}
function toggleFullscreen() {
  const el = document.documentElement;
  if (!document.fullscreenElement) (el.requestFullscreen || el.webkitRequestFullscreen || (() => {})).call(el);
  else (document.exitFullscreen || document.webkitExitFullscreen || (() => {})).call(document);
}

/* ---------- export / import ---------- */
const blobToBase64 = (blob) => new Promise((resolve, reject) => {
  const fr = new FileReader();
  fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
  fr.onerror = () => reject(fr.error);
  fr.readAsDataURL(blob);
});
const base64ToBlob = (b64, type) => {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
};
async function exportArchive() {
  if (!state.myBooks.length) { toast('مكتبتك فاضية، مفيش حاجة تتصدّر.', { error: true }); return; }
  const el = toast('بجهّز ملف النسخة الاحتياطية…', { duration: 0 });
  try {
    const out = { app: 'book-archive', version: 1, exportedAt: new Date().toISOString(), books: [] };
    for (let i = 0; i < state.myBooks.length; i++) {
      const book = state.myBooks[i];
      el.firstChild.textContent = `بجهّز ${arNum(i + 1)} من ${arNum(state.myBooks.length)}…`;
      const blob = await dbGet('files', book.id);
      if (!blob) continue;
      out.books.push({
        ...book,
        cover: book.cover ? await blobToBase64(book.cover) : null,
        coverType: book.cover?.type || 'image/jpeg',
        file: await blobToBase64(blob),
        fileType: 'application/pdf',
      });
    }
    const json = JSON.stringify(out);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    a.href = url; a.download = `archive-${stamp}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    el.remove();
    toast(`النسخة جاهزة: ${arNum(out.books.length)} كتاب في ملف واحد (${fmtSize(json.length)})`);
  } catch (err) {
    console.error(err); el.remove();
    toast('التصدير فشل. جرّب تاني.', { error: true });
  }
}
async function importArchive(file) {
  const el = toast('بقرا الملف…', { duration: 0 });
  try {
    const data = JSON.parse(await file.text());
    if (!data || !Array.isArray(data.books)) throw new Error('bad file');
    let added = 0, replaced = 0;
    for (let i = 0; i < data.books.length; i++) {
      const b = data.books[i];
      if (!b || !b.file) continue;
      el.firstChild.textContent = `بيرجع ${arNum(i + 1)} من ${arNum(data.books.length)}…`;
      const exists = state.myBooks.find((x) => x.id === b.id);
      const id = b.id || uid();
      const pdf = base64ToBlob(b.file, b.fileType || 'application/pdf');
      const cover = b.cover ? base64ToBlob(b.cover, b.coverType || 'image/jpeg') : null;
      const book = {
        id, title: b.title || 'بدون عنوان', author: b.author || '',
        tags: Array.isArray(b.tags) ? b.tags : [], status: STATUS[b.status] ? b.status : 'wishlist',
        note: b.note || '', quote: b.quote || '',
        pages: b.pages || 0, lastPage: b.lastPage || 0,
        addedAt: b.addedAt || Date.now(), lastReadAt: b.lastReadAt || 0,
        fileName: b.fileName || `${b.title || 'book'}.pdf`, size: b.size || pdf.size, cover,
      };
      await dbPut('files', pdf, id);
      await saveMyBook(book);
      if (exists) {
        const idx = state.myBooks.findIndex((x) => x.id === id);
        state.myBooks[idx] = book;
        const old = state.coverURLs.get(id);
        if (old) { URL.revokeObjectURL(old); state.coverURLs.delete(id); }
        replaced++;
      } else { state.myBooks.push(book); added++; }
    }
    el.remove();
    renderShelf();
    toast(`خلص الاستيراد: ${arNum(added)} كتاب جديد` + (replaced ? ` و${arNum(replaced)} اتحدّث` : ''));
  } catch (err) {
    console.error(err); el.remove();
    toast('الملف ده مش نسخة احتياطية صالحة.', { error: true });
  }
}

/* ---------- drag & drop ---------- */
let dragDepth = 0;
function setupDnD() {
  const overlay = $('#dropOverlay');
  const isFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!isFiles(e)) return;
    e.preventDefault(); dragDepth++; overlay.classList.add('is-on');
  });
  window.addEventListener('dragover', (e) => {
    if (!isFiles(e)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', (e) => {
    if (!isFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) overlay.classList.remove('is-on');
  });
  window.addEventListener('drop', (e) => {
    if (!isFiles(e)) return;
    e.preventDefault(); dragDepth = 0; overlay.classList.remove('is-on');
    if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
  });
}

/* ---------- wiring ---------- */
function wire() {
  $('#themeBtn').addEventListener('click', () => applyTheme(state.theme === 'night' ? 'day' : 'night'));
  window.addEventListener('hashchange', route);

  const openPicker = () => $('#fileInput').click();
  $('#addBtn').addEventListener('click', openPicker);
  $('#addBtn2').addEventListener('click', openPicker);
  $('#fileInput').addEventListener('change', (e) => {
    if (e.target.files?.length) addFiles(e.target.files);
    e.target.value = '';
  });
  $('#exportBtn').addEventListener('click', exportArchive);
  $('#importBtn').addEventListener('click', () => $('#importInput').click());
  $('#importInput').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (f) importArchive(f);
    e.target.value = '';
  });

  const search = $('#searchInput');
  let t;
  search.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(() => { state.q = search.value; renderShelf(); }, 140);
  });
  $('#searchClear').addEventListener('click', () => { search.value = ''; state.q = ''; renderShelf(); search.focus(); });
  $$('#statusChips .chip').forEach((chip) => chip.addEventListener('click', () => { state.status = chip.dataset.status; renderShelf(); }));
  $('#sortSelect').addEventListener('change', (e) => { state.sort = e.target.value; renderShelf(); });
  $('#resetFilters').addEventListener('click', () => {
    state.q = ''; state.status = 'all'; state.tag = null;
    $('#searchInput').value = '';
    renderShelf();
  });

  $('#editForm').addEventListener('submit', saveEdit);
  $('#cancelEdit').addEventListener('click', closeEdit);
  $$('#fStatus button').forEach((b) => b.addEventListener('click', () => setFormStatus(b.dataset.status)));
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeEdit(); });
  $('#deleteBook').addEventListener('click', () => {
    if (state.editing) { const b = state.editing; closeEdit(); confirmDelete(b); }
  });

  $('#rClose').addEventListener('click', closeReader);
  $('#rPrev').addEventListener('click', () => goPage(-1));
  $('#rNext').addEventListener('click', () => goPage(1));
  $('#rZoomIn').addEventListener('click', () => setZoom(readerState.zoom * 1.2));
  $('#rZoomOut').addEventListener('click', () => setZoom(readerState.zoom / 1.2));
  $('#rFit').addEventListener('click', () => {
    readerState.zoom = 1;
    readerState.fitMode = readerState.fitMode === 'page' ? 'width' : 'page';
    updateFitLabel();
    renderPage(readerState.page);
  });
  $('#rPageInput').addEventListener('change', (e) => {
    const v = parseInt(e.target.value, 10);
    if (!Number.isNaN(v)) renderPage(v);
  });
  $('#rSlider').addEventListener('input', (e) => {
    const v = parseInt(e.target.value, 10);
    if (!Number.isNaN(v) && v !== readerState.page) renderPage(v);
  });
  $$('#rThemes button').forEach((b) => b.addEventListener('click', () => setReaderTheme(b.dataset.rtheme)));
  $('#rEdit').addEventListener('click', () => { if (readerState.book && readerState.kind === 'private') openEdit(readerState.book); });
  $('#rFull').addEventListener('click', toggleFullscreen);

  document.addEventListener('keydown', (e) => {
    if (!$('#modal').hidden) { if (e.key === 'Escape') closeEdit(); return; }
    if ($('#reader').hidden) {
      if (e.key === '/' && document.activeElement !== search && currentView() === 'shelf') { e.preventDefault(); search.focus(); }
      return;
    }
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') { if (e.key === 'Escape') e.target.blur(); return; }
    switch (e.key) {
      case 'ArrowLeft': case 'ArrowDown': case 'PageDown': case ' ':
        e.preventDefault(); goPage(1); break;
      case 'ArrowRight': case 'ArrowUp': case 'PageUp':
        e.preventDefault(); goPage(-1); break;
      case 'Home': e.preventDefault(); renderPage(1); break;
      case 'End': e.preventDefault(); if (readerState.doc) renderPage(readerState.doc.numPages); break;
      case '+': case '=': e.preventDefault(); setZoom(readerState.zoom * 1.2); break;
      case '-': case '_': e.preventDefault(); setZoom(readerState.zoom / 1.2); break;
      case 'f': case 'F': e.preventDefault(); toggleFullscreen(); break;
      case 'Escape': closeReader(); break;
    }
  });

  let touchX = null, touchY = null;
  const stage = $('#rStage');
  stage.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    touchX = e.touches[0].clientX; touchY = e.touches[0].clientY;
  }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (touchX === null) return;
    const t2 = e.changedTouches[0];
    const dx = t2.clientX - touchX, dy = t2.clientY - touchY;
    touchX = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) goPage(1); else goPage(-1);
    }
  }, { passive: true });

  let rt;
  window.addEventListener('resize', () => {
    if ($('#reader').hidden) return;
    clearTimeout(rt);
    rt = setTimeout(() => renderPage(readerState.page), 180);
  });

  setupDnD();
}

/* ---------- boot ---------- */
async function boot() {
  applyTheme(state.theme);
  wire();
  await Promise.all([loadPublic(), loadShelf()]);
  route();
  document.body.dataset.ready = '1';
}
boot().catch((err) => {
  console.error(err);
  toast('في مشكلة في تحميل الصفحة. جرّب تعمل تحديث.', { error: true, duration: 0 });
});
