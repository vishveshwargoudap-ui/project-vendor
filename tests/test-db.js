const { randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const { connect, disconnect } = require('../config/db');
const User = require('../models/User');
const Vendor = require('../models/Vendor');
const Product = require('../models/Product');
const Complaint = require('../models/Complaint');
const ListingReport = require('../models/ListingReport');
const Scheme = require('../models/Scheme');
const Notification = require('../models/Notification');
const Application = require('../models/Application');
const MunicipalRecord = require('../models/MunicipalRecord');

function assertTestDatabase(connection, name) {
  if (process.env.NODE_ENV !== 'test' || typeof name !== 'string' ||
      !/^vendorsetu_test_[0-9a-f]{24}$/.test(name) || connection.db?.databaseName !== name) {
    throw new Error('Refusing to use a non-test or mismatched database.');
  }
}

async function dropTestDatabase(connection, name) {
  assertTestDatabase(connection, name);
  await connection.dropDatabase();
}

module.exports = async function testDatabase(t) {
  process.env.NODE_ENV = 'test';
  for (const key of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'SMTP_PORT']) delete process.env[key];
  const name = 'vendorsetu_test_' + randomBytes(12).toString('hex');
  process.env.MONGO_URI = 'mongodb://127.0.0.1:27017/' + name;
  await connect(process.env.MONGO_URI);
  t.after(async () => {
    try {
      await dropTestDatabase(mongoose.connection, name);
    } finally {
      await disconnect();
    }
  });
  assertTestDatabase(mongoose.connection, name);
  await Promise.all([User.init(), Vendor.init(), Product.init(), Application.prepareIndexes(), MunicipalRecord.init(),
    Complaint.init(), ListingReport.init(), Scheme.init(), Notification.init()]);
  return mongoose.connection.db;
};

module.exports.dropTestDatabase = dropTestDatabase;
