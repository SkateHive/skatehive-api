import { describe, expect, it } from "vitest";
import { cdnCacheHeaders, listCacheHeaders } from "./cdn-cache";

describe("cdn cache headers", () => {
  it("caches only on the CDN, with the same value for both CDN headers", () => {
    const h = cdnCacheHeaders(500, 86_400);
    expect(h["Cache-Control"]).toBe("public, max-age=0, must-revalidate");
    expect(h["CDN-Cache-Control"]).toBe("s-maxage=500, stale-while-revalidate=86400");
    expect(h["Vercel-CDN-Cache-Control"]).toBe(h["CDN-Cache-Control"]);
  });

  it("lets page 1 go a day stale but later pages only an hour", () => {
    expect(listCacheHeaders(1)["CDN-Cache-Control"]).toBe("s-maxage=300, stale-while-revalidate=86400");
    expect(listCacheHeaders(2)["CDN-Cache-Control"]).toBe("s-maxage=300, stale-while-revalidate=3600");
    expect(listCacheHeaders(40)["CDN-Cache-Control"]).toBe("s-maxage=300, stale-while-revalidate=3600");
  });
});
