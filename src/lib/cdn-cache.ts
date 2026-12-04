/**
 * Vercel CDN cache headers for public routes. The browser always revalidates
 * (max-age=0); only the CDN caches. `stale-while-revalidate` lets the CDN serve
 * an expired copy at once and refresh it in the background: one function run
 * per s-maxage window, the same as a miss, so a longer value does not add cost.
 */
export function cdnCacheHeaders(sMaxAge: number, staleWhileRevalidate: number) {
  const cdn = `s-maxage=${sMaxAge}, stale-while-revalidate=${staleWhileRevalidate}`;
  return {
    'Cache-Control': 'public, max-age=0, must-revalidate',
    'CDN-Cache-Control': cdn,
    'Vercel-CDN-Cache-Control': cdn,
  };
}

/**
 * Offset-paginated lists. Page 1 may be served up to a day stale, but later
 * pages at most an hour: a page much older than the one before it would skip
 * the posts that shifted into its range while scrolling.
 */
export function listCacheHeaders(page: number) {
  return cdnCacheHeaders(300, page <= 1 ? 86_400 : 3_600);
}
