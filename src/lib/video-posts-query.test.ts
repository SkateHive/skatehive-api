import { describe, expect, it } from "vitest";
import { buildVideoPostsQuery, decodeVideoCursor, encodeVideoCursor } from "./video-posts-query";

function paramMap(params: { name: string; value: any }[]) {
  return Object.fromEntries(params.map((p) => [p.name, p.value]));
}

describe("buildVideoPostsQuery", () => {
  it("filters on c.author and binds the given handle when author is provided", () => {
    const { query, params } = buildVideoPostsQuery("hive-173115", "", "tonyhawk", 20, 0);

    expect(query).toContain("c.author = @author");
    expect(paramMap(params).author).toBe("tonyhawk");
  });

  it("leaves every post unfiltered by author when none is given (empty string param)", () => {
    const { query, params } = buildVideoPostsQuery("hive-173115", "", "", 20, 0);

    expect(query).toContain("@author = ''");
    expect(paramMap(params).author).toBe("");
  });

  it("keeps limit/offset pagination params unchanged whether or not author is set", () => {
    const withoutAuthor = paramMap(buildVideoPostsQuery("hive-173115", "", "", 20, 40).params);
    const withAuthor = paramMap(buildVideoPostsQuery("hive-173115", "", "tonyhawk", 20, 40).params);

    expect(withoutAuthor.limit).toBe(20);
    expect(withoutAuthor.offset).toBe(40);
    expect(withAuthor.limit).toBe(20);
    expect(withAuthor.offset).toBe(40);
  });
});

describe("video cursor", () => {
  it("round-trips created + permlink and accepts the Date pg returns", () => {
    const raw = encodeVideoCursor({ created: new Date("2026-09-01T12:34:56Z"), author: "tonyhawk", permlink: "snap-abc" });
    expect(decodeVideoCursor(raw)).toEqual({ created: "2026-09-01T12:34:56.000Z", author: "tonyhawk", permlink: "snap-abc" });
  });

  it("rejects anything it did not issue", () => {
    const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    expect(decodeVideoCursor("not-base64-json")).toBeNull();
    expect(decodeVideoCursor(enc({ created: "2026-09-01", permlink: "x" }))).toBeNull();
    expect(decodeVideoCursor(enc(["not a date", "a", "x"]))).toBeNull();
    expect(decodeVideoCursor(enc(["2026-09-01T00:00:00", "a", "x"]))).toBeNull(); // no zone: ambiguous instant
    expect(decodeVideoCursor(enc(["2026-09-01T00:00:00Z", "x"]))).toBeNull(); // old 2-field format
    expect(decodeVideoCursor(enc(["2026-09-01T00:00:00Z", "a", ""]))).toBeNull();
    expect(decodeVideoCursor(enc(["2026-09-01T00:00:00Z", "a", 5]))).toBeNull();
    expect(decodeVideoCursor(enc(["2026-02-30T12:00:00Z", "a", "x"]))).toBeNull(); // rolls over in Date.parse, 500 in Postgres
    expect(decodeVideoCursor(enc(["2026-04-31T12:00:00.123Z", "a", "x"]))).toBeNull();
    expect(decodeVideoCursor(enc(["2028-02-29T12:00:00.123Z", "a", "x"]))).not.toBeNull(); // leap day is real
    expect(decodeVideoCursor(enc(["0000-01-01T00:00:00Z", "a", "x"]))).toBeNull(); // no year 0 in Postgres
  });

  it("adds the keyset condition and binds its params only when a cursor is given", () => {
    const plain = buildVideoPostsQuery("hive-173115", "", "", 30, 0);
    expect(plain.query).not.toContain("@cursor_created");
    expect(paramMap(plain.params)).not.toHaveProperty("cursor_created");

    const withCursor = buildVideoPostsQuery("hive-173115", "", "", 30, 0, { created: "2026-09-01T00:00:00.000Z", author: "a", permlink: "p" });
    expect(withCursor.query).toContain("(c.created, c.author, c.permlink) < (@cursor_created::timestamptz, @cursor_author, @cursor_permlink)");
    expect(paramMap(withCursor.params)).toMatchObject({ cursor_created: "2026-09-01T00:00:00.000Z", cursor_author: "a", cursor_permlink: "p" });
  });

  it("picks the page before reading votes", () => {
    const { query } = buildVideoPostsQuery("hive-173115", "", "", 30, 0);
    const pageCte = query.slice(query.indexOf("WITH page AS"), query.indexOf("FROM page p"));
    expect(pageCte).toMatch(/LIMIT @limit\s+OFFSET @offset/);
    expect(query.indexOf("operation_effective_comment_vote_view")).toBeGreaterThan(query.indexOf("LIMIT @limit"));
    expect(query).not.toMatch(/GROUP BY/);
  });
});
