'use strict';
// A small ZIP reader and writer, enough for Office files (an .xlsx is a ZIP of XML). Node's own zlib only, no packages.
//
// Writing: entries are deflated when that helps, stored when it does not; names are UTF-8; nothing is encrypted; no ZIP64 (a
// workbook is nowhere near 4 GB, and a bigger one is refused).
// Reading is the careful half, because a ZIP from anywhere is untrusted: encrypted entries, ZIP64 and unusual compression are refused;
// a name with `..`, a leading slash, a backslash, a drive letter or a NUL is refused; duplicate names are refused; the number of entries,
// each entry's size, the total size and the compression ratio are limited (a "zip bomb" is stopped before it is inflated); and every
// entry must inflate to exactly its stated size and match its CRC-32.

const zlib = require('node:zlib');

const LIMITS = Object.freeze({ maxEntries: 500, maxEntryBytes: 100 * 1024 * 1024, maxTotalBytes: 300 * 1024 * 1024, maxRatio: 200, maxZipBytes: 200 * 1024 * 1024 });
class ZipError extends Error { constructor(code, message) { super(message || code); this.name = 'ZipError'; this.code = code; } }
const fail = (code, message) => new ZipError(code, message);

const crc32 = (buf) => zlib.crc32(buf) >>> 0;
const dosTime = (d) => ((d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1)) & 0xffff;
const dosDate = (d) => ((Math.max(0, d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate()) & 0xffff;

function safeName(name) {
  if (typeof name !== 'string' || !name || name.length > 260 || /[\u0000-\u001f\\]/.test(name) || name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.split('/').some((p) => p === '..' || p === '.')) throw fail('bad_name', `not a safe file name: ${String(name).slice(0, 60)}`);
  return name;
}

// entries: [{ name, data: Buffer | string }]. `date` fixes the stored time so the same input always gives the same bytes.
function zip(entries, { date = new Date(Date.UTC(1980, 0, 1)) } = {}) {
  if (entries.length > LIMITS.maxEntries) throw fail('too_many_entries');
  const seen = new Set(), locals = [], central = []; let offset = 0, total = 0;
  for (const e of entries) {
    const name = safeName(e.name); if (seen.has(name)) throw fail('duplicate_name', name); seen.add(name);
    const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, 'utf8'); total += raw.length;
    if (raw.length > LIMITS.maxEntryBytes || total > LIMITS.maxTotalBytes) throw fail('too_big');
    const def = zlib.deflateRawSync(raw, { level: 6 }), useDef = def.length < raw.length, body = useDef ? def : raw, method = useDef ? 8 : 0;
    const nameBuf = Buffer.from(name, 'utf8'), crc = crc32(raw), t = dosTime(date), d = dosDate(date);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(method, 8); lh.writeUInt16LE(t, 10); lh.writeUInt16LE(d, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(0, 28);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(method, 10); ch.writeUInt16LE(t, 12); ch.writeUInt16LE(d, 14);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, nameBuf, body); central.push(ch, nameBuf); offset += 30 + nameBuf.length + body.length;
    if (offset > 0xfffffff0) throw fail('too_big', 'ZIP64 is not supported');
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  const out = Buffer.concat([...locals, cd, end]); if (out.length > LIMITS.maxZipBytes) throw fail('too_big'); return out;
}

// -> Map(name -> Buffer). Refuses anything it does not fully understand.
function unzip(input, limits = {}) {
  const L = { ...LIMITS, ...limits }, buf = Buffer.from(input);
  if (buf.length > L.maxZipBytes) throw fail('too_big', 'the file is too large');
  let eocd = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw fail('not_zip', 'not a ZIP file');
  const count = buf.readUInt16LE(eocd + 10), cdSize = buf.readUInt32LE(eocd + 12), cdOff = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) throw fail('unsupported', 'ZIP64 is not supported');
  if (count > L.maxEntries) throw fail('too_many_entries', `more than ${L.maxEntries} entries`);
  if (cdOff + cdSize > eocd) throw fail('bad_zip', 'the directory is outside the file');
  const out = new Map(); let p = cdOff, total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw fail('bad_zip', 'damaged directory');
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), lho = buf.readUInt32LE(p + 42);
    if (p + 46 + nlen > buf.length) throw fail('bad_zip', 'damaged directory');
    const name = safeName(buf.toString('utf8', p + 46, p + 46 + nlen)); p += 46 + nlen + xlen + clen;
    if (flags & 1) throw fail('unsupported', 'an encrypted entry'); if (method !== 0 && method !== 8) throw fail('unsupported', `compression method ${method}`);
    if (csize === 0xffffffff || usize === 0xffffffff || lho === 0xffffffff) throw fail('unsupported', 'ZIP64 is not supported');
    if (out.has(name)) throw fail('duplicate_name', name); if (name.endsWith('/')) continue; // a folder entry
    if (usize > L.maxEntryBytes) throw fail('too_big', `${name} is too large`); total += usize; if (total > L.maxTotalBytes) throw fail('too_big', 'the contents are too large');
    if (usize > 1024 * 1024 && csize > 0 && usize / csize > L.maxRatio) throw fail('zip_bomb', `${name} expands by more than ${L.maxRatio} times`);
    if (lho + 30 > buf.length || buf.readUInt32LE(lho) !== 0x04034b50) throw fail('bad_zip', 'damaged entry');
    const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28); if (start + csize > cdOff) throw fail('bad_zip', 'an entry runs into the directory');
    const body = buf.subarray(start, start + csize); let data;
    try { data = method === 0 ? Buffer.from(body) : zlib.inflateRawSync(body, { maxOutputLength: usize + 1 }); } catch { throw fail('bad_zip', `${name} cannot be unpacked`); }
    if (data.length !== usize) throw fail('bad_zip', `${name} is not the size it says`); if (crc32(data) !== crc) throw fail('bad_crc', `${name} is damaged`);
    out.set(name, data);
  }
  return out;
}

module.exports = { LIMITS, ZipError, crc32, safeName, zip, unzip };
