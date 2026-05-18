const fs = require('fs/promises');
const fsSync = require('fs');
const path = require('path');
const express = require('express');
const multer = require('multer');
const { all, get, run, transaction } = require('../db');
const { asyncHandler, flash } = require('../utils/flash');
const { normalizeGroup, readContactsFromExcel } = require('../utils/excel');
const { isValidPhone, normalizePhone } = require('../utils/phone');
const { safeJsonParse } = require('../utils/template');

const router = express.Router();
const uploadDir = path.resolve(__dirname, '..', '..', 'uploads', 'imports');
fsSync.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => {
    callback(null, uploadDir);
  },
  filename: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    callback(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${extension}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const allowed = ['.xlsx', '.xlsm', '.csv'];
    const extension = path.extname(file.originalname).toLowerCase();
    callback(null, allowed.includes(extension));
  }
});

function parseExtraJson(value) {
  if (!value) return '{}';
  const parsed = safeJsonParse(value, null);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Data tambahan harus berupa JSON object.');
  }
  return JSON.stringify(parsed);
}

function buildContactPayload(body) {
  const nama = String(body.nama || '').trim();
  const nomor = normalizePhone(body.nomor);
  const groupName = normalizeGroup(body.group_name);
  const consentStatus = ['opted_in', 'pending', 'blocked'].includes(body.consent_status)
    ? body.consent_status
    : 'pending';
  const notes = String(body.notes || '').trim();
  const extraJson = parseExtraJson(body.extra_json);

  if (!nama) throw new Error('Nama wajib diisi.');
  if (!isValidPhone(nomor)) throw new Error('Nomor WhatsApp tidak valid.');

  return {
    nama,
    nomor,
    group_name: groupName,
    consent_status: consentStatus,
    notes,
    extra_json: extraJson
  };
}

function getContactGroups() {
  return all(
    `SELECT group_name, COUNT(*) AS total
     FROM contacts
     GROUP BY group_name
     ORDER BY group_name COLLATE NOCASE`
  );
}

router.get('/contacts', (req, res) => {
  const search = String(req.query.search || '').trim();
  const group = String(req.query.group || '').trim();
  const page = Math.max(Number(req.query.page || 1), 1);
  const limit = 30;
  const offset = (page - 1) * limit;
  const params = [];
  const whereParts = [];

  if (search) {
    whereParts.push('(nama LIKE ? OR nomor LIKE ?)');
    params.push(`%${search}%`, `%${search}%`);
  }

  if (group) {
    whereParts.push('group_name = ?');
    params.push(group);
  }

  const where = whereParts.length ? `WHERE ${whereParts.join(' AND ')}` : '';

  const contacts = all(
    `SELECT *
     FROM contacts
     ${where}
     ORDER BY updated_at DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  const total = get(`SELECT COUNT(*) AS total FROM contacts ${where}`, params).total;
  const groups = getContactGroups();

  res.render('contacts/index', {
    title: 'Data Kontak',
    contacts,
    search,
    group,
    groups,
    page,
    total,
    limit
  });
});

router.get('/contacts/new', (req, res) => {
  res.render('contacts/form', {
    title: 'Tambah Kontak',
    mode: 'create',
    contact: {
      nama: '',
      nomor: '',
      group_name: 'Grup 1',
      consent_status: 'opted_in',
      notes: '',
      extra_json: '{}'
    }
  });
});

router.post('/contacts', (req, res) => {
  try {
    const payload = buildContactPayload(req.body);
    run(
      `INSERT INTO contacts (nama, nomor, group_name, consent_status, notes, extra_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [payload.nama, payload.nomor, payload.group_name, payload.consent_status, payload.notes, payload.extra_json]
    );
    flash(req, 'success', 'Kontak berhasil ditambahkan.');
    res.redirect('/contacts');
  } catch (error) {
    flash(req, 'danger', error.message.includes('UNIQUE') ? 'Nomor sudah ada.' : error.message);
    res.status(422).render('contacts/form', {
      title: 'Tambah Kontak',
      mode: 'create',
      contact: {
        ...req.body,
        extra_json: req.body.extra_json || '{}'
      }
    });
  }
});

function selectedContactIds(body) {
  const ids = Array.isArray(body.ids) ? body.ids : body.ids ? [body.ids] : [];
  return ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0);
}

router.post('/contacts/bulk-action', (req, res) => {
  const action = req.body.bulk_action;

  if (action === 'delete_all') {
    const result = run('DELETE FROM contacts');
    flash(req, 'success', `${result.changes} kontak berhasil dihapus.`);
    return res.redirect('/contacts');
  }

  if (action === 'opt_in_all') {
    const result = run("UPDATE contacts SET consent_status = 'opted_in' WHERE consent_status != 'opted_in'");
    flash(req, 'success', `${result.changes} kontak berhasil diubah menjadi opt-in.`);
    return res.redirect('/contacts');
  }

  const normalizedIds = selectedContactIds(req.body);
  if (normalizedIds.length === 0) {
    flash(req, 'warning', 'Pilih minimal satu kontak dulu.');
    return res.redirect('/contacts');
  }

  const placeholders = normalizedIds.map(() => '?').join(', ');

  if (action === 'opt_in_selected') {
    const result = run(`UPDATE contacts SET consent_status = 'opted_in' WHERE id IN (${placeholders})`, normalizedIds);
    flash(req, 'success', `${result.changes} kontak terpilih berhasil diubah menjadi opt-in.`);
    return res.redirect('/contacts');
  }

  if (action === 'delete_selected') {
    const result = run(`DELETE FROM contacts WHERE id IN (${placeholders})`, normalizedIds);
    flash(req, 'success', `${result.changes} kontak terpilih berhasil dihapus.`);
    return res.redirect('/contacts');
  }

  flash(req, 'warning', 'Aksi bulk tidak dikenali.');
  return res.redirect('/contacts');
});

