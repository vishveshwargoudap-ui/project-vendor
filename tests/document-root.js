const { mkdtemp, readdir, unlink, rmdir } = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

module.exports = async function documentRoot(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vendorsetu-files-'));
  t.after(async () => {
    for (const name of await readdir(root)) await unlink(path.join(root, name));
    await rmdir(root);
  });
  return root;
};
