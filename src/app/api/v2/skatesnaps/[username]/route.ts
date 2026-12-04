/*
  Username Feed 
 */
import { NextRequest, NextResponse } from 'next/server';
import { HAFSQL_Database } from '@/lib/hafsql_database';
import { normalizePost } from '../../feed/helpers';
import { dealiasSoftPosts } from '@/lib/soft-posts';
import { listCacheHeaders } from '@/lib/cdn-cache';
import { fetchFeedRows } from '../../feed/feed-query';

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
        const { searchParams } = new URL(request.url);

        // Get pagination parameters from URL
        const page = Math.max(1, Number(searchParams.get('page')) || Number(DEFAULT_PAGE));
        const limit = Math.max(1, Number(searchParams.get('limit')) || Number(DEFAULT_FEED_LIMIT));
        const offset = (page - 1) * limit;

        const { total, rows: hafRows } = await fetchFeedRows(db, COMMUNITY, PARENT_PERMLINK, limit, offset, username);

        const rows = hafRows.map(row => normalizePost(row, 'haf'));
        const dealiasedRows = await dealiasSoftPosts(rows);

        // Calculate pagination metadata
        const totalPages = Math.ceil(total / limit);
        const hasNextPage = page < totalPages;
        const hasPrevPage = page > 1;

        return NextResponse.json(
            {
                success: true,
                data: dealiasedRows,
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
                    ...listCacheHeaders(page)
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