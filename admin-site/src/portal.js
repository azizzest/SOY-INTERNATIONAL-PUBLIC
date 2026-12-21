import { adminView } from './admin.js?v=admin-r3';
import { audioReleasePanel } from './audio-release.js?v=admin-r3';

const root = document.documentElement;
const toggle = document.querySelector('#theme-toggle');
let savedTheme = null;
try { savedTheme = localStorage.getItem('soyint-admin-theme'); } catch {}
const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
function setTheme(theme) {
  const dark = theme === 'dark';
  root.dataset.theme = dark ? 'dark' : 'light';
  toggle.setAttribute('aria-pressed', String(dark));
  toggle.textContent = dark ? 'Light theme' : 'Dark theme';
}
setTheme(savedTheme || (systemDark ? 'dark' : 'light'));
toggle.addEventListener('click', () => {
  const theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('soyint-admin-theme', theme); } catch {}
  setTheme(theme);
});

try {
  const page = await adminView();
  document.querySelector('#admin-root').replaceChildren(page);
  const response = await fetch('/api/v1/admin/session', { credentials: 'include', cache: 'no-store' }).catch(() => null);
  if (response?.ok) {
    const panel = audioReleasePanel(await response.json());
    if (panel) page.append(panel);
  }
} catch {
  document.querySelector('#admin-root').innerHTML = '<p class="admin-boot-status" role="alert">Administration is temporarily unavailable. Refresh and try again.</p>';
}
