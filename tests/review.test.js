const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const sharp = require('sharp');
const createApp = require('../app');
const User = require('../models/User');
const Vendor = require('../models/Vendor');
const Product = require('../models/Product');
const directory = require('../services/directory');
const Application = require('../models/Application');
const Notification = require('../models/Notification');
const MunicipalRecord = require('../models/MunicipalRecord');
const testDatabase = require('./test-db');
const documentRoot = require('./document-root');
const verifyLogin = require('./verify-login');

let app, image, officer, colleague;
const password = 'Only-for-demo-82';
const fields = { shopName: 'Sample cart', ward: 'Jayanagar', trade: 'Flowers', location: 'Market entrance' };
const post = (agent, path, data) => agent.post(path).type('form').send(data);
const csrf = page => page.text.match(/name="_csrf" value="(\w+)"/)[1];
const tokens = page => ({
  _csrf: csrf(page),
  version: page.text.match(/name="version" value="(-?\d+)"/)[1],
  applicationId: page.text.match(/name="applicationId" value="([^"]*)"/)?.[1] || ''
});

async function reviewer(name) {
  const email = name + '@example.com';
  const user = await User.create({ name, email, role: 'officer', passwordHash: await bcrypt.hash(password, 4) });
  const agent = request.agent(app);
  const _csrf = csrf(await agent.get('/officer'));
  await post(agent, '/officer', { email, password, _csrf }).expect(303);
  await verifyLogin(agent, email);
  return { agent, user, _csrf: csrf(await agent.get('/admin').expect(200)) };
}

async function vendor(id) {
  const agent = request.agent(app);
  const email = 'applicant' + id + '@example.com';
  const _csrf = csrf(await agent.get('/register'));
  await post(agent, '/register', {
    email, name: 'Applicant ' + id, password, mobile: '990000000' + id, _csrf
  }).expect(303);
  return { agent, user: await User.findOne({ email }), _csrf: csrf(await agent.get('/dashboard')) };
}

async function submit({ agent }, changes = {}, attach = true) {
  const page = await agent.get('/applications/new').expect(200);
  const save = agent.post('/applications/review').field({ ...tokens(page), ...fields, ...changes });
  if (attach) save.attach('documents', image, 'sample.png');
  await save.expect(303).expect('Location', '/applications/review');
  const review = await agent.get('/applications/review').expect(200);
  const response = await post(agent, '/applications', { ...tokens(review), consent: 'yes' }).expect(303);
  return response.headers.location;
}

before(async t => {
  await testDatabase(t);
  process.env.NODE_ENV = 'test';
  app = createApp({ documentRoot: await documentRoot(t) });
  image = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'green' } }).png().toBuffer();
  officer = await reviewer('reviewer');
  colleague = await reviewer('colleague');
});

async function assign(path) {
  const list = await officer.agent.get('/admin/applications?assignment=unassigned&ward=Jayanagar').expect(200);
  assert.ok(list.text.includes(path + '/assign'));
  const item = await Application.findOne({ reference: path.split('/').at(-1) });
  await post(officer.agent, path + '/assign', {
    _csrf: officer._csrf, version: item.__v, reviewerId: officer.user.id
  }).expect(303).expect('Location', path);
}

