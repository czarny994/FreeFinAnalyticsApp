document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.savings-chart-wrap').forEach((wrap) => {
    const chart = wrap.querySelector('.savings-chart');
    const tooltip = wrap.querySelector('.savings-chart-tooltip');
    if (!chart || !tooltip) {
      return;
    }

    const hide = () => {
      tooltip.hidden = true;
    };
    const show = (bar, event) => {
      tooltip.textContent = `${bar.dataset.tipMonth}: ${bar.dataset.tipValue}`;
      tooltip.hidden = false;
      if (event && Number.isFinite(event.clientX)) {
        const bounds = wrap.getBoundingClientRect();
        tooltip.style.left = `${Math.max(4, Math.min(event.clientX - bounds.left + 12, bounds.width - tooltip.offsetWidth - 4))}px`;
        tooltip.style.top = `${Math.max(4, event.clientY - bounds.top - tooltip.offsetHeight - 10)}px`;
      }
    };

    chart.addEventListener('pointerover', (event) => {
      const bar = event.target.closest('.savings-chart-bar');
      if (bar) {
        show(bar, event);
      }
    });
    chart.addEventListener('pointermove', (event) => {
      const bar = event.target.closest('.savings-chart-bar');
      if (bar) {
        show(bar, event);
      } else {
        hide();
      }
    });
    chart.addEventListener('pointerleave', hide);
    chart.addEventListener('focusin', (event) => {
      const bar = event.target.closest('.savings-chart-bar');
      if (bar) {
        show(bar);
      }
    });
    chart.addEventListener('focusout', hide);
  });
});
