const { spawnSync } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');
const { MongoClient, BSON } = require('mongoose').mongo;
const { localDemoUri } = require('../config/db');

const root = path.resolve(__dirname, '..');
const envPath = path.join(root, '.env');

// Only this read-only inventory uses the local demo configuration. Never pass
// the contents of .env or a development database handle to a test process.
async function inventory() {
  const file = existsSync(envPath) ? parseEnv(readFileSync(envPath, 'utf8')) : {};
  const uri = process.env.MONGO_URI ?? file.MONGO_URI ?? 'mongodb://127.0.0.1:27017/vendorsetu_demo';
  const client = new MongoClient(localDemoUri(uri), { serverSelectionTimeoutMS: 3000 });
  try {
    const db = client.db();
    const snapshot = new Map();
    for await (const { name } of db.listCollections({}, { nameOnly: true })) {
      const ids = new Set();
      for await (const row of db.collection(name).find({}, { projection: { _id: 1 } })) {
        ids.add(BSON.EJSON.stringify(row._id));
      }
      snapshot.set(name, ids);
    }
    return snapshot;
  } finally {
    await client.close();
  }
}

function checkInventory(before, after) {
  for (const [name, ids] of before) {
    const current = after.get(name);
    if (!current) throw new Error('Missing development collection ' + name);
    const missing = [...ids].filter(id => !current.has(id)).length;
    if (missing) throw new Error('Missing ' + missing + ' development record(s) in ' + name);
  }
  const count = [...before.values()].reduce((sum, ids) => sum + ids.size, 0);
  console.log('Verified %d original IDs across %d development collections. None missing.', count, before.size);
}

async function main() {
  const env = { ...process.env, NODE_ENV: 'test' };
  delete env.MONGO_URI;
  let before = await inventory();
  for (const round of [1, 2]) {
    console.log('Round %d of 2 with fresh test databases and fixtures', round);
    try {
      for (const suite of ['tests/*.test.js', 'tests/browser.js']) {
        console.log('node --test %s', suite);
        const run = spawnSync(process.execPath, ['--test', suite], { cwd: root, env, stdio: 'inherit' });
        if (run.error) throw run.error;
        if (run.status !== 0) process.exitCode = 1;
      }
    } finally {
      const after = await inventory();
      checkInventory(before, after);
      before = after;
    }
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
