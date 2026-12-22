'use strict';
/**
 * Compare two version strings like "1.2.0", "v1.10.3" or "0.2.0-alpha.2". Returns 1, 0 or -1.
 * A pre-release is lower than its release (0.2.0-alpha.2 < 0.2.0) and pre-releases are compared part by part
 * (alpha.1 < alpha.2 < beta.1), the way semver does. Build metadata (+...) is ignored.
 * The same rules as the update notice's `compareVersions`; a test keeps the two together.
 */
function compareVersions(a, b) {
  const parse = (v) => {
    const m = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?/.exec(String(v ?? '').trim());
    return m ? { nums: m[1].split('.').map(Number), pre: m[2] ? m[2].split('.') : [] } : { nums: [0], pre: [] };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] || 0) - (y.nums[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    if (x.pre[i] === undefined) return -1;
    if (y.pre[i] === undefined) return 1;
    const [p, q] = [x.pre[i], y.pre[i]];
    const [pn, qn] = [/^\d+$/.test(p), /^\d+$/.test(q)];
    if (pn && qn && Number(p) !== Number(q)) return Number(p) < Number(q) ? -1 : 1;
    if (pn !== qn) return pn ? -1 : 1;
    if (!(pn && qn) && p !== q) return p < q ? -1 : 1;
  }
  return 0;
}

module.exports = { compareVersions };
