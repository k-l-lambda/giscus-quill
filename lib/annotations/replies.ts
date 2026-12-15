/*
 * Follow-up replies on an annotation issue.
 *
 * An annotation is a GitHub issue whose body starts with a blockquote of the
 * selected text. Replies live in the issue's comment thread, and the page shows
 * them under the annotation, so the discussion does not need a trip to GitHub.
 *
 * `body_html` arrives already sanitised by GitHub, so it is inserted as HTML on
 * the page; only the issue body loses its leading quote (the page already shows
 * the quoted text by highlighting it). A reply keeps its own leading quote,
 * because a reader there may be quoting the annotation on purpose.
 */

export interface GitHubComment {
  id: number;
  html_url: string;
  user: { login: string; avatar_url: string; html_url: string } | null;
  created_at: string;
  updated_at: string;
  body_html?: string;
}

export interface Reply {
  id: number;
  url: string;
  author: { login: string; avatarUrl: string; url: string };
  createdAt: string;
  updatedAt: string;
  bodyHTML: string;
}

/** Replies shown per annotation; the rest stay on GitHub behind the link. */
export const MAX_REPLIES = 30;

/** Comments GitHub returns per page, the maximum it allows. */
export const COMMENTS_PER_PAGE = 100;

/**
 * The comments page that holds the newest replies. Issue comments are only
 * listable oldest first, so a long thread is read from its last page.
 */
export function newestCommentsPage(commentCount: number, perPage = COMMENTS_PER_PAGE): number {
  if (!Number.isFinite(commentCount) || commentCount <= 0) return 1;
  return Math.max(1, Math.ceil(commentCount / perPage));
}

const GHOST = {
  login: 'ghost',
  avatarUrl: 'https://github.githubassets.com/images/gravatars/gravatar-user-420.png',
  url: 'https://github.com/ghost',
};

/** Drops the blockquote an annotation issue body starts with. */
export function stripQuotedBody(bodyHTML = ''): string {
  return bodyHTML.replace(/^\s*<blockquote>[\s\S]*?<\/blockquote>\s*/, '');
}

/**
 * Shapes an issue's comments for the page: oldest first, at most `limit`.
 * When a thread is longer than the limit the newest replies are kept, since
 * they are the ones continuing the conversation.
 */
export function adaptReplies(
  comments: GitHubComment[] | null | undefined,
  limit = MAX_REPLIES,
): Reply[] {
  if (!Array.isArray(comments)) return [];
  const sorted = comments
    .filter((c) => c && typeof c.id === 'number')
    .slice()
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id);
  const kept = limit > 0 && sorted.length > limit ? sorted.slice(-limit) : sorted;
  return kept.map((c) => ({
    id: c.id,
    url: c.html_url || '',
    author: c.user
      ? { login: c.user.login, avatarUrl: c.user.avatar_url, url: c.user.html_url }
      : GHOST,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
    bodyHTML: c.body_html || '',
  }));
}
