const { promisify } = require('node:util');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Vendor = require('../models/Vendor');
const Application = require('../models/Application');
const notifications = require('../services/notifications');
const MunicipalRecord = require('../models/MunicipalRecord');
const { randomBytes, randomInt, randomUUID, createHmac } = require('node:crypto');
const LoginCode = require('../models/LoginCode');
const loginEmail = require('../config/login-email');
const { cookieName } = require('../config/session');
const { emailAddress, validPassword } = require('../config/credentials');

const titles = { register: 'Register as a vendor', login: 'Vendor sign in', officer: 'Officer sign in' };
const destination = user => user.role === 'officer' ? '/admin' : '/dashboard';
const clean = value => typeof value === 'string' ? value.trim() : '';

function renderForm(req, res, status = 200, errors = {}) {
  req.session.csrf ||= randomBytes(32).toString('hex');
  const page = req.path.toLowerCase().split('/')[1];
  const { name, email, mobile } = req.body || {};
  res.status(status).render('account', {
    page, title: titles[page], errors, csrf: req.session.csrf,
    fields: { name: clean(name), email: clean(email), mobile: clean(mobile) }
  });
}

exports.showForm = (req, res) => {
  if (res.locals.account) return res.redirect(303, destination(res.locals.account));
  renderForm(req, res);
};

async function signIn(req, res, user) {
  if (user.role === 'vendor') await Vendor.ensureFor(user._id);
  await promisify(req.session.regenerate).call(req.session);
  req.session.userId = user.id;
  req.session.csrf = randomBytes(32).toString('hex');
  await promisify(req.session.save).call(req.session);
  res.redirect(303, destination(user));
}

exports.register = async (req, res) => {
  if (res.locals.account) return res.redirect(303, destination(res.locals.account));
  const name = clean(req.body.name);
  const email = emailAddress(req.body.email);
  const mobile = clean(req.body.mobile).replace(/[\s-]/g, '').replace(/^\+91/, '');
  const { password } = req.body;
  const errors = {};
  if (!name || name.length > 80) errors.name = 'Enter your name using up to 80 characters.';
  if (!email) errors.email = 'Enter a valid email address.';
  if (!/^[6-9]\d{9}$/.test(mobile)) errors.mobile = 'Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.';
  if (!validPassword(password)) errors.password = 'Use at least 8 characters and no more than 72 bytes.';
  if (Object.keys(errors).length) return renderForm(req, res, 422, errors);

  let user;
  try {
    user = await User.create({ name, email, mobile, passwordHash: await bcrypt.hash(password, 12), role: 'vendor' });
  } catch (error) {
    if (error.code !== 11000) throw error;
    return renderForm(req, res, 409, { form: 'An account already uses that email or mobile number. Sign in or use different details.' });
  }
  await signIn(req, res, user);
};

exports.login = async (req, res, next) => {
  if (res.locals.account) return res.redirect(303, destination(res.locals.account));
  const email = emailAddress(req.body.email);
  const password = req.body.password;
  const role = req.path.toLowerCase().startsWith('/officer') ? 'officer' : 'vendor';
  const user = email && await User.findOne({ email, role }).select('+passwordHash');
  // Use the same bcrypt cost even when the address has no matching account.
  const hash = user ? user.passwordHash : '$2b$12$' + '.'.repeat(53);
  const matches = await bcrypt.compare(validPassword(password, role) ? password : '', hash);
  if (!user || !matches) {
    return renderForm(req, res, 401, { form: 'Email or password is incorrect for this account type.' });
  }
  // Keep the password-checked identity separate from an authenticated session.
  res.locals.loginIdentity = { userId: user.id, role, email: user.email };
  next();
};

const codeMinutes = 5;
const maxGuesses = 5;
const localSecret = randomBytes(32);
function codeVerifier(req, requestId, code) {
  return createHmac('sha256', process.env.SESSION_SECRET || localSecret)
    .update([req.sessionID, requestId, code].join(':')).digest('hex');
}

function challengeFilter(pending) {
  return {
    _id: pending.userId, email: pending.email, requestId: pending.requestId,
    expiresAt: { $gt: new Date() }, remaining: { $gt: 0 },
    demoCode: { $exists: loginEmail.demoEnabled() }
  };
}

exports.requirePendingLogin = (req, res, next) => {
  if (res.locals.account) return res.redirect(303, destination(res.locals.account));
  const pending = req.session.pendingLogin;
  if (!pending) return res.redirect(303, '/login');
  res.locals.loginIdentity = pending;
  next();
};

