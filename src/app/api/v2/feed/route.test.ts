import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// The community feed must pick the page BEFORE joining votes: joining every
// vote of every snap and grouping before LIMIT took ~50s and returned 500.
const queries: { sql: string; inputs: { name: string; value: unknown }[] }[] = [];

vi.mock("@/lib/hafsql_database", () => ({
  HAFSQL_Database: class {
    getActiveConnections() {
      return 0;
    }
    async executeQuery(sql: string, inputs: { name: string; value: unknown }[] = []) {
      queries.push({ sql, inputs });
      if (sql.includes("WITH page AS")) {
        return { rows: [{ total: "42", author: "a", permlink: "p", created: "2026-01-01T00:00:00Z", votes: [] }], headers: [] };
      }
      return { rows: [], headers: [] };
    }
  },
}));
vi.mock("@/lib/soft-posts", () => ({ dealiasSoftPosts: async (rows: unknown[]) => rows }));

describe("GET /api/v2/feed", () => {
  it("limits the page before looking up votes, replies and accounts", async () => {
    const { GET } = await import("./route");
    const res = await GET(new NextRequest("http://localhost/api/v2/feed?limit=10&page=2"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.pagination).toMatchObject({ currentPage: 2, limit: 10, total: 42, hasNextPage: true });
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).not.toHaveProperty("total");

    // One query per request: the total is a window count of the page query,
    // and nothing re-runs it in the background after the response.
    await new Promise((r) => setTimeout(r, 10));
    expect(queries).toHaveLength(1);

    const main = queries.find((q) => q.sql.includes("WITH page AS"));
    expect(main, "main query uses a page CTE").toBeTruthy();
    const sql = main!.sql;
    const pageCte = sql.slice(sql.indexOf("WITH page AS"), sql.indexOf("SELECT", sql.indexOf(")\n    SELECT")));
    // LIMIT/OFFSET live inside the page CTE, which reads comments only.
    expect(pageCte).toMatch(/LIMIT @limit\s+OFFSET @offset/);
    expect(pageCte).not.toMatch(/operation_effective_comment_vote_view|accounts/);
    // No full-community aggregate: votes come from a per-row subquery.
    expect(sql).not.toMatch(/GROUP BY/);
    expect(sql).not.toMatch(/SIMILAR TO/);
    // The tag filter goes through the GIN-indexed tags column, and the
    // container prefix stays out of the index condition (see feed-query.ts).
    expect(pageCte).toMatch(/c\.tags @> @tags::jsonb/);
    expect(pageCte).toMatch(/COUNT\(\*\) OVER \(\)/);
    // A total order keeps OFFSET pages stable: created is per second, and
    // (created, author, permlink) is unique. Both the page and the outer join keep it.
    expect(pageCte).toMatch(/ORDER BY c\.created DESC, c\.permlink DESC, c\.author DESC/);
    expect(sql).toMatch(/ORDER BY p\.created DESC, p\.permlink DESC, p\.author DESC/);
    expect(pageCte).not.toMatch(/LIKE/);
    // pg returns COUNT (bigint) as text; clients do children + 1.
    expect(sql).toMatch(/SELECT COUNT\(\*\)::int\s+FROM comments ch/);
    expect(main!.inputs).toEqual(
      expect.arrayContaining([
        { name: "limit", value: 10 },
        { name: "offset", value: 10 },
        { name: "tags", value: '["hive-173115"]' },
      ])
    );
  });
});
