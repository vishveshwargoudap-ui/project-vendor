const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const request = require('supertest');
const createApp = require('../app');
const User = require('../models/User');
const Vendor = require('../models/Vendor');
const Product = require('../models/Product');
const [fruit] = require('../data/sample-stalls');
const seedStalls = require('../scripts/seed-stalls');
const testDatabase = require('./test-db');
const verifyLogin = require('./verify-login');
const expireSession = require('./expire-session');

test('cleanup refuses non-test, missing, malformed and switched databases before calling drop', async t => {
  const original = process.env.NODE_ENV;
  t.after(() => {
    if (original === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original;
  });
  // Use a stub even for the allowed case. Never open a connection for these checks.
  const name = 'vendorsetu_test_' + 'a'.repeat(24);
  const other = 'vendorsetu_test_' + 'b'.repeat(24);
  let drops = 0;
  const attempt = (databaseName, expected) => testDatabase.dropTestDatabase({
    db: databaseName ? { databaseName } : undefined,
    dropDatabase() { drops++; }
  }, expected);
  process.env.NODE_ENV = 'test';
  for (const invalid of ['vendorsetu_demo', 'production', 'test', 'vendorsetu_test_', name + '_copy', '', undefined]) {
    await assert.rejects(attempt(invalid, invalid), /Refusing/);
    await assert.rejects(attempt(invalid, name), /Refusing/);
  }
  await assert.rejects(attempt(other, name), /Refusing/);
  for (const mode of ['production', 'development']) {
    process.env.NODE_ENV = mode;
    await assert.rejects(attempt(name, name), /Refusing/);
  }
  assert.equal(drops, 0);
  process.env.NODE_ENV = 'test';
  await attempt(name, name);
  assert.equal(drops, 1);
});

async function csrf(agent, url) {
  const page = await agent.get(url).expect(200);
  return page.text.match(/name="_csrf" value="(\w+)"/)[1];
}

test('expiring only the officer session blocks private reads and replies while vendor and visitor stay isolated', async t => {
  const db = await testDatabase(t);
  assert.equal(await seedStalls(), 3);
  assert.equal(await Product.countDocuments(), 6);
  const password = 'Fictional-login-32';
  const passwordHash = await bcrypt.hash(password, 4);
  const [owner, reviewer] = await User.create([
    { _id: fruit.ownerId, name: 'Test vendor', mobile: fruit.mobile, email: 'fruit@example.com', passwordHash },
    { name: 'Test officer', email: 'review@example.com', passwordHash, role: 'officer' }
  ]);
  const app = createApp();
  const vendor = request.agent(app);
  const officer = request.agent(app);
  const visitor = request.agent(app);
  const search = '/vendors?q=mango&area=Jayanagar';
  await visitor.get(search).expect(200, /Mangoes/);
  await csrf(visitor, '/login');
  for (const [agent, path, user] of [[vendor, '/login', owner], [officer, '/officer', reviewer]]) {
    const _csrf = await csrf(agent, path);
    await agent.post(path).type('form').send({
      _csrf, email: user.email, password, role: 'officer', userId: reviewer.id
    }).expect(303).expect('Location', '/login/verify');
  }
  await verifyLogin(officer, reviewer.email);
  await vendor.get('/dashboard').expect(303).expect('Location', '/login');
  await verifyLogin(vendor, owner.email, '/dashboard');
  await vendor.get('/admin').expect(403);
  await officer.get('/shop').expect(403);
  const token = await csrf(vendor, '/complaints/new');
  const created = await vendor.post('/complaints').type('form').send({
    _csrf: token, topic: 'Stall location', message: 'Private location question'
  }).expect(303);
  const path = created.headers.location;
  const admin = '/admin' + path;
  const _csrf = await csrf(officer, '/admin/complaints');
  await officer.post(admin + '/assign').type('form').send({ _csrf }).expect(303);
  const thread = await officer.get(admin).expect(200, /Private location question/);
  const version = thread.text.match(/name="version" value="(\d+)"/)[1];
  await visitor.get(path).expect(303).expect('Location', '/login');
  await visitor.get(admin).expect(303).expect('Location', '/officer');

  await expireSession(db, reviewer.id);
  await officer.post(admin + '/reply').type('form').send({ _csrf, version, message: 'Stale reply' })
    .expect(303).expect('Location', '/officer');
  await officer.get(admin).expect(303).expect('Location', '/officer');
  const privatePage = await vendor.get(path).expect(200, /Private location question/);
  assert.doesNotMatch(privatePage.text, /Stale reply/);
  const shop = await Vendor.findOne({ ownerId: owner._id });
  await vendor.post('/shop/hide').type('form').send({ _csrf: token }).expect(303);
  await visitor.get(search).expect(200, /No stalls found/);
  await visitor.get('/vendors/' + shop.publicId).expect(404);
  await visitor.get('/dashboard').expect(303).expect('Location', '/login');
});
