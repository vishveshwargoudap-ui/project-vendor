const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const bcrypt = require('bcryptjs');
const request = require('supertest');
const createApp = require('../app');
const User = require('../models/User');
const MunicipalRecord = require('../models/MunicipalRecord');
const sms = require('../config/demo-sms');
const samples = require('../data/sample-records');
const testDatabase = require('./test-db');
const verifyLogin = require('./verify-login');

const password = 'Sample-Only-27';
let app, db;
function script(name, mode = 'development') {
  return promisify(execFile)(process.execPath, [require.resolve('../scripts/' + name)], {
    env: { ...process.env, NODE_ENV: mode, MONGO_URI: 'mongodb://127.0.0.1:27017/' + db.databaseName }
  });
}
before(async t => {
  db = await testDatabase(t);
  await script('seed-records');
  app = createApp();
});

async function token(agent, path) {
  const { text } = await agent.get(path).expect(200);
  return text.match(/name="_csrf" value="(\w+)"/)[1];
}

async function vendor(id) {
  const agent = request.agent(app);
  const email = 'link' + id + '@example.com';
  const registrationToken = await token(agent, '/register');
  await agent.post('/register').type('form').send({
    name: 'Test Vendor ' + id, mobile: '990000000' + id, password, email,
    _csrf: registrationToken
  }).expect(303);
  const _csrf = await token(agent, '/records/link');
  return {
    agent, email, _csrf,
    send: mobile => agent.post('/records/link/request').type('form').send({ mobile, _csrf }),
    verify: code => agent.post('/records/link/verify').type('form').send({ code, _csrf })
  };
}

async function latest(mobile) {
  const message = (await sms.messages()).find(item => item.mobile === mobile);
  assert.ok(message);
  assert.match(message.code, /^\d{6}$/);
  return message.code;
}

test('generic request responses, session binding, expiry, single claim and no reuse', async () => {
  const { mobile, reference } = samples[0];
  assert.equal(reference, 'VS-0428');
  const owner = await vendor(1);
  const stranger = await vendor(2);
  await request(app).get('/records/link').expect(303).expect('Location', '/login');
  await owner.agent.post('/records/link/request').type('form').send({ mobile }).expect(403);
  await owner.send('not a number').expect(422);
  const unknown = await owner.send('9888888888').expect(200);
  assert.equal((await sms.messages()).length, 0);
  const known = await owner.send('+91 ' + mobile).expect(200);
  assert.equal(known.text, unknown.text);
  const expired = await latest(mobile);
  assert.ok(!known.text.replaceAll(owner._csrf, '').includes(expired));
  assert.ok(!known.text.includes(reference));
  assert.ok((await script('sms-outbox')).stdout.includes(expired));
  await MunicipalRecord.updateOne({ reference }, { $set: { 'challenge.expiresAt': new Date(0) } });
  await owner.verify(expired).expect(422, /invalid or expired/);
  assert.equal((await sms.messages()).length, 0);
  assert.equal(await MunicipalRecord.countDocuments({ reference, ownerId: null }), 1);

  await owner.send(mobile).expect(200);
  const code = await latest(mobile);
  await stranger.verify(code).expect(422);
  await owner.agent.post('/records/link/verify').type('form').send({ code }).expect(403);
  const results = await Promise.all([owner.verify(code), owner.verify(code)]);
  assert.deepEqual(results.map(result => result.status).sort(), [303, 422]);
  assert.equal(results.find(result => result.status === 303).headers.location, '/dashboard');
  await owner.verify(code).expect(422);
  await owner.agent.get('/dashboard').expect(200, /VS-0428/);
  const unavailable = await stranger.send(mobile).expect(200);
  const missing = await stranger.send('9888888888').expect(200);
  assert.equal(unavailable.text, missing.text);
  await stranger.verify(code).expect(422);
  assert.equal((await sms.messages()).length, 0);
  assert.doesNotMatch((await stranger.agent.get('/dashboard')).text, /VS-0428/);
  await script('seed-records');
  const record = await MunicipalRecord.findOne({ reference }).select('+challenge');
  assert.equal(String(record.ownerId), (await User.findOne({ email: owner.email })).id);
  assert.ok(record.linkedAt);
  assert.equal(record.challenge, undefined);
  assert.equal(await MunicipalRecord.countDocuments(), samples.length);
  await owner.agent.get('/records/me').expect(200, /VS-0428/);
  await stranger.agent.get('/records/me/id.pdf').expect(404);
  await request(app).get('/records/me/id.pdf').expect(303).expect('Location', '/login');
  // Existing linked records have no ID metadata yet. First downloads must agree.
  await MunicipalRecord.updateOne({ reference }, { $unset: { expiresAt: 1 } });
  const download = () => owner.agent.get('/records/me/id.pdf').expect(200)
    .expect('Content-Type', /application\/pdf/).expect('Content-Disposition', /attachment/)
    .expect('Cache-Control', /no-store/);
  await Promise.all([download(), download()]);
  const card = await MunicipalRecord.findOne({ reference }).select('+verificationToken');
  assert.match(card.verificationToken, /^[a-zA-Z0-9_-]{32}$/);
  const url = '/verify/' + card.verificationToken;
  const result = await request(app).get(url).expect(200, /Active/).expect('Cache-Control', /no-store/);
  assert.equal(result.headers['set-cookie'], undefined);
  assert.equal((await owner.agent.get(url)).text, result.text);
  for (const secret of [record.id, owner.email, record.mobile, reference, 'Test Vendor 1', '_csrf']) {
    assert.ok(!result.text.includes(secret));
  }
  await request(app).get('/verify/' + record.id).expect(404);
  await request(app).get('/verify/' + 'z'.repeat(32)).expect(404);
  await MunicipalRecord.updateOne({ reference }, { $set: { expiresAt: new Date(0) } });
  await request(app).get(url).expect(200, /Expired/);
});