exports.sendLoginCode = async (req, res) => {
  const { userId, email, role } = res.locals.loginIdentity;
  const previous = req.session.pendingLogin;
  const resend = Boolean(res.locals.loginIdentity.requestId);
  if (resend && !(await LoginCode.exists(challengeFilter(previous)))) {
    return renderVerification(req, res, 'Start sign-in again to request a fresh code.', true);
  }
  await promisify(req.session.regenerate).call(req.session);
  const requestId = randomUUID();
  const code = randomInt(1_000_000).toString().padStart(6, '0');
  const demo = loginEmail.demoEnabled();
  const data = {
    email, requestId, remaining: maxGuesses, verifier: codeVerifier(req, requestId, code),
    expiresAt: new Date(Date.now() + codeMinutes * 60000)
  };
  if (demo) data.demoCode = code;
  const filter = resend ? challengeFilter(previous) : { _id: userId };
  const result = await LoginCode.updateOne(filter, {
    $set: data, ...(!demo && { $unset: { demoCode: 1 } })
  }, { upsert: !resend });
  if (resend && !result.matchedCount) return res.redirect(303, role === 'officer' ? '/officer' : '/login');
  if (!demo) {
    try {
      await loginEmail.deliver(email, code, codeMinutes);
    } catch {
      await LoginCode.deleteOne({ _id: userId, requestId });
      return res.status(503).render('error', {
        title: 'Sign-in code unavailable', page: 'error',
        message: 'We could not send your email code. Please try signing in again later.'
      });
    }
  }
  req.session.pendingLogin = { userId, email, role, requestId };
  req.session.csrf = randomBytes(32).toString('hex');
  await promisify(req.session.save).call(req.session);
  res.redirect(303, resend ? '/login/verify?resent=1' : '/login/verify');
};

function renderVerification(req, res, error = '', restart = false) {
  const { email, role } = req.session.pendingLogin;
  res.status(error ? 422 : 200).render('login-verify', {
    title: 'Verify your sign-in', page: 'verify', email, error, restart, codeMinutes, maxGuesses,
    demo: loginEmail.demoEnabled(), resent: req.query.resent === '1' && !error,
    loginPath: role === 'officer' ? '/officer' : '/login'
  });
}

exports.showVerification = (req, res) => renderVerification(req, res);

exports.verifyLogin = async (req, res) => {
  const pending = req.session.pendingLogin;
  const code = typeof req.body.code === 'string' && /^\d{6}$/.test(req.body.code) ? req.body.code : '';
  const verifier = codeVerifier(req, pending.requestId, code);
  const active = challengeFilter(pending);
  // Consume once, even when two correct submissions arrive concurrently.
  const consumed = await LoginCode.findOneAndDelete({ ...active, verifier });
  if (!consumed) {
    const failed = await LoginCode.findOneAndUpdate(
      { ...active, verifier: { $ne: verifier } }, { $inc: { remaining: -1 } }, { returnDocument: 'after' }
    );
    if (!failed?.remaining) {
      return renderVerification(req, res, 'This code is no longer valid. Start sign-in again.', true);
    }
    return renderVerification(req, res, 'Incorrect code. You have ' + failed.remaining +
      (failed.remaining === 1 ? ' attempt left.' : ' attempts left.'));
  }
  const user = await User.findOne({ _id: pending.userId, email: pending.email, role: pending.role });
  if (!user) return res.redirect(303, '/login');
  await signIn(req, res, user);
};

exports.logout = async (req, res) => {
  await promisify(req.session.destroy).call(req.session);
  res.clearCookie(cookieName, { path: '/' });
  res.redirect(303, '/');
};

async function renderDashboard(res, saved, error = '') {
  const owner = { ownerId: res.locals.account._id };
  const [applications, record, unread] = await Promise.all([
    Application.find(owner).select('status type reference').sort({ createdAt: -1 }),
    MunicipalRecord.findOne(owner).select('reference').lean(),
    notifications.unread(owner.ownerId)
  ]);
  res.status(error ? 422 : 200).render('dashboard', {
    page: 'dashboard', title: 'Vendor dashboard', saved, error, record, unread,
    application: applications.find(item => Application.optionsForForm.openStatuses.includes(item.status)),
    completed: applications.filter(item => ['approved', 'rejected'].includes(item.status))
  });
}

exports.dashboard = (req, res) => {
  const saved = Boolean(req.session.profileSaved);
  delete req.session.profileSaved;
  return renderDashboard(res, saved);
};

exports.saveProfile = async (req, res) => {
  const { vendor } = res.locals;
  const shop = req.route.path === '/shop';
  for (const field of ['shopName', 'hours', 'landmark']) {
    if (typeof req.body[field] === 'string') vendor[field] = req.body[field];
  }
  if (shop && req.body.area !== undefined) {
    if (req.body.area !== '' && !Application.optionsForForm.wards.includes(req.body.area)) {
      return res.status(422).render('error', {
        title: 'Check your area', page: 'shop', message: 'Choose a directory area from the list or leave it blank.'
      });
    }
    vendor.area = req.body.area;
  }
  if (shop && req.body.displayOptions === 'yes') {
    vendor.showHours = req.body.showHours === 'yes';
    vendor.showLandmark = req.body.showLandmark === 'yes';
  }
  if (!vendor.shopName) {
    vendor.published = false;
    vendor.publicationConsentAt = undefined;
  }
  try {
    vendor.$where = { ownerId: res.locals.account._id };
    await vendor.save();
  } catch (error) {
    if (error.name !== 'ValidationError') throw error;
    if (shop) return res.status(422).render('error', {
      title: 'Check your shop details', page: 'shop', message: 'Check the length of your stall details.'
    });
    return renderDashboard(res, false, 'Check the length of your stall details.');
  }
  req.session.profileSaved = true;
  res.redirect(303, shop ? '/shop' : '/dashboard');
};