test('officer-only review, changes, same-reference resubmission and exactly one registration on approval', async () => {
  const owner = await vendor(1);
  const status = await submit(owner);
  const path = '/admin' + status;
  for (const url of ['/admin', '/admin/applications', path]) await owner.agent.get(url).expect(403);
  await post(owner.agent, path + '/decision', { _csrf: owner._csrf, decision: 'approve' }).expect(403);
  await post(owner.agent, path + '/assign', { _csrf: owner._csrf, reviewerId: officer.user.id }).expect(403);
  await officer.agent.get(path).expect(404);
  const available = await officer.agent.get('/admin/applications?status=pending').expect(200);
  assert.doesNotMatch(available.text, /Applicant 1|Market entrance|sample.png/);
  await post(officer.agent, path + '/assign', { ...tokens(available), reviewerId: owner.user.id }).expect(422);
  await assign(path);
  await officer.agent.get('/admin/applications?status=approved').expect(200, /No applications match/);
  await officer.agent.get('/admin/applications?ward=invalid').expect(400);
  const queue = await officer.agent.get('/admin/applications?assignment=mine&type=registration').expect(200, /Applicant 1/);
  await colleague.agent.get(path).expect(404);
  await post(colleague.agent, path + '/decision', { _csrf: colleague._csrf, decision: 'approve' }).expect(404);
  const detail = await officer.agent.get(path).expect(200, /Market entrance/);
  const file = detail.text.match(/<img src="(\/applications\/documents\/[^"]+\/preview)"/)[1];
  const thumbnail = file.replace('/preview', '/thumbnail');
  assert.ok(queue.text.includes(thumbnail));
  assert.ok(!available.text.includes(thumbnail));
  const preview = await officer.agent.get(file).expect(200).expect('Content-Type', /image\/png/)
    .expect('Content-Disposition', 'inline').expect('Cache-Control', /no-store/);
  assert.deepEqual(preview.body, image);
  await officer.agent.get(thumbnail).expect(200).expect('Content-Type', /image\/jpeg/).expect('Cache-Control', /no-store/);
  for (const url of [file, thumbnail]) {
    await request(app).get(url).expect(404);
    await colleague.agent.get(url).expect(404);
    await owner.agent.get(url).expect(404);
  }
  const first = tokens(detail);
  const decide = (data, code) => post(officer.agent, path + '/decision', { ...first, ...data }).expect(code);
  await decide({ _csrf: 'bad', decision: 'approve' }, 403);
  for (const decision of ['request_changes', 'reject']) await decide({ decision, reason: '  ' }, 422);
  await decide({ decision: 'request_changes', reason: 'Specify which gate.' }, 303);
  await owner.agent.get('/notifications').expect(200, /Changes requested for your application/);
  await owner.agent.get(status).expect(200, /Specify which gate/);
  await officer.agent.get(file).expect(404);
  await officer.agent.get(thumbnail).expect(404);
  assert.equal(await submit(owner, { location: 'North gate' }, false), status);
  await decide({ decision: 'approve' }, 409);
  const edited = await officer.agent.get(path).expect(200, /North gate/);
  const approve = () => decide({ ...tokens(edited), decision: 'approve' }, 303);
  await Promise.all([approve(), approve()]);
  await approve();
  const notices = await Notification.find({ reference: status.split('/').at(-1) }).sort({ at: 1 });
  assert.deepEqual(notices.map(item => item.title), ['Changes requested for your application', 'Application approved']);
  assert.ok(notices.every(item => item.recipientId.equals(owner.user._id) && item.href === status));
  assert.equal(new Set(notices.map(item => item.eventId)).size, 2);
  const approved = notices[1];
  await owner.agent.get('/dashboard').expect(200, /2 unread/);
  await owner.agent.get('/notifications').expect('Cache-Control', /no-store/).expect(200, /Application approved/);
  const record = await MunicipalRecord.findOne({ ownerId: owner.user._id });
  assert.equal(await MunicipalRecord.countDocuments(), 1);
  assert.equal(record.location, 'North gate');
  assert.match(record.reference, /^REG-[0-9A-F]{12}$/);
  const item = await Application.findOne({ ownerId: owner.user._id });
  assert.equal(item.registrationNumber, record.reference);
  assert.deepEqual(item.history.map(event => event.status), ['pending', 'changes_requested', 'pending', 'approved']);
  for (const event of [item.history[1], item.history[3]]) {
    assert.equal(event.previousStatus, 'pending');
    assert.equal(event.reviewerId.toString(), officer.user.id);
    assert.ok(event.at instanceof Date);
  }
  await owner.agent.get(status).expect(200, new RegExp(record.reference));
  await owner.agent.get('/applications/' + item.id).expect(200, /Specify which gate/);
  await owner.agent.get('/track').query({ reference: item.reference.toLowerCase() })
    .expect(303).expect('Location', status);
  await owner.agent.get('/applications/lookup').query({ reference: record.reference })
    .expect(303).expect('Location', '/records/me');
  await owner.agent.get('/records/me').expect(200, /North gate/);
  const stranger = await vendor(7);
  const read = '/notifications/' + approved.id + '/read';
  await request(app).get('/notifications').expect(303).expect('Location', '/login');
  const privateList = await stranger.agent.get('/notifications').query({ recipientId: owner.user.id }).expect(200);
  assert.ok(!privateList.text.includes(item.reference));
  await post(stranger.agent, read, { _csrf: stranger._csrf, recipientId: owner.user.id }).expect(404);
  await post(officer.agent, read, { _csrf: officer._csrf }).expect(404);
  await post(owner.agent, read, {}).expect(403);
  assert.equal((await Notification.findById(approved.id)).readAt, null);
  await post(owner.agent, read, { _csrf: owner._csrf }).expect(303).expect('Location', '/notifications');
  const readAt = (await Notification.findById(approved.id)).readAt;
  assert.ok(readAt instanceof Date);
  await post(owner.agent, read, { _csrf: owner._csrf }).expect(303);
  await approve();
  assert.equal(await Notification.countDocuments({ eventId: approved.eventId }), 1);
  assert.deepEqual((await Notification.findById(approved.id)).readAt, readAt);
  await owner.agent.get('/dashboard').expect(200, /1 unread/);
  await stranger.agent.get('/records/me').query({ ownerId: owner.user.id }).expect(404);
  await stranger.agent.get('/records/' + record.id).expect(404);
  await stranger.agent.get('/records/me/id.pdf').query({ recordId: record.id }).expect(404);
  await stranger.agent.get('/applications/' + item.id).expect(404);
  await stranger.agent.get('/applications/lookup').query({ reference: item.reference }).expect(404);
  await stranger.agent.get('/track').query({ reference: record.reference }).expect(404);
  await request(app).get('/applications/lookup').expect(303).expect('Location', '/login');
  await officer.agent.get('/records/me/id.pdf').expect(403);
  await owner.agent.get('/dashboard').expect(200, /Renew registration/);
  await decide({ decision: 'reject', reason: 'Out of date' }, 409);
  assert.equal((await Vendor.findOne({ ownerId: owner.user._id })).published, false);

  for (const type of ['renewal', 'correction']) {
    const before = await MunicipalRecord.findById(record.id);
    const next = '/admin' + await submit(owner, { type, location: type + ' stall' });
    const unapproved = await MunicipalRecord.findById(record.id);
    assert.equal(unapproved.location, before.location);
    assert.equal(unapproved.expiresAt.getTime(), before.expiresAt.getTime());
    const privatePage = await owner.agent.get('/records/me').expect(200);
    assert.ok(privatePage.text.includes(before.location));
    assert.ok(!privatePage.text.includes(type + ' stall'));
    await assign(next);
    const decision = { ...tokens(await officer.agent.get(next)), decision: 'approve' };
    await post(officer.agent, next + '/decision', decision).expect(303);
    await post(officer.agent, next + '/decision', decision).expect(303);
    const events = await Notification.find({ reference: next.split('/').at(-1) });
    assert.equal(events.length, 1);
    assert.equal(events[0].title, type === 'correction' ? 'Correction approved' : 'Renewal approved');
    assert.ok(events[0].recipientId.equals(owner.user._id));
    const updated = await MunicipalRecord.findById(record.id);
    assert.equal(updated.reference, record.reference);
    assert.equal(updated.location, type + ' stall');
    assert.equal(updated.expiresAt.getTime() - before.expiresAt.getTime(), type === 'renewal' ? 365 * 86400000 : 0);
    assert.ok(updated[type === 'renewal' ? 'renewedAt' : 'correctedAt']);
  }
  await approve();
  assert.equal(await MunicipalRecord.countDocuments(), 1);
  assert.equal((await MunicipalRecord.findById(record.id)).location, 'correction stall');
  assert.equal(await Application.countDocuments({ ownerId: owner.user._id, status: 'approved' }), 3);
  assert.equal((await Vendor.findOne({ ownerId: owner.user._id })).published, false);
});

