(() => {
  const input = document.querySelector('#report');
  const drop = document.querySelector('.file-drop');
  const label = document.querySelector('.file-drop-inner');
  if (!input || !drop || !label) {
    return;
  }

  const title = label.querySelector('strong');
  const detail = label.querySelector('span:not(.file-icon)');
  const originalTitle = title.textContent;
  const originalDetail = detail.textContent;
  const showFile = (file) => {
    title.textContent = file.name;
    const size =
      file.size < 1024 * 1024
        ? `${Math.max(1, Math.round(file.size / 1024))} KB`
        : `${(file.size / (1024 * 1024)).toFixed(1)} MB`;
    detail.textContent = `Gotowy do analizy · ${size}`;
  };
  input.addEventListener('change', () => {
    if (input.files && input.files[0]) {
      showFile(input.files[0]);
    } else {
      title.textContent = originalTitle;
      detail.textContent = originalDetail;
    }
  });
  ['dragenter', 'dragover'].forEach((eventName) =>
    drop.addEventListener(eventName, (event) => {
      event.preventDefault();
      drop.classList.add('is-dragging');
    }),
  );
  ['dragleave', 'drop'].forEach((eventName) =>
    drop.addEventListener(eventName, (event) => {
      event.preventDefault();
      drop.classList.remove('is-dragging');
    }),
  );
  drop.addEventListener('drop', (event) => {
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (!file) {
      return;
    }
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      title.textContent = 'Wybierz raport XLSX';
      detail.textContent = 'Obsługiwany format: .xlsx';
      return;
    }
    input.files = event.dataTransfer.files;
    showFile(file);
  });
})();
