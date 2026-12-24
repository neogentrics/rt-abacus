// Help, About: what this is, the version, and the one place that asks for support. Nothing pops up by itself and nothing depends on it.
import { h, call, modal, announce } from './dom.js';
import { state } from './state.js';

export function aboutDialog() {
  if (document.getElementById('about-window')) return undefined;
  return modal('About RT Abacus', (dlg, close) => {
    const said = h('p', { class: 'fine', role: 'status', id: 'about-said' });
    dlg.append(h('div', { class: 'about' },
      h('p', { class: 'about-version', text: `RT Abacus ${state.version}` }),
      h('p', { text: 'A budget and money tracker kept in one file locked with your own passphrase. Nothing is sent anywhere unless you turn it on.' }),
      h('p', { text: 'It keeps records and does arithmetic with them: it is not financial advice.' }),
      h('p', { text: 'By the Recon Towers Dev Department.' }),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'tb-btn', id: 'about-support', text: 'Support us on Patreon',
        on: { click: async () => { try { await call('support.open'); said.textContent = 'Opened in your web browser.'; } catch (e) { said.textContent = e.message; announce(e.message); } } } })),
      said),
    h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'big-btn', id: 'about-close', on: { click: () => close() }, text: 'Close' })));
  }, { full: true, id: 'about-window', guard: false }); // the same size as Preferences, Theme and Help
}
