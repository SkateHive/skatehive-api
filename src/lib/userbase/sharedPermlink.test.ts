import { afterEach, describe, expect, it, vi } from "vitest";
import { makeFakeSupabase } from "@/test/fakeSupabase";

async function load(rows: Array<{ user_id: string }>, onchain: Record<string, unknown> | null) {
  const supabase = makeFakeSupabase({ userbase_soft_posts: [{ data: rows, error: null }] });
  vi.doMock("@/app/utils/supabase/supabaseClient", () => ({ supabaseAdmin: supabase }));
  vi.doMock("@/app/utils/hive/hiveUtils", () => ({
    HiveClient: {
      database: {
        call: async () =>
          onchain
            ? { author: "skateuser", json_metadata: JSON.stringify(onchain) }
            : { author: "" },
      },
    },
  }));
  vi.doMock("./safeUser", () => ({ getSafeUserIdentifier: (id: string) => `safe-${id}` }));
  vi.resetModules();
  const mod = await import("./posting");
  return { fn: mod.sharedPermlinkTakenByOther, supabase };
}

describe("sharedPermlinkTakenByOther", () => {
  afterEach(() => {
    vi.doUnmock("@/app/utils/supabase/supabaseClient");
    vi.doUnmock("@/app/utils/hive/hiveUtils");
    vi.doUnmock("./safeUser");
  });

  it("new permlink is free", async () => {
    const { fn } = await load([], null);
    expect(await fn("u1", "skateuser", "p")).toBe(false);
  });

  it("the first attribution row decides the owner", async () => {
    const { fn, supabase } = await load([{ user_id: "u2" }], null);
    expect(await fn("u1", "skateuser", "p")).toBe(true);
    expect(supabase.calls).toContainEqual({
      table: "userbase_soft_posts",
      method: "order",
      args: ["created_at", { ascending: true }],
    });
  });

  it("owner keeps edit access", async () => {
    const { fn } = await load([{ user_id: "u1" }], null);
    expect(await fn("u1", "skateuser", "p")).toBe(false);
  });

  it("without attribution, the on-chain safe id proves ownership", async () => {
    const { fn } = await load([], { skatehive_user: "safe-u1" });
    expect(await fn("u1", "skateuser", "p")).toBe(false);
  });

  it("without attribution, someone else's post is refused", async () => {
    const { fn } = await load([], { skatehive_user: "safe-u2" });
    expect(await fn("u1", "skateuser", "p")).toBe(true);
    const { fn: fn2 } = await load([], {});
    expect(await fn2("u1", "skateuser", "p")).toBe(true);
  });
});
