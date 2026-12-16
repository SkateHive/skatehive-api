import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const broadcastVote = vi.fn(async () => {});
let usingDefault = true;

vi.mock("@/lib/userbase/session", () => ({ resolveUserbaseUserId: async () => "user-1" }));
vi.mock("@/lib/userbase/safeUser", () => ({ getSafeUserIdentifier: () => "safe" }));
vi.mock("@/lib/userbase/posting", () => ({
  resolveSigner: async () => ({ author: usingDefault ? "skateuser" : "alice", key: "k", usingDefault }),
  broadcastVote: (...a: unknown[]) => broadcastVote(...(a as [])),
  recordSoftVote: async () => {},
}));

const vote = (weight: number) =>
  new NextRequest("http://localhost/api/userbase/hive/vote", {
    method: "POST",
    body: JSON.stringify({ author: "bob", permlink: "p", weight }),
    headers: { "content-type": "application/json" },
  });

describe("POST /api/userbase/hive/vote", () => {
  afterEach(() => broadcastVote.mockClear());

  it("refuses a downvote from the shared account", async () => {
    usingDefault = true;
    const { POST } = await import("./route");
    const res = await POST(vote(-10000));
    expect(res.status).toBe(403);
    expect(broadcastVote).not.toHaveBeenCalled();
  });

  it("allows an upvote from the shared account", async () => {
    usingDefault = true;
    const { POST } = await import("./route");
    expect((await POST(vote(10000))).status).toBe(200);
  });

  it("allows a downvote from the user's own account", async () => {
    usingDefault = false;
    const { POST } = await import("./route");
    expect((await POST(vote(-5000))).status).toBe(200);
  });
});
