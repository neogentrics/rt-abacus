'use strict';
// What release.yml publishes: the tag "v<version in package.json>", and whether it is a test build. Stops if a pushed tag says otherwise.
const { version } = require('../package.json');

const tag = `v${version}`;
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version) || version === '0.0.0') { console.error(`package.json has no version to release: ${version}`); process.exit(1); }
if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== tag) { console.error(`The tag is ${process.env.GITHUB_REF_NAME} but package.json says ${version}.`); process.exit(1); }
console.log(`name=${tag}`);
// Only a suffix (0.12.0-alpha.1) makes a test build. The updater in a plain version asks GitHub for the latest full release,
// so a plain 0.x release marked as a pre-release would never be offered to anyone.
console.log(`prerelease=${version.includes('-')}`);
