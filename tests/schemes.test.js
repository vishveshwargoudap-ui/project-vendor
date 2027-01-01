const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const createApp = require('../app');
const User = require('../models/User');
const Scheme = require('../models/Scheme');
const testDatabase = require('./test-db');
const verifyLogin = require('./verify-login');
const seed = require('../scripts/seed-schemes');

const post = (client, url, body) => client.post(url).type('form').send(body);
const csrf = page => page.text.match(/name="_csrf" value="(\w+)"/)[1];
const entry = {
  type: 'scheme', title: 'Practice scheme', summary: 'Sample <b>summary</b> & notes',
  sourceUrl: 'https://example.org/public?topic=vendor&view=demo', lastReviewed: '2026-01-12'
};
let app, officer, vendor, _csrf, vendorToken;

before(async t => {
  await testDatabase(t);
  app = createApp();
  const email = 'scheme-officer@example.com';
  const password = 'Demo-officer-27';
  await User.create({ name: 'Demo reviewer', role: 'officer', passwordHash: await bcrypt.hash(password, 4), email });
  officer = request.agent(app);
  await post(officer, '/officer', { email, password, _csrf: csrf(await officer.get('/officer')) }).expect(303);
  await verifyLogin(officer, email);
  _csrf = csrf(await officer.get('/admin/schemes').expect(200));
  vendor = request.agent(app);
  await post(vendor, '/register', { name: 'Example vendor', email: 'example-vendor@example.com',
    mobile: '9000011111', password, _csrf: csrf(await vendor.get('/register')) }).expect(303);
  vendorToken = csrf(await vendor.get('/dashboard'));
});

test('schemes are private drafts until published, and archives stay out of public results', async () => {
  const page = () => request(app).get('/schemes').expect('Cache-Control', /no-store/).expect(200);
  assert.match((await page()).text, /No schemes or announcements/);
  await request(app).get('/admin/schemes').expect(303).expect('Location', '/officer');
  await vendor.get('/admin/schemes/new').expect(403);
  await post(vendor, '/admin/schemes', { ...entry, _csrf: vendorToken }).expect(403);
  await post(officer, '/admin/schemes', entry).expect(403);
  await officer.get('/admin/schemes/new').expect(200, /Last reviewed/);
  await post(officer, '/admin/schemes', { ...entry, _csrf, status: 'published' }).expect(303);
  const draft = await Scheme.findOne({ title: entry.title });
  assert.equal(draft.status, 'draft');
  assert.doesNotMatch((await page()).text, /Practice scheme/);
  const url = '/admin/schemes/' + draft.id;
  const version = String(draft.__v);
  await post(vendor, url + '/publish', { version, _csrf: vendorToken }).expect(403);
  await post(officer, url + '/publish', { version }).expect(403);
  await post(officer, url + '/publish', { version, _csrf }).expect(303);
  const live = (await page()).text;
  assert.match(live, /Example scheme/);
  assert.match(live, /Practice scheme/);
  assert.match(live, /Sample &lt;b&gt;summary&lt;\/b&gt; &amp; notes/);
  assert.match(live, /<time datetime="2026-01-12">/);
  assert.ok(live.includes('href="https://example.org/public?topic=vendor&amp;view=demo"'));
  assert.ok(!live.includes(draft.id));
  await post(officer, url + '/archive', { version, _csrf }).expect(409);
  await officer.get(url + '/edit').expect(200, /Practice scheme/);
  const edit = { ...entry, _csrf, version: '1', type: 'announcement', title: 'Directory practice' };
  await post(officer, url + '/edit', edit).expect(303);
  assert.match((await page()).text, /Example announcement/);
  await post(vendor, url + '/archive', { version: '2', _csrf: vendorToken }).expect(403);
  await post(officer, url + '/archive', { version: '2', _csrf }).expect(303);
  assert.doesNotMatch((await page()).text, /Directory practice|Example announcement/);
  await officer.get('/admin/schemes').expect(200, /Archived/);
  await post(officer, url + '/edit', edit).expect(409);
});

test('source, review date, entry type and text are validated before publication', async () => {
  for (const bad of [{ sourceUrl: 'javascript:alert(1)' }, { sourceUrl: 'data:text/html,unsafe' },
    { sourceUrl: '//other.example' }, { sourceUrl: 'https://user:password@example.com' }, { sourceUrl: '' },
    { lastReviewed: '2026-02-29' }, { lastReviewed: '9999-01-01' }, { lastReviewed: 'bad' },
    { summary: ' ' }, { title: 'x'.repeat(141) }, { type: 'news' }]) {
    await post(officer, '/admin/schemes', { ...entry, _csrf, ...bad }).expect(422);
  }
  assert.equal(await Scheme.countDocuments({ title: entry.title }), 0);
  await officer.get('/admin/schemes/not-valid/edit').expect(404);
});

test('repeating the demo seed preserves archived examples', async () => {
  assert.equal(await seed(), 2);
  const example = await Scheme.findOne({ type: 'scheme', status: 'published' });
  const url = '/admin/schemes/' + example.id;
  await post(officer, url + '/archive', { _csrf, version: String(example.__v) }).expect(303);
  assert.equal(await seed(), 0);
  const { text } = await request(app).get('/schemes').expect(200);
  assert.match(text, /Stall listing workshop/);
  assert.ok(!text.includes(example.title));
});
