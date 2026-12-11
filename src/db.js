// Data layer: SQLite via Node's built-in node:sqlite module (no native build step).
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'quotes.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');

db.exec(`
CREATE TABLE IF NOT EXISTS religious_orders (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS saints (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  feast_day TEXT NOT NULL DEFAULT '',
  years TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  order_id INTEGER REFERENCES religious_orders(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS themes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS keywords (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS quotes (
  id INTEGER PRIMARY KEY,
  text TEXT NOT NULL,
  saint_id INTEGER REFERENCES saints(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS quote_themes (
  quote_id INTEGER NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  theme_id INTEGER NOT NULL REFERENCES themes(id) ON DELETE CASCADE,
  PRIMARY KEY (quote_id, theme_id)
);
CREATE TABLE IF NOT EXISTS quote_keywords (
  quote_id INTEGER NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  keyword_id INTEGER NOT NULL REFERENCES keywords(id) ON DELETE CASCADE,
  PRIMARY KEY (quote_id, keyword_id)
);
CREATE TABLE IF NOT EXISTS quote_tags (
  quote_id INTEGER NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (quote_id, tag_id)
);
CREATE INDEX IF NOT EXISTS idx_quotes_saint ON quotes(saint_id);
CREATE INDEX IF NOT EXISTS idx_saints_order ON saints(order_id);
CREATE INDEX IF NOT EXISTS idx_qt_theme ON quote_themes(theme_id);
CREATE INDEX IF NOT EXISTS idx_qk_keyword ON quote_keywords(keyword_id);
CREATE INDEX IF NOT EXISTS idx_qg_tag ON quote_tags(tag_id);
`);

// The three many-to-many classifications on a quote.
const TAXONOMIES = {
  themes: { table: 'themes', join: 'quote_themes', fk: 'theme_id', param: 'theme' },
  keywords: { table: 'keywords', join: 'quote_keywords', fk: 'keyword_id', param: 'keyword' },
  tags: { table: 'tags', join: 'quote_tags', fk: 'tag_id', param: 'tag' },
};

