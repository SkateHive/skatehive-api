import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const broadcastComment = vi.fn(async () => {});
let takenByOther = false;

vi.mock("@/lib/userbase/session", () => ({ resolveUserbaseUserId: async () => "user-1" }));
vi.mock("@/lib/userbase/safeUser", () => ({ getSafeUserIdentifier: () => "safe" }));
vi.mock("@/lib/userbase/posting", () => ({
  resolveSigner: async () => ({ author: "skateuser", key: "k", usingDefault: true }),
  broadcastComment: (...a: unknown[]) => broadcastComment(...(a as [])),
  recordSoftPost: async () => {},
  sharedPermlinkTakenByOther: async () => takenByOther,
}));

const comment = (extra: Record<string, unknown>) =>
  new NextRequest("http://localhost/api/userbase/hive/comment", {
    method: "POST",
    body: JSON.stringify({ parent_author: "", parent_permlink: "hive-173115", body: "hi", ...extra }),
    headers: { "content-type": "application/json" },
  });

describe("POST /api/userbase/hive/comment on the shared account", () => {
  afterEach(() => broadcastComment.mockClear());

  it("refuses a permlink that belongs to another user's post", async () => {
    takenByOther = true;
    const { POST } = await import("./route");
    const res = await POST(comment({ permlink: "someone-elses-post" }));
    expect(res.status).toBe(403);
    expect(broadcastComment).not.toHaveBeenCalled();
  });

  it("allows editing the user's own post", async () => {
    takenByOther = false;
    const { POST } = await import("./route");
    expect((await POST(comment({ permlink: "my-post" }))).status).toBe(200);
  });

  it("generates a permlink when none is sent", async () => {
    takenByOther = true;
    const { POST } = await import("./route");
    const res = await POST(comment({}));
    expect(res.status).toBe(200);
    expect(broadcastComment).toHaveBeenCalled();
  });
});
