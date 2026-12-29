document.querySelectorAll('[data-sortable-table]').forEach((table) => {
  const body = table.tBodies[0];
  if (!body) {
    return;
  }
  table.querySelectorAll('[data-sort-key]').forEach((button) => {
    button.addEventListener('click', () => {
      const column = button.closest('th').cellIndex;
      const direction =
        button.getAttribute('aria-sort') === 'ascending' ? 'descending' : 'ascending';
      table
        .querySelectorAll('[data-sort-key]')
        .forEach((item) => item.removeAttribute('aria-sort'));
      button.setAttribute('aria-sort', direction);
      const numeric = button.dataset.sortKey === 'number';
      const date = button.dataset.sortKey === 'date';
      const rows = [...body.rows];
      rows.sort((a, b) => {
        const left = a.cells[column]?.innerText.trim() || '';
        const right = b.cells[column]?.innerText.trim() || '';
        let comparison;
        if (numeric) {
          const value = (text) =>
            Number(
              text
                .replace(/[^\d,.-]/g, '')
                .replace(/\.(?=.*\.)/g, '')
                .replace(',', '.'),
            ) || 0;
          comparison = value(left) - value(right);
        } else if (date) {
          const value = (text) => {
            const match = text.match(/(\d{2})\.(\d{2})\.(\d{4})/);
            return match ? `${match[3]}-${match[2]}-${match[1]}` : text;
          };
          comparison = value(left).localeCompare(value(right));
        } else {
          comparison = left.localeCompare(right, document.documentElement.lang || 'pl', {
            numeric: true,
            sensitivity: 'base',
          });
        }
        return direction === 'ascending' ? comparison : -comparison;
      });
      rows.forEach((row) => body.append(row));
    });
  });
});
