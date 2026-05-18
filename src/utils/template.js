function safeJsonParse(value, fallback = {}) {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch (_error) {
    return fallback;
  }
}

function contactToTemplateData(contact) {
  const extra = safeJsonParse(contact.extra_json, {});
  return {
    ...extra,
    Nama: contact.nama,
    nama: contact.nama,
    Nomor: contact.nomor,
    nomor: contact.nomor,
    Grup: contact.group_name || '',
    grup: contact.group_name || '',
    Group: contact.group_name || '',
    group: contact.group_name || '',
    StatusIzin: contact.consent_status,
    status_izin: contact.consent_status
  };
}

function renderTemplate(template, contact) {
  const data = contactToTemplateData(contact);
  return String(template || '').replace(/{{\s*([^}]+)\s*}}/g, (_match, key) => {
    const trimmedKey = String(key).trim();
    const value = data[trimmedKey];
    return value === undefined || value === null ? '' : String(value);
  });
}

function collectTemplateKeys(contact) {
  return Object.keys(contactToTemplateData(contact)).sort((a, b) => a.localeCompare(b));
}

module.exports = {
  safeJsonParse,
  contactToTemplateData,
  renderTemplate,
  collectTemplateKeys
};
