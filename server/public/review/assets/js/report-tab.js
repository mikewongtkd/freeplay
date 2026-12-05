'use strict';
document.getElementById('closeReportTab')?.addEventListener('click', () => {
  window.close();
  // Browsers may refuse to close tabs opened manually rather than by a link.
  window.setTimeout(() => window.alert('Use your browser’s close-tab command to close this report.'), 100);
});
