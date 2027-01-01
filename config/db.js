const mongoose = require('mongoose');

function localDemoUri(uri) {
  const match = /^mongodb:\/\/(?:127\.0\.0\.1|localhost):([1-9]\d{0,4})\/vendorsetu_demo$/.exec(uri);
  if (!match || Number(match[1]) > 65535) {
    throw new Error('Set MONGO_URI to mongodb://127.0.0.1:<port>/vendorsetu_demo without options.');
  }
  // Pin demo tools to loopback, even if the server advertises replica peers.
  return 'mongodb://127.0.0.1:' + match[1] + '/vendorsetu_demo?directConnection=true';
}

async function connect(uri) {
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 3000 });
  } catch {
    // The driver message can include credentials from the connection string.
    throw new Error('Cannot connect to MongoDB. Start the local MongoDB service and check MONGO_URI in .env.');
  }
}

async function isHealthy() {
  if (mongoose.connection.readyState !== 1) return false;
  try {
    await mongoose.connection.db.command({ ping: 1 }, { timeoutMS: 1500 });
    return true;
  } catch {
    return false;
  }
}

module.exports = { connect, isHealthy, localDemoUri, disconnect: () => mongoose.disconnect() };
