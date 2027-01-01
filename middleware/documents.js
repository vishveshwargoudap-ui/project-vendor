const path = require('node:path');
const { mkdir, writeFile, unlink } = require('node:fs/promises');
const multer = require('multer');
const sharp = require('sharp');
const { PDFDocument } = require('pdf-lib');
const { maxBytes, maxDocuments } = require('../models/Application').optionsForForm;

// Buffer only a bounded batch. Nothing reaches disk before CSRF and form checks.
const parse = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: maxDocuments, fileSize: maxBytes, fields: 12, parts: 12 + maxDocuments,
    fieldSize: 1024, fieldNameSize: 48, fieldNestingDepth: 0
  }
}).array('documents', maxDocuments);

exports.parseDocuments = (req, res, next) => {
  parse(req, res, error => {
    if (!error) return next();
    const tooLarge = error.code === 'LIMIT_FILE_SIZE';
    const tooMany = ['LIMIT_FILE_COUNT', 'LIMIT_UNEXPECTED_FILE'].includes(error.code);
    const message = tooLarge ? 'Each document must be 2 MiB or smaller.'
      : tooMany ? 'Choose up to three files in the Documents field.'
      : 'Check the upload and try again.';
    res.status(tooLarge ? 413 : 400).render('error', { title: 'Upload failed', page: 'application', message });
  });
};

const formats = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpeg',
  'image/png': 'png'
};

exports.inspectDocument = async ({ originalname, mimetype, buffer }) => {
  const format = formats[mimetype];
  const name = path.win32.basename(originalname).trim();
  const extension = path.extname(name).toLowerCase().slice(1);
  if (!format || (extension === 'jpg' ? 'jpeg' : extension) !== format ||
      name.length > 120 || /[\x00-\x1f\x7f]/.test(name)) return null;
  try {
    if (format === 'pdf') {
      if (!buffer.subarray(0, 5).equals(Buffer.from('%PDF-')) ||
          !/startxref\s+\d+\s+%%EOF\s*$/.test(buffer.subarray(-1024).toString('latin1'))) return null;
      const pdf = await PDFDocument.load(buffer, { throwOnInvalidObject: true });
      if (!pdf.getPageCount()) return null;
    } else {
      const image = sharp(buffer, { failOn: 'warning', limitInputPixels: 16_000_000 });
      const metadata = await image.metadata();
      if (metadata.format !== format || (metadata.pages || 1) > 1) return null;
      // Force a decode to catch truncated files with a valid header.
      await image.resize(32, 32, { fit: 'inside' }).toBuffer();
    }
    return { name, format, size: buffer.length };
  } catch {
    return null;
  }
};

exports.removeDocuments = async (root, documents) => {
  for (const doc of documents) {
    try {
      await unlink(path.join(root, doc._id));
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('Document cleanup failed:', error.code);
    }
  }
};

exports.storeDocuments = async (root, documents, files) => {
  if (!files.length) return;
  await mkdir(root, { recursive: true, mode: 0o700 });
  for (const [index, file] of files.entries()) {
    await writeFile(path.join(root, documents[index]._id), file.buffer, { flag: 'wx', mode: 0o600 });
  }
};
