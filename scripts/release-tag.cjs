'use strict';
// What release.yml publishes: the tag "v<version in package.json>", and whether it is a test build. Stops if a pushed tag says otherwise.
const { version } = require('../package.json');

const tag = `v${version}`;
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version) || version === '0.0.0') { console.error(`package.json has no version to release: ${version}`); process.exit(1); }
if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== tag) { console.error(`The tag is ${process.env.GITHUB_REF_NAME} but package.json says ${version}.`); process.exit(1); }
console.log(`name=${tag}`);
console.log(`prerelease=${version.includes('-') || version.startsWith('0.')}`);
