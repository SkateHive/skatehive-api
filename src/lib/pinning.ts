/**
 * Base URL of the Pinata-compatible pinning API. Defaults to Pinata; set
 * PINATA_API_BASE=https://pin.skatehive.app to pin on Skatehive's own IPFS node
 * (same pinFileToIPFS / pinList / testAuthentication API, same auth headers).
 *
 * Separate from PINATA_API_URL, which /api/v2/createpost already reads as a
 * full endpoint URL.
 */
export const PINATA_API_BASE = (process.env.PINATA_API_BASE || 'https://api.pinata.cloud').replace(/\/+$/, '');

/**
 * Scheme + host of PINATA_API_BASE only (no userinfo, path or query), for
 * places whose URL is shown publicly, such as /api/status.
 */
export const PINATA_API_ORIGIN = (() => {
  try {
    return new URL(PINATA_API_BASE).origin;
  } catch {
    return 'https://api.pinata.cloud';
  }
})();
