const fsSync = require('fs');
const path = require('path');
const express = require('express');
const multer = require('multer');
const { all, get, run } = require('../db');
const { asyncHandler, flash } = require('../utils/flash');
const {
  allowedDelays,
  cancelCampaign,
  createCampaign,
  pauseCampaign,
  refreshCampaignCounts,
  startCampaign
} = require('../services/campaignRunner');
const { collectTemplateKeys } = require('../utils/template');

const router = express.Router();
const imageDir = path.resolve(__dirname, '..', '..', 'uploads', 'images');
fsSync.mkdirSync(imageDir, { recursive: true });
const messageStatuses = new Set(['pending', 'sent', 'failed', 'skipped']);

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => {
    callback(null, imageDir);
  },
  filename: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    callback(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${extension}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp'];
    const extension = path.extname(file.originalname).toLowerCase();
    callback(null, allowed.includes(extension) && file.mimetype.startsWith('image/'));
  }
});

function getOptedInGroups() {
  return all(
    `SELECT
       group_name,
       SUM(CASE WHEN consent_status = 'opted_in' THEN 1 ELSE 0 END) AS total
     FROM contacts
     GROUP BY group_name
     ORDER BY group_name COLLATE NOCASE`
  );
}

function countOptedIn(targetGroup) {
  const group = String(targetGroup || '').trim();
  if (!group || group === '__all') {
    return get("SELECT COUNT(*) AS total FROM contacts WHERE consent_status = 'opted_in'").total;
  }
  return get("SELECT COUNT(*) AS total FROM contacts WHERE consent_status = 'opted_in' AND group_name = ?", [group])
    .total;
}

router.get('/campaigns', (req, res) => {
  const campaigns = all(
    `SELECT *
     FROM campaigns
     ORDER BY created_at DESC`
  );

  res.render('campaigns/index', {
    title: 'Blast Campaign',
    campaigns
  });
});

router.get('/campaigns/new', (req, res) => {
  const optedInTotal = countOptedIn();
  const groups = getOptedInGroups();
  const sampleContact = get(
    `SELECT *
     FROM contacts
     WHERE consent_status = 'opted_in'
     ORDER BY updated_at DESC
     LIMIT 1`
  );

  res.render('campaigns/form', {
    title: 'Buat Blast',
    optedInTotal,
    groups,
    templateKeys: sampleContact ? collectTemplateKeys(sampleContact) : ['Nama', 'Nomor'],
    allowedDelays: Array.from(allowedDelays),
    form: {
      name: '',
      target_group: '__all',
      message_template: 'Halo {{Nama}}, kami ingin membagikan informasi terbaru untuk Anda.',
      delay_seconds: 30
    }
  });
});

router.post(
  '/campaigns',
  upload.single('image'),
  asyncHandler(async (req, res) => {
    const name = String(req.body.name || '').trim();
    const messageTemplate = String(req.body.message_template || '').trim();
    const delaySeconds = Number(req.body.delay_seconds);
    const targetGroup = String(req.body.target_group || '__all').trim();
    const startNow = req.body.action === 'start';
    const optedInTotal = countOptedIn(targetGroup);

    if (!name || !messageTemplate) {
      flash(req, 'danger', 'Nama campaign dan isi pesan wajib diisi.');
      return res.redirect('/campaigns/new');
    }

    if (!allowedDelays.has(delaySeconds)) {
      flash(req, 'danger', 'Jeda blast harus 30 detik, 50 detik, atau 1 menit.');
      return res.redirect('/campaigns/new');
    }

    if (startNow && optedInTotal === 0) {
      flash(req, 'warning', 'Belum ada kontak opt-in untuk dikirim.');
      return res.redirect('/contacts');
    }

    const imagePath = req.file ? req.file.path : null;
    const campaignId = createCampaign({
      name,
      messageTemplate,
      imagePath,
      delaySeconds,
      targetGroup,
      userId: req.session.user?.id,
      startNow
    });

    flash(req, 'success', startNow ? 'Campaign masuk antrian blast.' : 'Draft campaign tersimpan.');
    return res.redirect(`/campaigns/${campaignId}`);
  })
);

