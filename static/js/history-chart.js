(() => {
  document.querySelectorAll('[data-history-chart]:not([data-wealth-chart])').forEach((chart) => {
  const plot = chart.querySelector('.history-plot');
  const svg = chart.querySelector('.history-chart');
  const markers = [...chart.querySelectorAll('.chart-marker')];
  const tooltip = chart.querySelector('.history-tooltip');
  const line = chart.querySelector('.chart-line');
  const grid = [...chart.querySelectorAll('.chart-grid')];
  if (!markers.length) return;

  const points = markers.map((marker) => {
    const circle = marker.querySelector('.chart-point');
    return { x: Number(circle.getAttribute('cx')), y: Number(circle.getAttribute('cy')) };
  });
  const commands = (line.getAttribute('d') || '').match(/[ML]/g) || [];
  let active = -1;
  let pinned = -1;
  markers.forEach((marker) => marker.querySelector('title')?.remove());

  function layout() {
    const width = Math.max(100, plot.clientWidth);
    const height = Math.max(160, svg.clientHeight);
    const pad = 16;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const coordinates = points.map((point) => ({
      x: pad + ((point.x - 18) / 964) * (width - 2 * pad),
      y: pad + ((point.y - 18) / 172) * (height - 2 * pad),
    }));
    markers.forEach((marker, index) => {
      marker.querySelectorAll('circle').forEach((circle) => {
        circle.setAttribute('cx', coordinates[index].x);
        circle.setAttribute('cy', coordinates[index].y);
      });
    });
    line.setAttribute('d', coordinates.map((point, index) =>
      `${commands[index] || (index ? 'L' : 'M')}${point.x} ${point.y}`).join(' '));
    grid.forEach((line, index) => {
      const y = pad + ((index + 0.5) / grid.length) * (height - 2 * pad);
      line.setAttribute('x1', pad);
      line.setAttribute('x2', width - pad);
      line.setAttribute('y1', y);
      line.setAttribute('y2', y);
    });
    if (active >= 0) positionTooltip(active);
  }

  function positionTooltip(index) {
    const point = markers[index].querySelector('.chart-point').getBoundingClientRect();
    const bounds = plot.getBoundingClientRect();
    const x = point.left + point.width / 2 - bounds.left;
    const y = point.top + point.height / 2 - bounds.top;
    const half = tooltip.offsetWidth / 2;
    tooltip.style.left = `${Math.max(half + 4, Math.min(bounds.width - half - 4, x))}px`;
    const above = y - tooltip.offsetHeight - 12;
    tooltip.style.top = `${above >= 0 ? above : y + 12}px`;
  }

  function show(index) {
    active = index;
    markers.forEach((marker, i) => marker.classList.toggle('is-active', i === index));
    tooltip.querySelector('span').textContent = markers[index].dataset.date;
    tooltip.querySelector('strong').textContent = markers[index].dataset.value;
    tooltip.hidden = false;
    positionTooltip(index);
  }

  function hide() {
    active = -1;
    tooltip.hidden = true;
    markers.forEach((marker) => marker.classList.remove('is-active'));
  }

  function toggle(index) {
    if (pinned === index) {
      pinned = -1;
      hide();
    } else {
      pinned = index;
      show(index);
    }
  }

  markers.forEach((element, pointIndex) => {
    element.addEventListener('pointerenter', (event) => {
      if (event.pointerType !== 'touch') show(pointIndex);
    });
    element.addEventListener('pointerleave', () => {
      if (pinned >= 0) show(pinned);
      else if (document.activeElement !== element) hide();
    });
    element.addEventListener('focus', () => show(pointIndex));
    element.addEventListener('blur', () => {
      if (pinned >= 0) show(pinned);
      else hide();
    });
    element.addEventListener('click', () => toggle(pointIndex));
    element.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        pinned = -1;
        hide();
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggle(pointIndex);
      }
    });
  });
  document.addEventListener('pointerdown', (event) => {
    if (!chart.contains(event.target)) {
      pinned = -1;
      hide();
    }
  });
  layout();
  if ('ResizeObserver' in window) new ResizeObserver(layout).observe(plot);
  else window.addEventListener('resize', layout);
  });
})();
