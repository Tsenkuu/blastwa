const path = require('path');
const express = require('express');
const session = require('express-session');
const { requireAuth } = require('./middleware/auth');
const { displayPhone } = require('./utils/phone');

const authRoutes = require('./routes/auth');
const dashboardRoutes = require('./routes/dashboard');
const contactRoutes = require('./routes/contacts');
const campaignRoutes = require('./routes/campaigns');
const whatsappRoutes = require('./routes/whatsapp');

const app = express();
const rootDir = path.resolve(__dirname, '..');

app.set('view engine', 'ejs');
app.set('views', path.join(rootDir, 'views'));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(
  session({
    name: 'wa_broadcast_sid',
    secret: process.env.SESSION_SECRET || 'dev-session-secret-change-me',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 1000 * 60 * 60 * 8
    }
  })
);

app.use('/public', express.static(path.join(rootDir, 'public')));
app.use('/uploads', express.static(path.join(rootDir, 'uploads')));

app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  res.locals.flash = req.session.flash || null;
  res.locals.currentPath = req.path;
  res.locals.displayPhone = displayPhone;
  res.locals.formatDate = (value) => {
    if (!value) return '-';
    return new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(new Date(String(value).replace(' ', 'T')));
  };
  res.locals.statusLabel = {
    draft: 'Draft',
    queued: 'Antri',
    running: 'Berjalan',
    paused: 'Jeda',
    completed: 'Selesai',
    failed: 'Gagal',
    cancelled: 'Batal',
    pending: 'Pending',
    sent: 'Terkirim',
    skipped: 'Dilewati',
    opted_in: 'Opt-in',
    blocked: 'Blocked'
  };
  res.locals.statusClass = (status) => {
    const map = {
      draft: 'muted',
      queued: 'info',
      running: 'success',
      paused: 'warning',
      completed: 'success',
      failed: 'danger',
      cancelled: 'muted',
      pending: 'warning',
      sent: 'success',
      skipped: 'muted',
      opted_in: 'success',
      blocked: 'danger'
    };
    return map[status] || 'muted';
  };
  res.locals.uploadUrl = (absolutePath) => {
    if (!absolutePath) return '';
    const relative = path.relative(path.join(rootDir, 'uploads'), absolutePath);
    if (relative.startsWith('..')) return '';
    return `/uploads/${relative.replace(/\\/g, '/')}`;
  };
  delete req.session.flash;
  next();
});

app.use(authRoutes);
app.use(requireAuth);
app.use(dashboardRoutes);
app.use(contactRoutes);
app.use(campaignRoutes);
app.use(whatsappRoutes);

app.use((req, res) => {
  res.status(404).render('error', {
    title: 'Halaman Tidak Ditemukan',
    message: 'Halaman yang diminta tidak tersedia.'
  });
});

app.use((error, req, res, _next) => {
  console.error(error);
  const isUploadError = error.name === 'MulterError';
  res.status(isUploadError ? 422 : 500).render('error', {
    title: isUploadError ? 'Upload Gagal' : 'Terjadi Kesalahan',
    message: isUploadError ? error.message : 'Aplikasi mengalami kesalahan. Coba ulangi beberapa saat lagi.'
  });
});

module.exports = app;
