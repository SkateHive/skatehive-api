/**
 * Base URL of the Pinata-compatible pinning API. Defaults to Skatehive's own
 * IPFS node (https://pin.skatehive.app, same pinFileToIPFS / pinList /
 * testAuthentication API and auth headers as Pinata). Set PINATA_API_BASE to
 * point elsewhere, e.g. https://api.pinata.cloud for a fork.
 *
 * Separate from PINATA_API_URL, which /api/v2/createpost already reads as a
 * full endpoint URL.
 */
export const PINATA_API_BASE = (process.env.PINATA_API_BASE || 'https://pin.skatehive.app').replace(/\/+$/, '');

/**
 * Scheme + host of PINATA_API_BASE only (no userinfo, path or query), for
 * places whose URL is shown publicly, such as /api/status.
 */
export const PINATA_API_ORIGIN = (() => {
  try {
    return new URL(PINATA_API_BASE).origin;
  } catch {
    return 'https://pin.skatehive.app';
  }
})();
