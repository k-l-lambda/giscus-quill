import type { NextApiRequest, NextApiResponse } from 'next';
import { addCorsHeaders } from '../../lib/cors';
import { assertOrigin } from '../../lib/config';
import { decodeState } from '../../lib/oauth/state';
import { env } from '../../lib/variables';
import { GITHUB_REPOS_API_URL } from '../../services/config';
import { getAppAccessToken } from '../../services/github/getAppAccessToken';

/*
 * Text-selection annotations for the Quill blog, stored as GitHub issues.
 *
 *   GET  /api/annotations?path=/quill/2026/12/13/iut/
 *        Open issues carrying ANNOTATION_LABEL whose marker names `path`.
 *        Read with the app's installation token, so anonymous readers are not
 *        limited to 60 requests/hour; cached at the CDN for a minute.
 *
 *   POST /api/annotations  { session, path, quote: {exact, prefix, suffix}, comment }
 *        `session` is the encrypted giscus session from the host page's
 *        localStorage. It is decrypted here and the issue is opened with the
 *        reader's own token, so the reader is the author; the label is then
 *        added with the installation token, since readers cannot label.
 *
 * Moderation lives in the issue tracker: only open issues are listed, so
 * closing an issue hides the annotation.
 */

const REPO = process.env.ANNOTATION_REPO || 'k-l-lambda/quill';
const LABEL = process.env.ANNOTATION_LABEL || 'annotation';
const SITE = (process.env.ANNOTATION_SITE || 'https://k-l-lambda.github.io').replace(/\/+$/, '');
const MARKER = 'quill-annotation';
const MAX_PAGES = 5;
const GITHUB_USER_API_URL = 'https://api.github.com/user';

// Posting limits, per GitHub account. The hour limit is the real one and is
// checked against GitHub, so it holds across serverless instances and restarts;
// the minute limit is an in-memory burst guard that only covers one instance.
const RATE_PER_HOUR = Number(process.env.ANNOTATION_RATE_PER_HOUR || 10);
const RATE_PER_MINUTE = Number(process.env.ANNOTATION_RATE_PER_MINUTE || 2);
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const recent = new Map<string, number[]>();

const LIMITS = { path: 300, exact: 1000, context: 200, comment: 10000 };
const PATH_RE = /^\/[A-Za-z0-9\-._~/%]*$/;

interface Quote {
  exact: string;
  prefix: string;
  suffix: string;
}

interface Annotation {
  number: number;
  url: string;
  author: { login: string; avatarUrl: string; url: string };
  createdAt: string;
  updatedAt: string;
  comments: number;
  bodyHTML: string;
  quote: Quote;
}

interface GIssue {
  number: number;
  html_url: string;
  user: { login: string; avatar_url: string; html_url: string };
  created_at: string;
  updated_at: string;
  comments: number;
  body: string | null;
  body_html?: string;
  pull_request?: unknown;
}

function corsOrigin() {
  return { origins: env.origins, originsRegex: env.origins_regex };
}

function str(value: unknown, max: number, { min = 0 } = {}) {
  if (typeof value !== 'string') return null;
  if (value.length < min || value.length > max) return null;
  return value;
}

// JSON inside an HTML comment must not contain "--" (it could close the comment).
function encodeMarker(data: Record<string, unknown>) {
  return `<!-- ${MARKER} ${JSON.stringify(data).replace(/-/g, '\\u002d')} -->`;
}

function decodeMarker(body: string | null) {
  if (!body) return null;
  const match = body.match(new RegExp(`<!-- ${MARKER} (\\{[\\s\\S]*?\\}) -->`));
  if (!match) return null;
  try {
    return JSON.parse(match[1]) as { v: number; path: string } & Quote;
  } catch {
    return null;
  }
}

// The issue body starts with a blockquote of the selected text, which the page
// already shows by highlighting it; drop it from the rendered comment.
function commentHTML(bodyHTML = '') {
  return bodyHTML.replace(/^\s*<blockquote>[\s\S]*?<\/blockquote>\s*/, '');
}

function adapt(issue: GIssue, quote: Quote): Annotation {
  return {
    number: issue.number,
    url: issue.html_url,
    author: {
      login: issue.user.login,
      avatarUrl: issue.user.avatar_url,
      url: issue.user.html_url,
    },
    createdAt: issue.created_at,
    updatedAt: issue.updated_at,
    comments: issue.comments,
    bodyHTML: commentHTML(issue.body_html),
    quote: { exact: quote.exact, prefix: quote.prefix, suffix: quote.suffix },
  };
}

function gh(token: string, init: RequestInit = {}) {
  return {
    ...init,
    headers: {
      Authorization: `token ${token}`,
      Accept: 'application/vnd.github.full+json',
      'Content-Type': 'application/json',
      'User-Agent': 'giscus-quill-annotations',
      ...(init.headers || {}),
    },
  };
}

// The hourly limit is enforced by asking GitHub how many issues the user opened
// in the window, which needs no extra storage and holds everywhere.
async function hourlyCount(userToken: string, login: string) {
  const since = new Date(Date.now() - HOUR).toISOString();
  const url =
    `https://api.github.com/search/issues?per_page=1&q=` +
    encodeURIComponent(`repo:${REPO} author:${login} is:issue created:>=${since}`);
  const response = await fetch(url, gh(userToken));
  if (!response.ok) return null;
  const data = await response.json();
  return typeof data.total_count === 'number' ? data.total_count : null;
}

