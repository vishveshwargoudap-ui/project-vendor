const { randomUUID } = require('node:crypto');
const Product = require('../models/Product');
const Vendor = require('../models/Vendor');
const { processPhoto } = require('../middleware/product-photo');
const { notFound } = require('../middleware/errors');
const directory = require('../services/directory');
const { pointFromForm } = require('../services/location');

function scope(res) {
  return { vendorId: res.locals.vendor._id };
}

exports.show = async (req, res) => {
  const [count, eligible, restricted] = await Promise.all([
    Product.countDocuments(scope(res)), directory.eligible(res.locals.account._id),
    directory.restricted(res.locals.vendor.publicId)
  ]);
  const saved = Boolean(req.session.profileSaved);
  delete req.session.profileSaved;
  const pinMessage = req.session.pinMessage;
  delete req.session.pinMessage;
  res.render('shop', { title: 'My shop', page: 'shop', count, saved, pinMessage, eligible: Boolean(eligible), restricted: Boolean(restricted) });
};

async function updatePin(req, res, update, message) {
  await Vendor.updateOne({ _id: res.locals.vendor._id, ownerId: res.locals.account._id }, update, { runValidators: true });
  req.session.pinMessage = message;
  res.redirect(303, '/shop#stall-pin');
}

exports.savePin = async (req, res) => {
  const publicPin = pointFromForm(req.body);
  if (!publicPin || req.body.confirmPin !== 'yes') {
    return res.status(422).render('error', {
      title: 'Check the stall pin', page: 'shop',
      message: 'Enter a valid longitude and latitude and confirm the location is safe to share publicly.'
    });
  }
  return updatePin(req, res, { $set: { publicPin, pinConfirmedAt: new Date() } }, 'Stall pin confirmed.');
};

exports.removePin = (req, res) => {
  return updatePin(req, res, { $unset: { publicPin: 1, pinConfirmedAt: 1 } }, 'Stall pin removed.');
};

exports.loadProduct = async (req, res, next) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return notFound(req, res);
  const product = await Product.findOne({ _id: req.params.id, ...scope(res) });
  if (!product) return notFound(req, res);
  res.locals.product = product;
  next();
};

exports.list = async (req, res) => {
  const products = await Product.find(scope(res)).sort({ createdAt: -1 });
  const message = req.session.productMessage;
  delete req.session.productMessage;
  res.render('products', { title: 'My products', page: 'products', products, message });
};

exports.preview = async (req, res) => {
  const [stall, eligible, restricted] = await Promise.all([
    directory.preview(res.locals.vendor), directory.eligible(res.locals.account._id),
    directory.restricted(res.locals.vendor.publicId)
  ]);
  if (!stall) return notFound(req, res);
  res.render('shop-preview', { title: 'Shop preview', page: 'shop', stall, eligible: Boolean(eligible), restricted: Boolean(restricted) });
};

exports.publish = async (req, res) => {
  const { vendor, account } = res.locals;
  const fail = (status, message) => res.status(status).render('error', {
    page: 'shop', title: 'Shop was not published', message
  });
  if (req.body.consent !== 'yes') return fail(422, 'Review your saved listing and confirm you want to publish it.');
  if (!vendor.shopName) return fail(422, 'Save a stall name before publishing.');
  if (await directory.restricted(vendor.publicId)) return fail(403, 'An officer has hidden this listing. Contact support for a review.');
  if (!await directory.eligible(account._id)) return fail(403, 'An active, unexpired municipal registration is required.');
  const result = await Vendor.updateOne({
    _id: vendor._id, ownerId: account._id, shopName: vendor.shopName
  }, { $set: { published: true, publicationConsentAt: new Date(), publicId: vendor.publicId || randomUUID() } });
  if (!result.matchedCount) return fail(409, 'Your shop changed. Preview it again before publishing.');
  res.redirect(303, '/shop');
};

exports.hide = async (req, res) => {
  await Vendor.updateOne({ _id: res.locals.vendor._id, ownerId: res.locals.account._id }, {
    $set: { published: false }, $unset: { publicationConsentAt: 1 }
  });
  res.redirect(303, '/shop');
};

function renderForm(res, fields, errors = {}) {
  const product = res.locals.product || null;
  res.status(Object.keys(errors).length ? 422 : 200).render('product-form', {
    title: product ? 'Edit product' : 'Add product', page: 'products',
    product, units: Product.units, categories: Product.categories, fields, errors
  });
}

