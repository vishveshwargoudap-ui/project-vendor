const { randomBytes } = require('node:crypto');
const session = require('express-session');
const mongoose = require('mongoose');
const { MongoStore } = require('connect-mongo');

const cookieName = 'vendorsetu.sid';

function sessionMiddleware(store) {
  const secure = process.env.NODE_ENV === 'production';
  const secret = process.env.SESSION_SECRET;
  if ((secure || secret) && (!secret || secret.length < 32)) {
    throw new Error('Set SESSION_SECRET to at least 32 random characters in .env.');
  }
  return session({
    name: cookieName,
    secret: secret || randomBytes(32).toString('hex'),
    store: store || MongoStore.create({
      client: mongoose.connection.getClient(),
      dbName: mongoose.connection.name
    }),
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure, maxAge: 2 * 60 * 60 * 1000 }
  });
}

module.exports = { sessionMiddleware, cookieName };
