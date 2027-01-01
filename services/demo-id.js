const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const { date } = require('./registration');

module.exports = async function makeId(record, name, verificationUrl) {
  const qr = await QRCode.toBuffer(verificationUrl, {
    width: 540, margin: 4, errorCorrectionLevel: 'M', color: { dark: '#082e24', light: '#ffffff' }
  });
  const doc = new PDFDocument({
    size: [360, 224], margin: 0,
    info: { Title: 'VendorSetu | DEMO vendor ID', Author: 'VendorSetu' }
  });
  const bytes = [];
  const finished = new Promise((resolve, reject) => {
    doc.on('data', chunk => bytes.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(bytes)));
    doc.on('error', reject);
  });
  doc.registerFont('body', require.resolve('@expo-google-fonts/dm-sans/500Medium/DMSans_500Medium.ttf'));
  doc.registerFont('title', require.resolve('@expo-google-fonts/lora/600SemiBold/Lora_600SemiBold.ttf'));
  const green = '#103f33';
  const muted = '#465e55';
  const gold = '#ffbf42';
  function line(text, x, y, size, width, color = green, font = 'body') {
    const value = text.replace(/\s+/g, ' ').trim();
    doc.font(font).fontSize(size).fillColor(color);
    while (size > 8 && doc.widthOfString(value) > width) doc.fontSize(--size);
    doc.text(value, x, y, { width, height: doc.currentLineHeight(true) + 1, ellipsis: true });
  }
  doc.rect(0, 0, 360, 224).fill('#fffbf0');
  doc.rect(0, 0, 360, 44).fill(green);
  doc.rect(0, 44, 360, 2).fill(gold);
  line('VendorSetu', 16, 7, 21, 132, '#ffffff', 'title');
  line('STREET VENDOR ID', 155, 17, 9, 111, '#f7f6e8');
  doc.roundedRect(282, 9, 62, 26, 6).fill(gold);
  line('DEMO', 293, 12, 14, 46);
  line('REGISTRATION', 16, 58, 8, 180, muted);
  line(record.reference, 16, 69, 14, 196);
  line(name, 16, 94, 17, 196, green, 'title');
  line([record.trade, record.ward].filter(Boolean).join('  /  ') || 'Street vendor', 16, 120, 11, 196, muted);
  doc.moveTo(16, 146).lineTo(208, 146).strokeColor('#c9d6ca').stroke();
  line('EXPIRES', 16, 155, 8, 190, muted);
  line(date(record.expiresAt), 16, 166, 11, 195);
  doc.image(qr, 228, 55, { width: 114, height: 114 });
  doc.link(228, 55, 114, 114, verificationUrl);
  line('Scan to verify status', 240, 172, 9, 108, muted);
  doc.rect(0, 197, 360, 27).fill('#e3eee2');
  line('DEMO    /    College project only. No official validity.', 16, 204, 9, 328);
  doc.end();
  return finished;
};
