const { randomBytes } = require('node:crypto');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { PDFDocument, StandardFonts } = require('pdf-lib');

const root = path.resolve(__dirname, '..');

async function createOnce(file, data) {
  try {
    await writeFile(path.join(root, file), data, { flag: 'wx', mode: 0o600 });
    console.log('Created', file);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    console.log('Kept existing', file);
  }
}

async function init() {
  const example = await readFile(path.join(root, '.env.example'), 'utf8');
  const local = example
    .replace(/^SESSION_SECRET=$/m, 'SESSION_SECRET=' + randomBytes(32).toString('hex'))
    .replace(/^OFFICER_PASSWORD=$/m, 'OFFICER_PASSWORD=' + randomBytes(18).toString('hex'));
  await createOnce('.env', local);

  const pdf = await PDFDocument.create();
  const page = pdf.addPage([480, 300]);
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  page.drawText('DEMO / Fictional stall application', { x: 30, y: 225, size: 22, font });
  page.drawText('Example fruit cart at the sample market gate.', { x: 30, y: 165, size: 15 });
  page.drawText('Practice upload only. No identity or municipal evidence.', { x: 30, y: 80, size: 13 });
  await mkdir(path.join(root, 'demo-files'), { recursive: true, mode: 0o700 });
  await createOnce('demo-files/sample-stall.pdf', await pdf.save());
}

init().catch(() => {
  console.error('Could not prepare demo files. Check folder permissions and run demo:init again.');
  process.exitCode = 1;
});
