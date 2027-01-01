const Vendor = require('../models/Vendor');
const Product = require('../models/Product');
const MunicipalRecord = require('../models/MunicipalRecord');
const ListingReport = require('../models/ListingReport');
const { activeFilter } = require('./registration');
const { validCoordinates } = require('./location');
const pageSize = 6;
const maxPage = 1000;

function eligible(ownerId) {
  return MunicipalRecord.exists({ ownerId, ...activeFilter });
}

function restricted(publicId) {
  return publicId ? ListingReport.exists({ publicId, status: 'hidden' }) : false;
}

// Redact pasted contact details before matching, counting or displaying results.
function display(field) {
  const value = { $ifNull: [field, ''] };
  return { $reduce: {
    input: { $regexFindAll: {
      input: value, regex: /\S+@\S+|(?:\+?91[\s().-]*)?\d(?:[\s().-]*\d){9,}/
    } },
    initialValue: value,
    in: { $replaceAll: { input: '$$value', find: '$$this.match', replacement: '[private]' } }
  } };
}

// Search, profiles and owner previews use the same field allowlist.
const listingFields = [
  { $lookup: {
    from: Product.collection.name, localField: '_id', foreignField: 'vendorId', as: 'products',
    pipeline: [
      { $match: { visible: { $ne: false }, available: true, stock: { $ne: 0 } } },
      { $sort: { name: 1 } },
      { $project: {
        _id: 0, name: display('$name'), category: 1, pricePaise: 1, unit: 1,
        photoKey: { $cond: [{ $eq: ['$photoPublic', true] }, '$photoKey', '$$REMOVE'] }
      } }
    ]
  } },
  { $project: {
    _id: 0, publicId: 1, shopName: display('$shopName'), products: 1,
    distanceMeters: 1,
    pin: { $cond: [
      { $and: [
        { $ne: ['$showLandmark', false] }, { $eq: [{ $type: '$pinConfirmedAt' }, 'date'] },
        { $eq: ['$publicPin.type', 'Point'] }
      ] },
      '$publicPin.coordinates', '$$REMOVE'
    ] },
    hours: { $cond: [{ $eq: ['$showHours', false] }, '', display('$hours')] },
    landmark: { $cond: [{ $eq: ['$showLandmark', false] }, '', display('$landmark')] },
    area: { $cond: [{ $eq: ['$showLandmark', false] }, '', { $ifNull: ['$area', ''] }] }
  } }
];

function listing(item) {
  return {
    url: item.publicId ? '/vendors/' + item.publicId : null,
    shopName: item.shopName, hours: item.hours, landmark: item.landmark,
    ...(item.area && { area: item.area }),
    ...(validCoordinates(item.pin) && { pin: item.pin }),
    products: item.products.map(product => ({
      name: product.name, ...(product.category && { category: product.category }),
      priceLabel: Product.formatPrice(product.pricePaise),
      unit: product.unit, photoKey: product.photoKey
    }))
  };
}

// All public entry points (including image URLs) recheck consent and the
// current municipal record. No scheduled cleanup or cached list is involved.
function publicQuery({ publicId, vendorId, nearby } = {}) {
  const match = {
    ownerId: { $type: 'objectId' }, published: true, publicationConsentAt: { $type: 'date' },
    publicId: publicId ?? { $type: 'string' }, shopName: { $type: 'string', $ne: '' }
  };
  if (vendorId) match._id = vendorId;
  // $geoNear must be the first stage. It applies the same publication gate
  // before the registration lookup and only considers shared, confirmed pins.
  const start = nearby ? { $geoNear: {
    key: 'publicPin', near: nearby.point, spherical: true, maxDistance: nearby.km * 1000,
    distanceField: 'distanceMeters',
    query: { ...match, showLandmark: { $ne: false }, pinConfirmedAt: { $type: 'date' }, 'publicPin.type': 'Point' }
  } } : { $match: match };
  return [
    start,
    { $lookup: {
      from: MunicipalRecord.collection.name, localField: 'ownerId', foreignField: 'ownerId', as: 'active',
      pipeline: [{ $match: activeFilter }, { $project: { _id: 1 } }]
    } },
    { $match: { 'active.0': { $exists: true } } },
    // Only an explicit officer decision can suppress a listing. Never load report text here.
    { $lookup: {
      from: ListingReport.collection.name, localField: 'publicId', foreignField: 'publicId', as: 'restrictions',
      pipeline: [{ $match: { status: 'hidden' } }, { $project: { _id: 1 } }]
    } },
    { $match: { 'restrictions.0': { $exists: false } } },
    ...listingFields
  ];
}

async function publicStalls(scope) {
  const rows = await Vendor.aggregate(publicQuery(scope));
  return rows.map(listing);
}

async function publicStall(publicId) {
  if (!/^[a-f0-9-]{36}$/.test(publicId)) return null;
  const [item] = await publicStalls({ publicId });
  return item;
}

// Only literal text reaches MongoDB, including when the search contains regex syntax.
function literal(text) {
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
}

async function search({ q, area, availability, page, nearby }) {
  const pipeline = publicQuery({ nearby });
  const sort = nearby ? { distanceMeters: 1, publicId: 1 } : { shopName: 1, publicId: 1 };
  if (area) {
    // Older shops used a single public landmark field. Never use the private ward.
    pipeline.push({ $match: { $or: [{ area }, { area: '', landmark: literal(area) }] } });
  }
  if (availability === 'available') pipeline.push({ $match: { 'products.0': { $exists: true } } });
  // Prefer matching products on a card, even when they sort late in the catalogue.
  let cardProducts = '$products';
  if (q) {
    const term = literal(q);
    pipeline.push(
      { $set: { related: { $filter: {
        input: '$products', as: 'product', cond: { $or: [
          { $regexMatch: { input: '$$product.name', regex: term } },
          { $regexMatch: { input: { $ifNull: ['$$product.category', ''] }, regex: term } }
        ] }
      } } } },
      { $match: { $or: [
        { shopName: term }, { landmark: term }, { area: term }, { 'related.0': { $exists: true } }
      ] } }
    );
    cardProducts = { $cond: [{ $gt: [{ $size: '$related' }, 0] }, '$related', '$products'] };
  }
  const [result] = await Vendor.aggregate([
    ...pipeline,
    { $set: { productCount: { $size: '$products' }, products: { $slice: [cardProducts, 3] } } },
    { $unset: 'related' },
    { $facet: {
      count: [{ $count: 'total' }],
      rows: [{ $sort: sort }, { $skip: (page - 1) * pageSize }, { $limit: pageSize }]
    } }
  ]).option({ maxTimeMS: 5000 });
  const total = result.count[0]?.total || 0;
  const matches = result.rows.map(row => ({
    ...listing(row), more: row.productCount > row.products.length,
    ...(nearby && { distanceMeters: Math.round(row.distanceMeters) })
  }));
  return { matches, total, pages: Math.min(maxPage, Math.ceil(total / pageSize)) };
}

async function preview(vendor) {
  const [item] = await Vendor.aggregate([
    { $match: { _id: vendor._id, ownerId: vendor.ownerId } }, ...listingFields
  ]);
  return item && listing(item);
}

module.exports = { eligible, restricted, publicStalls, publicStall, preview, search, maxPage };
