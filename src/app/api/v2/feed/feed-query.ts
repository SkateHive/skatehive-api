import { HAFSQL_Database } from '@/lib/hafsql_database';

/**
 * One page of community snaps (optionally of one author), newest first, plus
 * the total. Rows keep HAFSQL's raw columns; callers normalize them.
 *
 * The page is picked from hafsql.comments_table by an index bitmap: the GIN
 * index on `tags` AND the btree on parent_author, OR the btree on
 * parent_permlink for the old container. That reads ~6k heap pages for the
 * whole feed (~5.7k snaps) instead of walking every recent Hive comment by
 * `created` (~300k pages for page 1, ~3.5 s on a cold DB). The container prefix
 * is checked with left() on purpose: with LIKE the planner trusts a 1-row
 * estimate and scans all ~190k peak.snaps replies instead.
 * HAFSQL's tags column keeps only the first 12 tags: a snap with hive-173115 after the 12th is missed (clients put it first; 0 of 30,918 diverge).
 * The author filter is wrapped (`|| ''`) so it cannot use the (author, created)
 * index: that index walks every comment of the author (19k for knowhow92,
 * ~7 s cold), while the feed bitmap stays ~9k pages that the main feed keeps hot.
 * The total comes from a window count over the same rows, so no second query.
 * permlink and author break ties: `created` has 1 s precision, and without a
 * total order two same-second snaps can swap across OFFSET pages (one repeats,
 * one is lost). (created, author, permlink) is unique: a permlink is unique only per author.
 */
export async function fetchFeedRows(
  hafDb: HAFSQL_Database,
  community: string,
  parentPermlink: string,
  limit: number,
  offset: number,
  author?: string
): Promise<{ total: number; rows: any[]; headers: string[] }> {
  const where = `
      WHERE
        (
          (
            c.parent_author = 'peak.snaps'
            AND left(c.parent_permlink, 15) = 'snap-container-'
            AND c.tags @> @tags::jsonb
          )
          OR c.parent_permlink = @parent_permlink
        )
        ${author ? "AND c.author || '' = @author" : ''}
        AND c.deleted = false`;
  const query = `
    WITH page AS (
      SELECT c.author, c.permlink, c.created, COUNT(*) OVER () AS total
      FROM hafsql.comments_table c
      ${where}
      ORDER BY c.created DESC, c.permlink DESC, c.author DESC
      LIMIT @limit
      OFFSET @offset
    )
    SELECT
      p.total,
      c.body, c.author, c.permlink, c.parent_author, c.parent_permlink,
      c.created, c.last_edited, c.cashout_time, c.remaining_till_cashout, c.last_payout,
      c.tags, c.category, c.json_metadata AS post_json_metadata, c.root_author, c.root_permlink,
      c.pending_payout_value, c.author_rewards, c.author_rewards_in_hive, c.total_payout_value,
      c.curator_payout_value, c.beneficiary_payout_value, c.total_rshares, c.net_rshares, c.total_vote_weight,
      c.beneficiaries, c.max_accepted_payout, c.percent_hbd, c.allow_votes, c.allow_curation_rewards, c.deleted,
      (
        SELECT COUNT(*)::int
        FROM comments ch
        WHERE ch.parent_author = c.author
          AND ch.parent_permlink = c.permlink
          AND ch.deleted = false
      ) AS children,
      a.json_metadata AS user_json_metadata, a.reputation, a.followers, a.followings,
      (
        SELECT COALESCE(
          json_agg(
            json_build_object(
              'id', v.id,
              'timestamp', v.timestamp,
              'voter', v.voter,
              'weight', v.weight,
              'rshares', v.rshares,
              'total_vote_weight', v.total_vote_weight,
              'pending_payout', v.pending_payout,
              'pending_payout_symbol', v.pending_payout_symbol
            )
          ),
          '[]'
        )
        FROM operation_effective_comment_vote_view v
        WHERE v.author = c.author AND v.permlink = c.permlink
      ) AS votes
    FROM page p
    JOIN comments c ON c.author = p.author AND c.permlink = p.permlink
    LEFT JOIN accounts a ON a.name = c.author
    ORDER BY p.created DESC, p.permlink DESC, p.author DESC;
  `;

  const label = `HAFSQL Feed Query [${Date.now()}]`;
  console.time(label);
  try {
    const filters = [
      { name: 'tags', value: JSON.stringify([community]) },
      { name: 'parent_permlink', value: parentPermlink },
      ...(author ? [{ name: 'author', value: author }] : []),
    ];
    const { rows, headers } = await hafDb.executeQuery(query, [
      ...filters,
      { name: 'limit', value: limit },
      { name: 'offset', value: offset },
    ]);
    let total = rows.length ? parseInt(rows[0].total, 10) : 0;
    // A page past the end has no row to carry the total; count separately (rare) so it stays true.
    if (!rows.length && offset > 0) {
      const counted = await hafDb.executeQuery(`SELECT COUNT(*)::int AS total FROM hafsql.comments_table c ${where}`, filters);
      total = counted.rows[0]?.total ?? 0;
    }
    return {
      total,
      rows: rows.map(({ total: _total, ...row }) => row),
      headers: headers.filter(h => h !== 'total'),
    };
  } finally {
    console.timeEnd(label);
  }
}
