const express = require('express');
const bcrypt = require('bcryptjs');
const { get } = require('../db');
const { redirectIfAuthenticated } = require('../middleware/auth');
const { flash } = require('../utils/flash');

const router = express.Router();

router.get('/login', redirectIfAuthenticated, (req, res) => {
  res.render('auth/login', {
    title: 'Login',
    form: { username: '' }
  });
});

router.post('/login', redirectIfAuthenticated, async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const user = get('SELECT * FROM users WHERE username = ?', [username]);

  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    flash(req, 'danger', 'Username atau password salah.');
    return res.status(401).render('auth/login', {
      title: 'Login',
      form: { username }
    });
  }

  req.session.user = {
    id: user.id,
    username: user.username
  };

  const redirectTo = req.session.returnTo || '/';
  delete req.session.returnTo;
  flash(req, 'success', 'Login berhasil.');
  return res.redirect(redirectTo);
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

module.exports = router;