router.get('/campaigns/:id', (req, res) => {
  const campaign = get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
  if (!campaign) {
    flash(req, 'danger', 'Campaign tidak ditemukan.');
    return res.redirect('/campaigns');
  }

  refreshCampaignCounts(campaign.id);
  const freshCampaign = get('SELECT * FROM campaigns WHERE id = ?', [req.params.id]);
  const activeStatus = messageStatuses.has(req.query.status) ? req.query.status : '';
  const counts = all(
    `SELECT status, COUNT(*) AS total
     FROM campaign_messages
     WHERE campaign_id = ?
     GROUP BY status`,
    [req.params.id]
  );
  const statusWhere = activeStatus ? 'AND cm.status = ?' : '';
  const messageParams = activeStatus ? [req.params.id, activeStatus] : [req.params.id];
  const messages = all(
    `SELECT cm.*, c.nama, c.consent_status
     FROM campaign_messages cm
     LEFT JOIN contacts c ON c.id = cm.contact_id
     WHERE cm.campaign_id = ?
     ${statusWhere}
     ORDER BY cm.id
     LIMIT 500`,
    messageParams
  );
  const failedWithContact = get(
    `SELECT COUNT(*) AS total
     FROM campaign_messages
     WHERE campaign_id = ? AND status = 'failed' AND contact_id IS NOT NULL`,
    [req.params.id]
  ).total;

  res.render('campaigns/show', {
    title: freshCampaign.name,
    campaign: freshCampaign,
    counts,
    messages,
    activeStatus,
    failedWithContact
  });
});

router.post('/campaigns/:id/messages/:messageId/block-contact', (req, res) => {
  const message = get('SELECT * FROM campaign_messages WHERE id = ? AND campaign_id = ?', [
    req.params.messageId,
    req.params.id
  ]);

  if (!message || !message.contact_id) {
    flash(req, 'warning', 'Kontak untuk pesan gagal ini tidak ditemukan.');
    return res.redirect(`/campaigns/${req.params.id}?status=failed`);
  }

  const result = run("UPDATE contacts SET consent_status = 'blocked' WHERE id = ?", [message.contact_id]);
  flash(req, result.changes ? 'success' : 'warning', result.changes ? 'Kontak berhasil diblock.' : 'Kontak tidak ditemukan.');
  return res.redirect(`/campaigns/${req.params.id}?status=failed`);
});

router.post('/campaigns/:id/messages/:messageId/delete-contact', (req, res) => {
  const message = get('SELECT * FROM campaign_messages WHERE id = ? AND campaign_id = ?', [
    req.params.messageId,
    req.params.id
  ]);

  if (!message || !message.contact_id) {
    flash(req, 'warning', 'Kontak untuk pesan gagal ini tidak ditemukan.');
    return res.redirect(`/campaigns/${req.params.id}?status=failed`);
  }

  const result = run('DELETE FROM contacts WHERE id = ?', [message.contact_id]);
  flash(req, result.changes ? 'success' : 'warning', result.changes ? 'Kontak berhasil dihapus.' : 'Kontak tidak ditemukan.');
  return res.redirect(`/campaigns/${req.params.id}?status=failed`);
});

router.post('/campaigns/:id/failed/block', (req, res) => {
  const result = run(
    `UPDATE contacts
     SET consent_status = 'blocked'
     WHERE id IN (
       SELECT contact_id
       FROM campaign_messages
       WHERE campaign_id = ? AND status = 'failed' AND contact_id IS NOT NULL
     )`,
    [req.params.id]
  );
  flash(req, 'success', `${result.changes} kontak gagal berhasil diblock.`);
  res.redirect(`/campaigns/${req.params.id}?status=failed`);
});

router.post('/campaigns/:id/failed/delete', (req, res) => {
  const result = run(
    `DELETE FROM contacts
     WHERE id IN (
       SELECT contact_id
       FROM campaign_messages
       WHERE campaign_id = ? AND status = 'failed' AND contact_id IS NOT NULL
     )`,
    [req.params.id]
  );
  flash(req, 'success', `${result.changes} kontak gagal berhasil dihapus.`);
  res.redirect(`/campaigns/${req.params.id}?status=failed`);
});

router.post('/campaigns/:id/start', (req, res) => {
  try {
    startCampaign(req.params.id);
    flash(req, 'success', 'Campaign dilanjutkan.');
  } catch (error) {
    flash(req, 'danger', error.message);
  }
  res.redirect(`/campaigns/${req.params.id}`);
});

router.post('/campaigns/:id/pause', (req, res) => {
  pauseCampaign(req.params.id);
  flash(req, 'success', 'Campaign dijeda.');
  res.redirect(`/campaigns/${req.params.id}`);
});

router.post('/campaigns/:id/cancel', (req, res) => {
  cancelCampaign(req.params.id);
  flash(req, 'success', 'Campaign dibatalkan.');
  res.redirect(`/campaigns/${req.params.id}`);
});

router.post('/campaigns/:id/delete', (req, res) => {
  run('DELETE FROM campaigns WHERE id = ?', [req.params.id]);
  flash(req, 'success', 'Campaign dihapus.');
  res.redirect('/campaigns');
});

module.exports = router;
