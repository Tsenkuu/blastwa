const fs = require('fs/promises');
const path = require('path');
const QRCode = require('qrcode');
const P = require('pino');
const mime = require('mime-types');

const authDir = process.env.BAILEYS_AUTH_DIR || path.resolve(__dirname, '..', '..', 'data', 'baileys-auth');
const logger = P({ level: 'silent' });

let socket = null;
let starting = null;
let reconnectTimer = null;

const state = {
  connection: 'idle',
  connected: false,
  title: 'Baileys belum aktif',
  detail: 'Klik Hubungkan QR untuk membuat kode QR WhatsApp Web.',
  phoneNumber: '',
  qr: '',
  qrDataUrl: '',
  lastError: '',
  updatedAt: null
};

function updateState(nextState) {
  Object.assign(state, nextState, { updatedAt: new Date().toISOString() });
}

function getStatus() {
  return {
    connected: state.connected,
    mode: 'baileys',
    title: state.title,
    detail: state.detail,
    phoneNumber: state.phoneNumber,
    connection: state.connection,
    qrDataUrl: state.qrDataUrl,
    lastError: state.lastError,
    updatedAt: state.updatedAt
  };
}

async function loadBaileys() {
  const baileys = await import('@whiskeysockets/baileys');
  return {
    makeWASocket: baileys.default,
    DisconnectReason: baileys.DisconnectReason,
    fetchLatestBaileysVersion: baileys.fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore: baileys.makeCacheableSignalKeyStore,
    useMultiFileAuthState: baileys.useMultiFileAuthState
  };
}

function getPhoneNumber(user) {
  const id = user?.id || '';
  const number = id.split(':')[0].split('@')[0];
  return number ? `+${number}` : '';
}

function shouldReconnect(statusCode, DisconnectReason) {
  return statusCode !== DisconnectReason.loggedOut;
}

async function start() {
  if (socket) return getStatus();
  if (starting) return starting;

  starting = startSocket().finally(() => {
    starting = null;
  });

  return starting;
}

async function startSocket() {
  await fs.mkdir(authDir, { recursive: true });
  clearTimeout(reconnectTimer);

  updateState({
    connection: 'connecting',
    connected: false,
    title: 'Menyiapkan QR',
    detail: 'Membuat koneksi WhatsApp Web dengan Baileys.',
    lastError: ''
  });

  const {
    makeWASocket,
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
    useMultiFileAuthState
  } = await loadBaileys();
  const { state: authState, saveCreds } = await useMultiFileAuthState(authDir);
  const latest = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

  const socketConfig = {
    auth: {
      creds: authState.creds,
      keys: makeCacheableSignalKeyStore(authState.keys, logger)
    },
    browser: ['WA Broadcast Manager', 'Chrome', '1.0.0'],
    generateHighQualityLinkPreview: false,
    getMessage: async () => undefined,
    logger,
    markOnlineOnConnect: false,
    printQRInTerminal: false
  };

  if (latest.version) {
    socketConfig.version = latest.version;
  }

  socket = makeWASocket(socketConfig);

  socket.ev.on('creds.update', saveCreds);
  socket.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      const qrDataUrl = await QRCode.toDataURL(qr, {
        margin: 1,
        scale: 8,
        width: 280
      });

      updateState({
        connection: 'qr',
        connected: false,
        title: 'Scan QR WhatsApp',
        detail: 'Buka WhatsApp di HP, pilih Perangkat Tertaut, lalu scan QR ini.',
        qr,
        qrDataUrl,
        lastError: ''
      });
    }

    if (connection === 'connecting') {
      updateState({
        connection: 'connecting',
        connected: false,
        title: state.qrDataUrl ? 'Menunggu Scan QR' : 'Menghubungkan',
        detail: state.qrDataUrl
          ? 'Scan QR dari WhatsApp untuk menyambungkan nomor.'
          : 'Sistem sedang menghubungkan Baileys.'
      });
    }

    if (connection === 'open') {
      updateState({
        connection: 'open',
        connected: true,
        title: socket.user?.name || 'Baileys terhubung',
        detail: 'Nomor WhatsApp sudah tersambung ke sistem.',
        phoneNumber: getPhoneNumber(socket.user),
        qr: '',
        qrDataUrl: '',
        lastError: ''
      });
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const message = lastDisconnect?.error?.message || 'Koneksi WhatsApp terputus.';
      const canReconnect = shouldReconnect(statusCode, DisconnectReason);
      socket = null;

      updateState({
        connection: 'closed',
        connected: false,
        title: canReconnect ? 'Koneksi terputus' : 'Sesi keluar',
        detail: canReconnect ? 'Sistem akan mencoba menyambung ulang.' : 'Scan QR ulang untuk menghubungkan WhatsApp.',
        qr: '',
        qrDataUrl: '',
        lastError: message
      });

      if (canReconnect) {
        reconnectTimer = setTimeout(() => {
          start().catch((error) => {
            updateState({
              connection: 'closed',
              connected: false,
              title: 'Reconnect gagal',
              detail: error.message,
              lastError: error.message
            });
          });
        }, 4000);
      }
    }
  });

  return getStatus();
}

async function waitForQrOrConnection(timeoutMs = 8000) {
  const endAt = Date.now() + timeoutMs;

  while (Date.now() < endAt) {
    const current = getStatus();
    if (current.connected || current.qrDataUrl || current.connection === 'closed') return current;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  return getStatus();
}

async function disconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = null;

  if (socket) {
    const currentSocket = socket;
    socket = null;
    await currentSocket.logout().catch(() => {});
    currentSocket.end?.();
  }

  await fs.rm(authDir, { recursive: true, force: true }).catch(() => {});
  updateState({
    connection: 'idle',
    connected: false,
    title: 'Baileys belum aktif',
    detail: 'Sesi QR sudah diputus. Klik Hubungkan QR untuk membuat sesi baru.',
    phoneNumber: '',
    qr: '',
    qrDataUrl: '',
    lastError: ''
  });
}

function ensureConnected() {
  if (!socket || !state.connected) {
    throw new Error('Baileys belum terhubung. Buka menu WhatsApp lalu scan QR dulu.');
  }
}

async function sendMessage({ to, text, imagePath }) {
  ensureConnected();

  const jid = `${to}@s.whatsapp.net`;
  const payload = imagePath
    ? {
        image: await fs.readFile(imagePath),
        caption: text,
        mimetype: mime.lookup(imagePath) || 'image/jpeg'
      }
    : { text };

  const result = await socket.sendMessage(jid, payload);
  return {
    ok: true,
    id: result?.key?.id || `baileys-${Date.now()}`,
    dryRun: false
  };
}

module.exports = {
  authDir,
  disconnect,
  getStatus,
  sendMessage,
  start,
  waitForQrOrConnection
};
