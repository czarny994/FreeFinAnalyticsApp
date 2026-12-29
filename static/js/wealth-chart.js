(() => {
  const ns = 'http://www.w3.org/2000/svg';
  function element(tag, attrs, text) {
    const node = document.createElementNS(ns, tag);
    Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  }
  const money = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 2 });
  const dates = new Intl.DateTimeFormat('pl-PL', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    timeZone: 'UTC',
  });
  document.querySelectorAll('[data-wealth-chart]').forEach((chart) => {
    const plot = chart.querySelector('.history-plot');
    const svg = chart.querySelector('svg');
    const grid = svg.querySelector('.wealth-grid');
    const areas = svg.querySelector('.wealth-areas');
    const line = svg.querySelector('.chart-line');
    const markers = [...svg.querySelectorAll('.chart-marker')];
    const tooltip = chart.querySelector('.history-tooltip');
    if (!markers.length) {
      return;
    }
    const commands = (line.getAttribute('d') || '').match(/[ML]/g) || [];
    const points = markers.map((marker) => ({
      value: Number(marker.dataset.amount),
      time: Date.parse(marker.dataset.iso),
      x: Number(marker.querySelector('.chart-point').getAttribute('cx')),
    }));
    let active = -1,
      pinned = -1;
    const originalDates = points.map((p) => p.time);
    function layout() {
      const w = Math.max(220, plot.clientWidth);
      const h = Math.max(200, svg.clientHeight);
      const left = w < 480 ? 66 : 88,
        right = 18,
        top = 18,
        bottom = h - 34;
      const span = w - left - right;
      svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      const min = Math.min(...points.map((p) => p.value));
      const max = Math.max(...points.map((p) => p.value));
      const rawStep = Math.max((max - min) / 4, Math.abs(max) * 0.01, 1);
      const magnitude = 10 ** Math.floor(Math.log10(rawStep));
      const step = ([1, 2, 5, 10].find((n) => n * magnitude >= rawStep) || 10) * magnitude;
      const low = Math.floor(min / step) * step;
      const high = Math.max(low + step, Math.ceil(max / step) * step);
      const y = (value) => bottom - ((value - low) / (high - low)) * (bottom - top);
      grid.replaceChildren();
      areas.replaceChildren();
      for (
        let value = low, count = 0;
        value <= high + step * 0.001 && count < 12;
        value += step, count++
      ) {
        const yy = y(value);
        grid.append(
          element('line', { x1: left, x2: w - right, y1: yy, y2: yy, class: 'wealth-grid-line' }),
        );
        grid.append(
          element(
            'text',
            { x: left - 9, y: yy + 4, 'text-anchor': 'end', class: 'wealth-axis-text' },
            money.format(value),
          ),
        );
      }
      const first = originalDates[0],
        last = originalDates[originalDates.length - 1];
      const ticks = first === last ? 1 : w < 480 ? 3 : 5;
      for (let i = 0; i < ticks; i++) {
        const fraction = ticks === 1 ? 0.5 : i / (ticks - 1);
        const xx = left + fraction * span;
        const date = first + fraction * (last - first);
        grid.append(
          element('line', {
            x1: xx,
            x2: xx,
            y1: top,
            y2: bottom,
            class: 'wealth-grid-line wealth-vertical',
          }),
        );
        grid.append(
          element(
            'text',
            {
              x: xx,
              y: bottom + 20,
              'text-anchor':
                i === 0 && ticks > 1 ? 'start' : i === ticks - 1 && ticks > 1 ? 'end' : 'middle',
              class: 'wealth-axis-text',
            },
            dates.format(new Date(date)),
          ),
        );
      }
      const coords = points.map((p) => ({
        x: first === last ? left + span / 2 : left + ((p.time - first) / (last - first)) * span,
        y: y(p.value),
      }));
      let segment = [],
        d = '';
      function closeSegment() {
        if (segment.length > 1) {
          const start = segment[0],
            end = segment[segment.length - 1];
          const shape =
            `M${start.x} ${bottom} ` +
            segment.map((p) => `L${p.x} ${p.y}`).join(' ') +
            ` L${end.x} ${bottom} Z`;
          areas.append(element('path', { d: shape, fill: 'url(#wealth-area-gradient)' }));
        }
        segment = [];
      }
      coords.forEach((p, i) => {
        if (commands[i] === 'M') {
          closeSegment();
        }
        segment.push(p);
        d += `${commands[i] || (i ? 'L' : 'M')}${p.x} ${p.y} `;
        markers[i].querySelectorAll('circle').forEach((c) => {
          c.setAttribute('cx', p.x);
          c.setAttribute('cy', p.y);
        });
      });
      closeSegment();
      line.setAttribute('d', d);
      if (active >= 0) {
        position(active);
      }
    }
    function position(i) {
      const p = markers[i].querySelector('.chart-point').getBoundingClientRect();
      const bounds = plot.getBoundingClientRect();
      const half = tooltip.offsetWidth / 2;
      tooltip.style.left = `${Math.max(half + 4, Math.min(bounds.width - half - 4, p.left + p.width / 2 - bounds.left))}px`;
      const y = p.top + p.height / 2 - bounds.top;
      tooltip.style.top = `${y > tooltip.offsetHeight + 12 ? y - tooltip.offsetHeight - 12 : y + 12}px`;
    }
    function show(i) {
      active = i;
      markers.forEach((m, j) => m.classList.toggle('is-active', i === j));
      tooltip.querySelector('span').textContent = markers[i].dataset.date;
      tooltip.querySelector('strong').textContent = markers[i].dataset.value;
      tooltip.hidden = false;
      position(i);
    }
    function hide() {
      active = -1;
      tooltip.hidden = true;
      markers.forEach((m) => m.classList.remove('is-active'));
    }
    markers.forEach((m, i) => {
      m.querySelector('title')?.remove();
      m.addEventListener('pointerenter', (e) => {
        if (e.pointerType !== 'touch') {
          show(i);
        }
      });
      m.addEventListener('pointerleave', () => {
        if (pinned >= 0) {
          show(pinned);
        } else if (document.activeElement !== m) {
          hide();
        }
      });
      m.addEventListener('focus', () => show(i));
      m.addEventListener('blur', () => (pinned >= 0 ? show(pinned) : hide()));
      function toggle() {
        if (pinned === i) {
          pinned = -1;
          hide();
        } else {
          pinned = i;
          show(i);
        }
      }
      m.addEventListener('click', toggle);
      m.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          pinned = -1;
          hide();
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggle();
        }
      });
    });
    document.addEventListener('pointerdown', (e) => {
      if (!chart.contains(e.target)) {
        pinned = -1;
        hide();
      }
    });
    layout();
    if ('ResizeObserver' in window) {
      new ResizeObserver(layout).observe(plot);
    } else {
      window.addEventListener('resize', layout);
    }
  });
})();
