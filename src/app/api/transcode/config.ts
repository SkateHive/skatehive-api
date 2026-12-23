// Shared configuration for transcode services.
// All servers run the same SkateHive video-transcoder codebase.
// transcode.skatehive.app is the OVH server (pins to the Skatehive IPFS node);
// its nginx forwards /macmini/* and /oracle/* to the old Oracle ingress, which
// reaches the Mac Mini over a private, supervised tunnel (no Tailscale Funnel).
// Measured 2026-12-22, 34 MB 1080p clip, ffmpeg time: OVH 11.8 s, Mac Mini 7.6 s, Oracle 146 s.
// IMPORTANT: video blobs should upload directly to transcoder hosts. Do not route
// normal uploads through API functions; body limits cause 413s before the
// transcoder sees the file.
export const TRANSCODE_SERVICES = [
  {
    priority: 1,
    name: 'OVH (Primary)',
    healthUrl: 'https://transcode.skatehive.app/healthz',
    transcodeUrl: 'https://transcode.skatehive.app/transcode'
  },
  {
    priority: 2,
    name: 'Mac Mini M4 (Secondary)',
    healthUrl: 'https://transcode.skatehive.app/macmini/video/healthz',
    transcodeUrl: 'https://transcode.skatehive.app/macmini/video/transcode'
  },
  {
    priority: 3,
    name: 'Oracle (Tertiary)',
    healthUrl: 'https://transcode.skatehive.app/oracle/healthz',
    transcodeUrl: 'https://transcode.skatehive.app/oracle/transcode'
  }
];

// F3 (server-side video thumbnails): the transcoder's POST /thumbnail
// endpoint on the Mac Mini service, guarded by a shared secret
// header. Safe to default to production like TRANSCODE_SERVICES above —
// this endpoint is meant to always be live.
export const THUMBNAIL_SERVICE_URL =
  process.env.THUMBNAIL_SERVICE_URL || 'https://transcode.skatehive.app/macmini/video/thumbnail';

// Spotmap admin images (thumbnail_small for spot photos hosted off the Hive
// CDN): the transcoder's POST /image-thumbnail endpoint, guarded by the SAME
// shared secret as the video-thumbnail work above (THUMBNAIL_SHARED_SECRET,
// one constant, both endpoints).
//
// No default URL, deliberately: unlike THUMBNAIL_SERVICE_URL and
// TRANSCODE_SERVICES (safe to point at production by default), generation
// should stay OFF until someone explicitly wires it up. An unset
// IMAGE_THUMBNAIL_SERVICE_URL means resolveSmallThumbnail's transcoder path
// silently no-ops (falls through to "not resolved yet") rather than firing
// requests at a guessed host.
export const IMAGE_THUMBNAIL_SERVICE_URL = process.env.IMAGE_THUMBNAIL_SERVICE_URL || '';

// Shared by both endpoints above. Fails closed either way: an empty secret
// never matches what a caller sends, since both call sites also require
// THUMBNAIL_SHARED_SECRET itself to be truthy (see video-thumbnails.ts,
// spotmap-thumbnails.ts, and the transcoder's own check).
export const THUMBNAIL_SHARED_SECRET = process.env.THUMBNAIL_SHARED_SECRET || '';

export interface ServiceConfig {
  priority: number;
  name: string;
  healthUrl: string;
  transcodeUrl: string;
}

export interface ServiceStatus extends ServiceConfig {
  isHealthy: boolean;
  responseTime?: number;
  capacity?: {
    active: number;
    max: number;
    available: number;
  };
  error?: string;
  lastChecked: string;
}
