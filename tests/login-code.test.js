const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { promisify } = require('node:util');
const { execFile } = require('node:child_process');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');
const createApp = require('../app');
const testDatabase = require('./test-db');
const User = require('../models/User');
const LoginCode = require('../models/LoginCode');
const mail = require('../config/login-email');

let db, app;
const email = 'demo.officer@example.com';
const password = 'Demo-officer-123';
before(async t => {
  db = await testDatabase(t);
  await User.create({ name: 'Test Officer', email, passwordHash: await bcrypt.hash(password, 4), role: 'officer' });
  app = createApp();
});

async function token(agent, path = '/login/verify') {
  const { text } = await agent.get(path).expect(200);
  return text.match(/name="_csrf" value="(\w+)"/)[1];
}

async function begin(agent, status = 303) {
  const _csrf = await token(agent, '/officer');
  return agent.post('/officer').type('form').send({ _csrf, email, password }).expect(status);
}

const verify = (agent, _csrf, code) => agent.post('/login/verify').type('form').send({ _csrf, code });

test('sign-in codes are private, session-bound, replaced on resend and consumed once', async () => {
  const agent = request.agent(app);
  const initial = await begin(agent);
  assert.equal(initial.headers.location, '/login/verify');
  const [{ demoCode }] = await mail.messages();
  const { stdout } = await promisify(execFile)(process.execPath, [require.resolve('../scripts/email-outbox')], {
    env: { ...process.env, NODE_ENV: 'development', MONGO_URI: 'mongodb://127.0.0.1:27017/' + db.databaseName }
  });
  assert.ok(stdout.includes(demoCode));
  const csrf = await token(agent);
  const page = await agent.get('/login/verify').expect('Cache-Control', /no-store/);
  assert.ok(!page.text.replaceAll(csrf, '').includes(demoCode));
  await agent.get('/scripts/email-outbox.js').expect(404);
  await verify(agent, 'bad', demoCode).expect(403);
  const other = request.agent(app);
  await verify(other, await token(other, '/officer'), demoCode).expect(303).expect('Location', '/login');
  await other.get('/admin').expect(303);
  const original = await LoginCode.findOne({ email });
  await agent.post('/login/resend').type('form').send({ _csrf: csrf }).expect(303);
  assert.notEqual((await LoginCode.findOne({ email })).requestId, original.requestId);
  const [{ demoCode: current }] = await mail.messages();
  const fresh = await token(agent);
  if (demoCode !== current) await verify(agent, fresh, demoCode).expect(422);
  await agent.get('/admin').expect(303);
  const results = await Promise.all([verify(agent, fresh, current), verify(agent, fresh, current)]);
  assert.deepEqual(results.map(item => item.status).sort(), [303, 422]);
  assert.equal((await mail.messages()).length, 0);
  await agent.get('/admin').expect(200);
});

test('expired and exhausted codes cannot sign in, and requests are throttled', async () => {
  app = createApp();
  const agent = request.agent(app);
  await begin(agent);
  const [{ demoCode: expired }] = await mail.messages();
  await LoginCode.updateOne({ email }, { $set: { expiresAt: new Date(0) } });
  await verify(agent, await token(agent), expired).expect(422);
  await begin(agent);
  const [{ demoCode }] = await mail.messages();
  const csrf = await token(agent);
  const wrong = demoCode === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) await verify(agent, csrf, wrong).expect(422);
  await verify(agent, csrf, demoCode).expect(422);
  await agent.get('/admin').expect(303);
  await agent.post('/login/resend').type('form').send({ _csrf: csrf }).expect(422);
  await begin(agent);
  await begin(agent);
  await begin(agent, 429);
});

test('SMTP mode delivers to the stored address, excludes demo codes and blocks login on delivery failure', async t => {
  app = createApp();
  const agent = request.agent(app);
  const settings = { SMTP_HOST: 'smtp.example.com', SMTP_USER: 'sender', SMTP_PASS: 'test', SMTP_FROM: 'sender@example.com' };
  Object.assign(process.env, settings);
  t.after(() => { for (const key of Object.keys(settings)) delete process.env[key]; });
  let message;
  const transport = t.mock.method(nodemailer, 'createTransport', () => ({
    async sendMail(data) { message = data; }
  }));
  await begin(agent);
  assert.equal(message.to.address, email);
  assert.equal(transport.mock.calls[0].arguments[0].requireTLS, true);
  await assert.rejects(mail.messages(), /disabled/);
  assert.equal((await LoginCode.findOne({ email }).select('+demoCode')).demoCode, undefined);
  const code = message.text.match(/\b\d{6}\b/)[0];
  await verify(agent, await token(agent), code).expect(303).expect('Location', '/admin');
  transport.mock.mockImplementation(() => ({ async sendMail() { throw new Error('Delivery failed'); } }));
  const failed = request.agent(app);
  await begin(failed, 503);
  await failed.get('/admin').expect(303);
  assert.equal(await LoginCode.countDocuments({ email }), 0);
});
