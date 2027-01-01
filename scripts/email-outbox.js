const { connect, disconnect } = require('../config/db');
const email = require('../config/login-email');

async function show() {
  if (process.env.NODE_ENV !== 'development' || !email.demoEnabled()) {
    throw new Error('The email outbox requires development mode without SMTP.');
  }
  await connect(process.env.MONGO_URI ?? 'mongodb://127.0.0.1:27017/vendorsetu_demo');
  const messages = await email.messages();
  if (!messages.length) console.log('No active sign-in codes.');
  for (const message of messages) {
    console.log('Email %s | Code %s | Expires %s', message.email, message.demoCode, message.expiresAt.toLocaleTimeString());
  }
}

show().catch(error => {
  console.error(error.name === 'Error' ? error.message : 'Could not read the demo email outbox.');
  process.exitCode = 1;
}).finally(disconnect);
