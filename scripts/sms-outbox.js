const { connect, disconnect } = require('../config/db');
const sms = require('../config/demo-sms');

async function show() {
  if (process.env.NODE_ENV !== 'development') throw new Error('The SMS outbox requires development mode.');
  await connect(process.env.MONGO_URI ?? 'mongodb://127.0.0.1:27017/vendorsetu_demo');
  const messages = await sms.messages();
  if (!messages.length) console.log('No active demo codes.');
  for (const message of messages) {
    console.log('Mobile %s | Code %s | Expires %s', message.mobile, message.code, message.expiresAt.toLocaleTimeString());
  }
}

show().catch(error => {
  console.error(error.name === 'Error' ? error.message : 'Could not read the demo outbox.');
  process.exitCode = 1;
}).finally(disconnect);
