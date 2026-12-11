# Words of the Saints: Catholic quotes app

A public site for browsing Catholic quotes, plus a password-protected admin where you add and manage them.

## What it does

**Public site**
- **Quote of the day** on the home page (the same quote for everyone that day, rotating through all published quotes).
- Browse by **saint**, **theme**, **religious order**, **keyword** and **tag**. Each has an index page and a detail page.
- Every quote shows its themes, keywords and tags as **clickable chiclet buttons**. Clicking one lists every quote with that keyword.
- Each keyword page shows an **"Often found with"** panel: chiclets for the keywords that appear alongside it, so readers can keep exploring related ideas.
- Saint, theme and order pages show the keywords used in their quotes.
- Each quote page lists **related quotes**, ranked by shared keywords, then shared themes, then shared tags, then the same saint.
- Filter and combine: search text plus saint, theme or order, sorted by newest, saint, theme or order (grouped under headings).
- Copy-to-clipboard and random-quote buttons. Works on phones, with automatic dark mode.

**Admin (`/admin`)**
- Add, edit and delete quotes, and save them as drafts.
- Each quote has: text, saint, source/citation, themes (checkboxes, or type new ones), keywords and tags (type and press Enter; new ones are created automatically, with autocomplete from existing ones), and private notes.
- Manage the lists of saints (feast day, years, short bio, religious order), religious orders, themes, keywords and tags. Renaming a keyword updates it on every quote.
- A quote's religious order comes from its saint, so you set it once per saint.

**JSON API** (read-only, for a future mobile app or widget)
`/api/quotes?saint=&theme=&order=&keyword=&tag=&q=&sort=&page=&per_page=`, `/api/quotes/:id` (includes related quotes), `/api/quotes/today`, `/api/quotes/random`, `/api/saints`, `/api/orders`, `/api/themes`, `/api/keywords`, `/api/tags`.

## Running it

Needs Node.js 22.13 or newer. It uses Node's built-in SQLite, so there's no database to install.

```bash
npm install
npm run seed                       # optional: 11 sample quotes, only if the DB is empty
ADMIN_PASSWORD='choose-a-strong-one' npm start
```

Open http://localhost:3000 for the site and http://localhost:3000/admin for the admin.

Environment variables:

| Variable | Purpose |
|---|---|
| `ADMIN_PASSWORD` | Admin login password. Required when `NODE_ENV=production`. In development, if unset, a temporary one is printed when the server starts. |
| `SESSION_SECRET` | Long random string for signing admin sessions. If unset, admins are signed out on every restart. |
| `PORT` | Defaults to 3000. |
| `DB_PATH` | SQLite file location. Defaults to `data/quotes.db`. Back this file up. |
| `NODE_ENV` | Set to `production` when deployed: this enables secure cookies and trusts the reverse proxy for HTTPS. |

## Project layout

```
server.js              app setup, sessions, security headers
src/db.js              schema and all queries (quotes, filters, related quotes, admin CRUD)
src/routes/public.js   public pages
src/routes/admin.js    admin: login, CSRF protection, quote and list management
src/routes/api.js      JSON API
src/seed.js            sample data
views/                 EJS templates (views/admin for the admin)
public/styles.css      styling
```

## Data model

`quotes` belong to one `saints` row. A saint optionally belongs to one `religious_orders` row. Quotes have many-to-many links to `themes`, `keywords` and `tags`.

## Deployment notes

- Run behind HTTPS (e.g. Nginx/Caddy, or a host like Render, Fly.io or Railway) with `NODE_ENV=production`. Keep `DB_PATH` on a persistent disk.
- Admin sessions are kept in memory, which is fine for a single server and a single admin. If you need several admins with separate accounts, or several servers, add a user table and a persistent session store.
