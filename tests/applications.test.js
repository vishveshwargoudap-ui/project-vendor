const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { readdir } = require('node:fs/promises');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const bcrypt = require('bcryptjs');
const request = require('supertest');
const sharp = require('sharp');
const { PDFDocument } = require('pdf-lib');
const createApp = require('../app');
const User = require('../models/User');
const Application = require('../models/Application');
const testDatabase = require('./test-db');
const verifyLogin = require('./verify-login');
const expireSession = require('./expire-session');
const documentRoot = require('./document-root');

const password = 'Demo-password-23';
let app, db, root, pdf, png, jpeg;
before(async t => {
  db = await testDatabase(t);
  root = await documentRoot(t);
  app = createApp({ documentRoot: root });
  const sample = await PDFDocument.create();
  sample.addPage().drawText('Fictional sample');
  pdf = Buffer.from(await sample.save());
  const image = sharp({ create: { width: 32, height: 32, channels: 3, background: 'green' } });
  png = await image.png().toBuffer();
  jpeg = await image.jpeg().toBuffer();
});

function tokens({ text }) {
  return {
    _csrf: text.match(/name="_csrf" value="(\w+)"/)[1],
    applicationId: text.match(/name="applicationId" value="([^"]*)"/)?.[1] || '',
    version: text.match(/name="version" value="(-?\d+)"/)?.[1]
  };
}

async function register(id) {
  const agent = request.agent(app);
  const { _csrf } = tokens(await agent.get('/register'));
  await agent.post('/register').type('form').send({
    name: 'Demo ' + id, password, email: 'test' + id + '@example.com', mobile: '900000000' + id, _csrf
  }).expect(303);
  return agent;
}

const details = { shopName: 'Test stall', trade: 'Flowers', ward: 'Jayanagar', location: 'Market gate' };
const form = async agent => tokens(await agent.get('/applications/new').expect(200));

test('only vendors can save drafts, with CSRF, file count, size and content limits', async () => {
  await request(app).get('/applications/new').expect(303).expect('Location', '/login');
  const vendor = await register(1);
  const fields = { ...details, ...await form(vendor) };
  const upload = extra => vendor.post('/applications/draft').field({ ...fields, ...extra });
  await upload({ _csrf: 'bad' }).attach('documents', pdf, 'a.pdf').expect(403);
  await upload().attach('documents', Buffer.alloc(2 * 1024 * 1024 + 1), 'big.pdf').expect(413);
  const many = upload();
  for (let i = 0; i < 4; i++) many.attach('documents', png, 'a.png');
  await many.expect(400);
  for (const [bytes, name] of [[png, 'test.jpg'], [Buffer.from('%PDF-1.7\nstartxref\n0\n%%EOF'), 'bad.pdf'],
    [jpeg.subarray(0, 30), 'test.jpeg'], [pdf, 'test.exe']]) {
    await upload().attach('documents', bytes, name).expect(422, /valid PDF/);
  }
  for (const invalid of [{ trade: 'missing' }, { ward: 'unknown' }, { location: '   ' }, { location: '!!!' }]) {
    await vendor.post('/applications/review').field({ ...fields, ...invalid })
      .attach('documents', pdf, 'sample.pdf').expect(422);
  }
  await vendor.post('/applications/review').field(fields).expect(422, /at least one/);
  assert.deepEqual(await readdir(root), []);
  assert.equal(await Application.countDocuments(), 0);
});

test('draft persists, validates cumulative count and protects against stale edits and submissions', async () => {
  const vendor = await register(2);
  await vendor.post('/applications/draft').field({ ...await form(vendor), ...details, ward: '' })
    .attach('documents', png, 'stall.png').attach('documents', jpeg, 'sample.jpg')
    .expect(303).expect('Location', '/applications/new');
  await vendor.get('/dashboard').expect(200, /Continue draft/);
  const draft = await vendor.get('/applications/new').expect(200, /stall.png/);
  assert.match(draft.text, /value="Market gate"/);
  const fields = { ...tokens(draft), ...details };
  await vendor.post('/applications/review').field(fields).attach('documents', png, 'b.png')
    .attach('documents', pdf, 'a.pdf').expect(422, /at most three/);
  const removed = draft.text.match(/name="remove" value="([^"]+)"/)[1];
  await vendor.post('/applications/review').field({ ...fields, remove: removed })
    .attach('documents', pdf, 'new.pdf').expect(303);
  assert.ok(!(await readdir(root)).includes(removed));
  assert.equal((await readdir(root)).length, 2);
  await vendor.get('/applications/documents/' + removed).expect(404);
  const review = await vendor.get('/applications/review').expect(200, /new.pdf/);
  assert.doesNotMatch(review.text, /stall.png/);
  await vendor.post('/applications/draft').field(fields).expect(409);
  await vendor.post('/applications/draft').field({ ...tokens(review), ...details, trade: 'Drinks' }).expect(303);
  await vendor.post('/applications').type('form').send({ ...tokens(review), consent: 'yes' }).expect(409);
  assert.equal(await Application.countDocuments({ status: 'pending' }), 0);
});

