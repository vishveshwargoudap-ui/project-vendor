const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const request = require('supertest');
const { MemoryStore } = require('express-session');
const { randomUUID } = require('node:crypto');
const { Types } = require('mongoose');
const Vendor = require('../models/Vendor');
const Product = require('../models/Product');
const MunicipalRecord = require('../models/MunicipalRecord');
const seedStalls = require('../scripts/seed-stalls');
const app = require('../app')({ store: new MemoryStore() });

test('homepage offers all entry points, demo disclosure and bypass navigation', async () => {
  const { text } = await request(app).get('/').expect(200).expect('Content-Type', /html/);
  for (const href of ['/register', '/login', '/track', '/vendors', '/#help', '/officer', '#main', '/schemes']) {
    assert.ok(text.includes(`href="${href}"`), href);
  }
  assert.match(text, /Fictional data only/);
  assert.match(text, /to view your status/);
});

test('styles, images and fonts are served locally', async () => {
  for (const path of ['/images/market.png', '/images/logo.svg', '/css/site.css', '/fonts/lora-latin-wght-normal.woff2']) {
    await request(app).get(path).expect(200);
  }
});

test('public tracking explains how to open private decisions without exposing a lookup', async () => {
  const { text } = await request(app).get('/track').expect(200);
  assert.match(text, /Edit and resubmit/);
  assert.doesNotMatch(text, /<form|<input/);
  await request(app).post('/track').expect(404);
});

test('published stall search filters by product and area together', async t => {
  await require('./test-db')(t);
  assert.equal(await seedStalls(), 3);
  assert.equal(await seedStalls(), 0);
  assert.equal(await Product.countDocuments(), 6);
  const { text } = await request(app).get('/vendors').query({ q: ' MANGO ', area: 'Jayanagar' }).expect(200);
  assert.match(text, /Meera’s Fruit Cart/);
  assert.match(text, /₹120 \/ kg/);
  assert.match(text, /1 stall found/);
  assert.match(text, /8 am – 6 pm/);
  assert.match(text, /destination=12\.92928%2C77\.58325/);
  await request(app).get('/vendors?q=asha').expect(200, /Asha’s Tea Corner/);
  await request(app).get('/vendors?q=dRiNkS').expect(200, /Filter coffee/);
  await request(app).get('/vendors?q=mango&area=Indiranagar').expect(200, /No stalls found/);
  await request(app).get('/vendors?q=unknown').expect(200, /href="\/vendors">Reset filters/);
  await request(app).get('/vendors?q=.*').expect(200, /No stalls found/);
  await request(app).get('/vendors').expect(200, /3 stalls found/);
});

test('hidden and expired stalls, unavailable products and private locations stay out of search', async t => {
  await require('./test-db')(t);
  await seedStalls();
  const [tea, fruit, flowers] = await Vendor.find().sort({ shopName: 1 });
  await Vendor.updateOne({ _id: flowers._id }, { published: false });
  await MunicipalRecord.updateOne({ ownerId: tea.ownerId }, { expiresAt: new Date(0) });
  await Product.updateOne({ vendorId: fruit._id, name: 'Mangoes' }, { stock: 0, available: true });
  await Product.updateOne({ vendorId: fruit._id, name: 'Bananas' }, { available: false });
  await Product.create({ vendorId: fruit._id, name: 'Private apples', category: 'Other',
    pricePaise: 200, unit: 'kg', available: true, visible: false });
  await seedStalls();
  for (const shop of [tea, flowers]) {
    await request(app).get('/vendors/' + shop.publicId).expect(404);
  }
  await request(app).get('/vendors').expect(200, /1 stall found/);
  for (const query of ['q=mango&area=Jayanagar', 'q=banana', 'q=other', 'q=flowers', 'q=drinks', 'availability=available']) {
    await request(app).get('/vendors?' + query).expect(200, /No stalls found/);
  }
  const path = '/vendors/' + fruit.publicId;
  const empty = await request(app).get(path).expect(200, /No available products listed/);
  assert.doesNotMatch(empty.text, /Mangoes|Bananas|Private apples/);
  await Product.updateOne({ vendorId: fruit._id, name: 'Mangoes' }, { stock: 1 });
  await request(app).get('/vendors?availability=available&q=mango').expect(200, /1 stall found/);
  await Vendor.updateOne({ _id: fruit._id }, { showLandmark: false });
  await request(app).get('/vendors?area=Jayanagar').expect(200, /No stalls found/);
  assert.doesNotMatch((await request(app).get(path).expect(200)).text, /Jayanagar|Market entrance|maps\/dir/);
  await Vendor.updateOne({ _id: fruit._id }, {
    $set: { showLandmark: true, landmark: 'Gate 9876543210 demo@example.com' },
    $unset: { publicPin: 1, pinConfirmedAt: 1 }
  });
  for (const q of ['9876543210', 'demo@example.com']) {
    await request(app).get('/vendors').query({ q }).expect(200, /No stalls found/);
  }
  assert.doesNotMatch((await request(app).get(path)).text, /9876543210|demo@example\.com|maps\/dir/);
});

