// Read-only JSON API, e.g. for a future mobile app or widget.
const express = require('express');
const db = require('../db');

const router = express.Router();
const str = (v) => (typeof v === 'string' ? v : '');

const shape = (q) => ({
  id: q.id,
  text: q.text,
  source: q.source || null,
  saint: q.saint_slug ? { name: q.saint_name, slug: q.saint_slug } : null,
  order: q.order_slug ? { name: q.order_name, slug: q.order_slug } : null,
  themes: q.themes.map(({ name, slug }) => ({ name, slug })),
  keywords: q.keywords.map(({ name, slug }) => ({ name, slug })),
  tags: q.tags.map(({ name, slug }) => ({ name, slug })),
  url: `/quotes/${q.id}`,
});

router.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  next();
});

router.get('/quotes', (req, res) => {
  const r = db.listQuotes({
    saint: str(req.query.saint), order: str(req.query.order), theme: str(req.query.theme),
    keyword: str(req.query.keyword), tag: str(req.query.tag), q: str(req.query.q).slice(0, 200),
    sort: str(req.query.sort), page: str(req.query.page), perPage: str(req.query.per_page),
  });
  res.json({ total: r.total, page: r.page, pages: r.pages, per_page: r.perPage, quotes: r.quotes.map(shape) });
});

router.get('/quotes/today', (req, res) => {
  const q = db.quoteOfTheDay();
  q ? res.json(shape(q)) : res.status(404).json({ error: 'No quotes yet' });
});

router.get('/quotes/random', (req, res) => {
  const q = db.randomQuote();
  q ? res.json(shape(q)) : res.status(404).json({ error: 'No quotes yet' });
});

router.get('/quotes/:id', (req, res) => {
  const q = db.getQuote(Number(req.params.id));
  if (!q) return res.status(404).json({ error: 'Not found' });
  res.json({ ...shape(q), related: db.relatedQuotes(q.id, 6).map(shape) });
});

router.get('/saints', (req, res) => res.json(db.listSaints().map(({ name, slug, feast_day, years, order_name, order_slug, count }) =>
  ({ name, slug, feast_day, years, order: order_slug ? { name: order_name, slug: order_slug } : null, count }))));
router.get('/orders', (req, res) => res.json(db.listOrders().map(({ name, slug, description, count }) => ({ name, slug, description, count }))));
router.get('/themes', (req, res) => res.json(db.listTerms('themes').map(({ name, slug, description, count }) => ({ name, slug, description, count }))));
router.get('/keywords', (req, res) => res.json(db.listTerms('keywords', { minCount: 1 }).map(({ name, slug, count }) => ({ name, slug, count }))));
router.get('/tags', (req, res) => res.json(db.listTerms('tags', { minCount: 1 }).map(({ name, slug, count }) => ({ name, slug, count }))));

router.use((req, res) => res.status(404).json({ error: 'Not found' }));

module.exports = router;
