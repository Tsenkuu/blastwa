if (window.lucide) {
  window.lucide.createIcons();
}

document.querySelectorAll('form[data-confirm]').forEach((form) => {
  form.addEventListener('submit', (event) => {
    const message = form.getAttribute('data-confirm') || 'Lanjutkan aksi ini?';
    if (!window.confirm(message)) {
      event.preventDefault();
    }
  });
});

function setAllContactCheckboxes(checked) {
  document.querySelectorAll('[data-row-select]').forEach((checkbox) => {
    checkbox.checked = checked;
  });
}

document.querySelectorAll('[data-select-all]').forEach((button) => {
  button.addEventListener('click', () => {
    const checkboxes = Array.from(document.querySelectorAll('[data-row-select]'));
    const shouldCheck = checkboxes.some((checkbox) => !checkbox.checked);
    setAllContactCheckboxes(shouldCheck);
    const master = document.querySelector('[data-select-all-checkbox]');
    if (master) master.checked = shouldCheck;
  });
});

document.querySelectorAll('[data-select-all-checkbox]').forEach((checkbox) => {
  checkbox.addEventListener('change', () => {
    setAllContactCheckboxes(checkbox.checked);
  });
});

const templateInput = document.querySelector('[data-template-input]');
const templatePreview = document.querySelector('[data-template-preview]');

function updateTemplatePreview() {
  if (!templateInput || !templatePreview) return;
  const sampleName = templatePreview.getAttribute('data-sample-name') || 'Budi';
  const value = templateInput.value || '';
  templatePreview.textContent = value
    .replace(/{{\s*Nama\s*}}/g, sampleName)
    .replace(/{{\s*nama\s*}}/g, sampleName)
    .replace(/{{\s*Nomor\s*}}/g, '628123456789')
    .replace(/{{\s*nomor\s*}}/g, '628123456789');
}

document.querySelectorAll('[data-insert-token]').forEach((button) => {
  button.addEventListener('click', () => {
    if (!templateInput) return;
    const token = button.getAttribute('data-insert-token');
    const start = templateInput.selectionStart || templateInput.value.length;
    const end = templateInput.selectionEnd || templateInput.value.length;
    templateInput.value = `${templateInput.value.slice(0, start)}${token}${templateInput.value.slice(end)}`;
    templateInput.focus();
    templateInput.selectionStart = start + token.length;
    templateInput.selectionEnd = start + token.length;
    updateTemplatePreview();
  });
});

if (templateInput) {
  templateInput.addEventListener('input', updateTemplatePreview);
  updateTemplatePreview();
}

if (document.querySelector('[data-auto-refresh]')) {
  window.setTimeout(() => window.location.reload(), 10000);
}
