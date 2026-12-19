(function () {
  const storageKey = 'fundiflow.theme.v1';
  const root = document.documentElement;

  function readTheme() {
    try {
      const saved = localStorage.getItem(storageKey);
      return saved === 'light' ? 'light' : 'dark';
    } catch (error) {
      console.warn('Theme preference could not be loaded.', error);
      return 'dark';
    }
  }

  function updateButtons() {
    const theme = root.dataset.theme || 'dark';
    const nextTheme = theme === 'dark' ? 'light' : 'dark';

    document.querySelectorAll('[data-theme-toggle]').forEach(button => {
      button.textContent = nextTheme === 'light' ? '☼ Light theme' : '☾ Dark theme';
      button.dataset.themeIcon = nextTheme === 'light' ? '☼' : '☾';
      button.setAttribute('aria-label', `Switch to ${nextTheme} theme`);
      button.setAttribute('title', `Switch to ${nextTheme} theme`);
    });
  }

  function updateThemeColor() {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = root.dataset.theme === 'light' ? '#f3f6fb' : '#05070c';
  }

  function setTheme(theme) {
    root.dataset.theme = theme;
    updateButtons();
    updateThemeColor();

    try {
      localStorage.setItem(storageKey, theme);
    } catch (error) {
      console.error('Theme preference could not be saved.', error);
    }
  }

  root.dataset.theme = readTheme();
  updateButtons();
  updateThemeColor();

  document.addEventListener('click', event => {
    const button = event.target.closest('[data-theme-toggle]');
    if (!button) return;

    setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark');
  });
})();
