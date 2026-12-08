import { NextRequest, NextResponse, after } from 'next/server';
import { HAFSQL_Database } from '@/lib/hafsql_database';
import { extractVideosFromPost, VideoEntry } from '@/lib/video-extraction';
import { resolveThumbnails } from '@/lib/video-thumbnails';
import {
  buildVideoPostsQuery,
  decodeVideoCursor,
  encodeVideoCursor,
  postsPerPage,
  type VideoCursor,
} from '@/lib/video-posts-query';
import { normalizeHafVotes } from '@/app/api/v2/feed/helpers';
import { cdnCacheHeaders, listCacheHeaders } from '@/lib/cdn-cache';

const hafDb = new HAFSQL_Database();

// pendingCover: a cover is being looked up for the first time (see resolveThumbnails).
type VideoPage = { videos: VideoEntry[]; hasMore: boolean; nextCursor: string | null; pendingCover: boolean };

// Short TTL so new posts appear quickly (60s vs feed's 5min)
const cache: Map<string, { data: VideoPage; timestamp: number; ttl: number }> = new Map();
const CACHE_TTL = 60_000; // 1 minute
// A page with a cover still being looked up (after()) is kept briefly, so the cover shows up soon.
const PENDING_COVER_TTL = 10_000;

function cleanupCache() {
  const now = Date.now();
  for (const [key, value] of cache.entries()) {
    if (now - value.timestamp > value.ttl) {
      cache.delete(key);
    }
  }
}

// Errors must not be cached by the CDN.
const NO_STORE = { 'Cache-Control': 'no-store' };

const PARENT_PERMLINK = process.env.PARENT_PERMLINK || '';

/**
 * One page = one query over a fixed window of posts (see postsPerPage): after
 * `cursor` when given, else at OFFSET (page-1)*window. Every video in those
 * posts is returned, so no page rescans or skips the ones before it.
 */
async function fetchVideos(
  community: string,
  parentPermlink: string,
  author: string,
  limit: number,
  page: number,
  cursor: VideoCursor | null,
): Promise<VideoPage> {
  const window = postsPerPage(limit);
  const offset = cursor ? 0 : (page - 1) * window;
  const { query, params } = buildVideoPostsQuery(community, parentPermlink, author, window, offset, cursor);
  const { rows } = await hafDb.executeQuery(query, params);

  const videos = rows.flatMap(row => extractVideosFromPost({ ...row, votes: normalizeHafVotes(row.votes) }));
  const hasMore = rows.length === window;
  const last = rows[rows.length - 1];

  // Resolve thumbnails: metadata/body (already set) -> our cache -> Pinata -> transcoder.
  // Pinata and the transcoder run after the response is sent.
  let pendingCover = false;
  const resolvedVideos = await resolveThumbnails(videos, after, () => { pendingCover = true; });

  return { videos: resolvedVideos, hasMore, nextCursor: hasMore ? encodeVideoCursor(last) : null, pendingCover };
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const community = searchParams.get('community_code') || process.env.MY_COMMUNITY_CATEGORY || 'hive-173115';
  const author = (searchParams.get('author') || '').trim().toLowerCase();
  const page = Math.max(1, Number(searchParams.get('page')) || 1);
  const limit = Math.min(50, Math.max(1, Number(searchParams.get('limit')) || 20));
  const rawCursor = searchParams.get('cursor');
  // A present but empty ?cursor= is invalid too; it must not fall back to page numbers under a cursor cache key.
  const cursor = rawCursor !== null ? decodeVideoCursor(rawCursor) : null;
  const emptyPagination = { currentPage: page, limit, hasNextPage: false, nextPage: null, nextCursor: null };

  if (rawCursor !== null && !cursor) {
    return NextResponse.json(
      { success: false, error: 'Invalid cursor', data: [], pagination: emptyPagination },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    cleanupCache();

    const cacheKey = `videos:${community}:${author}:${rawCursor ?? page}:${limit}`;
    const cached = cache.get(cacheKey);

    let result: VideoPage;
    if (cached) {
      result = cached.data;
      console.log(`[videos] cache hit: ${cacheKey}, ${result.videos.length} videos`);
    } else {
      console.log(`[videos] cache miss: ${cacheKey}`);
      result = await fetchVideos(community, PARENT_PERMLINK, author, limit, page, cursor);
      cache.set(cacheKey, { data: result, timestamp: Date.now(), ttl: result.pendingCover ? PENDING_COVER_TTL : CACHE_TTL });
    }

    return NextResponse.json({
      success: true,
      data: result.videos,
      pagination: {
        currentPage: page,
        limit,
        hasNextPage: result.hasMore,
        // With a cursor, page is ignored, so a page number would point elsewhere.
        nextPage: result.hasMore && !cursor ? page + 1 : null,
        // Keyset position of the next page: pass back as ?cursor= (then page is ignored).
        nextCursor: result.nextCursor,
      },
    }, {
      status: 200,
      // A pending cover gets 10 s so it shows up soon; a cursor page is never page 1, so it gets the shorter stale window.
      headers: result.pendingCover ? cdnCacheHeaders(10, 10) : listCacheHeaders(cursor ? 2 : page),
    });

  } catch (error) {
    console.error('[videos] Failed to fetch:', error);
    return NextResponse.json({
      success: false,
      data: [],
      pagination: emptyPagination,
    }, { status: 500, headers: NO_STORE });
  }
}
