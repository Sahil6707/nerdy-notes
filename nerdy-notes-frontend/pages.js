// Keep the homepage theme preference on every standalone page.
(() => {
  const root = document.documentElement;
  const theme = document.getElementById('themeToggle');
  const sync = () => theme.setAttribute('aria-pressed', root.dataset.theme === 'dark');
  sync();
  theme.onclick = () => {
    document.body.classList.add('motion');
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    sync();
    try { localStorage.setItem('theme', root.dataset.theme); } catch {}
  };
  window.addEventListener('pageshow', () => {
    try { root.dataset.theme = localStorage.theme || 'light'; } catch {}
    sync();
  });

  for (const button of document.querySelectorAll('.peek')) {
    const input = document.getElementById(button.getAttribute('aria-controls'));
    button.onclick = () => {
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      button.setAttribute('aria-pressed', reveal);
    };
  }
})();
