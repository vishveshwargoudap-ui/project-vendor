exports.notFound = (req, res) => {
  res.status(404).render('error', { title: 'Page not found', page: 'error', message: 'This page does not exist.' });
};

exports.handleError = (error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.status === 413 || error.status === 400) {
    return res.status(error.status).type('text').send('Check the form size and try again.');
  }
  console.error('Request failed:', error.name);
  res.status(500).type('text').send('VendorSetu could not load this page. Please try again.');
};