function slugify(s) {
  return String(s || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item';
}

function transaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

const placeholders = (n) => Array(n).fill('?').join(',');

// ---------- Quotes: reading ----------

const QUOTE_SELECT = `
  SELECT q.*, s.name AS saint_name, s.slug AS saint_slug,
         o.name AS order_name, o.slug AS order_slug
  FROM quotes q
  LEFT JOIN saints s ON s.id = q.saint_id
  LEFT JOIN religious_orders o ON o.id = s.order_id`;

// Attach themes / keywords / tags arrays to quote rows (one query per taxonomy).
function hydrate(rows) {
  const quotes = rows.map((r) => ({ ...r, themes: [], keywords: [], tags: [] }));
  if (!quotes.length) return quotes;
  const byId = new Map(quotes.map((q) => [q.id, q]));
  const ids = quotes.map((q) => q.id);
  for (const [key, t] of Object.entries(TAXONOMIES)) {
    const terms = db.prepare(`
      SELECT j.quote_id, x.id, x.name, x.slug FROM ${t.join} j
      JOIN ${t.table} x ON x.id = j.${t.fk}
      WHERE j.quote_id IN (${placeholders(ids.length)})
      ORDER BY x.name COLLATE NOCASE`).all(...ids);
    for (const term of terms) byId.get(term.quote_id)[key].push({ id: term.id, name: term.name, slug: term.slug });
  }
  return quotes;
}

const SORTS = {
  newest: 'q.created_at DESC, q.id DESC',
  oldest: 'q.created_at ASC, q.id ASC',
  saint: "s.name IS NULL, s.name COLLATE NOCASE, q.id",
  order: "o.name IS NULL, o.name COLLATE NOCASE, s.name COLLATE NOCASE, q.id",
  theme: `(SELECT MIN(t.name COLLATE NOCASE) FROM quote_themes qt JOIN themes t ON t.id = qt.theme_id WHERE qt.quote_id = q.id) IS NULL,
          (SELECT MIN(t.name COLLATE NOCASE) FROM quote_themes qt JOIN themes t ON t.id = qt.theme_id WHERE qt.quote_id = q.id) COLLATE NOCASE, q.id`,
};

/**
 * Filters: saint, order, theme, keyword, tag (slugs), q (text search), sort,
 * page, perPage, includeUnpublished.
 */
function listQuotes(f = {}) {
  const where = [];
  const params = [];
  if (!f.includeUnpublished) where.push('q.published = 1');
  if (f.saint) { where.push('s.slug = ?'); params.push(f.saint); }
  if (f.order) { where.push('o.slug = ?'); params.push(f.order); }
  for (const t of Object.values(TAXONOMIES)) {
    if (f[t.param]) {
      where.push(`EXISTS (SELECT 1 FROM ${t.join} j JOIN ${t.table} x ON x.id = j.${t.fk}
                  WHERE j.quote_id = q.id AND x.slug = ?)`);
      params.push(f[t.param]);
    }
  }
  if (f.q) {
    const like = `%${String(f.q).trim()}%`;
    where.push(`(q.text LIKE ? OR q.source LIKE ? OR s.name LIKE ?
      OR EXISTS (SELECT 1 FROM quote_keywords j JOIN keywords x ON x.id = j.keyword_id WHERE j.quote_id = q.id AND x.name LIKE ?))`);
    params.push(like, like, like, like);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const perPage = Math.min(Math.max(parseInt(f.perPage, 10) || 20, 1), 100);
  const page = Math.max(parseInt(f.page, 10) || 1, 1);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM quotes q
    LEFT JOIN saints s ON s.id = q.saint_id
    LEFT JOIN religious_orders o ON o.id = s.order_id ${whereSql}`).get(...params).n;
  const rows = db.prepare(`${QUOTE_SELECT} ${whereSql}
    ORDER BY ${SORTS[f.sort] || SORTS.newest} LIMIT ? OFFSET ?`).all(...params, perPage, (page - 1) * perPage);
  return { quotes: hydrate(rows), total, page, perPage, pages: Math.max(Math.ceil(total / perPage), 1) };
}

function getQuote(id, { includeUnpublished = false } = {}) {
  const row = db.prepare(`${QUOTE_SELECT} WHERE q.id = ? ${includeUnpublished ? '' : 'AND q.published = 1'}`).get(id);
  return row ? hydrate([row])[0] : null;
}

function getQuotesByIds(ids) {
  if (!ids.length) return [];
  const rows = db.prepare(`${QUOTE_SELECT} WHERE q.published = 1 AND q.id IN (${placeholders(ids.length)})`).all(...ids);
  const order = new Map(ids.map((id, i) => [id, i]));
  return hydrate(rows).sort((a, b) => order.get(a.id) - order.get(b.id));
}

// Related quotes ranked by overlap: shared keyword 3, shared theme 2, shared tag 1, same saint 1.
function relatedQuotes(id, limit = 6) {
  const ids = db.prepare(`
    SELECT qid, SUM(score) AS score FROM (
      SELECT b.quote_id AS qid, 3 AS score FROM quote_keywords a JOIN quote_keywords b ON a.keyword_id = b.keyword_id
        WHERE a.quote_id = ? AND b.quote_id <> ?
      UNION ALL
      SELECT b.quote_id, 2 FROM quote_themes a JOIN quote_themes b ON a.theme_id = b.theme_id
        WHERE a.quote_id = ? AND b.quote_id <> ?
      UNION ALL
      SELECT b.quote_id, 1 FROM quote_tags a JOIN quote_tags b ON a.tag_id = b.tag_id
        WHERE a.quote_id = ? AND b.quote_id <> ?
      UNION ALL
      SELECT q2.id, 1 FROM quotes q1 JOIN quotes q2 ON q1.saint_id = q2.saint_id
        WHERE q1.id = ? AND q2.id <> ?
    ) JOIN quotes q ON q.id = qid AND q.published = 1
    GROUP BY qid ORDER BY score DESC, qid DESC LIMIT ?`)
    .all(id, id, id, id, id, id, id, id, limit).map((r) => r.qid);
  return getQuotesByIds(ids);
}

// Same quote for everyone on a given day, rotating through all published quotes.
function quoteOfTheDay(date = new Date()) {
  const ids = db.prepare('SELECT id FROM quotes WHERE published = 1 ORDER BY id').all().map((r) => r.id);
  if (!ids.length) return null;
  const day = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
  return getQuote(ids[day % ids.length]);
}

function randomQuote() {
  const row = db.prepare('SELECT id FROM quotes WHERE published = 1 ORDER BY RANDOM() LIMIT 1').get();
  return row ? getQuote(row.id) : null;
}

// ---------- Browsing indexes ----------

function listTerms(key, { minCount = 0, limit = 1000 } = {}) {
  const t = TAXONOMIES[key];
  return db.prepare(`
    SELECT x.*, COUNT(q.id) AS count FROM ${t.table} x
    LEFT JOIN ${t.join} j ON j.${t.fk} = x.id
    LEFT JOIN quotes q ON q.id = j.quote_id AND q.published = 1
    GROUP BY x.id HAVING count >= ? ORDER BY x.name COLLATE NOCASE LIMIT ?`).all(minCount, limit);
}

function popularKeywords(limit = 24) {
  return db.prepare(`
    SELECT x.name, x.slug, COUNT(*) AS count FROM keywords x
    JOIN quote_keywords j ON j.keyword_id = x.id JOIN quotes q ON q.id = j.quote_id AND q.published = 1
    GROUP BY x.id ORDER BY count DESC, x.name COLLATE NOCASE LIMIT ?`).all(limit);
}

// Keywords that appear alongside the given keyword: the "explore further" chiclets.
function coKeywords(slug, limit = 20) {
  return db.prepare(`
    SELECT x.name, x.slug, COUNT(*) AS count FROM keywords k
    JOIN quote_keywords a ON a.keyword_id = k.id
    JOIN quotes q ON q.id = a.quote_id AND q.published = 1
    JOIN quote_keywords b ON b.quote_id = a.quote_id AND b.keyword_id <> k.id
    JOIN keywords x ON x.id = b.keyword_id
    WHERE k.slug = ? GROUP BY x.id ORDER BY count DESC, x.name COLLATE NOCASE LIMIT ?`).all(slug, limit);
}

// Keywords used by quotes in a theme / by a saint / within an order.
function keywordsFor(kind, slug, limit = 20) {
  const filter = {
    theme: `EXISTS (SELECT 1 FROM quote_themes qt JOIN themes t ON t.id = qt.theme_id WHERE qt.quote_id = q.id AND t.slug = ?)`,
    saint: `q.saint_id = (SELECT id FROM saints WHERE slug = ?)`,
    order: `q.saint_id IN (SELECT s.id FROM saints s JOIN religious_orders o ON o.id = s.order_id WHERE o.slug = ?)`,
    tag: `EXISTS (SELECT 1 FROM quote_tags qg JOIN tags g ON g.id = qg.tag_id WHERE qg.quote_id = q.id AND g.slug = ?)`,
  }[kind];
  if (!filter) return [];
  return db.prepare(`
    SELECT x.name, x.slug, COUNT(*) AS count FROM quotes q
    JOIN quote_keywords j ON j.quote_id = q.id JOIN keywords x ON x.id = j.keyword_id
    WHERE q.published = 1 AND ${filter}
    GROUP BY x.id ORDER BY count DESC, x.name COLLATE NOCASE LIMIT ?`).all(slug, limit);
}

function listSaints() {
  return db.prepare(`
    SELECT s.*, o.name AS order_name, o.slug AS order_slug,
      (SELECT COUNT(*) FROM quotes q WHERE q.saint_id = s.id AND q.published = 1) AS count
    FROM saints s LEFT JOIN religious_orders o ON o.id = s.order_id
    ORDER BY s.name COLLATE NOCASE`).all();
}

function listOrders() {
  return db.prepare(`
    SELECT o.*,
      (SELECT COUNT(*) FROM saints s WHERE s.order_id = o.id) AS saint_count,
      (SELECT COUNT(*) FROM quotes q JOIN saints s ON s.id = q.saint_id WHERE s.order_id = o.id AND q.published = 1) AS count
    FROM religious_orders o ORDER BY o.name COLLATE NOCASE`).all();
}

function getBySlug(table, slug) {
  const allowed = ['saints', 'religious_orders', 'themes', 'keywords', 'tags'];
  if (!allowed.includes(table)) throw new Error('bad table');
  if (table === 'saints') {
    return db.prepare(`SELECT s.*, o.name AS order_name, o.slug AS order_slug FROM saints s
      LEFT JOIN religious_orders o ON o.id = s.order_id WHERE s.slug = ?`).get(slug);
  }
  return db.prepare(`SELECT * FROM ${table} WHERE slug = ?`).get(slug);
}

function saintsInOrder(orderId) {
  return db.prepare('SELECT name, slug FROM saints WHERE order_id = ? ORDER BY name COLLATE NOCASE').all(orderId);
}

// ---------- Admin: writing ----------

// Find-or-create a keyword/tag/theme by name; returns its id.
function ensureTerm(key, name) {
  const t = TAXONOMIES[key];
  const clean = String(name).trim().replace(/\s+/g, ' ');
  if (!clean) return null;
  const slug = slugify(clean);
  const existing = db.prepare(`SELECT id FROM ${t.table} WHERE slug = ? OR name = ? COLLATE NOCASE`).get(slug, clean);
  if (existing) return existing.id;
  return Number(db.prepare(`INSERT INTO ${t.table} (name, slug) VALUES (?, ?)`).run(clean, slug).lastInsertRowid);
}

const splitList = (s) => [...new Set(String(s || '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean))];

/**
 * data: { text, saint_id, source, notes, published, theme_ids: [], themes_new: "a, b",
 *         keywords: "a, b", tags: "a, b" }
 */
function saveQuote(id, data) {
  return transaction(() => {
    const vals = [
      String(data.text || '').trim(),
      data.saint_id ? Number(data.saint_id) : null,
      String(data.source || '').trim(),
      String(data.notes || '').trim(),
      data.published ? 1 : 0,
    ];
    if (!vals[0]) throw new Error('Quote text is required.');
    if (id) {
      db.prepare(`UPDATE quotes SET text = ?, saint_id = ?, source = ?, notes = ?, published = ?,
        updated_at = datetime('now') WHERE id = ?`).run(...vals, id);
    } else {
      id = Number(db.prepare('INSERT INTO quotes (text, saint_id, source, notes, published) VALUES (?, ?, ?, ?, ?)').run(...vals).lastInsertRowid);
    }
    const themeIds = [].concat(data.theme_ids || []).map(Number).filter(Boolean);
    for (const name of splitList(data.themes_new)) themeIds.push(ensureTerm('themes', name));
    const sets = {
      themes: themeIds,
      keywords: splitList(data.keywords).map((n) => ensureTerm('keywords', n)),
      tags: splitList(data.tags).map((n) => ensureTerm('tags', n)),
    };
    for (const [key, ids] of Object.entries(sets)) {
      const t = TAXONOMIES[key];
      db.prepare(`DELETE FROM ${t.join} WHERE quote_id = ?`).run(id);
      const ins = db.prepare(`INSERT OR IGNORE INTO ${t.join} (quote_id, ${t.fk}) VALUES (?, ?)`);
      for (const termId of new Set(ids)) ins.run(id, termId);
    }
    return id;
  });
}

function deleteQuote(id) {
  db.prepare('DELETE FROM quotes WHERE id = ?').run(id);
}

// Generic CRUD for the reference lists managed in the admin.
const ENTITIES = {
  saints: {
    table: 'saints', label: 'Saints', singular: 'Saint',
    fields: [
      { name: 'name', label: 'Name', required: true, placeholder: 'e.g. St. Augustine of Hippo' },
      { name: 'feast_day', label: 'Feast day', placeholder: 'e.g. August 28' },
      { name: 'years', label: 'Lived', placeholder: 'e.g. 354–430' },
      { name: 'order_id', label: 'Religious order', type: 'order' },
      { name: 'bio', label: 'Short bio', type: 'textarea' },
    ],
    countSql: 'SELECT COUNT(*) AS n FROM quotes WHERE saint_id = ?',
    countLabel: 'quotes',
  },
  orders: {
    table: 'religious_orders', label: 'Religious orders', singular: 'Order',
    fields: [
      { name: 'name', label: 'Name', required: true, placeholder: 'e.g. Order of Preachers (Dominicans)' },
      { name: 'description', label: 'Description', type: 'textarea' },
    ],
    countSql: 'SELECT COUNT(*) AS n FROM saints WHERE order_id = ?',
    countLabel: 'saints',
  },
  themes: {
    table: 'themes', label: 'Themes', singular: 'Theme',
    fields: [
      { name: 'name', label: 'Name', required: true, placeholder: 'e.g. Prayer' },
      { name: 'description', label: 'Description', type: 'textarea' },
    ],
    countSql: 'SELECT COUNT(*) AS n FROM quote_themes WHERE theme_id = ?',
    countLabel: 'quotes',
  },
  keywords: {
    table: 'keywords', label: 'Keywords', singular: 'Keyword',
    fields: [{ name: 'name', label: 'Name', required: true }],
    countSql: 'SELECT COUNT(*) AS n FROM quote_keywords WHERE keyword_id = ?',
    countLabel: 'quotes',
  },
  tags: {
    table: 'tags', label: 'Tags', singular: 'Tag',
    fields: [{ name: 'name', label: 'Name', required: true }],
    countSql: 'SELECT COUNT(*) AS n FROM quote_tags WHERE tag_id = ?',
    countLabel: 'quotes',
  },
};

function listEntity(kind) {
  const e = ENTITIES[kind];
  const count = db.prepare(e.countSql);
  return db.prepare(`SELECT * FROM ${e.table} ORDER BY name COLLATE NOCASE`).all()
    .map((r) => ({ ...r, count: count.get(r.id).n }));
}

function getEntity(kind, id) {
  return db.prepare(`SELECT * FROM ${ENTITIES[kind].table} WHERE id = ?`).get(id);
}

function saveEntity(kind, id, data) {
  const e = ENTITIES[kind];
  const cols = e.fields.map((f) => f.name);
  const vals = cols.map((c) => {
    const v = data[c];
    if (c === 'order_id') return v ? Number(v) : null;
    return String(v ?? '').trim();
  });
  if (!vals[0]) throw new Error('Name is required.');
  const slug = slugify(vals[0]);
  try {
    if (id) {
      db.prepare(`UPDATE ${e.table} SET ${cols.map((c) => `${c} = ?`).join(', ')}, slug = ? WHERE id = ?`).run(...vals, slug, id);
      return Number(id);
    }
    return Number(db.prepare(`INSERT INTO ${e.table} (${cols.join(', ')}, slug) VALUES (${placeholders(cols.length + 1)})`).run(...vals, slug).lastInsertRowid);
  } catch (err) {
    if (/UNIQUE/.test(err.message)) throw new Error(`A ${e.singular.toLowerCase()} with that name already exists.`);
    throw err;
  }
}

function deleteEntity(kind, id) {
  db.prepare(`DELETE FROM ${ENTITIES[kind].table} WHERE id = ?`).run(id);
}

function stats() {
  const n = (sql) => db.prepare(sql).get().n;
  return {
    quotes: n('SELECT COUNT(*) AS n FROM quotes'),
    published: n('SELECT COUNT(*) AS n FROM quotes WHERE published = 1'),
    saints: n('SELECT COUNT(*) AS n FROM saints'),
    orders: n('SELECT COUNT(*) AS n FROM religious_orders'),
    themes: n('SELECT COUNT(*) AS n FROM themes'),
    keywords: n('SELECT COUNT(*) AS n FROM keywords'),
    tags: n('SELECT COUNT(*) AS n FROM tags'),
  };
}

module.exports = {
  db, slugify, transaction, TAXONOMIES, ENTITIES,
  listQuotes, getQuote, relatedQuotes, quoteOfTheDay, randomQuote,
  listTerms, popularKeywords, coKeywords, keywordsFor, listSaints, listOrders, getBySlug, saintsInOrder,
  ensureTerm, saveQuote, deleteQuote, listEntity, getEntity, saveEntity, deleteEntity, stats,
};
