const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const createApp = require('../app');
const User = require('../models/User');
const Vendor = require('../models/Vendor');
const testDatabase = require('./test-db');
const verifyLogin = require('./verify-login');
const expireSession = require('./expire-session');

let app, db;
before(async t => {
  db = await testDatabase(t);
  app = createApp();
});

const example = id => ({
  email: 'vendor' + id + '@example.com', password: 'Example-Only-27',
  name: 'Demo Vendor ' + id, mobile: '900000000' + id
});

async function form(agent, path) {
  const response = await agent.get(path).expect(200);
  const token = response.text.match(/name="_csrf" value="([0-9a-f]{64})"/);
  assert.ok(token, 'Expected a CSRF token on ' + path);
  return { _csrf: token[1], cookie: response.headers['set-cookie']?.[0] };
}

async function post(agent, path, values, status = 303) {
  const { _csrf } = await form(agent, path);
  return agent.post(path).type('form').send({ _csrf, ...values }).expect(status);
}

test('invalid data and missing CSRF tokens cannot create accounts', async () => {
  const agent = request.agent(app);
  await agent.post('/register').type('form').send(example(1)).expect(403);
  for (const invalid of [{ mobile: '123' }, { email: 'invalid' }, { password: 'short' }, { password: '🙂'.repeat(20) }]) {
    const res = await post(agent, '/register', { ...example(1), ...invalid }, 422);
    assert.ok(!res.text.includes(example(1).password));
  }
  assert.equal(await User.countDocuments(), 0);
});

test('registration normalizes details, ignores role input, rotates the session and hashes passwords', async () => {
  const agent = request.agent(app);
  const { _csrf, cookie } = await form(agent, '/register');
  const result = await agent.post('/register').type('form').send({
    ...example(1), _csrf, email: ' VENDOR1@Example.com ', mobile: '+91 90000-00001', role: 'officer'
  }).expect(303).expect('Location', '/dashboard');
  const freshCookie = result.headers['set-cookie'][0];
  assert.match(freshCookie, /HttpOnly/);
  assert.match(freshCookie, /SameSite=Lax/);
  assert.notEqual(cookie.split(';')[0], freshCookie.split(';')[0]);
  const user = await User.findOne({ email: example(1).email }).select('+passwordHash');
  assert.equal(user.role, 'vendor');
  assert.equal(user.mobile, example(1).mobile);
  assert.ok(await bcrypt.compare(example(1).password, user.passwordHash));
  assert.equal((await Vendor.findOne({ ownerId: user._id })).published, false);
  await agent.get('/dashboard').expect('Cache-Control', /no-store/).expect(200, /Demo Vendor 1/);
  await agent.get('/admin').expect(403);
  await agent.post('/logout').type('form').send({ _csrf }).expect(403);
});

test('existing emails and mobile numbers cannot register twice', async () => {
  const agent = request.agent(app);
  const total = await User.countDocuments();
  await post(request.agent(app), '/register', example(3));
  await post(agent, '/register', { ...example(2), email: example(3).email.toUpperCase() }, 409);
  await post(agent, '/register', { ...example(2), mobile: example(3).mobile }, 409);
  assert.equal(await User.countDocuments(), total + 1);
});

test('two vendors can edit only their own private stall', async () => {
  const first = request.agent(app);
  const second = request.agent(app);
  const total = await Vendor.countDocuments();
  await post(first, '/register', example(4));
  await post(second, '/register', example(2));
  const other = await User.findOne({ email: example(2).email });
  const otherVendor = await Vendor.findOne({ ownerId: other._id });
  const { _csrf } = await form(first, '/dashboard');
  await second.post('/profile').type('form').send({ _csrf, shopName: 'Cross-account' }).expect(403);
  await first.post('/profile').type('form').send({
    _csrf, shopName: 'Private Mangoes', ownerId: other.id, vendorId: otherVendor.id, published: true, status: 'active'
  }).expect(303);
  await first.get('/dashboard').expect(200, /Private Mangoes/);
  const result = await second.get('/dashboard?vendorId=other').expect(200);
  assert.doesNotMatch(result.text, /Private Mangoes|vendor4@example.com/);
  assert.equal(await Vendor.countDocuments(), total + 2);
  assert.equal(await Vendor.countDocuments({ published: true }), 0);
  await request(app).get('/vendors?q=Private').expect(200, /No stalls found/);
});

test('login rotates the session and logout invalidates the old cookie', async () => {
  await post(request.agent(app), '/register', example(5));
  const agent = request.agent(app);
  const { _csrf, cookie } = await form(agent, '/login');
  await post(agent, '/login', { ...example(5), password: 'Wrong-password' }, 401);
  await post(agent, '/officer', example(5), 401);
  await agent.post('/login').type('form').send({ ...example(5), _csrf }).expect(303).expect('Location', '/login/verify');
  await agent.get('/dashboard').expect(303).expect('Location', '/login');
  const result = await verifyLogin(agent, example(5).email, '/dashboard');
  const signedIn = result.headers['set-cookie'][0].split(';')[0];
  assert.notEqual(signedIn, cookie.split(';')[0]);
  const dashboard = await form(agent, '/dashboard');
  await agent.post('/logout').type('form').send({ _csrf: dashboard._csrf }).expect(303);
  await agent.get('/dashboard').expect(303).expect('Location', '/login');
  await request(app).get('/dashboard').set('Cookie', signedIn).expect(303);
});

test('expired MongoDB sessions lose access', async () => {
  const agent = request.agent(app);
  await post(agent, '/register', example(6));
  await agent.get('/dashboard').expect(200);
  const user = await User.findOne({ email: example(6).email });
  await expireSession(db, user.id);
  await agent.get('/dashboard').expect(303).expect('Location', '/login');
});

test('development officer seed is idempotent and keeps roles separate', async () => {
  const credentials = { email: 'officer@example.com', password: 'Example-Only-38' };
  const env = {
    ...process.env, NODE_ENV: 'development', MONGO_URI: 'mongodb://127.0.0.1:27017/' + db.databaseName,
    OFFICER_EMAIL: credentials.email, OFFICER_PASSWORD: credentials.password
  };
  const seed = () => promisify(execFile)(process.execPath, [require.resolve('../scripts/seed-officer')], { env });
  await seed();
  await seed();
  assert.equal(await User.countDocuments({ role: 'officer' }), 1);
  const agent = request.agent(app);
  await post(agent, '/officer', credentials);
  await agent.get('/admin').expect(303).expect('Location', '/officer');
  await verifyLogin(agent, credentials.email);
  await agent.get('/admin').expect(200);
  await agent.get('/dashboard').expect(403);
});

test('failed login attempts are throttled', async () => {
  const agent = request.agent(createApp());
  const { _csrf } = await form(agent, '/login');
  for (let i = 0; i < 11; i++) {
    await agent.post('/login').type('form').send({ _csrf, email: 'demo@example.com', password: 'bad-pass' })
      .expect(i < 10 ? 401 : 429);
  }
});
