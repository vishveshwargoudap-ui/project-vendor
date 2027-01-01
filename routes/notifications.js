const router = require('express').Router();
const { checkCsrf } = require('../middleware/access');
const { notFound } = require('../middleware/errors');
const { date } = require('../services/registration');
const { recover } = require('../services/notifications');
const Notification = require('../models/Notification');

router.use((req, res, next) => res.locals.account ? next() : res.redirect(303, '/login'));
router.get('/', async (req, res) => {
  const recipientId = res.locals.account._id;
  await recover(recipientId);
  const notices = await Notification.find({ recipientId }).select('title reference href at readAt')
    .sort({ at: -1, _id: -1 }).lean();
  res.render('notifications', { page: 'notifications', title: 'Notifications', notices, date });
});
router.post('/:id/read', checkCsrf, async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return notFound(req, res);
  const scope = { _id: req.params.id, recipientId: res.locals.account._id };
  const result = await Notification.updateOne({ ...scope, readAt: null }, { $set: { readAt: new Date() } });
  if (!result.matchedCount && !await Notification.exists(scope)) return notFound(req, res);
  res.redirect(303, '/notifications');
});
module.exports = router;
