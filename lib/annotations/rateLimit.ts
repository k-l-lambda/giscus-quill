/*
 * Posting limits for annotations, per GitHub account.
 *
 * The minute limit is an in-process burst guard: it only covers one serverless
 * instance and is lost on a cold start, so it stops accidental double submits,
 * not a determined abuser. The hour limit is counted from GitHub itself, so it
 * holds across instances and restarts.
 */

export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;

export interface Limits {
  perHour: number;
  perMinute: number;
}

export interface RateLimiter {
  /** Returns an error message when the user must wait, or null to proceed. */
  check(login: string, now: number): Promise<string | null>;
}

export function createRateLimiter(
  limits: Limits,
  /** Number of issues the user opened in the trailing hour, or null if unknown. */
  hourlyCount: (login: string) => Promise<number | null>,
): RateLimiter {
  const recent = new Map<string, number[]>();

  return {
    async check(login, now) {
      const stamps = (recent.get(login) || []).filter((at) => now - at < MINUTE);
      if (stamps.length >= limits.perMinute) {
        recent.set(login, stamps);
        return 'Too many annotations. Wait a minute and try again.';
      }

      const count = await hourlyCount(login);
      if (count !== null && count >= limits.perHour) {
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
    },
  };
}
