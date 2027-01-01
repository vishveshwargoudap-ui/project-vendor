const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const createApp = require('../app');
const testDatabase = require('./test-db');
const verifyLogin = require('./verify-login');
const User = require('../models/User');
const Vendor = require('../models/Vendor');
const Complaint = require('../models/Complaint');
const Notification = require('../models/Notification');
const ListingReport = require('../models/ListingReport');

let app, owner, other, officer, colleague;
const password = 'Fictional-pass-32';
const post = (client, route, fields) => client.post(route).type('form').send(fields);
const csrf = page => page.text.match(/name="_csrf" value="(\w+)"/)[1];
const version = page => page.text.match(/name="version" value="(\d+)"/)[1];

async function account(role, id) {
  const agent = request.agent(app);
  const email = role + id + '@example.com';
  const name = 'Tester ' + id;
  if (role === 'officer') {
    await User.create({ email, name, role, passwordHash: await bcrypt.hash(password, 4) });
    const _csrf = csrf(await agent.get('/officer'));
    await post(agent, '/officer', { _csrf, email, password }).expect(303);
    await verifyLogin(agent, email);
  } else {
    const _csrf = csrf(await agent.get('/register'));
    await post(agent, '/register', { _csrf, email, name, password, mobile: '940000000' + id }).expect(303);
  }
  return { agent, email, user: await User.findOne({ email }), _csrf: csrf(await agent.get('/help').expect(200)) };
}

before(async t => {
  await testDatabase(t);
  process.env.NODE_ENV = 'test';
  app = createApp();
  await require('../scripts/seed-stalls')();
  owner = await account('vendor', 1);
  other = await account('vendor', 2);
  officer = await account('officer', 3);
  colleague = await account('officer', 4);
});

