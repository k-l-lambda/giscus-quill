import { readFileSync } from 'fs';
import { join } from 'path';

/*
 * The landing page at pages/index.tsx renders the README: the text before
 * `<!-- configuration -->` becomes the body of a demo comment, and the block up
 * to `<!-- end -->` is followed by the "try it out" heading. Anything after
 * `<!-- end -->` is not rendered.
 *
 * This deployment replaced the README with its own, which has neither marker,
 * and dropped the 34 translated copies. Both used to be fatal at build time
 * (an ENOENT per locale, then a split of undefined), so the parsing here treats
 * a missing marker as "no configuration block" instead of an error.
 */

const CONFIG_MARKER = '<!-- configuration -->';
const END_MARKER = '<!-- end -->';

export interface ReadmeSections {
  /** Rendered as the demo comment body. */
  before: string;
  /** Prepended to the "try it out" heading; empty when there is no block. */
  after: string;
}

export function splitReadme(readme: string): ReadmeSections {
  const config = readme.indexOf(CONFIG_MARKER);
  if (config === -1) return { before: readme, after: '' };

  const end = readme.indexOf(END_MARKER, config);
  const after = end === -1 ? '' : readme.slice(config + CONFIG_MARKER.length, end).trim();

  return { before: readme.slice(0, config), after };
}

/**
 * Reads `README<localeSuffix>.md`, falling back to English when that locale's
 * translation does not exist.
 */
export function readReadme(localeSuffix: string): string {
  const candidates =
    localeSuffix === '' ? ['README.md'] : [`README${localeSuffix}.md`, 'README.md'];

  for (const name of candidates) {
    try {
      return readFileSync(join(process.cwd(), name), 'utf-8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  throw new Error('README.md is missing; pages/index.tsx renders it at build time.');
}
