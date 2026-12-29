(() => {
  document.querySelectorAll('[data-allocation]').forEach((card) => {
    const rows = [...card.querySelectorAll('.allocation-row')];
    const segments = [...card.querySelectorAll('.allocation-segment')];
    let pinned = null;
    function show(index) {
      rows.forEach((row) => row.classList.toggle('is-active', row.dataset.index === index));
      segments.forEach((segment) =>
        segment.classList.toggle('is-active', segment.dataset.index === index),
      );
      const row = rows.find((row) => row.dataset.index === index);
      card.querySelector('[data-allocation-percent]').textContent = row
        ? row.dataset.percent
        : '100%';
      card.querySelector('[data-allocation-name]').textContent = row
        ? row.dataset.name
        : 'Pozycje XTB';
    }
    [...rows, ...segments].forEach((el) => {
      const index = el.dataset.index;
      el.addEventListener('pointerenter', () => show(index));
      el.addEventListener('pointerleave', () => show(pinned));
      el.addEventListener('focus', () => show(index));
      el.addEventListener('blur', () => show(pinned));
      function toggle() {
        pinned = pinned === index ? null : index;
        show(pinned);
      }
      el.addEventListener('click', toggle);
      if (el.tagName.toLowerCase() !== 'button') {
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggle();
          }
        });
      }
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          pinned = null;
          show(null);
        }
      });
    });
  });
})();