async function rateLimit(userToken: string, login: string) {
  const now = Date.now();
  const stamps = (recent.get(login) || []).filter((at) => now - at < MINUTE);
  if (stamps.length >= RATE_PER_MINUTE) {
    recent.set(login, stamps);
    return `Too many annotations. Wait a minute and try again.`;
  }
  const count = await hourlyCount(userToken, login);
  if (count !== null && count >= RATE_PER_HOUR) {
    return `You have posted ${count} annotations in the past hour. Please try again later.`;
  }
  stamps.push(now);
  recent.set(login, stamps);
  if (recent.size > 5000) {
    for (const [key, value] of recent) {
      if (!value.some((at) => now - at < MINUTE)) recent.delete(key);
    }
  }
  return null;
}

async function list(req: NextApiRequest, res: NextApiResponse) {
  const path = str(req.query.path, LIMITS.path, { min: 1 });
  if (!path || !PATH_RE.test(path)) {
    res.status(400).json({ error: '`path` is required.' });
    return;
  }

  let token: string;
  try {
    token = await getAppAccessToken(REPO);
  } catch (error) {
    res.status(403).json({ error: error.message });
    return;
  }

  const annotations: Annotation[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url =
      `${GITHUB_REPOS_API_URL}/${REPO}/issues?state=open&labels=${encodeURIComponent(LABEL)}` +
      `&sort=created&direction=asc&per_page=100&page=${page}`;
    const response = await fetch(url, gh(token));
    if (!response.ok) {
      res.status(502).json({ error: `GitHub responded ${response.status}.` });
      return;
    }
    const issues: GIssue[] = await response.json();
    for (const issue of issues) {
      if (issue.pull_request) continue;
      const marker = decodeMarker(issue.body);
      if (marker && marker.path === path) annotations.push(adapt(issue, marker));
    }
    if (issues.length < 100) break;
  }

  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
  res.status(200).json({ annotations });
}

function issueBody(path: string, quote: Quote, comment: string) {
  const quoted = quote.exact
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n');
  const marker = encodeMarker({ v: 1, path, ...quote });
  return `${quoted}\n>\n> — [${path}](${SITE}${path})\n\n${comment}\n\n${marker}\n`;
}

function issueTitle(path: string, exact: string) {
  const flat = exact.replace(/\s+/g, ' ').trim();
  const short = flat.length > 40 ? `${flat.slice(0, 40)}…` : flat;
  return `[annotation] ${path} · ${short}`;
}

async function create(req: NextApiRequest, res: NextApiResponse) {
  if (!assertOrigin(req.headers.origin as string, corsOrigin())) {
    res.status(403).json({ error: 'Origin not allowed.' });
    return;
  }

  const body = (req.body || {}) as {
    session?: unknown;
    path?: unknown;
    comment?: unknown;
    quote?: { exact?: unknown; prefix?: unknown; suffix?: unknown };
  };
  const session = str(body.session, 4096, { min: 1 });
  const path = str(body.path, LIMITS.path, { min: 1 });
  const exact = str(body.quote?.exact, LIMITS.exact, { min: 1 });
  const prefix = str(body.quote?.prefix ?? '', LIMITS.context);
  const suffix = str(body.quote?.suffix ?? '', LIMITS.context);
  const comment = str(body.comment, LIMITS.comment, { min: 1 });

  if (
    !session ||
    !path ||
    !PATH_RE.test(path) ||
    exact === null ||
    prefix === null ||
    suffix === null ||
    comment === null ||
    !exact.trim() ||
    !comment.trim()
  ) {
    res.status(400).json({ error: 'Invalid request body.' });
    return;
  }

  let userToken: string;
  try {
    userToken = await decodeState(session, env.encryption_password);
  } catch (error) {
    res.status(401).json({ error: error.message });
    return;
  }

  const whoami = await fetch(GITHUB_USER_API_URL, gh(userToken));
  if (whoami.status === 401) {
    res.status(401).json({ error: 'Invalid session.' });
    return;
  }
  const login = whoami.ok ? ((await whoami.json()) as { login?: string }).login : undefined;
  if (login) {
    const blocked = await rateLimit(userToken, login);
    if (blocked) {
      res.setHeader('Retry-After', String(60));
      res.status(429).json({ error: blocked });
      return;
    }
  }

  const quote = { exact, prefix, suffix };
  const created = await fetch(
    `${GITHUB_REPOS_API_URL}/${REPO}/issues`,
    gh(userToken, {
      method: 'POST',
      body: JSON.stringify({
        title: issueTitle(path, exact),
        body: issueBody(path, quote, comment),
      }),
    }),
  );
  if (!created.ok) {
    const status = created.status === 401 ? 401 : created.status === 403 ? 403 : 502;
    res.status(status).json({ error: `Unable to create the issue (GitHub ${created.status}).` });
    return;
  }
  const issue: GIssue = await created.json();

  let labelled = false;
  try {
    const appToken = await getAppAccessToken(REPO);
    const response = await fetch(
      `${GITHUB_REPOS_API_URL}/${REPO}/issues/${issue.number}/labels`,
      gh(appToken, { method: 'POST', body: JSON.stringify({ labels: [LABEL] }) }),
    );
    labelled = response.ok;
  } catch {
    labelled = false;
  }

  res.status(201).json({ annotation: adapt(issue, quote), labelled });
}

export default async function AnnotationsApi(req: NextApiRequest, res: NextApiResponse) {
  addCorsHeaders(req, res);
  res.setHeader('Vary', 'Origin');

  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
    res.status(204).end();
    return;
  }
  if (req.method === 'POST') {
    await create(req, res);
    return;
  }
  if (req.method === 'GET') {
    await list(req, res);
    return;
  }
  res.setHeader('Allow', 'GET, POST, OPTIONS');
  res.status(405).json({ error: 'Method not allowed.' });
}
