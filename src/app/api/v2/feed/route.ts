import { NextRequest, NextResponse } from 'next/server';
import { HAFSQL_Database } from '@/lib/hafsql_database';
import { normalizePost, Comment } from './helpers';
import { dealiasSoftPosts } from '@/lib/soft-posts';
import { listCacheHeaders } from '@/lib/cdn-cache';
import { fetchFeedRows } from './feed-query';

const hafDb = new HAFSQL_Database();

// Module-level cache (limited effectiveness in Vercel)
const cache: Map<string, { total?: number; rows?: Comment[]; timestamp: number }> = new Map();
const cacheTTL = 300000; // 5 minutes, the same as the CDN s-maxage

function cleanupCache() {
  const now = Date.now();
  for (const [key, value] of cache.entries()) {
    if (now - value.timestamp > cacheTTL) {
      cache.delete(key);
    }
  }
}

const DEFAULT_PAGE = Number(process.env.DEFAULT_PAGE) || 1;
const DEFAULT_FEED_LIMIT = Number(process.env.DEFAULT_FEED_LIMIT) || 25;
const PARENT_PERMLINK = process.env.PARENT_PERMLINK || '';

async function fetchFeedData(
  hafDb: HAFSQL_Database,
  community: string,
  parentPermlink: string,
  limit: number,
  offset: number,
  author?: string
): Promise<{ total: number; rows: Comment[] }> {
  const { total, rows } = await fetchFeedRows(hafDb, community, parentPermlink, limit, offset, author);
  const dealiasedRows = await dealiasSoftPosts(rows.map(row => normalizePost(row, 'haf')));
  return { total, rows: dealiasedRows };
}

export async function GET(request: NextRequest) {
  console.log('Fetching FEED data...');

  const { searchParams } = new URL(request.url);
  const COMMUNITY = searchParams.get('community_code') || process.env.MY_COMMUNITY_CATEGORY || 'hive-173115';
  const author = searchParams.get('author') || undefined;
  const page = Math.max(1, Number(searchParams.get('page')) || DEFAULT_PAGE);
  const limit = Math.max(1, Number(searchParams.get('limit')) || DEFAULT_FEED_LIMIT);
  const offset = (page - 1) * limit;

  let resultsRows: Comment[] = [];
  let total = 0;

  try {
    console.log(`🔗 Active HAFSQL connections: ${hafDb.getActiveConnections()}`);
    cleanupCache();

    const cacheKey = `feed:${COMMUNITY}:${PARENT_PERMLINK}:${author || 'all'}:${page}:${limit}`;
    const cached = cache.get(cacheKey);

    if (cached) {
      resultsRows = cached.rows || [];
      total = cached.total || 0;
      console.log('📁 Using cached rows:', { rowCount: resultsRows.length });
    } else {
      console.log('Cache miss, fetching data synchronously');
      const feedData = await fetchFeedData(hafDb, COMMUNITY, PARENT_PERMLINK, limit, offset, author);
      total = feedData.total;
      resultsRows = feedData.rows;
      cache.set(cacheKey, { total, rows: resultsRows, timestamp: Date.now() });
    }

    console.log('✅ Returning response to client');
    return NextResponse.json({
      success: true,
      data: resultsRows,
      pagination: {
        currentPage: page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasNextPage: page * limit < total,
        hasPrevPage: page > 1,
        nextPage: page * limit < total ? page + 1 : null,
        prevPage: page > 1 ? page - 1 : null,
      },
    }, {
      status: 200,
      headers: {
        ...listCacheHeaders(page),
      },
    });

  } catch (hafError) {
    console.error('⚠️ Failed to fetch data from HAFSQL:', {
      error: hafError,
      activeConnections: hafDb.getActiveConnections(),
    });
    return NextResponse.json({
      success: false,
      data: [],
      pagination: {
        currentPage: page,
        limit,
        total: 0,
        totalPages: 0,
        hasNextPage: false,
        hasPrevPage: false,
        nextPage: null,
        prevPage: null,
      },
    }, { status: 500 });
  }
}