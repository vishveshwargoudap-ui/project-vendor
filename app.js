const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const { connect, disconnect } = require('./config/db');
const routes = require('./routes/public');
const { notFound, handleError } = require('./middleware/errors');

const { sessionMiddleware } = require('./config/session');
const { loadAccount } = require('./middleware/access');
const accountRoutes = require('./routes/account');
const User = require('./models/User');
const Vendor = require('./models/Vendor');
const Product = require('./models/Product');
const Complaint = require('./models/Complaint');
const ListingReport = require('./models/ListingReport');
const Scheme = require('./models/Scheme');
const Notification = require('./models/Notification');
const Application = require('./models/Application');
const applicationRoutes = require('./routes/applications');
const MunicipalRecord = require('./models/MunicipalRecord');
const recordRoutes = require('./routes/records');

function createApp({ store, documentRoot } = {}) {
  const app = express();
  app.locals.workflow = Application.optionsForForm;
  app.set('views', path.join(__dirname, 'views'));
  app.set('view engine', 'ejs');
  const production = process.env.NODE_ENV === 'production';
  if (production) app.set('trust proxy', 'loopback');
  app.use(helmet({
    ...(!production && { strictTransportSecurity: false }),
    contentSecurityPolicy: { directives: {
      imgSrc: ["'self'", 'data:', 'https://tile.openstreetmap.org'],
      ...(!production && { upgradeInsecureRequests: null })
    } }
  }));

  if (production) {
    app.use((req, res, next) => {
      if (req.secure) return next();
      res.status(400).type('text').send('HTTPS is required.');
    });
  }
  app.use(express.static(path.join(__dirname, 'public')));
  app.use('/leaflet', express.static(path.dirname(require.resolve('leaflet'))));
  for (const font of ['dm-sans-latin-wght-normal', 'lora-latin-wght-normal', 'lora-latin-wght-italic']) {
    const family = font.startsWith('dm-sans') ? 'dm-sans' : 'lora';
    const file = require.resolve(`@fontsource-variable/${family}/files/${font}.woff2`);
    app.get(`/fonts/${font}.woff2`, (req, res) => res.sendFile(file));
  }
  app.get('/health', require('./controllers/portal').health);
  app.get('/verify/:token', require('./controllers/records').verifyId);
  app.use(express.urlencoded({ extended: false, limit: '12kb', parameterLimit: 16 }));
  app.use(sessionMiddleware(store));
  app.use(loadAccount);
  app.use(routes);
  app.use(accountRoutes());
  app.use(require('./routes/shop'));
  app.use('/complaints', require('./routes/complaints'));
  app.use('/notifications', require('./routes/notifications'));
  app.use('/admin', require('./routes/admin'));
  app.use('/applications', applicationRoutes(documentRoot));
  app.use('/records', recordRoutes());
  app.use(notFound);
  app.use(handleError);
  return app;
}

async function start() {
  try {
    process.loadEnvFile(path.join(__dirname, '.env'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }

  await connect(process.env.MONGO_URI ?? 'mongodb://127.0.0.1:27017/vendorsetu_demo');
  await Promise.all([User.init(), Vendor.init(), Product.init(), Application.prepareIndexes(), MunicipalRecord.init(),
    Complaint.init(), ListingReport.init(), Scheme.init(), Notification.init()]);
  const app = createApp();
  const server = app.listen(port, '127.0.0.1', async (error) => {
    if (error) {
      if (error.code === 'EADDRINUSE') {
        console.error('Port %d is in use. Stop the previous server with Ctrl+C before restarting, or change PORT in .env.', port);
      } else {
        console.error('Cannot listen on port %d (%s). Check PORT in .env.', port, error.code);
      }
      await disconnect();
      process.exitCode = 1;
      return;
    }
    console.log(`VendorSetu is running at http://127.0.0.1:${port}`);
  });

  function shutdown() {
    server.close(() => disconnect());
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

if (require.main === module) {
  start().catch(async (error) => {
    console.error('VendorSetu startup failed:', error.name === 'Error' ? error.message : error.name);
    await disconnect();
    process.exitCode = 1;
  });
}

module.exports = createApp;
