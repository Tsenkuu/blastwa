const express = require('express');
const { getSettings, setSetting } = require('../db');
const { asyncHandler, flash } = require('../utils/flash');
const { getConnectionStatus, maskToken, sendWhatsAppMessage } = require('../services/whatsapp');
const baileys = require('../services/baileys');
const { isValidPhone, normalizePhone } = require('../utils/phone');

const router = express.Router();
const allowedModes = new Set(['dry_run', 'cloud_api', 'baileys']);

router.get(
  '/whatsapp',
  asyncHandler(async (req, res) => {
    const settings = getSettings();
    const status = await getConnectionStatus();

    res.render('settings/whatsapp', {
      title: 'Koneksi WhatsApp',
      settings: {
        wa_mode: settings.wa_mode || 'dry_run',
        wa_graph_version: settings.wa_graph_version || 'v20.0',
        wa_phone_number_id: settings.wa_phone_number_id || '',
        wa_access_token_masked: maskToken(settings.wa_access_token || '')
      },
      status
    });
  })
);

router.post('/whatsapp', (req, res) => {
  const mode = allowedModes.has(req.body.wa_mode) ? req.body.wa_mode : 'dry_run';
  const graphVersion = String(req.body.wa_graph_version || 'v20.0').trim();
  const phoneNumberId = String(req.body.wa_phone_number_id || '').trim();
  const accessToken = String(req.body.wa_access_token || '').trim();

  setSetting('wa_mode', mode);
  setSetting('wa_graph_version', graphVersion);
  setSetting('wa_phone_number_id', phoneNumberId);

  if (accessToken) {
    setSetting('wa_access_token', accessToken);
  }

  if (req.body.clear_token === 'yes') {
    setSetting('wa_access_token', '');
  }

  flash(req, 'success', 'Pengaturan WhatsApp tersimpan.');
  res.redirect('/whatsapp');
});

router.post(
  '/whatsapp/baileys/connect',
  asyncHandler(async (req, res) => {
    setSetting('wa_mode', 'baileys');
    await baileys.start();
    await baileys.waitForQrOrConnection();
    flash(req, 'success', 'Koneksi Baileys dimulai. Scan QR jika belum terhubung.');
    res.redirect('/whatsapp');
  })
);

router.post(
  '/whatsapp/baileys/disconnect',
  asyncHandler(async (req, res) => {
    await baileys.disconnect();
    setSetting('wa_mode', 'baileys');
    flash(req, 'success', 'Sesi Baileys diputus dan QR direset.');
    res.redirect('/whatsapp');
  })
);

router.get('/whatsapp/baileys/status', (_req, res) => {
  res.json(baileys.getStatus());
});

router.post(
  '/whatsapp/test',
  asyncHandler(async (req, res) => {
    const to = normalizePhone(req.body.to);
    const text = String(req.body.text || 'Tes koneksi WhatsApp dari sistem broadcast.').trim();

    if (!isValidPhone(to)) {
      flash(req, 'danger', 'Nomor tes tidak valid.');
      return res.redirect('/whatsapp');
    }

    try {
      await sendWhatsAppMessage({ to, text });
      flash(req, 'success', 'Pesan tes berhasil diproses.');
    } catch (error) {
      flash(req, 'danger', `Pesan tes gagal: ${error.message}`);
    }

    return res.redirect('/whatsapp');
  })
);

module.exports = router;
