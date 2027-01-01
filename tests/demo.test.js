const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { MemoryStore } = require('express-session');
const request = require('supertest');
const express = require('express');
const { validateCommand } = require('../scripts/demo');
const { handleError } = require('../middleware/errors');
const createApp = require('../app');

test('demo reset requires explicit development mode, confirmation and a single loopback demo target', () => {
  const base = 'mongodb://127.0.0.1:27017/';
  const env = { NODE_ENV: 'development', MONGO_URI: base + 'vendorsetu_demo' };
  const args = ['reset', '--confirm=vendorsetu_demo'];
  assert.equal(validateCommand(env, args), env.MONGO_URI + '?directConnection=true');
  for (const NODE_ENV of ['production', 'test', undefined]) {
    assert.throws(() => validateCommand({ ...env, NODE_ENV }, args), /development/);
  }
  for (const wrong of [[], ['reset'], ['reset', '--confirm=test'], [...args, '--extra']]) {
    assert.throws(() => validateCommand(env, wrong), /confirm/);
  }
  for (const MONGO_URI of [
    undefined, base, base + 'admin', base + 'vendorsetu_demo_copy', base + 'vendorsetu_test_123',
    env.MONGO_URI + '?replicaSet=other', 'mongodb://example.com:27017/vendorsetu_demo',
    'mongodb://127.0.0.1:27017,example.com:27017/vendorsetu_demo',
    'mongodb://localhost:65536/vendorsetu_demo', 'mongodb://localhost:27017/vendorsetu_demo/other'
  ]) {
    assert.throws(() => validateCommand({ ...env, MONGO_URI }, args), /MONGO_URI/);
  }
});

test('production requires a secret and HTTPS, and sets a secure cookie behind the loopback proxy', async t => {
  const saved = { NODE_ENV: process.env.NODE_ENV, SESSION_SECRET: process.env.SESSION_SECRET };
  t.after(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  process.env.NODE_ENV = 'production';
  delete process.env.SESSION_SECRET;
  const build = () => createApp({ store: new MemoryStore() });
  assert.throws(build, /SESSION_SECRET/);
  process.env.SESSION_SECRET = randomBytes(32).toString('hex');
  const app = build();
  const insecure = await request(app).get('/login').expect(400, /HTTPS is required/);
  assert.equal(insecure.headers['set-cookie'], undefined);
  const secure = await request(app).get('/login').set('X-Forwarded-Proto', 'https')
    .expect(200).expect('Strict-Transport-Security', /max-age=/);
  const cookie = secure.headers['set-cookie'][0];
  for (const flag of ['Secure', 'HttpOnly', 'SameSite=Lax']) assert.ok(cookie.includes(flag));
});

test('unexpected errors do not return details or log private message text', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const app = express();
  app.get('/', () => { throw new Error('private-example-data'); });
  app.use(handleError);
  const page = await request(app).get('/').expect(500);
  assert.doesNotMatch(page.text, /private-example-data|Error:|\.js:/);
  assert.deepEqual(log.mock.calls[0].arguments, ['Request failed:', 'Error']);
});
