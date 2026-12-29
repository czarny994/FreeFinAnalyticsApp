(() => {
  const grid = document.querySelector('.dashboard-grid');
  if (!grid) {
    return;
  }
  const config = JSON.parse(document.getElementById('dashboard-config').textContent);
  const edit = document.querySelector('[data-dashboard-edit]');
  const actions = document.querySelector('[data-dashboard-actions]');
  const status = document.querySelector('[data-dashboard-status]');
  const widgets = new Map(
    [...grid.querySelectorAll(':scope > [data-widget]')].map((el) => [el.dataset.widget, el]),
  );
  const defaults = config.widgets.map(({ id, w, h }) => ({ id, w, h }));
  const copy = (items) => items.map((x) => ({ ...x }));
  let saved = copy(config.layout),
    draft = copy(saved),
    editing = false,
    version = config.version,
    busy = false;
  const title = (id) => config.widgets.find((w) => w.id === id)?.title || id;
  function size(el, item) {
    el.style.setProperty('--widget-w', item.w);
    el.style.setProperty('--widget-h', item.h);
  }
  function render() {
    draft.forEach((item) => {
      const el = widgets.get(item.id);
      if (!el) {
        return;
      }
      grid.append(el);
      size(el, item);
      el.querySelector('.widget-tools')?.remove();
      el.querySelectorAll('.widget-edge').forEach((edge) => edge.remove());
      if (!editing) {
        return;
      }
      const tools = document.createElement('div');
      tools.className = 'widget-tools';
      const label = document.createElement('span');
      label.textContent = title(item.id);
      tools.append(label);
      const grip = document.createElement('button');
      grip.type = 'button';
      grip.className = 'widget-grip';
      grip.textContent = '⠿';
      grip.setAttribute('aria-label', 'Przesuń ' + title(item.id));
      tools.append(grip);
      grip.addEventListener('keydown', (e) => {
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
          e.preventDefault();
          move(item.id, ['ArrowUp', 'ArrowLeft'].includes(e.key) ? -1 : 1);
          widgets.get(item.id)?.querySelector('.widget-grip')?.focus();
        }
      });
      grip.addEventListener('pointerdown', (e) => startMove(e, el, item, grip));
      el.prepend(tools);
      for (const direction of ['right', 'bottom', 'corner']) {
        const edge = document.createElement('button');
        edge.type = 'button';
        edge.className = 'widget-edge edge-' + direction;
        edge.setAttribute(
          'aria-label',
          'Zmień rozmiar ' +
            title(item.id) +
            ' — ' +
            { right: 'szerokość', bottom: 'wysokość', corner: 'szerokość i wysokość' }[direction],
        );
        edge.addEventListener('pointerdown', (e) => startResize(e, el, item, edge, direction));
        edge.addEventListener('keydown', (e) => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
            return;
          }
          e.preventDefault();
          resize(
            item.id,
            e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0,
            e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0,
          );
          widgets
            .get(item.id)
            ?.querySelector('.edge-' + direction)
            ?.focus();
        });
        el.append(edge);
      }
    });
    window.dispatchEvent(new Event('resize'));
  }
  function track(e, handle, onMove, onEnd) {
    if (busy || e.button !== 0) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    busy = true;
    try {
      handle.setPointerCapture(e.pointerId);
    } catch (err) {
      /* ignore capture failure */
    }
    const move = (ev) => onMove(ev);
    const end = (ev) => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', cancel);
      busy = false;
      onEnd(ev, false);
    };
    const cancel = (ev) => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', cancel);
      busy = false;
      onEnd(ev, true);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', cancel);
  }
  function startMove(e, el, item, grip) {
    if (busy || e.button !== 0) {
      return;
    }
    const rect = el.getBoundingClientRect(),
      startX = e.clientX,
      startY = e.clientY;
    const original = copy(draft);
    const ghost = el.cloneNode(true);
    ghost.classList.add('widget-ghost');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    Object.assign(ghost.style, {
      width: rect.width + 'px',
      height: rect.height + 'px',
      left: rect.left + 'px',
      top: rect.top + 'px',
    });
    document.body.append(ghost);
    el.classList.add('widget-placeholder');
    track(
      e,
      grip,
      (ev) => {
        ghost.style.left = rect.left + ev.clientX - startX + 'px';
        ghost.style.top = rect.top + ev.clientY - startY + 'px';
        const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-widget]');
        if (!target || target === el || !widgets.has(target.dataset.widget)) {
          return;
        }
        const from = draft.findIndex((w) => w.id === item.id),
          to = draft.findIndex((w) => w.id === target.dataset.widget);
        if (from < 0 || to < 0) {
          return;
        }
        const [moved] = draft.splice(from, 1);
        draft.splice(to, 0, moved);
        // Move siblings around the captured element without detaching it.
        const next = draft[draft.findIndex((w) => w.id === item.id) + 1];
        grid.insertBefore(el, next ? widgets.get(next.id) : null);
        try {
          grip.setPointerCapture(ev.pointerId);
        } catch (err) {
          /* ignore capture failure */
        }
        status.textContent = title(item.id) + ' — pozycja ' + (to + 1);
      },
      (_, cancelled) => {
        ghost.remove();
        el.classList.remove('widget-placeholder');
        if (cancelled) {
          draft = original;
        }
        render();
      },
    );
  }
  function startResize(e, el, item, edge, direction) {
    if (busy || e.button !== 0) {
      return;
    }
    const x = e.clientX,
      y = e.clientY,
      original = { ...item };
    const col = (grid.clientWidth + 16) / 12;
    el.classList.add('widget-resizing');
    track(
      e,
      edge,
      (ev) => {
        if (direction !== 'bottom') {
          item.w = Math.max(
            item.id === 'accounts' ? 9 : item.id === 'structure' ? 2 : 3,
            Math.min(12, original.w + Math.round((ev.clientX - x) / col)),
          );
        }
        if (direction !== 'right') {
          item.h = Math.max(1, Math.min(8, original.h + Math.round((ev.clientY - y) / 55)));
        }
        size(el, item);
        window.dispatchEvent(new Event('resize'));
        status.textContent = title(item.id) + ' — ' + item.w + ' × ' + item.h;
      },
      (_, cancelled) => {
        el.classList.remove('widget-resizing');
        if (cancelled) {
          Object.assign(item, original);
        }
        render();
      },
    );
  }
  function move(id, step) {
    const i = draft.findIndex((x) => x.id === id),
      j = Math.max(0, Math.min(draft.length - 1, i + step));
    const [item] = draft.splice(i, 1);
    draft.splice(j, 0, item);
    render();
    status.textContent = title(id) + ' — pozycja ' + (j + 1);
  }
  function resize(id, dw, dh) {
    const item = draft.find((x) => x.id === id);
    item.w = Math.max(
      id === 'accounts' ? 9 : id === 'structure' ? 2 : 3,
      Math.min(12, item.w + dw),
    );
    item.h = Math.max(1, Math.min(8, item.h + dh));
    render();
  }
  function mode(on) {
    editing = on;
    grid.classList.toggle('is-editing', on);
    edit.hidden = on;
    actions.hidden = !on;
    render();
  }
  edit.onclick = () => {
    draft = copy(saved);
    mode(true);
  };
  document.querySelector('[data-dashboard-cancel]').onclick = () => {
    draft = copy(saved);
    mode(false);
    status.textContent = 'Anulowano zmiany.';
  };
  document.querySelector('[data-dashboard-reset]').onclick = () => {
    draft = copy(defaults);
    render();
    status.textContent = 'Układ domyślny. Zapisz, aby zachować.';
  };
  document.querySelector('[data-dashboard-save]').onclick = async () => {
    try {
      const response = await fetch(grid.dataset.saveUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': document.querySelector('[name=csrfmiddlewaretoken]')?.value || 'local',
        },
        body: JSON.stringify({ layout: draft, version }),
      });
      const result = await response.json();
      if (!response.ok) {
        status.textContent = result.error || 'Błąd zapisu.';
        return;
      }
      version = result.version;
      saved = copy(draft);
      mode(false);
      status.textContent = 'Układ zapisany.';
    } catch {
      status.textContent = 'Nie udało się zapisać układu.';
    }
  };
  window.addEventListener('beforeunload', (e) => {
    if (editing && JSON.stringify(draft) !== JSON.stringify(saved)) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  render();
})();
