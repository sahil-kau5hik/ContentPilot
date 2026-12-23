// Applies the saved theme before first paint so there is no light/dark flash.
// Kept as a separate file (not inline) so the Content Security Policy can forbid inline scripts.
try {
  var t = localStorage.getItem('cp_theme');
  if (t === 'dark' || (!t && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.classList.add('dark');
} catch (e) { /* storage unavailable: fall back to the default theme */ }
