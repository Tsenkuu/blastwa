const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { DatabaseSync } = require('node:sqlite');

const rootDir = path.resolve(__dirname, '..');
const dataDir = path.join(rootDir, 'data');
const dbPath = process.env.DATABASE_PATH || path.join(dataDir, 'app.sqlite');

fs.mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

function run(sql, params = []) {
  return db.prepare(sql).run(...params);
}

function get(sql, params = []) {
  return db.prepare(sql).get(...params);
}

function all(sql, params = []) {
  return db.prepare(sql).all(...params);
}

function transaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function columnExists(tableName, columnName) {
  return all(`PRAGMA table_info(${tableName})`).some((column) => column.name === columnName);
}

function ensureColumn(tableName, columnName, definition) {
  if (!columnExists(tableName, columnName)) {
    run(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nama TEXT NOT NULL,
      nomor TEXT NOT NULL UNIQUE,
      group_name TEXT NOT NULL DEFAULT 'Grup 1',
      consent_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (consent_status IN ('opted_in', 'pending', 'blocked')),
      notes TEXT NOT NULL DEFAULT '',
      extra_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TRIGGER IF NOT EXISTS contacts_updated_at
    AFTER UPDATE ON contacts
    FOR EACH ROW
    BEGIN
      UPDATE contacts SET updated_at = datetime('now') WHERE id = NEW.id;
    END;

    CREATE TABLE IF NOT EXISTS campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      message_template TEXT NOT NULL,
      target_group TEXT,
      image_path TEXT,
      delay_seconds INTEGER NOT NULL DEFAULT 30,
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'queued', 'running', 'paused', 'completed', 'failed', 'cancelled')),
      total INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER,
      started_at TEXT,
      finished_at TEXT,
      last_sent_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TRIGGER IF NOT EXISTS campaigns_updated_at
    AFTER UPDATE ON campaigns
    FOR EACH ROW
    BEGIN
      UPDATE campaigns SET updated_at = datetime('now') WHERE id = NEW.id;
    END;

    CREATE TABLE IF NOT EXISTS campaign_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL,
      contact_id INTEGER,
      phone TEXT NOT NULL,
      personalized_text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
      provider_message_id TEXT,
      error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      sent_at TEXT,
      FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE,
      FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_campaign_messages_status
      ON campaign_messages(campaign_id, status, id);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  ensureColumn('contacts', 'group_name', "TEXT NOT NULL DEFAULT 'Grup 1'");
  ensureColumn('campaigns', 'target_group', 'TEXT');
  run("UPDATE contacts SET group_name = 'Grup 1' WHERE group_name IS NULL OR TRIM(group_name) = ''");

  seedAdmin();
  seedSetting('wa_mode', process.env.WHATSAPP_MODE || 'dry_run');
  seedSetting('wa_graph_version', process.env.WHATSAPP_GRAPH_VERSION || 'v20.0');
  seedSetting('wa_phone_number_id', process.env.WHATSAPP_PHONE_NUMBER_ID || '');
  seedSetting('wa_access_token', process.env.WHATSAPP_ACCESS_TOKEN || '');
}

function seedAdmin() {
  const existing = get('SELECT id FROM users LIMIT 1');
  if (existing) return;

  const username = process.env.ADMIN_USERNAME || 'admin';
  const password = process.env.ADMIN_PASSWORD || 'admin123';
  const hash = bcrypt.hashSync(password, 12);

  run('INSERT INTO users (username, password_hash) VALUES (?, ?)', [username, hash]);
}

function seedSetting(key, value) {
  const existing = get('SELECT key FROM settings WHERE key = ?', [key]);
  if (!existing) {
    run('INSERT INTO settings (key, value) VALUES (?, ?)', [key, value]);
  }
}

function getSettings() {
  const rows = all('SELECT key, value FROM settings');
  return rows.reduce((settings, row) => {
    settings[row.key] = row.value;
    return settings;
  }, {});
}

function setSetting(key, value) {
  run(
    `INSERT INTO settings (key, value, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
    [key, value ?? '']
  );
}

module.exports = {
  db,
  dbPath,
  initDb,
  run,
  get,
  all,
  transaction,
  columnExists,
  getSettings,
  setSetting
};