test('nearby search uses confirmed public pins, nearest first, and never echoes the origin', async t => {
  const db = await require('./test-db')(t);
  await seedStalls();
  const indexes = await Vendor.collection.indexes();
  assert.ok(indexes.some(index => index.key.publicPin === '2dsphere'));
  const origin = { latitude: '12.9291', longitude: '77.5831', radius: '1' };
  const nearby = fields => request(app).post('/vendors/nearby').type('form').send({ ...origin, ...fields });
  const [tea, fruit, flowers] = await Vendor.find().sort({ shopName: 1 });
  const close = await nearby({}).expect(200).expect('Cache-Control', /no-store/);
  assert.match(close.text, /1 stall found/);
  assert.match(close.text, /Meera’s Fruit Cart/);
  assert.match(close.text, /26 m away/);
  assert.match(close.text, /data-longitude="77.58325" data-latitude="12.92928"/);
  assert.doesNotMatch(close.text, /12\.9291|77\.5831|Flower Stand|Tea Corner/);
  assert.equal(close.headers['set-cookie'], undefined);
  const wide = await nearby({ radius: '10' }).expect(200, /3 stalls found/);
  assert.ok(wide.text.indexOf(fruit.shopName) < wide.text.indexOf(flowers.shopName));
  assert.ok(wide.text.indexOf(flowers.shopName) < wide.text.indexOf(tea.shopName));
  await nearby({ radius: '10', q: 'mango', area: 'Jayanagar', availability: 'available' }).expect(200, /1 stall found/);
  await nearby({ area: 'Indiranagar' }).expect(200, /No stalls found/);
  await nearby({ radius: '10', q: 'flowers' }).expect(200, /Ravi’s Flower Stand/);
  await Vendor.updateOne({ _id: fruit._id }, { showLandmark: false });
  await nearby({}).expect(200, /No stalls found/);
  const hidden = await request(app).get('/vendors/' + fruit.publicId).expect(200);
  assert.doesNotMatch(hidden.text, /77\.58325|12\.92928|maps\/dir/);
  await Vendor.updateOne({ _id: fruit._id }, { $set: { showLandmark: true }, $unset: { pinConfirmedAt: 1 } });
  await Vendor.updateOne({ _id: flowers._id }, { published: false });
  await MunicipalRecord.updateOne({ ownerId: tea.ownerId }, { expiresAt: new Date(0) });
  await nearby({ radius: '25' }).expect(200, /No stalls found/);
  const manual = await request(app).get('/vendors?area=Jayanagar').expect(200, /Meera’s Fruit Cart/);
  assert.doesNotMatch(manual.text, /data-longitude|77\.58325|12\.92928/);
  assert.match(manual.text, /destination=Market%20entrance%2C%204th%20Block%2C%20Jayanagar%2C%20Bengaluru/);
  assert.equal(await db.collection('sessions').countDocuments(), 0);
  assert.equal(await Vendor.countDocuments({ 'publicPin.coordinates': [77.5831, 12.9291] }), 0);
});

test('nearby search rejects invalid coordinates and radii, including coordinates in URLs', async t => {
  await require('./test-db')(t);
  const origin = { latitude: '12.9291', longitude: '77.5831', radius: '1' };
  for (const bad of [{ longitude: '' }, { latitude: 'NaN' }, { longitude: '180.1' }, { latitude: '-90.1' },
    { latitude: ['1', '2'] }, { radius: '0' }, { radius: '5000' }, { radius: 'abc' }, { page: '-1' }, { q: 'q'.repeat(61) }]) {
    await request(app).post('/vendors/nearby').type('form').send({ ...origin, ...bad }).expect(400);
  }
  await request(app).get('/vendors').query(origin).expect(400);
  await request(app).post('/vendors/nearby').query(origin).type('form').send(origin).expect(400);
});

