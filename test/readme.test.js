'use strict';

const assert = require('node:assert');
const { test } = require('node:test');

const { splitReadme } = require('../.test-out/readme.js');

test('splits on the configuration markers', () => {
  const readme =
    '# Title\n\nBefore.\n\n<!-- configuration -->\nConfig body.\n<!-- end -->\n\nFooter.\n';
  const { before, after } = splitReadme(readme);

  assert.match(before, /^# Title/);
  assert.doesNotMatch(before, /Config body/);
  assert.strictEqual(after, 'Config body.');
});

test('a README with no markers becomes all body, no block', () => {
  const readme = '# giscus-quill\n\nA fork.\n';
  const { before, after } = splitReadme(readme);

  assert.strictEqual(before, readme);
  assert.strictEqual(after, '');
});

test('an unterminated block is ignored rather than swallowing the footer', () => {
  const readme = '# T\n\n<!-- configuration -->\nnever closed\n';
  const { before, after } = splitReadme(readme);

  assert.strictEqual(before, '# T\n\n');
  assert.strictEqual(after, '');
});

test('the real README splits without throwing', () => {
  const { readFileSync } = require('node:fs');
  const readme = readFileSync(require('node:path').join(__dirname, '..', 'README.md'), 'utf-8');

  const { before, after } = splitReadme(readme);
  assert.ok(before.length > 0);
  assert.strictEqual(typeof after, 'string');
});
