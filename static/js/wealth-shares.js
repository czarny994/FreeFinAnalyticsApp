(() => {
  document.querySelectorAll('[data-structure-donut]').forEach(root => {
    const slices = [...root.querySelectorAll('.structure-slice')];
    const name = root.querySelector('[data-center-name]');
    const value = root.querySelector('[data-center-value]');
    const hint = root.querySelector('[data-structure-hint]');
    if (!name || !value || !hint) return;
    const initial = [name.textContent, value.textContent, hint.textContent];
    let selected = null;
    function show(slice) {
      slices.forEach(s => s.classList.toggle('is-active', s === slice));
      root.classList.toggle('has-active', !!slice);
      name.textContent = slice ? (slice.dataset.name.length > 18 ? slice.dataset.name.slice(0, 17) + "…" : slice.dataset.name) : initial[0];
      name.style.fontSize = slice && slice.dataset.name.length > 18 ? '11px' : '';
      value.textContent = slice ? slice.dataset.value : initial[1];
      if (slice && root.closest('.concentration-panel')) {
        const label = document.createElement('span');
        label.textContent = slice.dataset.name;
        const share = document.createElement('strong');
        share.className = 'concentration-share';
        share.textContent = slice.dataset.share;
        const amount = document.createElement('strong');
        amount.className = 'concentration-value';
        amount.textContent = slice.dataset.value;
        hint.replaceChildren(label, share, amount);
      } else {
        hint.textContent = slice ? slice.dataset.name + ' · ' + slice.dataset.share + ' · ' + slice.dataset.value : initial[2];
      }
    }
    slices.forEach(slice => {
      slice.addEventListener('pointerenter', () => show(slice));
      slice.addEventListener('pointerleave', () => show(selected));
      slice.addEventListener('focus', () => show(slice));
      slice.addEventListener('blur', () => show(selected));
      const select = () => { selected = selected === slice ? null : slice; show(selected); };
      slice.addEventListener('click', select);
      slice.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); }
        if (e.key === 'Escape') { selected = null; show(null); }
      });
    });
  });
})();