test('newest request wins, attempts are bounded and limited requests cannot issue another code', async () => {
  const { mobile } = samples[1];
  const first = await vendor(3);
  const second = await vendor(4);
  await first.send(mobile).expect(200);
  const old = await latest(mobile);
  await second.send(mobile).expect(200);
  const current = await latest(mobile);
  await first.verify(old).expect(422);
  await first.verify(current).expect(422);
  const wrong = current === '000000' ? '000001' : '000000';
  await Promise.all(Array.from({ length: 5 }, () => second.verify(wrong).expect(422)));
  await second.verify(current).expect(422);
  assert.equal((await MunicipalRecord.findOne({ mobile }).select('+challenge')).challenge.remaining, 0);
  assert.equal((await sms.messages()).length, 0);
  for (let i = 0; i < 4; i++) await second.send(mobile).expect(200);
  const valid = await latest(mobile);
  await second.send(mobile).expect(429);
  await second.verify(valid).expect(303);
  await first.verify(old).expect(422);
});

test('changed-number support reaches the configured officer without claiming or editing a record', async t => {
  process.env.NODE_ENV = 'development';
  t.after(() => { process.env.NODE_ENV = 'test'; });
  const user = await vendor(5);
  const email = process.env.OFFICER_EMAIL = 'number-help@example.com';
  await User.create({ name: 'Support', role: 'officer', email, passwordHash: await bcrypt.hash(password, 4) });
  await user.agent.get('/records/support').expect(200, /Request help/);
  await user.agent.post('/records/support').type('form').send({}).expect(403);
  for (let i = 0; i < 2; i++) {
    await user.agent.post('/records/support').type('form').send({
      _csrf: user._csrf, reference: samples[2].reference, mobile: '9888888888'
    }).expect(303);
  }
  await user.agent.get('/records/support').expect(200, /support queue/);
  assert.ok(await MunicipalRecord.exists({ ...samples[2], ownerId: null }));
  const officer = request.agent(app);
  const _csrf = await token(officer, '/officer');
  await officer.post('/officer').type('form').send({ email, password, _csrf }).expect(303);
  await verifyLogin(officer, email);
  await officer.get('/records/link').expect(403);
  const page = await officer.get('/admin').expect(200, /Mobile number support \(1\)/);
  assert.ok(page.text.includes(user.email));
  await officer.get('/records/outbox').expect(404);
  await user.agent.get('/records/outbox').expect(404);
  await user.agent.get('/scripts/sms-outbox.js').expect(404);
});

test('production has no mock sender, outbox, seed or verification fallback', async t => {
  const user = await vendor(6);
  await user.send(samples[2].mobile).expect(200);
  const code = await latest(samples[2].mobile);
  process.env.NODE_ENV = 'production';
  t.after(() => { process.env.NODE_ENV = 'test'; });
  assert.equal(sms.enabled(), false);
  await assert.rejects(sms.messages(), /disabled/);
  await assert.rejects(sms.send({ challenge: {} }, code), /disabled/);
  await assert.rejects(script('sms-outbox', 'production'), /requires development/);
  await assert.rejects(script('seed-records', 'production'), /requires development/);
  await user.agent.get('/records/link').expect(200, /unavailable/);
  await user.send(samples[2].mobile).expect(503);
  await user.verify(code).expect(503);
  assert.ok(await MunicipalRecord.exists({ ...samples[2], ownerId: null }));
});