test('private threads require ownership or assignment, and a final resolution closes replies', async () => {
  const { agent, _csrf } = owner;
  await request(app).get('/complaints/new').expect(303).expect('Location', '/login');
  await request(app).get('/admin/complaints').expect(303).expect('Location', '/officer');
  await agent.get('/admin/complaints').expect(403);
  await officer.agent.get('/complaints/mine').expect(403);
  await agent.get('/complaints/new').expect(200);
  const fields = { topic: 'Private renewal issue', message: 'Please check <script>secret</script>',
    ownerId: other.user.id, officerId: colleague.user.id, status: 'resolved' };
  await post(agent, '/complaints', fields).expect(403);
  await post(agent, '/complaints', { _csrf, ...fields, topic: '  ' }).expect(422);
  await post(agent, '/complaints', { _csrf, ...fields, message: 'x'.repeat(2001) }).expect(422);
  const result = await post(agent, '/complaints', { _csrf, ...fields }).expect(303);
  const path = result.headers.location;
  const admin = '/admin' + path;
  const item = await Complaint.findOne();
  assert.match(item.reference, /^CMP-[0-9A-F]{16}$/);
  assert.equal(item.status, 'open');
  assert.equal(String(item.ownerId), owner.user.id);
  assert.equal(item.officerId, null);
  assert.equal(path, '/complaints/' + item.reference);
  await agent.get('/complaints/mine').expect(200, /Private renewal issue/);
  assert.doesNotMatch((await other.agent.get('/complaints/mine')).text, /Private renewal issue|CMP-/);
  await other.agent.get(path).expect(404);
  await post(other.agent, path + '/reply', { _csrf: other._csrf, message: 'Forged', version: '0' }).expect(404);
  const waiting = await officer.agent.get('/admin/complaints').expect(200, /Assign to me/);
  assert.doesNotMatch(waiting.text, /Private renewal issue|secret|Tester 1/);
  await officer.agent.get(admin).expect(404);
  await post(agent, admin + '/assign', { _csrf }).expect(403);
  await post(officer.agent, admin + '/assign', { _csrf: officer._csrf }).expect(303).expect('Location', admin);
  await post(colleague.agent, admin + '/assign', { _csrf: colleague._csrf }).expect(409);
  await colleague.agent.get(admin).expect(404);
  await colleague.agent.get(admin + '/resolve').expect(404);
  await post(colleague.agent, admin + '/reply', { _csrf: colleague._csrf, message: 'Forged' }).expect(404);
  assert.ok(!(await colleague.agent.get('/admin/complaints')).text.includes(item.reference));
  const review = await officer.agent.get(admin).expect(200).expect('Cache-Control', /no-store/);
  assert.match(review.text, /&lt;script&gt;secret&lt;\/script&gt;/);
  const reply = { message: 'Your renewal is being checked.', version: version(review), role: 'vendor' };
  await post(officer.agent, admin + '/reply', reply).expect(403);
  await post(officer.agent, admin + '/reply', { ...reply, _csrf: officer._csrf }).expect(303);
  await post(officer.agent, admin + '/reply', { ...reply, _csrf: officer._csrf }).expect(409);
  const thread = await agent.get(path).expect(200, /Your renewal is being checked/);
  assert.match(thread.text, /In progress/);
  const resolve = await officer.agent.get(admin + '/resolve').expect(200);
  await post(agent, path + '/reply', { _csrf, message: 'Thank you', version: version(thread) }).expect(303);
  const decision = { _csrf: officer._csrf, message: 'Your renewal was processed.', version: version(resolve) };
  await post(officer.agent, admin + '/resolve', decision).expect(409);
  decision.version = version(await officer.agent.get(admin + '/resolve').expect(200, /Thank you/));
  await post(officer.agent, admin + '/resolve', { ...decision, message: ' ' }).expect(422);
  await post(officer.agent, admin + '/resolve', decision).expect(303);
  const closed = await agent.get(path).expect(200, /Your renewal was processed/);
  assert.match(closed.text, /Resolved on/);
  assert.doesNotMatch(closed.text, /Send reply/);
  await post(agent, path + '/reply', { _csrf, message: 'Late', version: '4' }).expect(409);
  const final = await Complaint.findById(item.id);
  assert.equal(final.status, 'resolved');
  assert.deepEqual(final.replies.map(row => row.role), ['officer', 'vendor', 'officer']);
  assert.equal(String(final.replies[0].authorId), officer.user.id);
  assert.ok(final.replies[2].resolution && final.resolvedAt);
  const notices = await Notification.find({ reference: item.reference }).sort({ at: 1 });
  assert.deepEqual(notices.map(row => row.title), ['New support reply', 'Vendor replied to a complaint', 'Complaint resolved']);
  assert.deepEqual(notices.map(row => String(row.recipientId)), [owner.user.id, officer.user.id, owner.user.id]);
  assert.equal(notices[0].href, path);
  assert.equal(notices[1].href, admin);
  const updates = await agent.get('/notifications').expect(200, /New support reply/);
  assert.doesNotMatch(updates.text, /Vendor replied|Thank you|secret/);
  await officer.agent.get('/notifications').expect(200, /Vendor replied to a complaint/);
  assert.ok(!(await other.agent.get('/notifications')).text.includes(item.reference));
  assert.ok(!(await colleague.agent.get('/notifications')).text.includes(item.reference));
  await other.agent.get(path).expect(404);
});

test('interrupted delivery resumes once without resetting an already read notification', async () => {
  const item = await Complaint.create({ topic: 'Stall details', ownerId: other.user._id,
    officerId: colleague.user._id, message: 'Where do I edit my listing?' });
  const reply = { authorId: colleague.user._id, role: 'officer', message: 'Go to My shop.', at: new Date() };
  const event = require('../services/notifications').supportReply(item, reply);
  await Complaint.updateOne({ _id: item._id }, { $push: { replies: reply, pendingNotices: event } });
  await Promise.all([other.agent.get('/notifications').expect(200), other.agent.get('/dashboard').expect(200)]);
  const saved = await Notification.findOne({ eventId: event.eventId });
  assert.ok(saved);
  await post(other.agent, '/notifications/' + saved.id + '/read', { _csrf: other._csrf }).expect(303);
  await Complaint.updateOne({ _id: item._id }, { $push: { pendingNotices: event } });
  await other.agent.get('/notifications').expect(200, /0 unread/);
  assert.equal(await Notification.countDocuments({ eventId: event.eventId }), 1);
  assert.ok((await Notification.findById(saved.id)).readAt);
  assert.equal((await Complaint.findById(item.id).select('+pendingNotices')).pendingNotices.length, 0);
});