test('transfer revokes review rights and rejection records the reason without issuing a record', async () => {
  const owner = await vendor(2);
  const status = await submit(owner);
  const path = '/admin' + status;
  await assign(path);
  const original = tokens(await officer.agent.get(path));
  await post(officer.agent, path + '/assign', { ...original, reviewerId: colleague.user.id }).expect(303);
  await officer.agent.get(path).expect(404);
  await post(officer.agent, path + '/decision', { ...original, decision: 'approve' }).expect(404);
  const detail = await colleague.agent.get(path).expect(200);
  await post(colleague.agent, path + '/decision', {
    ...tokens(detail), decision: 'reject', reason: 'Outside this ward.'
  }).expect(303);
  await owner.agent.get(status).expect(200, /Outside this ward/);
  await owner.agent.get('/notifications').expect(200, /Application rejected/);
  await colleague.agent.get('/admin/applications?status=rejected').expect(200, /Applicant 2/);
  assert.equal(await MunicipalRecord.countDocuments({ ownerId: owner.user._id }), 0);
});

test('a mobile match cannot claim an existing unlinked registration', async () => {
  const owner = await vendor(3);
  const original = await MunicipalRecord.create({ reference: 'VS-1000', mobile: owner.user.mobile });
  const path = '/admin' + await submit(owner);
  await assign(path);
  const form = tokens(await officer.agent.get(path));
  await post(officer.agent, path + '/decision', { ...form, decision: 'approve' }).expect(409);
  assert.equal((await MunicipalRecord.findById(original.id)).ownerId, undefined);
  const application = await Application.findOne({ ownerId: owner.user._id });
  assert.equal(application.status, 'pending');
  assert.equal(application.approval, undefined);
  assert.equal(application.history.length, 1);
  assert.equal(await Notification.countDocuments({ recipientId: owner.user._id }), 0);
});

