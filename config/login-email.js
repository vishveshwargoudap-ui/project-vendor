const nodemailer = require('nodemailer');
const LoginCode = require('../models/LoginCode');
const { emailAddress } = require('./credentials');

function demoEnabled() {
  const { NODE_ENV, SMTP_HOST, SMTP_USER, SMTP_PASS, SMTP_FROM } = process.env;
  return ['development', 'test'].includes(NODE_ENV) && !SMTP_HOST && !SMTP_USER && !SMTP_PASS && !SMTP_FROM;
}

async function deliver(email, code, minutes) {
  const { SMTP_HOST, SMTP_USER, SMTP_PASS, SMTP_FROM } = process.env;
  const port = Number(process.env.SMTP_PORT || 587);
  const from = emailAddress(SMTP_FROM);
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !from || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Sign-in email is not configured.');
  }
  const transport = nodemailer.createTransport({
    host: SMTP_HOST, port, secure: port === 465, requireTLS: true,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000
  });
  await transport.sendMail({
    from, to: { address: email }, subject: 'Your VendorSetu sign-in code',
    text: 'Your VendorSetu sign-in code is ' + code + '. It expires in ' + minutes +
      ' minutes. Do not share it. If you did not request this code, ignore this email.'
  });
}

async function messages() {
  if (!demoEnabled()) throw new Error('The demo email outbox is disabled.');
  return LoginCode.find({
    demoCode: { $exists: true }, remaining: { $gt: 0 }, expiresAt: { $gt: new Date() }
  }).select('email +demoCode expiresAt -_id').sort({ expiresAt: -1 }).lean();
}

module.exports = { demoEnabled, deliver, messages };
