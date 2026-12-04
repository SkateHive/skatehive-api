import { NextRequest, NextResponse } from 'next/server';
import { getLeaderboard } from '@/app/utils/supabase/getLeaderboard';
import { cdnCacheHeaders } from '@/lib/cdn-cache';

export async function GET() {
    console.log("Fetching LEADERBOARD data...");
    try {
        const data = await getLeaderboard();
        return NextResponse.json(data, {
            headers: {
                ...cdnCacheHeaders(500, 86_400)
            }
        });
    } catch (error) {
        console.error('Error fetching data:', error);
        return NextResponse.json({ error: 'Failed to fetch data', details: (error as Error).message }, { status: 500 });
    }
}
