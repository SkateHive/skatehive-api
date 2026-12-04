import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// The profile feed must use the same query as /api/v2/feed?author= (page
// first, all snap containers, reply count) and keep its raw row shape.
const queries: { sql: string; inputs: { name: string; value: unknown }[] }[] = [];

vi.mock("@/lib/hafsql_database", () => ({
  HAFSQL_Database: class {
    async executeQuery(sql: string, inputs: { name: string; value: unknown }[] = []) {
      queries.push({ sql, inputs });
      const row = { total: "30", author: "xvlad", permlink: "p", remaining_till_cashout: { days: 3 }, children: "2" };
      return { rows: [row], headers: ["total", "author", "permlink", "remaining_till_cashout", "children"] };
    }
  },
}));

describe("GET /api/v2/feed/[username]", () => {
  it("runs the shared feed query for the author and returns raw rows", async () => {
    const { GET } = await import("./route");
    const res = await GET(new NextRequest("http://localhost/api/v2/feed/xvlad?limit=10&page=2"), {
      params: Promise.resolve({ username: "xvlad" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(queries).toHaveLength(1);
    expect(queries[0].sql).toMatch(/WITH page AS/);
    expect(queries[0].inputs).toEqual(
      expect.arrayContaining([
        { name: "author", value: "xvlad" },
        { name: "limit", value: 10 },
        { name: "offset", value: 10 },
      ])
    );
    // Raw rows: the site's ClaimRewards reads remaining_till_cashout as an object.
    expect(body.data).toEqual([
      { author: "xvlad", permlink: "p", remaining_till_cashout: { days: 3 }, children: "2" },
    ]);
    expect(body.headers).toEqual(["author", "permlink", "remaining_till_cashout", "children"]);
    expect(body.pagination).toMatchObject({ total: 30, totalPages: 3, currentPage: 2, hasNextPage: true });
  });
});
