const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const sharp = require('sharp');
const createApp = require('../app');
const testDatabase = require('./test-db');
const User = require('../models/User');
const Vendor = require('../models/Vendor');
const MunicipalRecord = require('../models/MunicipalRecord');
const Product = require('../models/Product');

let app;
before(async t => {
  await testDatabase(t);
  app = createApp();
});

const post = (agent, path, fields) => agent.post(path).type('form').send(fields);
const csrf = page => page.text.match(/name="_csrf" value="(\w+)"/)[1];
const version = page => page.text.match(/name="version" value="(\d+)"/)[1];
const mangoes = { name: 'Mangoes', price: '120', unit: 'kg', stock: '24', available: 'true' };

async function register(id) {
  const agent = request.agent(app);
  const email = 'shop' + id + '@example.com';
  await post(agent, '/register', {
    email, mobile: '980000000' + id, password: 'Demo-pass-42', name: 'Seller ' + id,
    _csrf: csrf(await agent.get('/register'))
  }).expect(303);
  const owner = await User.findOne({ email });
  const vendor = await Vendor.findOne({ ownerId: owner._id });
  return { agent, vendor, _csrf: csrf(await agent.get('/shop').expect(200)) };
}

test('mangoes are priced in integer paise, with owner-only changes and confirmed deletion', async () => {
  const owner = await register(1);
  const other = await register(2);
  for (const path of ['/shop', '/shop/preview', '/products', '/products/new']) {
    await request(app).get(path).expect(303).expect('Location', '/login');
  }
  const { agent, _csrf } = owner;
  await post(agent, '/shop', { _csrf, area: 'Unknown' }).expect(422);
  await post(agent, '/shop', {
    _csrf, shopName: 'Sunny fruit', hours: '9 am to 5 pm', landmark: 'West market gate', area: 'Jayanagar',
    published: true, vendorId: other.vendor.id
  }).expect(303).expect('Location', '/shop');
  await agent.get('/dashboard').expect(200, /West market gate/);
  await post(agent, '/products', mangoes).expect(403);
  await post(agent, '/products', {
    _csrf, ...mangoes, category: 'Fruit', pricePaise: 2, vendorId: other.vendor.id
  }).expect(303).expect('Location', '/products');
  const item = await Product.findOne({ vendorId: owner.vendor._id });
  assert.equal(item.pricePaise, 12000);
  assert.equal(item.available, true);
  assert.equal(item.stock, 24);
  const path = '/products/' + item.id;
  const preview = await agent.get('/shop/preview').expect(200, /₹120 \/ kg|₹120<\/strong> \/ kg/);
  assert.match(preview.text, /West market gate, Jayanagar/);
  assert.match(preview.text, />Fruit</);
  assert.match(preview.text, /9 am to 5 pm/);
  assert.doesNotMatch(preview.text, /in stock|shop1@example.com|9800000001/);
  const edit = await agent.get(path + '/edit').expect(200);
  const update = { ...mangoes, version: version(edit), price: '139.50', available: 'false', vendorId: other.vendor.id };
  for (const action of ['/edit', '/delete']) {
    await other.agent.get(path + action).expect(404);
    await post(other.agent, path + action, {
      ...update, _csrf: other._csrf, vendorId: owner.vendor.id, confirm: 'delete'
    }).expect(404);
  }
  assert.doesNotMatch((await other.agent.get('/products')).text, /Mangoes/);
  await post(agent, path + '/edit', update).expect(403);
  await post(agent, path + '/edit', { ...update, _csrf }).expect(303);
  const changed = await Product.findById(item.id);
  assert.equal(changed.category, 'Fruit');
  assert.equal(changed.pricePaise, 13950);
  assert.equal(changed.available, false);
  assert.equal(String(changed.vendorId), owner.vendor.id);
  await agent.get('/products').expect(200, /₹139.50/);
  assert.doesNotMatch((await agent.get('/shop/preview')).text, /Mangoes/);
  await post(agent, path + '/edit', { ...update, _csrf }).expect(409);
  const confirm = await agent.get(path + '/delete').expect(200, /Mangoes/);
  await post(agent, path + '/delete', { _csrf, version: version(confirm) }).expect(422);
  await post(agent, path + '/delete', { _csrf, version: version(edit), confirm: 'delete' }).expect(409);
  assert.ok(await Product.exists({ _id: item.id }));
  await post(agent, path + '/delete', { _csrf, version: version(confirm), confirm: 'delete' }).expect(303);
  assert.equal(await Product.findById(item.id), null);
  assert.equal((await Vendor.findById(owner.vendor.id)).published, false);
  assert.equal((await Vendor.findById(other.vendor.id)).shopName, '');
});