router.post('/contacts/bulk-delete', (req, res) => {
  if (req.body.bulk_action === 'all') {
    const result = run('DELETE FROM contacts');
    flash(req, 'success', `${result.changes} kontak berhasil dihapus.`);
    return res.redirect('/contacts');
  }

  const normalizedIds = selectedContactIds(req.body);
  if (normalizedIds.length === 0) {
    flash(req, 'warning', 'Pilih minimal satu kontak untuk dihapus.');
    return res.redirect('/contacts');
  }

  const placeholders = normalizedIds.map(() => '?').join(', ');
  const result = run(`DELETE FROM contacts WHERE id IN (${placeholders})`, normalizedIds);
  flash(req, 'success', `${result.changes} kontak terpilih berhasil dihapus.`);
  return res.redirect('/contacts');
});

router.get('/contacts/upload', (req, res) => {
  res.render('contacts/upload', {
    title: 'Upload Excel'
  });
});

router.post(
  '/contacts/upload',
  upload.single('excel'),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      flash(req, 'danger', 'Pilih file .xlsx, .xlsm, atau .csv dulu.');
      return res.redirect('/contacts/upload');
    }

    const defaultConsent = req.body.confirm_opt_in === 'yes' ? 'opted_in' : 'pending';
    const defaultGroup = normalizeGroup(req.body.group_name);
    const { contacts, skipped } = await readContactsFromExcel(req.file.path, defaultConsent, defaultGroup);

    let inserted = 0;
    let updated = 0;

    transaction(() => {
      for (const contact of contacts) {
        const existing = get('SELECT id FROM contacts WHERE nomor = ?', [contact.nomor]);
        if (existing) {
          run(
            `UPDATE contacts
             SET nama = ?, group_name = ?, consent_status = ?, extra_json = ?
             WHERE id = ?`,
            [contact.nama, contact.group_name, contact.consent_status, contact.extra_json, existing.id]
          );
          updated += 1;
        } else {
          run(
            `INSERT INTO contacts (nama, nomor, group_name, consent_status, notes, extra_json)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [contact.nama, contact.nomor, contact.group_name, contact.consent_status, contact.notes, contact.extra_json]
          );
          inserted += 1;
        }
      }
    });

    await fs.unlink(req.file.path).catch(() => {});
    flash(
      req,
      'success',
      `Import selesai: ${inserted} data baru, ${updated} diperbarui, ${skipped.length} baris dilewati.`
    );
    return res.redirect('/contacts');
  })
);

router.get('/contacts/:id/edit', (req, res) => {
  const contact = get('SELECT * FROM contacts WHERE id = ?', [req.params.id]);
  if (!contact) {
    flash(req, 'danger', 'Kontak tidak ditemukan.');
    return res.redirect('/contacts');
  }

  res.render('contacts/form', {
    title: 'Edit Kontak',
    mode: 'edit',
    contact
  });
});

router.post('/contacts/:id', (req, res) => {
  const contact = get('SELECT * FROM contacts WHERE id = ?', [req.params.id]);
  if (!contact) {
    flash(req, 'danger', 'Kontak tidak ditemukan.');
    return res.redirect('/contacts');
  }

  try {
    const payload = buildContactPayload(req.body);
    run(
      `UPDATE contacts
       SET nama = ?, nomor = ?, group_name = ?, consent_status = ?, notes = ?, extra_json = ?
       WHERE id = ?`,
      [
        payload.nama,
        payload.nomor,
        payload.group_name,
        payload.consent_status,
        payload.notes,
        payload.extra_json,
        req.params.id
      ]
    );
    flash(req, 'success', 'Kontak berhasil diperbarui.');
    return res.redirect('/contacts');
  } catch (error) {
    flash(req, 'danger', error.message.includes('UNIQUE') ? 'Nomor sudah dipakai kontak lain.' : error.message);
    return res.status(422).render('contacts/form', {
      title: 'Edit Kontak',
      mode: 'edit',
      contact: {
        id: req.params.id,
        ...req.body,
        extra_json: req.body.extra_json || '{}'
      }
    });
  }
});

router.post('/contacts/:id/delete', (req, res) => {
  run('DELETE FROM contacts WHERE id = ?', [req.params.id]);
  flash(req, 'success', 'Kontak berhasil dihapus.');
  res.redirect('/contacts');
});

module.exports = router;
