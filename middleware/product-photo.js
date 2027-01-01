const multer = require('multer');
const sharp = require('sharp');

// Product images never enter the private document directory or its download routes.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: 2 * 1024 * 1024, fields: 12, parts: 13,
    fieldNameSize: 40, fieldSize: 512, fieldNestingDepth: 0 }
}).single('photo');

exports.parsePhoto = (req, res, next) => {
  upload(req, res, error => {
    if (!error) return next();
    res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).render('error', {
      page: 'products', title: 'Check your upload', message: 'Choose one product photo up to 2 MiB.'
    });
  });
};

exports.processPhoto = async file => {
  try {
    const image = sharp(file.buffer, { failOn: 'warning', limitInputPixels: 16_000_000 });
    const { format, pages } = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format) || file.mimetype !== 'image/' + format || pages > 1) return null;
    // Re-encode the pixels and drop filenames, EXIF location and other metadata.
    return await image.autoOrient().resize(960, 960, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 }).toBuffer();
  } catch {
    return null;
  }
};
