// Loads a small set of sample data so the site has something to show.
// Runs only when the database has no quotes. Usage: npm run seed
const db = require('./db');

if (db.stats().quotes > 0) {
  console.log('Database already has quotes; skipping seed.');
  process.exit(0);
}

const orders = [
  ['Order of Carmelites (Discalced)', 'Contemplative order renewed by St. Teresa of Ávila and St. John of the Cross in the 16th century.'],
  ['Order of Preachers (Dominicans)', 'Founded by St. Dominic in 1216 for preaching and study.'],
  ['Order of Friars Minor (Franciscans)', 'Founded by St. Francis of Assisi in 1209, devoted to poverty and the Gospel life.'],
  ['Society of Jesus (Jesuits)', 'Founded by St. Ignatius of Loyola in 1540.'],
];

const saints = [
  ['St. Augustine of Hippo', 'August 28', '354–430', 'Bishop of Hippo, Doctor of the Church, author of the Confessions and City of God.', null],
  ['St. Thérèse of Lisieux', 'October 1', '1873–1897', 'Carmelite nun and Doctor of the Church, known for her "little way."', 'Order of Carmelites (Discalced)'],
  ['St. Teresa of Ávila', 'October 15', '1515–1582', 'Carmelite reformer, mystic and Doctor of the Church.', 'Order of Carmelites (Discalced)'],
  ['St. John of the Cross', 'December 14', '1542–1591', 'Carmelite friar, poet and mystic, Doctor of the Church.', 'Order of Carmelites (Discalced)'],
  ['St. Ignatius of Loyola', 'July 31', '1491–1556', 'Founder of the Society of Jesus and author of the Spiritual Exercises.', 'Society of Jesus (Jesuits)'],
  ['St. Catherine of Siena', 'April 29', '1347–1380', 'Dominican tertiary, mystic and Doctor of the Church.', 'Order of Preachers (Dominicans)'],
  ['St. Thomas Aquinas', 'January 28', '1225–1274', 'Dominican friar, theologian and Doctor of the Church.', 'Order of Preachers (Dominicans)'],
  ['St. Francis of Assisi', 'October 4', 'c. 1181–1226', 'Founder of the Franciscans, deacon, lover of poverty and creation.', 'Order of Friars Minor (Franciscans)'],
];

const themes = [
  ['Prayer', 'Conversation with God.'],
  ['Love of God', 'God’s love for us and our love for him.'],
  ['Trust & Surrender', 'Abandonment to divine providence.'],
  ['Conversion', 'Turning the heart toward God.'],
  ['Holiness', 'The universal call to be saints.'],
  ['Creation', 'Praise of God through his works.'],
  ['Grace', 'God’s free gift of his own life.'],
];

const quotes = [
  ['You have made us for yourself, O Lord, and our heart is restless until it rests in you.',
    'St. Augustine of Hippo', 'Confessions, Book I, ch. 1', ['Love of God', 'Conversion'], 'heart, rest, longing', 'classic'],
  ['Late have I loved you, Beauty so ancient and so new, late have I loved you!',
    'St. Augustine of Hippo', 'Confessions, Book X, ch. 27', ['Conversion', 'Love of God'], 'beauty, conversion, longing', 'Lent'],
  ['Love, and do what you will.',
    'St. Augustine of Hippo', 'Homilies on the First Epistle of John, 7.8', ['Love of God'], 'love, freedom', ''],
  ['For me, prayer is a surge of the heart; it is a simple look turned toward heaven, it is a cry of recognition and of love, embracing both trial and joy.',
    'St. Thérèse of Lisieux', 'Story of a Soul, Manuscript C (cited in CCC 2558)', ['Prayer'], 'prayer, heart, love, joy', 'catechism'],
  ['In the heart of the Church, my Mother, I shall be Love. Thus I shall be everything.',
    'St. Thérèse of Lisieux', 'Story of a Soul, Manuscript B', ['Holiness', 'Love of God'], 'love, vocation, Church, heart', ''],
  ['Let nothing disturb you, let nothing frighten you; all things are passing; God never changes. Patience obtains all things. Whoever has God lacks nothing; God alone suffices.',
    'St. Teresa of Ávila', 'Bookmark prayer ("Nada te turbe")', ['Trust & Surrender', 'Prayer'], 'peace, patience, God alone', 'classic'],
  ['At the evening of life, we shall be judged on our love.',
    'St. John of the Cross', 'Sayings of Light and Love, 59 (cited in CCC 1022)', ['Love of God'], 'love, judgment, eternity', 'catechism'],
  ['Take, Lord, and receive all my liberty, my memory, my understanding, and my entire will, all I have and call my own. You have given all to me. To you, Lord, I return it.',
    'St. Ignatius of Loyola', 'Spiritual Exercises, 234 (Suscipe)', ['Trust & Surrender', 'Prayer'], 'surrender, will, gift, freedom', 'prayer'],
  ['If you are what you should be, you will set the whole world on fire.',
    'St. Catherine of Siena', 'Letter to Stefano Maconi', ['Holiness'], 'vocation, fire, holiness', ''],
  ['Grace does not destroy nature, but perfects it.',
    'St. Thomas Aquinas', 'Summa Theologiae I, q. 1, a. 8, ad 2', ['Grace', 'Creation'], 'grace, nature', ''],
  ['Praised be You, my Lord, with all Your creatures, especially Sir Brother Sun, who is the day and through whom You give us light.',
    'St. Francis of Assisi', 'Canticle of the Creatures', ['Creation', 'Prayer'], 'creation, praise, light, joy', 'prayer'],
];

db.transaction(() => {
  const orderIds = {};
  for (const [name, description] of orders) orderIds[name] = db.saveEntity('orders', null, { name, description });
  for (const [name, feast_day, years, bio, order] of saints) {
    db.saveEntity('saints', null, { name, feast_day, years, bio, order_id: order ? orderIds[order] : null });
  }
  for (const [name, description] of themes) db.saveEntity('themes', null, { name, description });
});

// saveQuote opens its own transaction, so the quotes are added after the reference data is committed.

const saintIds = Object.fromEntries(db.listEntity('saints').map((s) => [s.name, s.id]));
const themeIds = Object.fromEntries(db.listEntity('themes').map((t) => [t.name, t.id]));
for (const [text, saint, source, qThemes, keywords, tags] of quotes) {
  db.saveQuote(null, {
    text, source, keywords, tags, published: true,
    saint_id: saintIds[saint], theme_ids: qThemes.map((t) => themeIds[t]),
    notes: 'Sample data',
  });
}

console.log(`Seeded ${quotes.length} sample quotes, ${saints.length} saints, ${orders.length} orders, ${themes.length} themes.`);
