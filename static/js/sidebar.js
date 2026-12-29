(() => {
  const sidebar = document.querySelector('.app-sidebar');
  const toggle = document.querySelector('.sidebar-toggle');
  if (!sidebar || !toggle) {
    return;
  }
  const storageKey = 'ffa-sidebar-collapsed';
  const setCollapsed = (collapsed) => {
    sidebar.classList.toggle('is-collapsed', collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    const label = collapsed ? 'Rozwiń pasek boczny' : 'Zwiń pasek boczny';
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    toggle.textContent = collapsed ? '>>>' : '<<<';
  };
  try {
    setCollapsed(localStorage.getItem(storageKey) === 'true');
  } catch {
    setCollapsed(false);
  }
  toggle.addEventListener('click', () => {
    const collapsed = !sidebar.classList.contains('is-collapsed');
    setCollapsed(collapsed);
    try {
      localStorage.setItem(storageKey, String(collapsed));
    } catch {
      /* storage may be disabled */
    }
  });
})();
