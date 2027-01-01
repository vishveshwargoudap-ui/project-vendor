const isEmail = require('validator/lib/isEmail');

function emailAddress(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return isEmail(email) ? email : '';
}

function validPassword(value, role = 'vendor') {
  const minimum = role === 'officer' && process.env.NODE_ENV === 'development' ? 6 : 8;
  return typeof value === 'string' && [...value].length >= minimum && value.trim() !== '' && Buffer.byteLength(value) <= 72;
}

module.exports = { emailAddress, validPassword };