test('a configured demo officer receives a new private complaint directly', async t => {
  const email = process.env.OFFICER_EMAIL;
  process.env.NODE_ENV = 'development';
  process.env.OFFICER_EMAIL = officer.email;
  t.after(() => {
    process.env.NODE_ENV = 'test';
    if (email === undefined) delete process.env.OFFICER_EMAIL;
    else process.env.OFFICER_EMAIL = email;
  });
  const result = await post(owner.agent, '/complaints/new', {
    _csrf: owner._csrf, topic: 'Account question', message: 'Demo assignment'
  }).expect(303);
  const path = '/admin' + result.headers.location;
  await officer.agent.get(path).expect(200, /Demo assignment/);
  await colleague.agent.get(path).expect(404);
});

test('public reports have spam controls and require an explicit, reversible officer decision', async () => {
  const visitor = request.agent(app);
  const shop = await Vendor.findOne({ shopName: 'Meera’s Fruit Cart' });
  const stall = '/vendors/' + shop.publicId;
  const form = stall + '/report';
  const page = await visitor.get(form).expect(200, /Meera’s Fruit Cart/);
  for (const secret of [String(shop.ownerId), shop.id, '9000100000', 'DEMO-STALL-1', '/applications/documents/']) {
    assert.ok(!page.text.includes(secret));
  }
  const fields = { _csrf: csrf(page), topic: 'Wrong location', message: 'The stall moved near the park.',
    status: 'hidden', ownerId: owner.user.id, publicId: 'forged' };
  await post(visitor, form, { ...fields, _csrf: '' }).expect(403);
  await post(visitor, form, { ...fields, website: 'spam' }).expect(400);
  await post(visitor, form, fields).expect(303).expect('Location', '/help');
  await visitor.get('/help').expect(200, /Report received/);
  await post(visitor, form, fields).expect(303);
  assert.equal(await ListingReport.countDocuments(), 1);
  const report = await ListingReport.findOne().lean();
  assert.equal(report.publicId, shop.publicId);
  assert.equal(report.status, 'pending');
  assert.equal(report.ownerId, undefined);
  const review = '/admin/reports/' + report.reference;
  await visitor.get(review).expect(303).expect('Location', '/officer');
  await owner.agent.get(review).expect(403);
  await visitor.get(stall).expect(200);
  await visitor.get('/vendors?q=mango').expect(200, /Meera’s Fruit Cart/);
  await officer.agent.get('/admin/reports').expect(200, /Wrong location/);
  await officer.agent.get(review).expect(200, /The stall moved/);
  const action = { decision: 'hide', reason: 'Confirmed inaccurate pin', _csrf: officer._csrf };
  await post(owner.agent, review + '/review', { ...action, _csrf: owner._csrf }).expect(403);
  await post(officer.agent, review + '/review', { ...action, reason: '' }).expect(422);
  await post(officer.agent, review + '/review', { ...action, _csrf: '' }).expect(403);
  await visitor.get(stall).expect(200);
  await post(officer.agent, review + '/review', action).expect(303);
  await post(officer.agent, review + '/review', action).expect(409);
  await visitor.get(stall).expect(404);
  await visitor.get(form).expect(404);
  await post(visitor, form, fields).expect(404);
  await post(visitor, form, fields).expect(429);
  await visitor.get('/vendors?q=mango').expect(200, /No stalls found/);
  await post(visitor, '/vendors/nearby', { latitude: '12.9291', longitude: '77.5831', radius: '1' })
    .expect(200, /No stalls found/);
  assert.equal((await Vendor.findById(shop.id)).published, true);
  await officer.agent.get(review).expect(200, /Lift restriction/);
  await post(officer.agent, review + '/review', { ...action, decision: 'restore', reason: 'Location verified' }).expect(303);
  await visitor.get(stall).expect(200);
  const final = await ListingReport.findById(report._id);
  assert.equal(final.status, 'restored');
  assert.equal(String(final.review.officerId), officer.user.id);
  assert.equal(final.restoration.reason, 'Location verified');
});
