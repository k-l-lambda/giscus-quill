'use strict';

const assert = require('node:assert');
const { test } = require('node:test');

const { createRateLimiter, MINUTE } = require('../.test-out/annotations/rateLimit.js');

const T0 = 1_000_000;

test('stops a burst at the per-minute limit, per user', async () => {
  const limiter = createRateLimiter({ perHour: 10, perMinute: 2 }, async () => 0);

  assert.strictEqual(await limiter.check('a', T0), null);
  assert.strictEqual(await limiter.check('a', T0 + 1000), null);
  assert.match(await limiter.check('a', T0 + 2000), /Wait a minute/);
  assert.strictEqual(await limiter.check('b', T0 + 2000), null, 'another user is unaffected');
  assert.strictEqual(await limiter.check('a', T0 + MINUTE + 1), null, 'the window slides');
});

test('blocks at the hourly limit and names the count', async () => {
  const limiter = createRateLimiter({ perHour: 10, perMinute: 2 }, async () => 10);

  assert.match(await limiter.check('c', T0), /10 annotations in the past hour/);
});

test('proceeds when the hourly count is unknown', async () => {
  const limiter = createRateLimiter({ perHour: 10, perMinute: 2 }, async () => null);

  assert.strictEqual(await limiter.check('d', T0), null);
});

test('admits nine of ten and blocks at eleven', async () => {
  let count = 9;
  const limiter = createRateLimiter({ perHour: 10, perMinute: 2 }, async () => count);

  assert.strictEqual(await limiter.check('e', T0), null);
  count = 11;
  assert.notStrictEqual(await limiter.check('f', T0), null);
});

test('a rejected request does not consume a burst slot', async () => {
  const limiter = createRateLimiter({ perHour: 100, perMinute: 1 }, async () => 0);

  await limiter.check('g', T0);
  assert.notStrictEqual(await limiter.check('g', T0 + 1), null, 'second call is blocked');
  assert.strictEqual(await limiter.check('g', T0 + MINUTE + 5), null, 'only one slot was used');
});
