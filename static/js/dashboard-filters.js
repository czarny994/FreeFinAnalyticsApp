(() => {
  const button = document.querySelector('[data-mask-money]');
  if (!button) {
    return;
  }
  let hidden = sessionStorage.getItem('hideAmounts') === '1';
  function apply() {
    document.body.classList.toggle('hide-amounts', hidden);
    button.textContent = hidden ? 'Pokaż kwoty' : 'Ukryj kwoty';
    button.setAttribute('aria-pressed', String(hidden));
  }
  button.onclick = () => {
    hidden = !hidden;
    sessionStorage.setItem('hideAmounts', hidden ? '1' : '0');
    apply();
  };
  apply();
})();
