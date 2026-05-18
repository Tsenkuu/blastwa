function normalizePhone(input) {
  if (input === null || input === undefined) return '';

  let value = String(input).trim();
  if (!value) return '';

  value = value.replace(/[^\d+]/g, '');
  if (value.startsWith('+')) value = value.slice(1);
  if (value.startsWith('00')) value = value.slice(2);
  if (value.startsWith('0')) value = `62${value.slice(1)}`;
  if (value.startsWith('8')) value = `62${value}`;

  return value.replace(/\D/g, '');
}

function isValidPhone(input) {
  const value = normalizePhone(input);
  return value.length >= 9 && value.length <= 15;
}

function displayPhone(input) {
  const value = normalizePhone(input);
  return value ? `+${value}` : '';
}

module.exports = {
  normalizePhone,
  isValidPhone,
  displayPhone
};
