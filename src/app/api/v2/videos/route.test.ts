import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { decodeVideoCursor, encodeVideoCursor } from "@/lib/video-posts-query";

// Every page must cost one query: page N reads its own window of posts
// (OFFSET, or keyset after a cursor) instead of rescanning from the top.
const queries: { sql: string; inputs: { name: string; value: any }[] }[] = [];
let rowsToReturn: any[] = [];

vi.mock("@/lib/hafsql_database", () => ({
  HAFSQL_Database: class {
    async executeQuery(sql: string, inputs: { name: string; value: any }[] = []) {
      queries.push({ sql, inputs });
      return { rows: rowsToReturn, headers: [] };
    }
  },
}));
const resolveThumbnails = vi.fn(async (videos: unknown[], _defer?: unknown, _onFirstLookup?: () => void) => videos);
vi.mock("@/lib/video-thumbnails", () => ({ resolveThumbnails }));
// Real after() needs a request scope that calling GET() directly lacks.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));

function post(i: number) {
  return {
    author: "tonyhawk",
    permlink: `snap-${i}`,
    title: "",
    body: `<iframe src="https://ipfs.skatehive.app/ipfs/bafybeivideo${i}"></iframe>`,
    created: new Date(Date.UTC(2026, 8, 1) - i * 60_000),
    post_json_metadata: "{}",
    pending_payout_value: "0.000 HBD",
    total_payout_value: "0.000 HBD",
    children: "0",
    votes: [],
  };
}

const param = (name: string) => Object.fromEntries(queries[0].inputs.map((p) => [p.name, p.value]))[name];

async function get(qs: string) {
  const { GET } = await import("./route");
  const res = await GET(new NextRequest(`http://localhost/api/v2/videos?${qs}`));
  return { status: res.status, headers: res.headers, body: await res.json() };
}

describe("GET /api/v2/videos", () => {
  beforeEach(() => {
    queries.length = 0;
    rowsToReturn = [];
    resolveThumbnails.mockImplementation(async (videos: unknown[]) => videos);
  });

  it("reads page N with one query at its own offset", async () => {
    rowsToReturn = Array.from({ length: 30 }, (_, i) => post(i));
    const { status, body } = await get("page=8&limit=20");

    expect(status).toBe(200);
    expect(queries).toHaveLength(1);
    expect(param("limit")).toBe(30);
    expect(param("offset")).toBe(7 * 30);
    expect(body.data).toHaveLength(30);
    expect(body.pagination).toMatchObject({ currentPage: 8, limit: 20, hasNextPage: true, nextPage: 9 });
    expect(decodeVideoCursor(body.pagination.nextCursor)).toEqual({
      created: post(29).created.toISOString(),
      author: "tonyhawk",
      permlink: "snap-29",
    });
  });

  it("continues after a cursor with offset 0 and ends when the window is not full", async () => {
    rowsToReturn = [post(40), post(41)];
    const cursor = encodeVideoCursor(post(39));
    const { body } = await get(`cursor=${cursor}&limit=20&page=3`);

    expect(queries).toHaveLength(1);
    expect(param("offset")).toBe(0);
    expect(param("cursor_permlink")).toBe("snap-39");
    expect(body.data.map((v: any) => v.permlink)).toEqual(["snap-40", "snap-41"]);
    expect(body.pagination).toMatchObject({ hasNextPage: false, nextPage: null, nextCursor: null });
  });

  it("rejects a cursor it did not issue without querying", async () => {
    const { status, body } = await get("cursor=garbage");

    expect(status).toBe(400);
    expect(queries).toHaveLength(0);
    expect(body).toMatchObject({ success: false, data: [] });
  });

  it("rejects a present but empty cursor instead of serving page 1 for every page", async () => {
    const { status } = await get("cursor=&page=2");
    expect(status).toBe(400);
    expect(queries).toHaveLength(0);
  });

  it("caches a page with a pending cover only briefly", async () => {
    rowsToReturn = [post(200)];
    resolveThumbnails.mockImplementationOnce(async (videos: any[], _defer?: unknown, onFirstLookup?: () => void) => {
      onFirstLookup?.();
      return videos.map((v) => ({ ...v, thumbnailUrl: null }));
    });
    const pending = await get("page=1&limit=9");
    expect(pending.headers.get("CDN-Cache-Control")).toBe("s-maxage=10, stale-while-revalidate=10");

    // No cover and none coming soon (e.g. the transcoder gave up): the normal window.
    resolveThumbnails.mockImplementationOnce(async (videos: any[]) => videos.map((v) => ({ ...v, thumbnailUrl: null })));
    const ready = await get("page=1&limit=11");
    expect(ready.headers.get("CDN-Cache-Control")).toBe("s-maxage=300, stale-while-revalidate=86400");
  });

  it("hands cover generation to after() instead of awaiting it", async () => {
    rowsToReturn = [post(100)];
    await get("page=1&limit=7");
    const { after } = await import("next/server");
    expect(resolveThumbnails).toHaveBeenLastCalledWith(expect.any(Array), after, expect.any(Function));
  });

  it("caches page 1 for a day stale, later and cursor pages for an hour, errors never", async () => {
    rowsToReturn = [post(1)];
    // Covers resolved: a pending cover would get the 10 s window instead. limit=13 is
    // used by no other test, so the route's in-memory cache cannot answer for this mock.
    resolveThumbnails.mockImplementation(async (videos: any[]) => videos.map((v) => ({ ...v, thumbnailUrl: "https://x/c.jpg" })));
    const cdn = async (qs: string) => (await get(qs)).headers.get("CDN-Cache-Control");

    expect(await cdn("page=1&limit=13")).toBe("s-maxage=300, stale-while-revalidate=86400");
    expect(await cdn("page=2&limit=13")).toBe("s-maxage=300, stale-while-revalidate=3600");
    expect(await cdn(`cursor=${encodeVideoCursor(post(0))}&limit=13`)).toBe("s-maxage=300, stale-while-revalidate=3600");

    const bad = await get("cursor=garbage");
    expect(bad.headers.get("Cache-Control")).toBe("no-store");
    expect(bad.headers.get("CDN-Cache-Control")).toBeNull();
  });
});
