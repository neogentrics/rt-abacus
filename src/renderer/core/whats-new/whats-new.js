'use strict';
// The What's new window, the same in every Recon Towers app (first built in RT Audio Studio 1.6). It knows nothing of the
// app: it builds its own dialog, takes its words and what to do with its two buttons from the page that
// creates it, and styles itself from the theme's variables only (whats-new.css).
//
//   const whatsNew = RTWhatsNew.create({ openOnline });
//   whatsNew.show({ heading, entries });
//
//   openOnline()     what the "read it online" button does
//   t(key, params)   optional: the app's own way of saying words. Without it the part uses WORDS below, in the language
//                    of the page (<html lang>). It asks for the keys of WORDS.
//   onBuilt(root)    optional: called once, with the dialog, so the app can add what it adds to every control
//   entries          [{ version, lead, points: [{ title, text }], blocks }] newest first, as whats-new-notes makes them
//
// A version's few plain points lead; every change is one click away, with one button for all the versions. A version
// that has no plain points shows its notes as they are. Nothing in the notes is run: they are turned into elements here.
(() => {
  const WORDS = {
    'about.whatsNew': ['What’s new in this version', 'Novedades de esta versión', 'Nouveautés de cette version', 'Neu in dieser Version'],
    'about.whatsNewOnline': ['Read all the release notes online', 'Leer todas las notas de versión en línea', 'Lire toutes les notes de version en ligne', 'Alle Versionshinweise online lesen'],
    'about.whatsNewNone': ['No release notes came with this copy of the app.', 'Esta copia de la aplicación no incluye notas de versión.', 'Cette copie de l’application n’inclut pas de notes de version.', 'Diese Kopie der App enthält keine Versionshinweise.'],
    'about.whatsNewVersion': ['Version {version}', 'Versión {version}', 'Version {version}', 'Version {version}'],
    'about.whatsNewMore': ['Show every change', 'Mostrar todos los cambios', 'Afficher tous les changements', 'Alle Änderungen zeigen'],
    'about.whatsNewLess': ['Show the short list', 'Mostrar la lista corta', 'Afficher la liste courte', 'Kurze Liste zeigen'],
    'about.whatsNewIn': ['The notes are written in English.', 'Las notas están escritas en inglés.', 'Les notes sont rédigées en anglais.', 'Die Hinweise sind auf Englisch geschrieben.'],
    'prefs.close': ['Close', 'Cerrar', 'Fermer', 'Schließen'],
  };
  const LANGUAGES = ['en', 'es', 'fr', 'de'];
  const own = (key, params = {}) => {
    const at = Math.max(0, LANGUAGES.indexOf((document.documentElement.lang || 'en').slice(0, 2).toLowerCase()));
    return (WORDS[key]?.[at] ?? key).replace(/\{(\w+)\}/g, (all, name) => params[name] ?? all);
  };

  const el = (tag, text, attrs = {}) => Object.assign(document.createElement(tag), text === undefined ? {} : { textContent: text }, attrs);

  /** Notes as elements: headings, paragraphs and lists, with **bold**, *italics* and `code` kept. */
  function blocksToElements(blocks) {
    const parts = (list) => list.map(([type, words]) => (type === 'text' ? document.createTextNode(words) : el(type, words)));
    const out = [];
    for (const b of blocks) {
      if (b.type === 'setting') continue;
      const one = el(b.type === 'h2' ? 'h4' : b.type);
      if (b.items) one.append(...b.items.map((item) => { const li = el('li'); li.append(...parts(item)); return li; }));
      else one.append(...parts(b.parts));
      out.push(one);
    }
    return out;
  }

  function create({ t = own, openOnline = () => {}, onBuilt = () => {} } = {}) {
    const dialog = el('dialog', undefined, { id: 'whatsNew', className: 'wn popover' });
    dialog.setAttribute('aria-labelledby', 'whatsNewTitle');      // `popover` is the class the theme's looks dress (recon-theme)
    const title = el('h2', undefined, { id: 'whatsNewTitle' });
    title.dataset.explain = 'whatsNewNotes';
    title.textContent = t('about.whatsNew');    // the eye beside it is named before the window has ever opened
    const note = el('p', undefined, { id: 'whatsNewIn', className: 'wn-note' });
    const head = el('header', undefined, { className: 'wn-head' });
    head.append(title, note);
    const notes = el('div', undefined, { id: 'whatsNewNotes', className: 'wn-body notes', tabIndex: 0, lang: 'en' });
    notes.setAttribute('role', 'region');
    notes.setAttribute('autofocus', '');
    notes.dataset.explainedBy = 'whatsNewNotes';
    const more = el('button', undefined, { id: 'whatsNewMore', type: 'button' });
    more.dataset.explain = 'whatsNewMore';
    more.setAttribute('aria-controls', 'whatsNewNotes');
    const online = el('button', undefined, { id: 'whatsNewOnline', type: 'button' });
    online.dataset.explain = 'whatsNewOnline';
    const form = el('form');
    form.method = 'dialog';
    const close = el('button', undefined, { id: 'whatsNewClose', className: 'big-btn' });
    form.append(close);
    const foot = el('footer', undefined, { className: 'wn-foot' });
    const left = el('div', undefined, { className: 'wn-foot-links' });
    left.append(more, online);
    foot.append(left, form);
    dialog.append(head, notes, foot);
    document.body.append(dialog);

    let all = false;
    let held = null;
    const say = () => {
      notes.setAttribute('aria-label', t('about.whatsNew'));
      note.textContent = t('about.whatsNewIn');
      more.textContent = t(all ? 'about.whatsNewLess' : 'about.whatsNewMore');
      more.setAttribute('aria-expanded', String(all));
      online.textContent = t('about.whatsNewOnline');
      close.textContent = t('prefs.close');
    };
    const view = () => { notes.dataset.view = all ? 'all' : 'short'; say(); };
    // Named before it has ever been opened, and again when the language changes, so no control in the page is ever bare.
    say();
    document.addEventListener('rt:words', say);
    onBuilt(dialog);             // after the words are in, so the page can name what it adds to each control
    more.addEventListener('click', () => { all = !all; view(); });
    online.addEventListener('click', () => openOnline());

    /** One version: its heading, what it is in a line, its plain points, and all of its notes. */
    function section(entry) {
      const one = el('section', undefined, { className: 'wn-version' });
      one.append(el('h3', t('about.whatsNewVersion', { version: entry.version })));
      const plain = entry.points.length > 0;
      if (plain) {
        const list = el('ul', undefined, { className: 'wn-points' });
        list.append(...entry.points.map((p) => {
          const li = el('li');
          if (p.title) li.append(el('strong', p.title));
          li.append(el('span', p.text));
          return li;
        }));
        one.append(list);
      }
      const full = el('div', undefined, { className: plain ? 'wn-full' : 'wn-full wn-always' });
      full.append(...blocksToElements(entry.blocks));
      one.append(full);
      return one;
    }

    return {
      get open() { return dialog.open; },
      /** `entries` empty shows the "no notes" words. */
      show({ heading, entries, startAll = false }) {
        held = { heading, entries };
        all = startAll;
        title.textContent = heading;
        notes.replaceChildren(...(entries?.length ? entries.map(section) : [el('p', t('about.whatsNewNone'))]));
        // With nothing to fold away the button has nothing to do.
        more.hidden = !entries?.some((e) => e.points.length);
        view();
        if (!dialog.open) dialog.showModal();
        notes.scrollTop = 0;
        notes.focus();
      },
      /** The words have changed (the language): say the window again. */
      refresh(heading) { if (held && dialog.open) this.show({ heading: heading ?? held.heading, entries: held.entries, startAll: all }); },
      close: () => dialog.close(),
    };
  }

  window.RTWhatsNew = { create, WORDS };
})();
