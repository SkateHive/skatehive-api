import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const fetchAndStoreAllData = vi.fn();
vi.mock("@/app/utils/dataManager", () => ({ fetchAndStoreAllData }));
vi.mock("@/app/utils/hive/hiveUtils", () => ({ logWithColor: () => {} }));

const { GET, POST } = await import("./route");

const url = "https://api.skatehive.app/api/leaderboard";
const post = (headers: Record<string, string> = {}) =>
  new NextRequest(url, { method: "POST", headers, body: JSON.stringify({ community: "skatehive" }) });

describe("legacy /api/leaderboard recompute", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    fetchAndStoreAllData.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("rejects anonymous GET and POST without recomputing", async () => {
    expect((await GET(new NextRequest(url))).status).toBe(401);
    expect((await POST(post())).status).toBe(401);
    expect(fetchAndStoreAllData).not.toHaveBeenCalled();
  });

  it("checks the secret before reading the POST body", async () => {
    const empty = new NextRequest(url, { method: "POST" });
    const noCommunity = new NextRequest(url, { method: "POST", body: "{}" });
    expect((await POST(empty)).status).toBe(401);
    expect((await POST(noCommunity)).status).toBe(401);
    expect(fetchAndStoreAllData).not.toHaveBeenCalled();
  });

  it("rejects a wrong secret", async () => {
    const res = await GET(new NextRequest(url, { headers: { authorization: "Bearer nope" } }));
    expect(res.status).toBe(401);
    expect(fetchAndStoreAllData).not.toHaveBeenCalled();
  });

  it("recomputes with the cron secret", async () => {
    const res = await GET(new NextRequest(url, { headers: { authorization: "Bearer s3cret" } }));
    expect(res.status).toBe(200);
    expect((await POST(post({ "x-cron-secret": "s3cret" }))).status).toBe(200);
    expect(fetchAndStoreAllData).toHaveBeenCalledTimes(2);
  });

  it("fails closed when CRON_SECRET is not set", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(new NextRequest(url))).status).toBe(500);
    expect(fetchAndStoreAllData).not.toHaveBeenCalled();
  });
});
