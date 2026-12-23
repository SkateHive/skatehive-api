import { describe, expect, it } from "vitest";
import { isAllowedInstagramMediaUrl, toOwnIpfsGateway } from "./mediaValidation";

describe("isAllowedInstagramMediaUrl", () => {
  it("allows each of the known gateway hosts over https", () => {
    expect(isAllowedInstagramMediaUrl("https://images.hive.blog/x.jpg")).toBe(true);
    expect(isAllowedInstagramMediaUrl("https://files.peakd.com/x.jpg")).toBe(true);
    expect(isAllowedInstagramMediaUrl("https://ipfs.skatehive.app/ipfs/abc")).toBe(true);
  });

  it("rejects http even for an otherwise-allowed host", () => {
    expect(isAllowedInstagramMediaUrl("http://images.hive.blog/x.jpg")).toBe(false);
  });

  it("rejects a host not on the allow-list", () => {
    expect(isAllowedInstagramMediaUrl("https://evil.example.com/x.jpg")).toBe(false);
  });

  it("rejects a garbage URL instead of throwing", () => {
    expect(isAllowedInstagramMediaUrl("not a url")).toBe(false);
  });
});

describe("toOwnIpfsGateway", () => {
  it("moves Pinata gateway links to our gateway, keeping the CID and path", () => {
    expect(toOwnIpfsGateway("https://gateway.pinata.cloud/ipfs/abc")).toBe("https://ipfs.skatehive.app/ipfs/abc");
    expect(toOwnIpfsGateway("https://lime-x.mypinata.cloud/ipfs/abc/v.mp4?x=1")).toBe("https://ipfs.skatehive.app/ipfs/abc/v.mp4?x=1");
  });

  it("leaves other URLs alone", () => {
    expect(toOwnIpfsGateway("https://ipfs.skatehive.app/ipfs/abc")).toBe("https://ipfs.skatehive.app/ipfs/abc");
    expect(toOwnIpfsGateway("https://images.hive.blog/x.jpg")).toBe("https://images.hive.blog/x.jpg");
  });

  it("makes an old Pinata link pass validation, and a bare Pinata host does not", () => {
    expect(isAllowedInstagramMediaUrl(toOwnIpfsGateway("https://gateway.pinata.cloud/ipfs/abc"))).toBe(true);
    expect(isAllowedInstagramMediaUrl("https://gateway.pinata.cloud/ipfs/abc")).toBe(false);
  });
});
