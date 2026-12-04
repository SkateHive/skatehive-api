/** Position after the last post of a page: its created time and permlink. */
export type VideoCursor = { created: string; permlink: string };

// Opaque to clients: base64url of [created ISO, permlink].
export function encodeVideoCursor(post: { created: Date | string; permlink: string }): string {
  const created = new Date(post.created).toISOString();
  return Buffer.from(JSON.stringify([created, post.permlink])).toString('base64url');
}

/** Returns null for anything that is not a cursor we issued. */
export function decodeVideoCursor(raw: string): VideoCursor | null {
  try {
    const value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!Array.isArray(value) || value.length !== 2) return null;
    const [created, permlink] = value;
    if (typeof created !== 'string' || typeof permlink !== 'string') return null;
    if (!permlink || permlink.length > 256 || Number.isNaN(Date.parse(created))) return null;
    return { created, permlink };
  } catch {
    return null;
  }
}

/**
 * Posts read per page. A page is a fixed window of posts, so page N is one
 * query at OFFSET (N-1)*window (or one keyset query after a cursor) and never
 * rescans earlier pages. ~2/3 of community posts carry a video, so 1.5 posts
 * per requested video returns about `limit` videos; a page can hold a few more
 * or fewer, and can be empty while hasNextPage is still true.
 */
export function postsPerPage(limit: number): number {
  return Math.ceil(limit * 1.5);
}

/**
 * Builds the parameterized HAFSQL query + bind params for a page of video
 * posts. Pure (no DB access) so it's unit-testable on its own.
 * `author` is always bound, even when empty — `@author = '' OR c.author =
 * @author` keeps the WHERE clause shape identical (and pagination untouched)
 * whether or not the caller is filtering by author.
 * The page is picked first and only its posts' votes and replies are read
 * (joining every vote before LIMIT made the query several times slower).
 */
export function buildVideoPostsQuery(
  community: string,
  parentPermlink: string,
  author: string,
  limit: number,
  offset: number,
  cursor?: VideoCursor | null,
): { query: string; params: { name: string; value: any }[] } {
  const tagFilter = `{"tags": ["${community}"]}`;

  const query = `
    WITH page AS (
      SELECT
        c.body, c.author, c.permlink, c.title,
        c.created, c.json_metadata AS post_json_metadata,
        c.pending_payout_value, c.total_payout_value
      FROM comments c
      WHERE
        (
          (
            c.parent_author = 'peak.snaps'
            AND c.parent_permlink SIMILAR TO 'snap-container-%'
            AND c.json_metadata @> @tag_filter
          )
          OR c.parent_permlink = @parent_permlink
        )
        AND c.deleted = false
        AND (@author = '' OR c.author = @author)
        ${cursor ? 'AND (c.created, c.permlink) < (@cursor_created, @cursor_permlink)' : ''}
      ORDER BY c.created DESC, c.permlink DESC
      LIMIT @limit
      OFFSET @offset
    )
    SELECT
      p.*,
      (
        SELECT COUNT(*)
        FROM comments ch
        WHERE ch.parent_author = p.author
          AND ch.parent_permlink = p.permlink
          AND ch.deleted = false
      ) AS children,
      COALESCE(
        (
          SELECT json_agg(
            json_build_object(
              'voter', v.voter,
              'weight', v.weight,
              'rshares', v.rshares
            )
          )
          FROM operation_effective_comment_vote_view v
          WHERE v.author = p.author
            AND v.permlink = p.permlink
        ),
        '[]'
      ) AS votes
    FROM page p
    ORDER BY p.created DESC, p.permlink DESC;
  `;

  const params = [
    { name: 'tag_filter', value: tagFilter },
    { name: 'parent_permlink', value: parentPermlink },
    { name: 'author', value: author },
    { name: 'limit', value: limit },
    { name: 'offset', value: offset },
  ];
  // Only bound when used: pg rejects parameters the statement does not reference.
  if (cursor) {
    params.push(
      { name: 'cursor_created', value: cursor.created },
      { name: 'cursor_permlink', value: cursor.permlink },
    );
  }
  return { query, params };
}