test('resume after registration was issued but the final application write was interrupted', async () => {
  const owner = await vendor(4);
  const path = '/admin' + await submit(owner);
  await assign(path);
  const application = await Application.findOne({ ownerId: owner.user._id });
  application.status = 'approving';
  application.approval = {
    previousStatus: 'pending', status: 'approved', reviewerId: officer.user._id,
    reviewerName: officer.user.name, at: new Date()
  };
  await application.save();
  const original = await MunicipalRecord.create({
    reference: 'REG-000000000123', mobile: owner.user.mobile, ownerId: owner.user._id,
    appliedApplicationIds: [application._id]
  });
  const form = tokens(await officer.agent.get(path).expect(200, /Resume approval/));
  await post(officer.agent, path + '/decision', { ...form, decision: 'approve' }).expect(303);
  const completed = await Application.findById(application.id);
  assert.equal(completed.status, 'approved');
  assert.equal(await Notification.countDocuments({ recipientId: owner.user._id }), 1);
  assert.equal(completed.registrationNumber, original.reference);
  assert.equal(completed.history.at(-1).at.getTime(), application.approval.at.getTime());
  assert.equal(await MunicipalRecord.countDocuments({ ownerId: owner.user._id }), 1);
});

test('pending, approval, consent, hide and expiry apply to the entire public directory', async () => {
  const owner = await vendor(5);
  const other = await vendor(6);
  const { agent, _csrf } = owner;
  const shop = await Vendor.findOne({ ownerId: owner.user._id });
  const status = await submit(owner, { location: 'Private house 31', shopName: 'Application name only' });
  await post(agent, '/shop', {
    _csrf, shopName: 'Sunrise Organics', hours: '6 am to noon', landmark: 'Jayanagar · Library steps',
    displayOptions: 'yes', showLandmark: 'yes', published: 'true'
  }).expect(303);
  const product = { _csrf, price: '120', unit: 'kg', stock: '8642', available: 'true' };
  await agent.post('/products').field({ ...product, name: 'Golden mangoes', photoPublic: 'yes' })
    .attach('photo', image, 'sample.png').expect(303);
  await post(agent, '/products', { ...product, name: 'Private lemons', visible: 'false' }).expect(303);
  await post(agent, '/products', { ...product, name: 'Sold out apples', available: 'false' }).expect(303);
  const item = await Product.findOne({ vendorId: shop._id, name: 'Golden mangoes' });
  const photoUrl = '/product-photos/' + item.photoKey;
  const visitor = request(app);
  const search = () => visitor.get('/vendors?q=golden&area=Jayanagar').expect('Cache-Control', /no-store/);
  const hidden = async path => {
    await search().expect(200, /No stalls found/);
    await visitor.get(path).expect(404);
    await visitor.get(photoUrl).expect(404);
    assert.doesNotMatch((await visitor.get('/vendors')).text, /Sunrise Organics/);
  };
  await visitor.get('/shop/preview').expect(303);
  await agent.get('/shop/preview').expect(200, /Golden mangoes/);
  assert.doesNotMatch((await other.agent.get('/shop/preview')).text, /Sunrise Organics/);
  await post(agent, '/shop/publish', { _csrf, consent: 'yes' }).expect(403);
  await hidden('/vendors/' + shop.id);
  await assign('/admin' + status);
  const detail = await officer.agent.get('/admin' + status);
  await post(officer.agent, '/admin' + status + '/decision', { ...tokens(detail), decision: 'approve' }).expect(303);
  await post(agent, '/shop/publish', { consent: 'yes' }).expect(403);
  await post(agent, '/shop/publish', { _csrf }).expect(422);
  await hidden('/vendors/' + shop.id);
  const publish = () => post(agent, '/shop/publish', { _csrf, consent: 'yes' });
  await publish().expect(303);
  const publicShop = await Vendor.findById(shop.id);
  const path = '/vendors/' + publicShop.publicId;
  const record = await MunicipalRecord.findOne({ ownerId: owner.user._id });
  const results = await search().expect(200, /Sunrise Organics/);
  assert.ok(results.text.includes(path));
  const direct = await visitor.get(path).expect(200).expect('Cache-Control', /no-store/);
  const [listing] = await directory.publicStalls({ publicId: publicShop.publicId });
  assert.deepEqual(listing, {
    url: path, shopName: 'Sunrise Organics', hours: '', landmark: 'Jayanagar · Library steps',
    products: [{ name: 'Golden mangoes', priceLabel: '₹120', unit: 'kg', photoKey: item.photoKey }]
  });
  for (const page of [direct, results]) {
    assert.match(page.text, /Golden mangoes/);
    assert.match(page.text, /Library steps/);
    for (const secret of [owner.user.email, owner.user.name, owner.user.mobile, shop.id, owner.user.id,
      'Private house 31', 'Application name only', '6 am to noon', 'Private lemons', 'Sold out apples',
      '/applications/documents/', item.id, record.reference, '8642 units in stock']) {
      assert.ok(!page.text.includes(secret), secret);
    }
  }
  await visitor.get('/vendors?q=lemons').expect(200, /No stalls found/);
  await visitor.get(photoUrl).expect(200);
  await post(agent, '/shop/hide', {}).expect(403);
  await post(other.agent, '/shop/hide', { _csrf: other._csrf, vendorId: shop.id }).expect(303);
  await visitor.get(path).expect(200);
  await post(agent, '/shop/hide', { _csrf }).expect(303);
  await hidden(path);
  await publish().expect(303);
  await visitor.get(path).expect(200);
  await MunicipalRecord.updateOne({ _id: record._id }, { $set: { status: 'suspended' } });
  await hidden(path);
  await publish().expect(403);
  await MunicipalRecord.updateOne({ _id: record._id }, { $set: { status: 'active', expiresAt: new Date(0) } });
  await hidden(path);
  await publish().expect(403);
  await agent.get('/shop/preview').expect(200, /Golden mangoes/);
  await post(agent, '/shop/hide', { _csrf }).expect(303);
  assert.equal((await Vendor.findById(shop.id)).published, false);
});
