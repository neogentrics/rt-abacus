// Has the app left the shared parts as they are? For an app's tests, in its window, with Preferences open:
//
//   assert.deepEqual(await win.evaluate(checkShell, { buttons: ['theme', 'preferences', 'help'] }), []);
//
// It uses nothing outside itself. It returns a list, empty when all is well: a shared button that is missing, repainted or without
// its word; shared sections of Preferences missing or out of order; and buttons with no pop-up to explain them.

/**
 * @param {{ buttons?: string[], tips?: boolean }} [options] buttons: the shared buttons this window should show. tips: false leaves
 *   out the check for buttons without a pop-up. A button that is meant to have none carries data-tip-none.
 * @returns {string[]}
 */
export function checkShell({ buttons = ['theme', 'preferences', 'help'], tips = true } = {}) {
  const said = [];
  const seen = (node) => node.checkVisibility({ visibilityProperty: true });
  const paint = (node) => { const cs = getComputedStyle(node); return ['backgroundColor', 'color', 'borderRadius', 'height', 'fontSize'].map((name) => `${name} ${cs[name]}`); };
  for (const kind of buttons) {
    const all = [...document.querySelectorAll(`.rt-util[data-util="${kind}"]`)].filter(seen);
    if (!all.length) said.push(`the ${kind} button is not there: use ${kind === 'theme' ? 'mountThemeButton' : `utilityButton('${kind}')`}`);
    for (const node of all) {
      if (!node.querySelector('svg') || !node.innerText.trim()) said.push(`the ${kind} button has lost its icon or its word`);
      const plain = document.createElement('button');     // what it looks like with nothing of the app's on it
      plain.className = node.classList.contains('rt-small') ? 'rt-util rt-small' : 'rt-util';
      node.after(plain);
      const want = paint(plain), have = paint(node);
      plain.remove();
      const off = have.filter((one, at) => one !== want[at]);
      if (off.length && !node.matches(':hover, :disabled')) said.push(`the ${kind} button is repainted by the app: ${off.join(', ')}`);
    }
  }
  const prefs = document.querySelector('dialog.rt-prefs');
  if (!prefs) said.push('Preferences is not the shared window: use mountPreferences');
  else {
    const order = ['general', 'appearance', null, 'accessibility', 'backups', 'linkedApps', 'shortcuts', 'updates'];     // null: the app's own
    const places = [...prefs.querySelectorAll('.rt-prefs-nav button')].map((node) => { const at = order.indexOf(node.dataset.section); return at < 0 ? 2 : at; });
    if (!places.includes(1)) said.push('Preferences has no Appearance');
    if (places.some((at, i) => i && at < places[i - 1])) said.push('the sections of Preferences are out of order');
  }
  if (tips) {
    for (const node of document.querySelectorAll('button, [role="button"]')) {
      if (seen(node) && !node.closest('.rt-picker, .rt-prefs-nav, .rt-prefs-foot, .rt-prefs-back, [role="tablist"], [role="menu"], [role="listbox"], [data-tip-none]') && !('tip' in node.dataset) && !node.title) {
        said.push(`no pop-up explains this button: ${node.id ? `#${node.id}` : (node.getAttribute('aria-label') || node.innerText.trim() || node.className).slice(0, 60)}. Give it data-tip`);
      }
    }
  }
  return said;
}
