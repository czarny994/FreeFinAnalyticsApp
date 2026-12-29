(() => {
  document.querySelectorAll('[data-structure-donut]').forEach((root) => {
    const slices = [...root.querySelectorAll('.structure-slice')];
    const hint = root.querySelector('[data-structure-hint]');
    if (!hint) {
      return;
    }
    const isConcentration = !!root.closest('.concentration-panel');
    // Structure widget hooks (behavior kept unchanged).
    const name = root.querySelector('[data-center-name]');
    const value = root.querySelector('[data-center-value]');
    // Concentration widget hooks.
    const head = root.querySelector('[data-center-head]');
    const sub = root.querySelector('[data-center-sub]');
    if (isConcentration ? !head : !name || !value) {
      return;
    }
    const tooltip = root.querySelector('[data-structure-tooltip]');
    const legendRows = [...root.querySelectorAll('.legend-row[data-ticker]')];
    const initial = {
      name: name ? name.textContent : '',
      value: value ? value.textContent : '',
      head: head ? head.textContent : '',
      sub: sub ? sub.textContent : '',
      hint: hint.textContent,
    };
    let selected = null;

    function legendRowFor(slice) {
      if (!slice) {
        return null;
      }
      return (
        legendRows.find(
          (row) =>
            row.dataset.ticker === slice.dataset.ticker ||
            row.dataset.ticker === slice.dataset.name,
        ) || null
      );
    }

    function syncLegend(slice) {
      const active = legendRowFor(slice);
      legendRows.forEach((row) => row.classList.toggle('is-active', row === active));
    }

    function fillTooltip(slice) {
      if (!tooltip) {
        return;
      }
      tooltip.replaceChildren();
      const row = document.createElement('span');
      row.className = 'tt-row';
      const amount = document.createElement('strong');
      amount.className = 'tt-value';
      amount.textContent = slice.dataset.value;
      const pct = document.createElement('em');
      pct.className = 'tt-share';
      pct.textContent = slice.dataset.share;
      row.append(amount, pct);
      const label = document.createElement('span');
      label.className = 'tt-label';
      const parts = [slice.dataset.ticker, slice.dataset.nameFull].filter(Boolean);
      label.textContent =
        parts.length > 1 ? parts.join(' · ') : parts[0] || slice.dataset.name || '';
      tooltip.append(row, label);
    }

    function placeTooltip(slice, point) {
      if (!tooltip) {
        return;
      }
      fillTooltip(slice);
      tooltip.hidden = false;
      const bounds = root.getBoundingClientRect();
      const x = point ? point.x - bounds.left : bounds.width / 2;
      const y = point ? point.y - bounds.top : bounds.height / 2;
      const half = tooltip.offsetWidth / 2;
      tooltip.style.left = `${Math.max(4, Math.min(bounds.width - tooltip.offsetWidth - 4, x - half))}px`;
      tooltip.style.top = `${Math.max(4, Math.min(bounds.height - tooltip.offsetHeight - 4, y - tooltip.offsetHeight - 14))}px`;
    }

    function hideTooltip() {
      if (tooltip) {
        tooltip.hidden = true;
      }
    }

    function show(slice, point) {
      slices.forEach((s) => s.classList.toggle('is-active', s === slice));
      root.classList.toggle('has-active', !!slice);
      syncLegend(slice);
      if (!slice) {
        if (isConcentration) {
          head.textContent = initial.head;
          if (sub) {
            sub.textContent = initial.sub;
          }
          const label = document.createElement('span');
          label.textContent = initial.hint;
          hint.replaceChildren(label);
        } else {
          name.textContent = initial.name;
          name.style.fontSize = '';
          value.textContent = initial.value;
          hint.textContent = initial.hint;
        }
        hideTooltip();
        return;
      }
      if (isConcentration) {
        head.textContent = slice.dataset.ticker || slice.dataset.name;
        if (sub) {
          sub.textContent = slice.dataset.share;
        }
        const label = document.createElement('span');
        label.textContent = slice.dataset.nameFull || slice.dataset.name;
        const sharePill = document.createElement('strong');
        sharePill.className = 'concentration-share';
        sharePill.textContent = slice.dataset.share;
        const amountPill = document.createElement('strong');
        amountPill.className = 'concentration-value';
        amountPill.textContent = slice.dataset.value;
        hint.replaceChildren(label, sharePill, amountPill);
        if (point) {
          placeTooltip(slice, point);
        } else {
          hideTooltip();
        }
      } else {
        name.textContent =
          slice.dataset.name.length > 18
            ? slice.dataset.name.slice(0, 17) + '…'
            : slice.dataset.name;
        name.style.fontSize = slice.dataset.name.length > 18 ? '11px' : '';
        value.textContent = slice.dataset.value;
        hint.textContent =
          slice.dataset.name + ' · ' + slice.dataset.share + ' · ' + slice.dataset.value;
        if (point) {
          placeTooltip(slice, point);
        } else {
          hideTooltip();
        }
      }
    }

    function select(slice, point) {
      selected = selected === slice ? null : slice;
      show(selected, point);
    }

    slices.forEach((slice) => {
      slice.addEventListener('pointerenter', () => show(slice));
      slice.addEventListener('pointermove', (e) => {
        if (selected === slice || !selected) {
          placeTooltip(slice, { x: e.clientX, y: e.clientY });
        }
      });
      slice.addEventListener('pointerleave', () => show(selected));
      slice.addEventListener('focus', () => show(slice));
      slice.addEventListener('blur', () => show(selected));
      slice.addEventListener('click', (e) => select(slice, { x: e.clientX, y: e.clientY }));
      slice.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          select(slice);
        }
        if (e.key === 'Escape') {
          selected = null;
          show(null);
        }
      });
    });

    legendRows.forEach((row) => {
      const slice = slices.find((s) => s.dataset.ticker === row.dataset.ticker);
      if (!slice) {
        return;
      }
      row.addEventListener('pointerenter', () => show(slice));
      row.addEventListener('pointerleave', () => show(selected));
      row.addEventListener('focus', () => show(slice));
      row.addEventListener('blur', () => show(selected));
      row.addEventListener('click', () => select(slice));
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          select(slice);
        }
        if (e.key === 'Escape') {
          selected = null;
          show(null);
        }
      });
    });

    // Adapt to the tile's real dimensions (low tile => compact layout).
    if (isConcentration && 'ResizeObserver' in window) {
      const apply = () => {
        root.classList.toggle('is-short', root.clientHeight < 130);
        root.classList.toggle('is-tight', root.clientWidth < 300);
      };
      apply();
      new ResizeObserver(apply).observe(root);
    }

    // Subtle one-time ring animation for all donut charts on the page.
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          slices.forEach((slice, index) => {
            const ring = slice.querySelector('.structure-ring');
            const finalDash = ring.getAttribute('stroke-dasharray');
            const finalOffset = ring.getAttribute('stroke-dashoffset');
            ring.style.transition = 'none';
            ring.setAttribute('stroke-dasharray', '0 100');
            ring.getBoundingClientRect();
            ring.style.transition = '';
            ring.style.transitionDelay = `${Math.min(index * 30, 240)}ms`;
            ring.setAttribute('stroke-dasharray', finalDash);
            ring.setAttribute('stroke-dashoffset', finalOffset);
            window.setTimeout(() => {
              ring.style.transitionDelay = '';
            }, 1200);
          });
        });
      });
    }
  });
})();
