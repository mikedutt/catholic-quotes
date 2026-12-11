const express = require('express');
const session = require('express-session');
const crypto = require('crypto');
const path = require('path');

const publicRoutes = require('./src/routes/public');
const adminRoutes = require('./src/routes/admin');
const apiRoutes = require('./src/routes/api');

const app = express();
const PORT = process.env.PORT || 3000;
const isProd = process.env.NODE_ENV === 'production';

if (!process.env.ADMIN_PASSWORD) {
  if (isProd) {
    console.error('ADMIN_PASSWORD must be set in production.');
    process.exit(1);
  }
  process.env.ADMIN_PASSWORD = crypto.randomBytes(9).toString('base64url');
  console.log(`\n  No ADMIN_PASSWORD set. Temporary admin password for this run: ${process.env.ADMIN_PASSWORD}\n`);
}

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
if (isProd) app.set('trust proxy', 1);

app.use(express.static(path.join(__dirname, 'public'), { maxAge: isProd ? '7d' : 0 }));
app.use(express.urlencoded({ extended: true, limit: '200kb' }));
app.use(express.json({ limit: '200kb' }));

app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  res.set('X-Frame-Options', 'DENY');
  next();
});

// Helpers available to every template.
app.use((req, res, next) => {
  res.locals.path = req.path;
  res.locals.query = req.query;
  // Build a URL for the current page with some query params changed (null removes one).
  res.locals.urlWith = (changes = {}, base = req.path) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...req.query, ...changes })) {
      if (v !== null && v !== undefined && v !== '' && typeof v === 'string') params.set(k, v);
      else if (typeof v === 'number') params.set(k, String(v));
    }
    const s = params.toString();
    return s ? `${base}?${s}` : base;
  };
  next();
});

app.use('/api', apiRoutes);

app.use('/admin', session({
  name: 'cq.sid',
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: isProd, maxAge: 1000 * 60 * 60 * 8 },
}));
app.use('/admin', adminRoutes);

app.use('/', publicRoutes);

app.use((req, res) => res.status(404).render('404', { title: 'Not found' }));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('404', { title: 'Something went wrong', message: 'Something went wrong on our side.' });
});

app.listen(PORT, () => console.log(`Catholic Quotes running at http://localhost:${PORT}  (admin: /admin)`));