test('simultaneous and repeated submissions yield one reference, documents stay private', async () => {
  const owner = await register(3);
  const stranger = await register(4);
  const officer = request.agent(app);
  const email = 'reviewer@example.com';
  const reviewer = await User.create({ name: 'Demo officer', role: 'officer', email, passwordHash: await bcrypt.hash(password, 4) });
  const { _csrf } = tokens(await officer.get('/officer'));
  await officer.post('/officer').type('form').send({ email, password, _csrf }).expect(303);
  await verifyLogin(officer, email);
  await officer.get('/applications/new').expect(403);
  await owner.post('/applications/review').field({
    ...await form(owner), ...details, reviewerIds: reviewer.id, name: 'Fake name'
  }).attach('documents', pdf, 'private.pdf').expect(303);
  const review = await owner.get('/applications/review').expect(200, /Demo 3/);
  const url = review.text.match(/href="(\/applications\/documents\/[^"]+)"/)[1];
  await stranger.get(url).expect(404);
  await officer.get(url).expect(404);
  const otherDraft = await stranger.get('/applications/new').expect(200);
  assert.doesNotMatch(otherDraft.text, /private.pdf|Market gate/);
  const submit = consent => owner.post('/applications').type('form').send({ ...tokens(review), consent });
  await submit('no').expect(422, /Confirm your consent/);
  await owner.post('/applications').type('form').send({ consent: 'yes' }).expect(403);
  const [a, b] = await Promise.all([submit('yes').expect(303), submit('yes').expect(303)]);
  const status = a.headers.location;
  assert.match(status, /^\/applications\/VS-[0-9A-F]{16}$/);
  assert.equal(b.headers.location, status);
  await submit('yes').expect(303).expect('Location', status);
  await owner.get('/applications/new').expect(303).expect('Location', status);
  await owner.get(status).expect(200, /Pending review/);
  const pending = await Application.find({ status: 'pending' });
  assert.equal(pending.length, 1);
  assert.equal('/applications/' + pending[0].reference, status);
  assert.equal(pending[0].consent, true);
  const doc = pending[0].documents[0];
  assert.ok((await readdir(root)).includes(doc._id));
  await request(app).get('/uploads/' + doc._id).expect(404);
  await request(app).get(url).expect(404);
  for (const agent of [stranger, officer]) {
    await agent.get(url).expect(404);
    await agent.get(status).expect(404);
  }
  const assign = address => promisify(execFile)(process.execPath, [
    require.resolve('../scripts/assign-reviewer'), pending[0].reference, address
  ], { env: { ...process.env, NODE_ENV: 'development', MONGO_URI: 'mongodb://127.0.0.1:27017/' + db.databaseName } });
  await assert.rejects(assign('test4@example.com'), /Officer account not found/);
  await assign(email);
  await officer.get('/admin').expect(200, new RegExp(pending[0].reference));
  await officer.get(status).expect(200, /Pending review/);
  await officer.get('/admin' + status).expect(200, /private.pdf/);
  await officer.get(url + '/preview').expect(404);
  await officer.get(url + '/thumbnail').expect(404);
  for (const agent of [owner, officer]) {
    const result = await agent.get(url).expect(200).expect('Content-Disposition', /attachment/)
      .expect('Cache-Control', /no-store/);
    assert.deepEqual(result.body, pdf);
  }
  await Application.updateOne({ _id: pending[0]._id }, { $set: { reviewerIds: [] } });
  await officer.get(url).expect(404);
});

test('only the configured demo officer sees submissions and file access ends on session expiry', async t => {
  const { NODE_ENV, OFFICER_EMAIL } = process.env;
  t.after(() => {
    for (const [key, value] of Object.entries({ NODE_ENV, OFFICER_EMAIL })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.NODE_ENV = 'development';
  process.env.OFFICER_EMAIL = 'assigned@example.com';
  async function signIn(email) {
    await User.create({ name: 'Officer', role: 'officer', email, passwordHash: await bcrypt.hash(password, 4) });
    const agent = request.agent(app);
    const { _csrf } = tokens(await agent.get('/officer'));
    await agent.post('/officer').type('form').send({ email, password, _csrf }).expect(303);
    await verifyLogin(agent, email);
    return agent;
  }
  const assigned = await signIn(process.env.OFFICER_EMAIL);
  const other = await signIn('other@example.com');
  const owner = await register(5);
  await owner.post('/applications/review').field({ ...await form(owner), ...details })
    .attach('documents', png, 'draft.png').expect(303);
  const review = await owner.get('/applications/review').expect(200);
  const file = review.text.match(/href="(\/applications\/documents\/[^"]+)"/)[1];
  await assigned.get(file).expect(404);
  const result = await owner.post('/applications').type('form').send({ ...tokens(review), consent: 'yes' }).expect(303);
  const status = result.headers.location;
  const dashboard = await assigned.get('/admin').expect(200, /Demo 5/);
  assert.ok(dashboard.text.includes(status));
  await assigned.get(status).expect(200, /Market gate/);
  await assigned.get(file).expect(200);
  await other.get('/admin').expect(200, /No applications are assigned/);
  await other.get(status).expect(404);
  await other.get(file).expect(404);
  await assigned.get(file + '/preview').expect(200);
  await assigned.get(file + '/thumbnail').expect(200);
  const reviewer = await User.findOne({ email: process.env.OFFICER_EMAIL });
  await expireSession(db, reviewer.id);
  for (const resource of [file, file + '/preview', file + '/thumbnail']) {
    await assigned.get(resource).expect(404);
  }
  assert.deepEqual((await owner.get(file).expect(200)).body, png);
});
