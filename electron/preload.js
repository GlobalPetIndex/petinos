/* Preload: the only bridge between the PetInOS shell and whatever page is
 * loaded (app.example.com in cloud mode, 127.0.0.1:7081 in local mode).
 *
 * Two jobs:
 *   1. expose a tiny, fixed API — no generic ipcRenderer, no Node.
 *   2. paint the update banner. It lives here rather than in the web app
 *      because it has to work on BOTH origins, and because the web app is a
 *      Next.js build we deploy independently of the shell; a banner in the
 *      page would need a redeploy to fix a wording typo.
 *
 * The banner is built with createElement + CSSOM property assignments, not
 * innerHTML and not a <style> block: the loaded page may carry a strict CSP,
 * and both of those violate it. Individual `.style.foo = ...` writes do not.
 */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const DISMISS_KEY = 'petinos.update.dismissed';
const Z = {
  bg: '#fffdf8',
  ink: '#1f2421',
  sub: '#5b635c',
  line: '#e6e2d8',
  green: '#2f6b4f',
  greenDark: '#24553f'
};

let appInfo = { version: '', platform: '', arch: '' };
let lastStatus = null;
let banner = null;
let bannerFor = null;

function dismissedFor(version) {
  try { return localStorage.getItem(DISMISS_KEY) === version; } catch { return false; }
}
function dismiss(version) {
  try { localStorage.setItem(DISMISS_KEY, version); } catch {}
}

function el(tag, style, text) {
  const n = document.createElement(tag);
  if (style) Object.assign(n.style, style);
  if (text != null) n.textContent = text;
  return n;
}

function removeBanner() {
  if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
  banner = null;
  bannerFor = null;
}

function paint(status) {
  try {
    if (!document.body) {
      // Page still parsing; retry rather than dropping the notice.
      setTimeout(() => paint(status), 300);
      return;
    }
    if (!status || status.state !== 'available' || !status.downloadUrl) { removeBanner(); return; }
    if (dismissedFor(status.latest)) return;
    if (banner && bannerFor === status.latest) return;
    removeBanner();

    const card = el('div', {
      position: 'fixed', right: '20px', bottom: '20px', zIndex: '2147483000',
      width: '336px', maxWidth: 'calc(100vw - 32px)',
      background: Z.bg, color: Z.ink, border: '1px solid ' + Z.line,
      borderRadius: '14px', padding: '16px 16px 14px',
      boxShadow: '0 12px 32px rgba(31,36,33,.16), 0 2px 6px rgba(31,36,33,.06)',
      font: '13px/1.55 -apple-system, BlinkMacSystemFont, "Helvetica Neue", "PingFang SC", sans-serif',
      textAlign: 'left', letterSpacing: '0'
    });
    card.setAttribute('role', 'status');
    card.setAttribute('aria-live', 'polite');

    const top = el('div', { display: 'flex', alignItems: 'flex-start', gap: '10px' });
    const dot = el('div', {
      flex: '0 0 auto', width: '8px', height: '8px', marginTop: '6px',
      borderRadius: '50%', background: Z.green
    });
    const head = el('div', { flex: '1 1 auto', minWidth: '0' });
    head.appendChild(el('div', {
      fontSize: '13.5px', fontWeight: '650', color: Z.ink, marginBottom: '2px'
    }, 'PetInOS ' + status.latest + ' 可以下载'));
    const meta = ['当前 ' + (status.current || appInfo.version || '')];
    if (status.bytes) meta.push((status.bytes / 1048576).toFixed(0) + ' MB');
    if (status.minOS) meta.push('需 macOS ' + status.minOS + '+');
    head.appendChild(el('div', { fontSize: '11.5px', color: Z.sub }, meta.join(' · ')));
    top.appendChild(dot);
    top.appendChild(head);

    const close = el('button', {
      flex: '0 0 auto', border: '0', background: 'transparent', cursor: 'pointer',
      color: '#8b948c', fontSize: '16px', lineHeight: '16px', padding: '0 2px',
      fontFamily: 'inherit'
    }, '×');
    close.setAttribute('aria-label', 'Dismiss');
    close.addEventListener('click', () => { dismiss(status.latest); removeBanner(); });
    top.appendChild(close);
    card.appendChild(top);

    if (Array.isArray(status.notes) && status.notes.length) {
      const ul = el('ul', {
        margin: '10px 0 0', padding: '0 0 0 16px', color: Z.sub, fontSize: '12px'
      });
      for (const n of status.notes.slice(0, 4)) {
        ul.appendChild(el('li', { margin: '2px 0' }, String(n)));
      }
      card.appendChild(ul);
    }

    const row = el('div', { display: 'flex', gap: '8px', marginTop: '12px' });
    const dl = el('button', {
      flex: '1 1 auto', border: '0', borderRadius: '9px', cursor: 'pointer',
      background: Z.green, color: '#fff', font: '600 12.5px/1 inherit',
      padding: '10px 12px', fontFamily: 'inherit'
    }, '下载新版本');
    dl.addEventListener('mouseenter', () => { dl.style.background = Z.greenDark; });
    dl.addEventListener('mouseleave', () => { dl.style.background = Z.green; });
    dl.addEventListener('click', () => {
      try { ipcRenderer.invoke('petinos:update-open'); } catch (e) {}
      removeBanner();
    });
    const later = el('button', {
      flex: '0 0 auto', border: '1px solid ' + Z.line, borderRadius: '9px',
      cursor: 'pointer', background: 'transparent', color: Z.sub,
      font: '500 12.5px/1 inherit', padding: '10px 12px', fontFamily: 'inherit'
    }, '稍后');
    later.addEventListener('click', () => { dismiss(status.latest); removeBanner(); });
    row.appendChild(dl);
    row.appendChild(later);
    card.appendChild(row);

    card.appendChild(el('div', {
      marginTop: '9px', fontSize: '11px', color: '#8b948c'
    }, '覆盖安装，本机数据保持不变。已下载的版本可继续使用。'));

    banner = card;
    bannerFor = status.latest;
    (document.body || document.documentElement).appendChild(card);
  } catch (e) {
    // Never let a cosmetic element break page load.
    try { console.error('[petinos] banner:', e && e.message); } catch (e2) {}
  }
}

ipcRenderer.on('petinos:update-status', (_e, status) => {
  lastStatus = status;
  paint(status);
});

contextBridge.exposeInMainWorld('petinosDesktop', {
  platform: process.platform,
  arch: process.arch,
  version: process.versions.electron,
  isDesktop: true,
  /** App version from Info.plist, not a hardcoded literal. */
  appVersion: () => ipcRenderer.invoke('petinos:app-info').then(i => (appInfo = i || appInfo)),
  checkForUpdates: () => ipcRenderer.invoke('petinos:update-check').then(st => { lastStatus = st; paint(st); return st; }),
  updateStatus: () => ipcRenderer.invoke('petinos:update-status'),
  openUpdate: () => ipcRenderer.invoke('petinos:update-open')
});

// Ask once on load: a check may have completed before this frame attached.
window.addEventListener('DOMContentLoaded', () => {
  ipcRenderer.invoke('petinos:app-info').then(i => { appInfo = i || appInfo; }).catch(() => {});
  ipcRenderer.invoke('petinos:update-status')
    .then(st => { if (st && st.state === 'available') { lastStatus = st; paint(st); } })
    .catch(() => {});
});