exports.form = (req, res) => {
  const item = res.locals.product;
  renderForm(res, {
    name: item?.name || '', category: item?.category || '', price: item ? (item.pricePaise / 100).toFixed(2) : '',
    unit: item?.unit || 'kg', stock: item?.stock ?? '', available: item?.available ?? true,
    photoPublic: item?.photoPublic ?? false, visible: item?.visible ?? true
  });
};

function stale(res) {
  return res.status(409).render('error', {
    title: 'Product changed', page: 'products', message: 'Reopen this product to check its latest details.'
  });
}

exports.save = async (req, res) => {
  const { product } = res.locals;
  const body = req.body;
  if (product && body.version !== String(product.__v)) return stale(res);
  const clean = key => typeof body[key] === 'string' ? body[key].trim() : '';
  const fields = {
    name: clean('name'), price: clean('price'), unit: clean('unit'), stock: clean('stock'),
    category: body.category === undefined ? (product?.category || '') : body.category,
    available: body.available === 'true', photoPublic: body.photoPublic === 'yes',
    visible: body.visible === undefined ? (product?.visible ?? true) : body.visible === 'true'
  };
  const errors = {};
  if (!fields.name || fields.name.length > 100) errors.name = 'Enter a product name up to 100 characters.';
  const pricePaise = Product.parsePrice(fields.price);
  if (!pricePaise) errors.price = 'Enter ₹0.01 to ₹9,99,999.99 with up to two decimal places.';
  if (!Product.units.includes(fields.unit)) errors.unit = 'Choose a selling unit.';
  if (fields.category !== '' && !Product.categories.includes(fields.category)) errors.category = 'Choose a product category from the list.';
  if ((body.stock !== undefined && typeof body.stock !== 'string') ||
      (fields.stock && !/^\d{1,6}$/.test(fields.stock))) errors.stock = 'Enter a whole number from 0 to 999999 or leave it blank.';
  if (!['true', 'false'].includes(body.available)) errors.available = 'Choose an availability.';
  if (body.visible !== undefined && !['true', 'false'].includes(body.visible)) errors.visible = 'Choose a visibility setting.';
  const remove = body.removePhoto === 'yes';
  if (remove && req.file) errors.photo = 'Choose either a replacement or removal.';
  const photo = req.file && !remove ? await processPhoto(req.file) : null;
  if (req.file && !remove && !photo) errors.photo = 'Choose a valid JPEG, PNG or WebP photo up to 16 megapixels.';
  if (Object.keys(errors).length) return renderForm(res, fields, errors);

  const stock = fields.stock === '' ? null : Number(fields.stock);
  const values = {
    name: fields.name, category: fields.category, pricePaise, unit: fields.unit, stock,
    available: fields.available && stock !== 0, visible: fields.visible,
    photoPublic: !remove && Boolean(photo || product?.photoKey) && fields.photoPublic
  };
  if (photo) {
    values.photo = photo;
    values.photoKey = randomUUID();
  }
  if (product) {
    const update = { $set: values, $inc: { __v: 1 } };
    if (remove) update.$unset = { photo: 1, photoKey: 1 };
    const result = await Product.updateOne(
      { _id: product._id, ...scope(res), __v: product.__v }, update, { runValidators: true }
    );
    if (!result.matchedCount) return stale(res);
  } else {
    await Product.create({ ...scope(res), ...values });
  }
  req.session.productMessage = product ? 'Product updated.' : 'Product added.';
  res.redirect(303, '/products');
};

exports.confirm = (req, res) => {
  res.render('product-delete', { title: 'Delete product?', page: 'products' });
};

exports.remove = async (req, res) => {
  const { product } = res.locals;
  if (req.body.confirm !== 'delete') return res.sendStatus(422);
  if (req.body.version !== String(product.__v)) return stale(res);
  const result = await Product.deleteOne({ _id: product._id, ...scope(res), __v: product.__v });
  if (!result.deletedCount) return stale(res);
  req.session.productMessage = 'Product deleted.';
  res.redirect(303, '/products');
};

exports.photo = async (req, res) => {
  if (!/^[0-9a-f-]{36}$/.test(req.params.key)) return notFound(req, res);
  const { account } = res.locals;
  const item = await Product.findOne({ photoKey: req.params.key }).select('vendorId photoKey +photo');
  if (!item?.photo) return notFound(req, res);
  const owner = account?.role === 'vendor' && await Vendor.exists({ _id: item.vendorId, ownerId: account._id });
  if (!owner) {
    const [stall] = await directory.publicStalls({ vendorId: item.vendorId });
    if (!stall?.products.some(product => product.photoKey === item.photoKey)) return notFound(req, res);
  }
  res.type('image/webp').send(item.photo);
};
