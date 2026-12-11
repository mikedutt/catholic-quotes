const express = require('express');
const crypto = require('crypto');
const db = require('../db');

const router = express.Router();

// ---------- Session, CSRF and login ----------

router.use((req, res, next) => {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  res.locals.csrf = req.session.csrf;
  res.locals.admin = true;
  res.locals.flash = req.session.flash;
  delete req.session.flash;
  res.set('Cache-Control', 'no-store');
  next();
});

router.use((req, res, next) => {
  if (req.method !== 'POST') return next();
  const token = String(req.body?._csrf || '');
  const ok = token.length === req.session.csrf.length &&
    crypto.timingSafeEqual(Buffer.from(token), Buffer.from(req.session.csrf));
  if (!ok) return res.status(403).send('Invalid form token. Go back, reload the page and try again.');
  next();
});

const flash = (req, type, text) => { req.session.flash = { type, text }; };

// Simple brute-force protection: 10 failed logins per IP per 15 minutes.
const attempts = new Map();
function tooManyAttempts(ip) {
  const now = Date.now();
  const rec = attempts.get(ip);
  if (!rec || now - rec.start > 15 * 60 * 1000) return false;
  return rec.count >= 10;
}
function recordFailure(ip) {
  const now = Date.now();
  const rec = attempts.get(ip);
  if (!rec || now - rec.start > 15 * 60 * 1000) attempts.set(ip, { start: now, count: 1 });
  else rec.count += 1;
}

function passwordMatches(input) {
  const a = crypto.createHash('sha256').update(String(input || '')).digest();
  const b = crypto.createHash('sha256').update(process.env.ADMIN_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}

router.get('/login', (req, res) => {
  if (req.session.isAdmin) return res.redirect('/admin');
  res.render('admin/login', { title: 'Admin sign in', error: null });
});

router.post('/login', (req, res) => {
  if (tooManyAttempts(req.ip)) {
    return res.status(429).render('admin/login', { title: 'Admin sign in', error: 'Too many attempts. Try again in 15 minutes.' });
  }
  if (!passwordMatches(req.body.password)) {
    recordFailure(req.ip);
    return res.status(401).render('admin/login', { title: 'Admin sign in', error: 'Incorrect password.' });
  }
  attempts.delete(req.ip);
  req.session.regenerate((err) => {
    if (err) throw err;
    req.session.isAdmin = true;
    res.redirect('/admin');
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

router.use((req, res, next) => {
  if (!req.session.isAdmin) return res.redirect('/admin/login');
  next();
});

// ---------- Quotes ----------

router.get('/', (req, res) => {
  const str = (v) => (typeof v === 'string' ? v : '');
  const filters = {
    q: str(req.query.q), saint: str(req.query.saint), theme: str(req.query.theme),
    sort: str(req.query.sort) || 'newest', page: str(req.query.page), perPage: 50, includeUnpublished: true,
  };
  res.render('admin/quotes', {
    title: 'Quotes', filters, result: db.listQuotes(filters), stats: db.stats(),
    saints: db.listEntity('saints'), themes: db.listEntity('themes'),
  });
});

function quoteFormData(quote = null, body = null) {
  return {
    quote, body,
    saints: db.listEntity('saints'),
    themes: db.listEntity('themes'),
    allKeywords: db.listEntity('keywords').map((k) => k.name),
    allTags: db.listEntity('tags').map((t) => t.name),
  };
}

router.get('/quotes/new', (req, res) => {
  res.render('admin/quote-form', { title: 'New quote', error: null, ...quoteFormData() });
});

router.get('/quotes/:id/edit', (req, res, next) => {
  const quote = db.getQuote(Number(req.params.id), { includeUnpublished: true });
  if (!quote) return next();
  res.render('admin/quote-form', { title: 'Edit quote', error: null, ...quoteFormData(quote) });
});

function handleQuoteSave(req, res, id) {
  try {
    const savedId = db.saveQuote(id, req.body);
    flash(req, 'ok', id ? 'Quote updated.' : 'Quote added.');
    res.redirect(req.body.next === 'new' ? '/admin/quotes/new' : `/admin/quotes/${savedId}/edit`);
  } catch (err) {
    const quote = id ? db.getQuote(id, { includeUnpublished: true }) : null;
    res.status(400).render('admin/quote-form', { title: id ? 'Edit quote' : 'New quote', error: err.message, ...quoteFormData(quote, req.body) });
  }
}

router.post('/quotes', (req, res) => handleQuoteSave(req, res, null));
router.post('/quotes/:id', (req, res) => handleQuoteSave(req, res, Number(req.params.id)));

router.post('/quotes/:id/delete', (req, res) => {
  db.deleteQuote(Number(req.params.id));
  flash(req, 'ok', 'Quote deleted.');
  res.redirect('/admin');
});

// ---------- Saints, orders, themes, keywords, tags ----------

function entityGuard(req, res, next) {
  if (!db.ENTITIES[req.params.kind]) return res.status(404).render('404', { title: 'Not found' });
  next();
}

function renderEntities(res, kind, { error = null, body = null, editing = null } = {}) {
  res.render('admin/entities', {
    title: db.ENTITIES[kind].label, kind, entity: db.ENTITIES[kind],
    items: db.listEntity(kind), orders: db.listEntity('orders'), error, body, editing,
  });
}

router.get('/:kind', entityGuard, (req, res) => renderEntities(res, req.params.kind));

router.get('/:kind/:id/edit', entityGuard, (req, res, next) => {
  const editing = db.getEntity(req.params.kind, Number(req.params.id));
  if (!editing) return next();
  renderEntities(res, req.params.kind, { editing });
});

router.post('/:kind', entityGuard, (req, res) => {
  try {
    db.saveEntity(req.params.kind, null, req.body);
    flash(req, 'ok', `${db.ENTITIES[req.params.kind].singular} added.`);
    res.redirect(`/admin/${req.params.kind}`);
  } catch (err) {
    res.status(400);
    renderEntities(res, req.params.kind, { error: err.message, body: req.body });
  }
});

router.post('/:kind/:id', entityGuard, (req, res) => {
  const id = Number(req.params.id);
  try {
    db.saveEntity(req.params.kind, id, req.body);
    flash(req, 'ok', `${db.ENTITIES[req.params.kind].singular} updated.`);
    res.redirect(`/admin/${req.params.kind}`);
  } catch (err) {
    res.status(400);
    renderEntities(res, req.params.kind, { error: err.message, editing: { id, ...req.body } });
  }
});

router.post('/:kind/:id/delete', entityGuard, (req, res) => {
  const { kind } = req.params;
  const e = db.ENTITIES[kind];
  const item = db.getEntity(kind, Number(req.params.id));
  if (item) {
    const count = db.db.prepare(e.countSql).get(item.id).n;
    if (kind === 'saints' && count > 0) {
      flash(req, 'error', `“${item.name}” still has ${count} quote(s). Reassign or delete them first.`);
      return res.redirect(`/admin/${kind}`);
    }
    db.deleteEntity(kind, item.id);
    flash(req, 'ok', `Deleted “${item.name}”${count ? ` (removed from ${count} ${e.countLabel})` : ''}.`);
  }
  res.redirect(`/admin/${kind}`);
});

module.exports = router;
