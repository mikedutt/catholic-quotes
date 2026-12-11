const express = require('express');
const db = require('../db');

const router = express.Router();

const str = (v) => (typeof v === 'string' ? v : '');

function filtersFrom(query) {
  return {
    saint: str(query.saint), order: str(query.order), theme: str(query.theme),
    keyword: str(query.keyword), tag: str(query.tag), q: str(query.q).slice(0, 200),
    sort: str(query.sort), page: str(query.page),
  };
}

// Data for the filter dropdowns on any quote listing.
function filterOptions() {
  return {
    saints: db.listSaints().filter((s) => s.count > 0),
    themes: db.listTerms('themes', { minCount: 1 }),
    orders: db.listOrders().filter((o) => o.count > 0),
  };
}

// One renderer for /quotes and every browse page (saint, theme, order, keyword, tag).
function renderList(res, { heading, filters, chips, chipsTitle, basePath, fixed = null }) {
  const result = db.listQuotes(filters);
  res.render('quotes', {
    title: heading ? heading.title : 'All quotes',
    heading, filters, result, chips, chipsTitle, basePath, fixed,
    options: filterOptions(),
  });
}

router.get('/', (req, res) => {
  res.render('home', {
    title: 'Words of the Saints',
    qotd: db.quoteOfTheDay(),
    recent: db.listQuotes({ perPage: 6 }).quotes,
    keywords: db.popularKeywords(30),
    themes: db.listTerms('themes', { minCount: 1 }),
    saints: db.listSaints().filter((s) => s.count > 0).slice(0, 12),
    orders: db.listOrders().filter((o) => o.count > 0),
  });
});

router.get('/quotes', (req, res) => {
  const filters = filtersFrom(req.query);
  const chips = filters.keyword ? db.coKeywords(filters.keyword) : db.popularKeywords(20);
  renderList(res, {
    filters, chips, basePath: '/quotes',
    chipsTitle: filters.keyword ? 'Often found with' : 'Explore by keyword',
  });
});

router.get('/quotes/random', (req, res) => {
  const q = db.randomQuote();
  res.redirect(q ? `/quotes/${q.id}` : '/');
});

router.get('/quotes/:id', (req, res, next) => {
  const quote = db.getQuote(Number(req.params.id));
  if (!quote) return next();
  res.render('quote', {
    title: quote.saint_name ? `${quote.saint_name}: “${quote.text.slice(0, 60)}…”` : 'Quote',
    quote, related: db.relatedQuotes(quote.id, 6),
  });
});

// Browse pages: index + detail for each grouping.
const BROWSE = {
  saints: {
    table: 'saints', param: 'saint', title: 'Saints',
    list: () => db.listSaints().filter((s) => s.count > 0),
    heading: (s) => ({
      kind: 'Saint', title: s.name, body: s.bio,
      meta: [s.years, s.feast_day && `Feast: ${s.feast_day}`].filter(Boolean),
      link: s.order_slug && { href: `/orders/${s.order_slug}`, text: s.order_name },
    }),
  },
  themes: {
    table: 'themes', param: 'theme', title: 'Themes',
    list: () => db.listTerms('themes', { minCount: 1 }),
    heading: (t) => ({ kind: 'Theme', title: t.name, body: t.description }),
  },
  orders: {
    table: 'religious_orders', param: 'order', title: 'Religious orders',
    list: () => db.listOrders().filter((o) => o.count > 0),
    heading: (o) => ({ kind: 'Religious order', title: o.name, body: o.description, saints: db.saintsInOrder(o.id) }),
  },
  keywords: {
    table: 'keywords', param: 'keyword', title: 'Keywords',
    list: () => db.listTerms('keywords', { minCount: 1 }),
    heading: (k) => ({ kind: 'Keyword', title: k.name }),
  },
  tags: {
    table: 'tags', param: 'tag', title: 'Tags',
    list: () => db.listTerms('tags', { minCount: 1 }),
    heading: (t) => ({ kind: 'Tag', title: t.name }),
  },
};

for (const [section, cfg] of Object.entries(BROWSE)) {
  router.get(`/${section}`, (req, res) => {
    res.render('browse', { title: cfg.title, section, items: cfg.list() });
  });

  router.get(`/${section}/:slug`, (req, res, next) => {
    const item = db.getBySlug(cfg.table, req.params.slug);
    if (!item) return next();
    const filters = { ...filtersFrom(req.query), [cfg.param]: item.slug };
    const chips = cfg.param === 'keyword' ? db.coKeywords(item.slug) : db.keywordsFor(cfg.param, item.slug);
    renderList(res, {
      heading: cfg.heading(item), filters, chips, basePath: `/${section}/${item.slug}`, fixed: cfg.param,
      chipsTitle: cfg.param === 'keyword' ? 'Often found with' : 'Keywords in these quotes',
    });
  });
}

module.exports = router;
