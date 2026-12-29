(() => {
  const trigger = document.querySelector('[data-open-module]');
  const dialog = document.querySelector('.module-dialog');
  if (!trigger || !dialog || !dialog.showModal) {
    return;
  }
  const content = dialog.querySelector('[data-module-content]');
  let busy = false;

  async function loadForm() {
    content.textContent = 'Wczytywanie formularza…';
    try {
      const response = await fetch(trigger.href + '?modal=1', {
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
      if (!response.ok) {
        throw new Error();
      }
      content.innerHTML = await response.text();
      content.querySelector('input[name="name"]')?.focus();
    } catch {
      content.textContent = 'Nie udało się wczytać formularza. Zamknij okno i spróbuj ponownie.';
    }
  }

  trigger.addEventListener('click', (event) => {
    event.preventDefault();
    dialog.showModal();
    loadForm();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target.closest('[data-close-module]') || event.target === dialog) {
      dialog.close();
    }
  });
  dialog.addEventListener('close', () => trigger.focus());
  content.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    busy = true;
    const form = event.target;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        body: new FormData(form),
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
      if (!response.ok) {
        throw new Error();
      }
      if (response.headers.get('content-type')?.includes('application/json')) {
        const result = await response.json();
        if (result.ok) {
          window.location.reload();
          return;
        }
        throw new Error();
      }
      content.innerHTML = await response.text();
      content.querySelector('[aria-invalid="true"]')?.focus();
    } catch {
      let error = form.querySelector('.module-submit-error');
      if (!error) {
        error = document.createElement('p');
        error.className = 'module-submit-error';
        error.setAttribute('role', 'alert');
        form.append(error);
      }
      error.textContent =
        'Nie udało się potwierdzić zapisu. Sprawdź zestawienie przed ponowną próbą.';
    } finally {
      busy = false;
      button.disabled = false;
    }
  });
})();