test('pin confirmation requires the owner and valid GeoJSON, and removal revokes nearby access', async () => {
  const { agent, vendor, _csrf } = await register(7);
  const other = await register(6);
  const pin = { latitude: '12.91834', longitude: '77.59428', confirmPin: 'yes', _csrf };
  const point = { type: 'Point', coordinates: [77.59428, 12.91834] };
  for (const invalid of [{ ...point, type: 'LineString' }, ...[[1], [1, 2, 3], ['1', '2'], [0, NaN],
    [Infinity, 0], [-181, 0], [0, 91]].map(coordinates => ({ type: 'Point', coordinates }))]) {
    await assert.rejects(new Vendor({ ownerId: vendor.ownerId, publicPin: invalid }).validate());
  }
  await post(request(app), '/shop/pin', pin).expect(303).expect('Location', '/login');
  await post(agent, '/shop/pin', { ...pin, _csrf: 'changed' }).expect(403);
  for (const invalid of [{ confirmPin: '' }, { longitude: '181' }, { latitude: '91' }, { latitude: '' },
    { longitude: 'NaN' }, { latitude: ['1', '2'] }, { longitude: '1e4' }]) {
    await post(agent, '/shop/pin', { ...pin, ...invalid }).expect(422);
  }
  assert.equal((await Vendor.findById(vendor.id)).publicPin, undefined);
  await post(agent, '/shop', { _csrf, shopName: 'Pin test stand' }).expect(303);
  await post(agent, '/shop/pin', { ...pin, vendorId: other.vendor.id }).expect(303);
  const saved = await Vendor.findById(vendor.id).lean();
  assert.deepEqual(saved.publicPin, point);
  assert.ok(saved.pinConfirmedAt instanceof Date);
  assert.equal((await Vendor.findById(other.vendor.id)).publicPin, undefined);
  await agent.get('/shop/preview').expect(200, /destination=12.91834%2C77.59428/);
  const search = () => request(app).post('/vendors/nearby').type('form').send({
    latitude: '12.9183', longitude: '77.5943', radius: '1', q: 'Pin test stand'
  });
  await search().expect(200, /No stalls found/);
  await MunicipalRecord.create({ ownerId: vendor.ownerId, reference: 'PIN-TEST', mobile: '9200000222',
    expiresAt: new Date(Date.now() + 86400000) });
  await post(agent, '/shop/publish', { _csrf, consent: 'yes' }).expect(303);
  await post(other.agent, '/shop/pin/remove', { _csrf: other._csrf, vendorId: vendor.id }).expect(303);
  await search().expect(200, /data-longitude="77.59428" data-latitude="12.91834"/);
  await post(agent, '/shop/pin/remove', {}).expect(403);
  await post(agent, '/shop/pin/remove', { _csrf }).expect(303);
  await search().expect(200, /No stalls found/);
  const removed = await Vendor.findById(vendor.id);
  assert.equal(removed.publicPin, undefined);
  assert.equal(removed.pinConfirmedAt, undefined);
  assert.doesNotMatch((await request(app).get('/vendors/' + removed.publicId).expect(200)).text, /12\.91834|77\.59428/);
});

test('invalid prices, stock and units are rejected and zero stock overrides availability', async () => {
  const { agent, _csrf, vendor } = await register(3);
  for (const bad of [{ price: '1.009' }, { price: '-12' }, { price: '0' }, { price: '1e3' }, { price: '1000000' },
    { unit: 'unknown' }, { category: 'unknown' }, { name: ' ' }, { stock: '-1' }, { stock: '1.5' }, { available: 'yes' }]) {
    await post(agent, '/products', { _csrf, ...mangoes, ...bad }).expect(422);
  }
  assert.equal(await Product.countDocuments({ vendorId: vendor._id }), 0);
  await post(agent, '/products', { _csrf, ...mangoes, price: '0.29', stock: '0' }).expect(303);
  const product = await Product.findOne({ vendorId: vendor._id });
  assert.equal(product.pricePaise, 29);
  assert.equal(product.priceLabel, '₹0.29');
  assert.equal(product.available, false);
});

test('product photos are re-encoded separately, public only by choice and removable', async () => {
  const { agent, _csrf, vendor } = await register(4);
  const other = await register(5);
  const png = await sharp({ create: { width: 48, height: 48, channels: 3, background: 'gold' } })
    .withMetadata().png().toBuffer();
  const upload = () => agent.post('/products').field({ _csrf, ...mangoes, stock: '' });
  await upload().attach('photo', Buffer.alloc(2097153), 'large.png').expect(413);
  await upload().attach('photo', Buffer.from('%PDF-1.7'), 'fake.png').expect(422);
  await upload().attach('documents', png, 'not-a-document.png').expect(400);
  await upload().attach('photo', png, 'mango.png').expect(303);
  const item = await Product.findOne({ vendorId: vendor._id });
  assert.equal(item.stock, null);
  const url = '/product-photos/' + item.photoKey;
  const edit = '/products/' + item.id + '/edit';
  const privatePhoto = await agent.get(url).expect(200).expect('Content-Type', 'image/webp');
  assert.equal((await sharp(privatePhoto.body).metadata()).exif, undefined);
  await request(app).get(url).expect(404);
  await other.agent.get(url).expect(404);
  await agent.get('/applications/documents/' + item.photoKey).expect(404);
  assert.ok(!(await agent.get('/shop/preview')).text.includes(url));
  const change = async fields => {
    const form = await agent.get(edit).expect(200);
    await post(agent, edit, { ...mangoes, _csrf, version: version(form), ...fields }).expect(303);
  };
  await change({ photoPublic: 'yes' });
  await request(app).get(url).expect(404);
  assert.ok((await agent.get('/shop/preview')).text.includes(url));
  await MunicipalRecord.create({
    ownerId: vendor.ownerId, reference: 'REG-1234567890AB', mobile: '9800000004',
    expiresAt: new Date(Date.now() + 86400000)
  });
  await post(agent, '/shop', { _csrf, shopName: 'Photo stall' }).expect(303);
  await post(agent, '/shop/publish', { _csrf, consent: 'yes' }).expect(303);
  await request(app).get(url).expect(200).expect('Content-Type', 'image/webp');
  await change({ photoPublic: 'yes', visible: 'false' });
  await request(app).get(url).expect(404);
  await change({ photoPublic: 'yes', visible: 'true' });
  await request(app).get(url).expect(200);
  await post(agent, '/shop/hide', { _csrf }).expect(303);
  await request(app).get(url).expect(404);
  await change({ removePhoto: 'yes' });
  await request(app).get(url).expect(404);
  await agent.get(url).expect(404);
  assert.equal((await Product.findById(item.id).select('+photo')).photo, undefined);
});
