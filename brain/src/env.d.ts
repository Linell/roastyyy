declare namespace Cloudflare {
  interface Env {
    VOODOO_URL: string;
    BRAIN_URL: string;
    FRAME_SECRET: string;
    FRAMES: R2Bucket;
    OWNER_ID: string;
    OWNER_BYPASS?: string;
    TOAST_PERIOD: `${number}${"s" | "m" | "h" | "d"}`;
  }
}
