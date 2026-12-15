// Sets the theme before the first paint so the page never flashes the wrong
// colours. It is loaded as a plain blocking script from the page head (no
// imports: a classic script cannot have any), so the rules below mirror
// core/theme.ts: a saved "light" or "dark" wins, otherwise the system's
// colour-scheme preference decides.
(function applyInitialTheme() {
  var theme: string | null = null;
  try {
    theme = window.localStorage.getItem('numberQuest.theme');
  } catch (error) {
    // Storage can be blocked; fall back to the system preference.
  }
  if (theme !== 'light' && theme !== 'dark') {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.setAttribute('data-theme', theme);
})();
