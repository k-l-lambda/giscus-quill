# giscus-quill

The comment backend behind [Quill](https://k-l-lambda.github.io/quill/), a personal
blog. It is a fork of [giscus](https://github.com/giscus/giscus) that adds one
feature the upstream project cannot carry: **text-selection annotations**.

A reader highlights a sentence in a post and writes a note about it. The note
becomes a GitHub issue in the blog's repository, authored by the reader; the
selection is highlighted in the page, and the issue is the moderation queue.
Comments still work the way giscus always has — as GitHub Discussions.

## Why a fork

Upstream giscus is a hosted service pinned to `giscus.app`:

- `lib/cors.ts` whitelists the official origins, and the official GitHub App
  holds only Discussions permissions — so it can neither read nor open issues.
- `client.ts` clears `url.hash` before posting to the iframe, so a selection
  cannot be addressed by an anchor.

Self-hosting is what makes the annotation endpoint possible: this deployment
owns the CORS list, the App's permissions, and the key that encrypts the giscus
session.

## Features

- **Comments** — GitHub Discussions, exactly as upstream: `mapping: pathname`,
  reactions, replies, the standard widget.
- **Text-selection annotations** — select text in a post, press 批注, write a
  note. The API opens an issue in the target repository with the reader's own
  token, then adds an `annotation` label with the installation token (readers
  cannot label). Open labelled issues whose marker names the post's path are
  listed back and re-highlighted in the text.
- **One login** — annotations reuse the giscus session already in the host
  page's `localStorage`, so a reader who can comment can annotate without
  authorizing twice. Both share the same GitHub App and `ENCRYPTION_PASSWORD`.
- **Replies on the page** — a reply added to an annotation issue on GitHub is
  fetched with the annotation and shown under it, so a continued discussion
  reads in place instead of behind a link. The newest 30 replies are shown.
- **Moderation in the issue tracker** — only *open* labelled issues are listed.
  Closing an annotation hides it from the page; there is no separate admin UI.
- **Rate limiting** — per GitHub account: 2 per minute (in-process burst guard)
  and 10 per hour (counted from GitHub, so it holds across instances).

## API

### `GET /api/annotations?path=/quill/2026/12/13/iut/`

Returns the open annotations for one post path:

```json
{
  "annotations": [
    {
      "number": 2,
      "url": "…",
      "author": { "login": "…", "avatarUrl": "…", "url": "…" },
      "quote": { "exact": "…", "prefix": "…", "suffix": "…" },
      "bodyHTML": "…",
      "comments": 1,
      "replies": [
        { "id": 123, "url": "…", "author": {…}, "createdAt": "…", "updatedAt": "…", "bodyHTML": "…" }
      ]
    }
  ]
}
```

Read with the App's installation token, so anonymous readers are not subject to
GitHub's 60 requests/hour. Replies come from the issue's comment thread: none
are fetched for an issue without comments, the thread is read newest-first from
its last page, and the newest `MAX_REPLIES` (30) are kept, oldest first.
Cached at the CDN for a minute.

### `POST /api/annotations`

```json
{
  "session": "<encrypted giscus session from localStorage>",
  "path": "/quill/2026/12/13/iut/",
  "quote": { "exact": "…", "prefix": "…", "suffix": "…" },
  "comment": "…"
}
```

Checks the `Origin`, decrypts the session, opens the issue as the reader, then
labels it. Answers `401` when the session is invalid or expired, `403` for a
foreign origin, and `429` with `Retry-After: 60` when the account is over its
limit.

The selection is stored with a W3C TextQuoteSelector (exact text plus prefix and
suffix) inside the issue body, between an HTML comment marker. The page locates
it again by scoring the context against the post text, skipping KaTeX's MathML,
so a re-edited post degrades to an "unanchored" list rather than a wrong
highlight. The marker escapes `-` as `-` so the JSON can never close the
comment.

## Configuration

Copy `.env.example` to `.env.local` and fill in the GitHub App values. Beyond
the standard giscus variables:

| Variable | Default | Meaning |
|---|---|---|
| `ANNOTATION_REPO` | `k-l-lambda/quill` | Repository that holds the annotation issues |
| `ANNOTATION_LABEL` | `annotation` | Label that marks an issue as an annotation |
| `ANNOTATION_SITE` | `https://k-l-lambda.github.io` | Prefix used to link an issue back to its post |
| `ANNOTATION_RATE_PER_HOUR` | `10` | Hourly posting limit per account |
| `ANNOTATION_RATE_PER_MINUTE` | `2` | Burst limit per account, per instance |
| `ORIGINS`, `ORIGINS_REGEX` | — | Allowed origins; must include the blog |
| `ENCRYPTION_PASSWORD` | — | Encrypts the session; must be the same for both features |

The App needs **Issues: write** in addition to the Discussions permissions
upstream requires, and must be installed on `ANNOTATION_REPO`.

## Deploying

Deployed on Vercel. Two settings matter:

- The project's **Node version must be 22.x**; the default at creation time
  produced `BUILD_UTILS_SPAWN_1` on every build.
- **Deployment Protection must be off**, or every API request answers with a
  login page.

`*.vercel.app` is not reachable from mainland China, so the blog can only switch
its `giscus_host` to this deployment once it has a custom domain.

## Development

```bash
yarn install
cp .env.example .env.local   # fill it in
yarn dev
```

Tests for the rate limiter:

```bash
npx tsc --target es2020 --module commonjs --outDir /tmp/rl lib/annotations/rateLimit.ts
node /tmp/rl/...   # see the scratch test driver in the diary
```

## Upstream

Everything else is giscus. See [SELF-HOSTING.md](SELF-HOSTING.md) for the
original deployment notes and [ADVANCED-USAGE.md](ADVANCED-USAGE.md) for the
widget's options. Upstream's own README described the hosted service; it is
replaced here because this repository is not that service.

[![Powered by Vercel](public/powered-by-vercel.svg)][vercel]

[vercel]: https://vercel.com/?utm_source=giscus&utm_campaign=oss
