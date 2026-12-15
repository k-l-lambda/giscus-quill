'use strict';

const assert = require('node:assert');
const { test } = require('node:test');

const {
  adaptReplies,
  stripQuotedBody,
  MAX_REPLIES,
} = require('../.test-out/annotations/replies.js');

function comment(id, extra = {}) {
  return {
    id,
    html_url: `https://github.com/o/r/issues/1#issuecomment-${id}`,
    user: {
      login: `u${id}`,
      avatar_url: `https://a/${id}.png`,
      html_url: `https://github.com/u${id}`,
    },
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, id)).toISOString(),
    updated_at: new Date(Date.UTC(2026, 0, 1, 0, 0, id)).toISOString(),
    body_html: `<p>reply ${id}</p>`,
    ...extra,
  };
}

test('shapes replies oldest first with the author and the HTML body', () => {
  const replies = adaptReplies([comment(3), comment(1), comment(2)]);

  assert.deepStrictEqual(
    replies.map((r) => r.id),
    [1, 2, 3],
  );
  assert.deepStrictEqual(replies[0], {
    id: 1,
    url: 'https://github.com/o/r/issues/1#issuecomment-1',
    author: { login: 'u1', avatarUrl: 'https://a/1.png', url: 'https://github.com/u1' },
    createdAt: '2026-01-01T00:00:01.000Z',
    updatedAt: '2026-01-01T00:00:01.000Z',
    bodyHTML: '<p>reply 1</p>',
  });
});

test('keeps a reply that starts with a quote; only issue bodies lose theirs', () => {
  const body = '<blockquote><p>quoted text</p></blockquote><p>my comment</p>';
  assert.strictEqual(adaptReplies([comment(1, { body_html: body })])[0].bodyHTML, body);

  assert.strictEqual(
    stripQuotedBody('<blockquote><p>a</p><p>b</p></blockquote>\n<p>my comment</p>'),
    '<p>my comment</p>',
  );
  assert.strictEqual(stripQuotedBody('<p>no quote here</p>'), '<p>no quote here</p>');
  assert.strictEqual(stripQuotedBody(''), '');
  assert.strictEqual(stripQuotedBody(undefined), '');
});

test('a deleted author becomes ghost rather than throwing', () => {
  const [reply] = adaptReplies([comment(1, { user: null })]);

  assert.strictEqual(reply.author.login, 'ghost');
  assert.ok(reply.author.avatarUrl.length > 0);
});

test('an empty or missing thread yields no replies', () => {
  assert.deepStrictEqual(adaptReplies([]), []);
  assert.deepStrictEqual(adaptReplies(null), []);
  assert.deepStrictEqual(adaptReplies(undefined), []);
});

test('keeps the newest replies when a thread is longer than the limit', () => {
  const many = Array.from({ length: MAX_REPLIES + 5 }, (_, i) => comment(i + 1));
  const replies = adaptReplies(many);

  assert.strictEqual(replies.length, MAX_REPLIES);
  assert.strictEqual(replies[replies.length - 1].id, MAX_REPLIES + 5);
  assert.strictEqual(replies[0].id, 6, 'the five oldest fall off');
  assert.deepStrictEqual(
    adaptReplies(many, 2).map((r) => r.id),
    [MAX_REPLIES + 4, MAX_REPLIES + 5],
  );
});

test('skips malformed comments instead of failing the whole thread', () => {
  const replies = adaptReplies([comment(1), { body_html: '<p>no id</p>' }, null, comment(2)]);

  assert.deepStrictEqual(
    replies.map((r) => r.id),
    [1, 2],
  );
});

test('reads the newest replies from the last page of a long thread', () => {
  const { newestCommentsPage, COMMENTS_PER_PAGE } = require('../.test-out/annotations/replies.js');

  assert.strictEqual(newestCommentsPage(0), 1);
  assert.strictEqual(newestCommentsPage(1), 1);
  assert.strictEqual(newestCommentsPage(COMMENTS_PER_PAGE), 1);
  assert.strictEqual(newestCommentsPage(COMMENTS_PER_PAGE + 1), 2);
  assert.strictEqual(newestCommentsPage(250), 3);
});
