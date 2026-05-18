const { all, get, run, transaction } = require('../db');
const { renderTemplate } = require('../utils/template');
const { sendWhatsAppMessage } = require('./whatsapp');

const allowedDelays = new Set([30, 50, 60]);
let timer = null;
let processing = false;

function sanitizeDelay(delaySeconds) {
  const parsed = Number(delaySeconds);
  return allowedDelays.has(parsed) ? parsed : 30;
}

function normalizeTargetGroup(targetGroup) {
  const value = String(targetGroup || '').trim();
  return value && value !== '__all' ? value : null;
}

function createCampaign({ name, messageTemplate, imagePath, delaySeconds, targetGroup, userId, startNow }) {
  return transaction(() => {
    const normalizedTargetGroup = normalizeTargetGroup(targetGroup);
    const contactParams = [];
    let groupWhere = '';

    if (normalizedTargetGroup) {
      groupWhere = 'AND group_name = ?';
      contactParams.push(normalizedTargetGroup);
    }

    const contacts = all(
      `SELECT id, nama, nomor, group_name, consent_status, extra_json
       FROM contacts
       WHERE consent_status = 'opted_in'
       ${groupWhere}
       ORDER BY nama COLLATE NOCASE`,
      contactParams
    );

    const status = startNow ? 'queued' : 'draft';
    const result = run(
      `INSERT INTO campaigns
       (name, message_template, target_group, image_path, delay_seconds, status, total, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        name,
        messageTemplate,
        normalizedTargetGroup,
        imagePath || null,
        sanitizeDelay(delaySeconds),
        status,
        contacts.length,
        userId || null
      ]
    );

    const campaignId = Number(result.lastInsertRowid);
    for (const contact of contacts) {
      run(
        `INSERT INTO campaign_messages
         (campaign_id, contact_id, phone, personalized_text)
         VALUES (?, ?, ?, ?)`,
        [campaignId, contact.id, contact.nomor, renderTemplate(messageTemplate, contact)]
      );
    }

    if (startNow) {
      run("UPDATE campaigns SET started_at = datetime('now') WHERE id = ?", [campaignId]);
    }

    return campaignId;
  });
}

function startCampaign(campaignId) {
  const campaign = get('SELECT * FROM campaigns WHERE id = ?', [campaignId]);
  if (!campaign) throw new Error('Campaign tidak ditemukan.');
  if (campaign.status === 'completed' || campaign.status === 'cancelled') {
    throw new Error('Campaign sudah selesai atau dibatalkan.');
  }

  run(
    `UPDATE campaigns
     SET status = 'queued',
         started_at = COALESCE(started_at, datetime('now')),
         finished_at = NULL
     WHERE id = ?`,
    [campaignId]
  );
}

function pauseCampaign(campaignId) {
  run("UPDATE campaigns SET status = 'paused' WHERE id = ? AND status IN ('queued', 'running')", [campaignId]);
}

function cancelCampaign(campaignId) {
  run("UPDATE campaigns SET status = 'cancelled', finished_at = datetime('now') WHERE id = ?", [campaignId]);
}

function refreshCampaignCounts(campaignId) {
  const counts = get(
    `SELECT
      SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent_count,
      SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count,
      COUNT(*) AS total
     FROM campaign_messages
     WHERE campaign_id = ?`,
    [campaignId]
  );

  run(
    `UPDATE campaigns
     SET sent_count = ?, failed_count = ?, total = ?
     WHERE id = ?`,
    [counts.sent_count || 0, counts.failed_count || 0, counts.total || 0, campaignId]
  );
}

function finishCampaignIfComplete(campaignId) {
  const pending = get(
    `SELECT COUNT(*) AS total
     FROM campaign_messages
     WHERE campaign_id = ? AND status = 'pending'`,
    [campaignId]
  ).total;

  if (pending === 0) {
    refreshCampaignCounts(campaignId);
    run("UPDATE campaigns SET status = 'completed', finished_at = datetime('now') WHERE id = ?", [campaignId]);
    return true;
  }

  refreshCampaignCounts(campaignId);
  return false;
}

function isCampaignReady(campaign) {
  if (!campaign.last_sent_at) return true;

  const row = get(
    `SELECT
       CASE
         WHEN (strftime('%s', 'now') - strftime('%s', ?)) >= ? THEN 1
         ELSE 0
       END AS ready`,
    [campaign.last_sent_at, campaign.delay_seconds]
  );

  return row.ready === 1;
}

async function processNextCampaign() {
  const campaign = get(
    `SELECT *
     FROM campaigns
     WHERE status IN ('queued', 'running')
     ORDER BY id
     LIMIT 1`
  );

  if (!campaign || !isCampaignReady(campaign)) return;

  if (campaign.status === 'queued') {
    run("UPDATE campaigns SET status = 'running', started_at = COALESCE(started_at, datetime('now')) WHERE id = ?", [
      campaign.id
    ]);
  }

  const message = get(
    `SELECT cm.*, c.consent_status
     FROM campaign_messages cm
     LEFT JOIN contacts c ON c.id = cm.contact_id
     WHERE cm.campaign_id = ? AND cm.status = 'pending'
     ORDER BY cm.id
     LIMIT 1`,
    [campaign.id]
  );

  if (!message) {
    finishCampaignIfComplete(campaign.id);
    return;
  }

  if (message.consent_status && message.consent_status !== 'opted_in') {
    run(
      `UPDATE campaign_messages
       SET status = 'skipped', error = 'Kontak tidak opt-in saat campaign berjalan.'
       WHERE id = ?`,
      [message.id]
    );
    finishCampaignIfComplete(campaign.id);
    return;
  }

  try {
    const result = await sendWhatsAppMessage({
      to: message.phone,
      text: message.personalized_text,
      imagePath: campaign.image_path
    });

    run(
      `UPDATE campaign_messages
       SET status = 'sent',
           provider_message_id = ?,
           sent_at = datetime('now'),
           error = NULL
       WHERE id = ?`,
      [result.id || '', message.id]
    );
    run("UPDATE campaigns SET sent_count = sent_count + 1, last_sent_at = datetime('now') WHERE id = ?", [
      campaign.id
    ]);
    finishCampaignIfComplete(campaign.id);
  } catch (error) {
    run(
      `UPDATE campaign_messages
       SET status = 'failed',
           error = ?,
           sent_at = datetime('now')
       WHERE id = ?`,
      [error.message, message.id]
    );
    run("UPDATE campaigns SET failed_count = failed_count + 1, last_sent_at = datetime('now') WHERE id = ?", [
      campaign.id
    ]);
    finishCampaignIfComplete(campaign.id);
  }
}

async function tick() {
  if (processing) return;
  processing = true;
  try {
    await processNextCampaign();
  } finally {
    processing = false;
  }
}

function startRunner() {
  if (timer) return;
  timer = setInterval(tick, 5000);
  tick();
}

function stopRunner() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}

module.exports = {
  allowedDelays,
  createCampaign,
  startCampaign,
  pauseCampaign,
  cancelCampaign,
  refreshCampaignCounts,
  startRunner,
  stopRunner
};
