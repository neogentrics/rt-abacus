'use strict';
// The release notes an app already carries, its CHANGELOG.md, read for the versions the person has not yet seen, and the
// rule for when the What's new window opens. It runs in the main process. A version's section starts `## [1.5.0] - date`;
// its opening paragraph, then `### In short`, `### Added` and so on with their lists. The result is data, which the window
// (../whats-new) turns into elements itself, so nothing in the notes can run. No packages and no Electron.

// A release, or a test build such as 0.7.0-beta.2.
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/** Is `a` before `b`? Numbers are numbers, and a test build is before its release (the updater's rules). */
function older(a, b) {
  const read = (v) => {
    const [, nums = '0', pre = ''] = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?/.exec(String(v ?? '').trim()) ?? [];
    return { nums: nums.split('.').map(Number), pre: pre ? pre.split('.') : [] };
  };
  const x = read(a);
  const y = read(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] || 0) - (y.nums[i] || 0);
    if (d) return d < 0;
  }
  if (!x.pre.length || !y.pre.length) return x.pre.length > 0 && !y.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const [p, q] = [x.pre[i], y.pre[i]];
    if (p === q) continue;
    if (p === undefined || q === undefined) return p === undefined;
    const [pn, qn] = [/^\d+$/.test(p), /^\d+$/.test(q)];
    if (pn && qn) return Number(p) < Number(q);
    return pn !== qn ? pn : p < q;
  }
  return false;
}

function inline(text) {
  return text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/).filter(Boolean).map((part) => {
    if (part.startsWith('**')) return ['strong', part.slice(2, -2)];
    if (part.startsWith('*') && part.length > 2) return ['em', part.slice(1, -1)];
    if (part.startsWith('`')) return ['code', part.slice(1, -1)];
    return ['text', part];
  });
}

/** The Markdown the notes use, as blocks: headings, paragraphs and lists. */
function parse(markdown) {
  const blocks = [];
  let list = null;
  for (const line of markdown.split('\n')) {
    const item = /^(?:[-*] |(\d+)\. )(.*)$/.exec(line);
    if (item) {
      const type = item[1] ? 'ol' : 'ul';
      if (list?.type !== type) blocks.push((list = { type, items: [] }));
      list.items.push(inline(item[2]));
      continue;
    }
    list = null;
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    if (heading) blocks.push({ type: `h${heading[1].length + 1}`, parts: inline(heading[2]) });
    else if (line.trim()) blocks.push({ type: 'p', parts: inline(line) });
  }
  return blocks;
}

/** The changelog as sections: [{ version, lines }], newest first as written. `Unreleased` is not a version. */
function sections(changelog) {
  const found = [];
  let now = null;
  for (const line of String(changelog).replace(/\r\n/g, '\n').split('\n')) {
    const heading = /^## \[([^\]]+)\]/.exec(line);
    if (heading) { now = VERSION.test(heading[1]) ? { version: heading[1], lines: [] } : null; if (now) found.push(now); continue; }
    // The links at the foot of the file are not notes.
    if (now && !/^\[[^\]]+\]:\s/.test(line)) now.lines.push(line);
  }
  return found;
}

/** A section's Markdown in the shape `parse` reads: a list item's wrapped lines joined to it, `###` headings kept. */
function flatten(lines) {
  const marked = /^(#|[-*] |\d+\. )/;
  const out = [];
  for (const line of lines) {
    const last = out[out.length - 1];
    if (/^\s+\S/.test(line) && last && /^([-*] |\d+\. )/.test(last)) out[out.length - 1] += ` ${line.trim()}`;
    else if (/^\S/.test(line) && last && !marked.test(last) && !marked.test(line)) out[out.length - 1] += ` ${line.trim()}`;
    else out.push(line);
  }
  // A link is shown as its words: the window has one button for the web page, and nothing in the notes opens anything.
  return out.join('\n').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
}

const SHORT = /^### In short\s*$/;

/**
 * One version as the window shows it: { version, lead, points, blocks }.
 *  - `points` are the few plain points a person takes in at a glance, from the version's `### In short` list, each
 *    `- **A short headline.** One plain sentence.` as { title, text };
 *  - `lead` is the version's opening paragraph, as words;
 *  - `blocks` are all the notes (the opening paragraph and every list but In short), for the one click that shows them.
 * A version with no In short list has no points, and the window shows its notes as they are.
 */
function entryFor(changelog, version) {
  const one = sections(changelog).find((s) => s.version === version);
  if (!one) return null;
  const lines = flatten(one.lines).split('\n');
  const at = lines.findIndex((l) => SHORT.test(l));
  let points = [];
  let rest = lines;
  if (at >= 0) {
    let end = lines.findIndex((l, i) => i > at && /^#{2,3} /.test(l));
    if (end < 0) end = lines.length;
    points = parse(lines.slice(at + 1, end).join('\n')).flatMap((b) => b.items ?? []).map((parts) => {
      const [first, ...others] = parts;
      const strong = first?.[0] === 'strong';
      return { title: strong ? first[1] : '', text: (strong ? others : parts).map(([, words]) => words).join('').trim() };
    });
    rest = [...lines.slice(0, at), ...lines.slice(end)];
  }
  const blocks = parse(rest.join('\n'));
  const opening = blocks.find((b) => b.type === 'p');
  return { version, lead: opening ? opening.parts.map(([, words]) => words).join('') : '', points, blocks };
}

/**
 * The notes to show after an update, as { versions, entries }: every released version after `seen` up to `current`, newest
 * first, and at most `most` of them. When `seen` isn't known (an older version didn't keep it) only `current` is shown.
 */
function notesSince(changelog, seen, current, most = 4) {
  const known = sections(changelog).map((s) => s.version);
  const wanted = VERSION.test(seen || '')
    ? known.filter((v) => older(seen, v) && !older(current, v))
    : known.filter((v) => v === current);
  const versions = wanted.sort((a, b) => (older(a, b) ? 1 : -1)).slice(0, most);
  return { versions, entries: versions.map((v) => entryFor(changelog, v)) };
}

/**
 * The whole rule, for the app's one handler. It gives { notes, remember }: `notes` is what to show ({ versions, entries })
 * or null for no window; `remember` is the version to keep as last seen, or null to leave what's kept alone.
 *  - `onStart` true is the window asking as the app opens. After an update: the notes since `seen`. On a first run (`fresh`:
 *    the app had no settings yet) or after going back to an older version: nothing.
 *  - `onStart` false is the person asking again from Help or About: this version's notes, and nothing changes.
 */
function due({ changelog, current, seen = '', fresh = false, onStart = true, most = 4 }) {
  if (!onStart) return { notes: notesSince(changelog, '', current, most), remember: null };
  if (seen === current) return { notes: null, remember: null };
  // An older copy than the one last run: nothing is new, and nothing is forgotten.
  if (seen && older(current, seen)) return { notes: null, remember: null };
  const notes = fresh && !seen ? null : notesSince(changelog, seen, current, most);
  return { notes: notes?.versions.length ? notes : null, remember: current };
}

module.exports = { due, notesSince, entryFor, sections, older, VERSION };