test('pagination counts eligible stalls once, preserves filters and shows the matching product', async t => {
  await require('./test-db')(t);
  await seedStalls();
  for (let index = 1; index <= 7; index++) {
    const ownerId = new Types.ObjectId();
    const vendor = await Vendor.create({ ownerId, shopName: 'Cart ' + index, area: 'Jayanagar',
      publicPin: { type: 'Point', coordinates: [77.58, 12.92 + index / 1000] }, pinConfirmedAt: new Date(),
      publicId: randomUUID(), published: true, publicationConsentAt: new Date() });
    await MunicipalRecord.create({ ownerId, reference: 'DEMO' + index, mobile: '988000000' + index,
      expiresAt: new Date(Date.now() + 86400000) });
    await Product.insertMany(['A', 'B', 'C', 'Mango & lime'].map(name => ({
      name, vendorId: vendor._id, available: true, pricePaise: 1000, unit: 'cup'
    })));
  }
  const query = { q: 'mango &', area: 'Jayanagar', availability: 'available' };
  const first = await request(app).get('/vendors').query(query).expect(200, /7 stalls found/);
  assert.equal(first.text.match(/class="listing public-stall"/g).length, 6);
  assert.match(first.text, /Mango &amp; lime/);
  assert.doesNotMatch(first.text, /Cart 7/);
  const next = first.text.match(/rel="next" href="([^"]+)"/)[1].replaceAll('&amp;', '&');
  assert.deepEqual(Object.fromEntries(new URL(next, 'http://localhost').searchParams), { ...query, page: '2' });
  const second = await request(app).get(next).expect(200, /Cart 7/);
  assert.match(second.text, /Page 2 of 2/);
  assert.match(second.text, /rel="prev"/);
  assert.doesNotMatch(second.text, /Cart 1|rel="next"/);
  await request(app).get('/vendors').query({ ...query, page: '3' }).expect(200, /Return to the first page/);
  const nearby = page => request(app).post('/vendors/nearby').type('form').send({
    ...query, page, latitude: '12.9285', longitude: '77.5802', radius: '2'
  });
  const nearest = await nearby(1).expect(200, /7 stalls found/);
  assert.equal(nearest.text.match(/data-longitude=/g).length, 6);
  assert.doesNotMatch(nearest.text, /Cart 1|12\.9285|77\.5802/);
  const last = await nearby(2).expect(200, /Cart 1/);
  assert.equal(last.text.match(/data-longitude=/g).length, 1);
  assert.doesNotMatch(last.text, /Cart 7|12\.9285|77\.5802/);
});

test('the stall seed command refuses production', () => {
  const run = spawnSync(process.execPath, [require.resolve('../scripts/seed-stalls')], {
    env: { ...process.env, NODE_ENV: 'production', MONGO_URI: 'mongodb://127.0.0.1:1/test' }, encoding: 'utf8'
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /requires development mode/);
});

test('search bounds input, rejects repeated parameters and escapes HTML', async t => {
  await require('./test-db')(t);
  for (const query of ['area=Unknown', 'q=a&q=b', 'area=&area=', 'q=' + 'a'.repeat(61), 'q=%00',
    'q[name]=foo', 'page=1&page=2', 'page=0', 'page=1001', 'page=-1', 'page=1.5', 'page=blah',
    'availability=hidden', 'availability=&availability=available', 'limit=5000']) {
    await request(app).get('/vendors?' + query).expect(400);
  }
  const { text } = await request(app).get('/vendors').query({ q: '<script>alert(1)</script>' }).expect(200);
  assert.doesNotMatch(text, /<script>alert/);
  assert.match(text, /&lt;script&gt;/);
});

test('unknown pages and private files are not served', async () => {
  for (const path of ['/missing', '/.env', '/app.js', '/package.json']) {
    await request(app).get(path).expect(404, /Page not found/);
  }
});

test('health returns 503 without a database connection', async () => {
  await request(app).get('/health').expect('Cache-Control', 'no-store')
    .expect(503, { status: 'unavailable', database: 'unavailable' });
});

test('unreachable MongoDB stops startup with actionable feedback and no credentials', () => {
  const result = spawnSync(process.execPath, [require.resolve('../app')], {
    env: { ...process.env, MONGO_URI: 'mongodb://demo:test-private@127.0.0.1:1/vendorsetu_test', PORT: '3101' },
    timeout: 12000, encoding: 'utf8'
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Cannot connect to MongoDB.*MONGO_URI/);
  assert.doesNotMatch(result.stderr, /test-private/);
  assert.doesNotMatch(result.stdout, /is running/);
});
