/*
  Username Feed
 */
import { NextRequest, NextResponse } from 'next/server';
import { HAFSQL_Database } from '@/lib/hafsql_database';
import { cdnCacheHeaders } from '@/lib/cdn-cache';
import { fetchFeedRows } from '../feed-query';

const db = new HAFSQL_Database();

const DEFAULT_PAGE = Number(process.env.DEFAULT_PAGE) || 1;
const DEFAULT_FEED_LIMIT = Number(process.env.DEFAULT_FEED_LIMIT) || 25;
const COMMUNITY = process.env.MY_COMMUNITY_CATEGORY || 'hive-173115';
const PARENT_PERMLINK = process.env.PARENT_PERMLINK || '';

export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ username: string }> }
) {
    console.log("Fetching USER FEED data...");
    try {
        const { username } = await params;
        const searchParams = request.nextUrl.searchParams;

        const page = Math.max(1, Number(searchParams.get('page')) || DEFAULT_PAGE);
        const limit = Math.max(1, Number(searchParams.get('limit')) || DEFAULT_FEED_LIMIT);
        const offset = (page - 1) * limit;

        // Same query as /api/v2/feed?author=. Rows stay raw (not normalizePost):
        // the site reads fields like remaining_till_cashout from them.
        const { total, rows, headers } = await fetchFeedRows(db, COMMUNITY, PARENT_PERMLINK, limit, offset, username);

        // Calculate pagination metadata
        const totalPages = Math.ceil(total / limit);
        const hasNextPage = page < totalPages;
        const hasPrevPage = page > 1;

        return NextResponse.json(
            {
                success: true,
                data: rows,
                headers: headers,
                pagination: {
                    total,
                    totalPages,
                    currentPage: page,
                    limit,
                    hasNextPage,
                    hasPrevPage,
                    nextPage: hasNextPage ? page + 1 : null,
                    prevPage: hasPrevPage ? page - 1 : null
                }
            },
            {
                status: 200,
                headers: {
                    ...cdnCacheHeaders(300, 3_600)
                }
            }
        );
    } catch (error) {
        return NextResponse.json(
            {
                success: false,
                code: 'Failed to fetch data',
                error
            },
            { status: 500 }
        );
    }
}
