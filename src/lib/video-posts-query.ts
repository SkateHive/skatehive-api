/**
 * Position after the last post of a page. (created, author, permlink) is
 * unique: a permlink is unique only per author.
 */
export type VideoCursor = { created: string; author: string; permlink: string };

// Opaque to clients: base64url of [created ISO, author, permlink].
export function encodeVideoCursor(post: { created: Date | string; author: string; permlink: string }): string {
  const created = new Date(post.created).toISOString();
  return Buffer.from(JSON.stringify([created, post.author, post.permlink])).toString('base64url');
}

/** Returns null for anything that is not a cursor we issued. */
export function decodeVideoCursor(raw: string): VideoCursor | null {
  try {
    const value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!Array.isArray(value) || value.length !== 3) return null;
    const [created, author, permlink] = value;
    if (typeof created !== 'string' || typeof author !== 'string' || typeof permlink !== 'string') return null;
    if (!author || author.length > 16 || !permlink || permlink.length > 256) return null;
    // Only a full ISO instant with Z: compared as timestamptz, it means the same moment on any server timezone.
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(created) || Number.isNaN(Date.parse(created))) return null;
    // Date.parse rolls 2026-02-30 over to March; Postgres rejects it (500), so the calendar date must round-trip.
    if (new Date(created).toISOString().slice(0, 10) !== created.slice(0, 10)) return null;
    if (created < '2016') return null; // before Hive; year 0000 does not exist in Postgres
    return { created, author, permlink };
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
        ${cursor ? 'AND (c.created, c.author, c.permlink) < (@cursor_created::timestamptz, @cursor_author, @cursor_permlink)' : ''}
      ORDER BY c.created DESC, c.author DESC, c.permlink DESC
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
    ORDER BY p.created DESC, p.author DESC, p.permlink DESC;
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
      { name: 'cursor_author', value: cursor.author },
      { name: 'cursor_permlink', value: cursor.permlink },
    );
  }
  return { query, params };
}
