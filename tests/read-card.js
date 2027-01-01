const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { createCanvas } = require('@napi-rs/canvas');
const jsQR = require('jsqr');

// Read the pixels from the downloaded PDF, independently of its clickable link.
module.exports = async function readCard(download) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const bytes = await readFile(await download.path());
  const task = getDocument({ data: Uint8Array.from(bytes) });
  try {
    const pdf = await task.promise;
    assert.equal(pdf.numPages, 1);
    const page = await pdf.getPage(1);
    const text = (await page.getTextContent()).items.map(item => item.str).join(' ');
    assert.match(text, /DEMO/);
    assert.match(text, /VS-0428/);
    const viewport = page.getViewport({ scale: 3 });
    const canvas = createCanvas(viewport.width, viewport.height);
    const context = canvas.getContext('2d');
    await page.render({ canvas, canvasContext: context, viewport }).promise;
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    const qr = jsQR(pixels.data, pixels.width, pixels.height);
    assert.ok(qr, 'The printed QR must be readable');
    return new URL(qr.data);
  } finally {
    await task.destroy();
  }
};
