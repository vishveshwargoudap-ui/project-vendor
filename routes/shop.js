const router = require('express').Router();
const { requireRole, loadOwnedVendor, checkCsrf } = require('../middleware/access');
const { parsePhoto } = require('../middleware/product-photo');
const shop = require('../controllers/shop');
const accounts = require('../controllers/accounts');

const owner = [requireRole('vendor'), loadOwnedVendor];
const ownedProduct = [...owner, shop.loadProduct];
router.get('/shop', ...owner, shop.show);
router.post('/shop', ...owner, checkCsrf, accounts.saveProfile);
router.post('/shop/pin', ...owner, checkCsrf, shop.savePin);
router.post('/shop/pin/remove', ...owner, checkCsrf, shop.removePin);
router.get('/shop/preview', ...owner, shop.preview);
router.post('/shop/publish', ...owner, checkCsrf, shop.publish);
router.post('/shop/hide', ...owner, checkCsrf, shop.hide);
router.get('/products', ...owner, shop.list);
router.get('/products/new', ...owner, shop.form);
router.post('/products', ...owner, parsePhoto, checkCsrf, shop.save);
router.get('/products/:id/edit', ...ownedProduct, shop.form);
router.post('/products/:id/edit', ...ownedProduct, parsePhoto, checkCsrf, shop.save);
router.get('/products/:id/delete', ...ownedProduct, shop.confirm);
router.post('/products/:id/delete', ...ownedProduct, checkCsrf, shop.remove);
router.get('/product-photos/:key', shop.photo);

module.exports = router;
