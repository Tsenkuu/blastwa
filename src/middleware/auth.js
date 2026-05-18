function requireAuth(req, res, next) {
  if (req.session.user) {
    return next();
  }

  req.session.returnTo = req.originalUrl;
  req.session.flash = { type: 'warning', message: 'Silakan login dulu.' };
  return res.redirect('/login');
}

function redirectIfAuthenticated(req, res, next) {
  if (req.session.user) {
    return res.redirect('/');
  }
  return next();
}

module.exports = {
  requireAuth,
  redirectIfAuthenticated
};
