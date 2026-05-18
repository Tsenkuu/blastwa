const fs = require('fs/promises');
const path = require('path');
const mime = require('mime-types');
const { getSettings } = require('../db');
const baileys = require('./baileys');

function normalizeGraphVersion(version) {
  const value = String(version || 'v20.0').trim();
  return value.startsWith('v') ? value : `v${value}`;
}

function maskToken(token) {
  if (!token) return '';
  if (token.length <= 12) return '********';
  return `${token.slice(0, 6)}...${token.slice(-4)}`;
}

function getWhatsappConfig() {
  const settings = getSettings();
  return {
    mode: settings.wa_mode || 'dry_run',
    graphVersion: normalizeGraphVersion(settings.wa_graph_version || process.env.WHATSAPP_GRAPH_VERSION || 'v20.0'),
    phoneNumberId: settings.wa_phone_number_id || process.env.WHATSAPP_PHONE_NUMBER_ID || '',
    accessToken: settings.wa_access_token || process.env.WHATSAPP_ACCESS_TOKEN || ''
  };
}

function graphUrl(config, resource) {
  return `https://graph.facebook.com/${config.graphVersion}/${resource}`;
}

async function parseGraphResponse(response) {
  const text = await response.text();
  let data = {};

  try {
    data = text ? JSON.parse(text) : {};
  } catch (_error) {
    data = { raw: text };
  }

  if (!response.ok) {
    const message = data.error?.message || data.error || response.statusText || 'Request WhatsApp API gagal.';
    throw new Error(String(message));
  }

  return data;
}

async function getConnectionStatus() {
  const config = getWhatsappConfig();

  if (config.mode === 'dry_run') {
    return {
      connected: true,
      mode: config.mode,
      title: 'Mode simulasi aktif',
      detail: 'Campaign akan diproses tanpa mengirim pesan sungguhan.',
      phoneNumber: ''
    };
  }

  if (config.mode === 'baileys') {
    return baileys.getStatus();
  }

  if (!config.phoneNumberId || !config.accessToken) {
    return {
      connected: false,
      mode: config.mode,
      title: 'Belum terhubung',
      detail: 'Isi Phone Number ID dan Access Token WhatsApp Cloud API.',
      phoneNumber: ''
    };
  }

  try {
    const response = await fetch(
      graphUrl(config, `${encodeURIComponent(config.phoneNumberId)}?fields=display_phone_number,verified_name`),
      {
        headers: {
          Authorization: `Bearer ${config.accessToken}`
        }
      }
    );
    const data = await parseGraphResponse(response);
    return {
      connected: true,
      mode: config.mode,
      title: data.verified_name || 'WhatsApp Cloud API terhubung',
      detail: 'Token dan Phone Number ID berhasil diverifikasi.',
      phoneNumber: data.display_phone_number || ''
    };
  } catch (error) {
    return {
      connected: false,
      mode: config.mode,
      title: 'Koneksi gagal',
      detail: error.message,
      phoneNumber: ''
    };
  }
}

async function uploadMedia(config, imagePath) {
  const buffer = await fs.readFile(imagePath);
  const fileName = path.basename(imagePath);
  const contentType = mime.lookup(fileName) || 'application/octet-stream';
  const form = new FormData();

  form.append('messaging_product', 'whatsapp');
  form.append('file', new Blob([buffer], { type: contentType }), fileName);

  const response = await fetch(graphUrl(config, `${encodeURIComponent(config.phoneNumberId)}/media`), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.accessToken}`
    },
    body: form
  });
  const data = await parseGraphResponse(response);
  return data.id;
}

async function sendWhatsAppMessage({ to, text, imagePath }) {
  const config = getWhatsappConfig();

  if (config.mode === 'dry_run') {
    await new Promise((resolve) => setTimeout(resolve, 300));
    return {
      ok: true,
      id: `dry-${Date.now()}`,
      dryRun: true
    };
  }

  if (config.mode === 'baileys') {
    return baileys.sendMessage({ to, text, imagePath });
  }

  if (!config.phoneNumberId || !config.accessToken) {
    throw new Error('WhatsApp Cloud API belum dikonfigurasi.');
  }

  const body = {
    messaging_product: 'whatsapp',
    to
  };

  if (imagePath) {
    const mediaId = await uploadMedia(config, imagePath);
    body.type = 'image';
    body.image = {
      id: mediaId,
      caption: text
    };
  } else {
    body.type = 'text';
    body.text = {
      preview_url: false,
      body: text
    };
  }

  const response = await fetch(graphUrl(config, `${encodeURIComponent(config.phoneNumberId)}/messages`), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
  const data = await parseGraphResponse(response);

  return {
    ok: true,
    id: data.messages?.[0]?.id || '',
    dryRun: false
  };
}

module.exports = {
  getWhatsappConfig,
  getConnectionStatus,
  sendWhatsAppMessage,
  maskToken
};
