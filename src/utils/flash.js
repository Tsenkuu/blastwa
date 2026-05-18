function flash(req, type, message) {
  req.session.flash = { type, message };
}

function asyncHandler(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

module.exports = {
  flash,
  asyncHandler
};
