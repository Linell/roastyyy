declare namespace Cloudflare {
  interface Env {
    VOODOO_URL: string;
    BRAIN_URL: string;
    FRAME_SECRET: string;
    FRAMES: R2Bucket;
    OWNER_ID: string;
    OWNER_BYPASS?: string;
    ANTHROPIC_API_KEY: string;
    GOOGLE_CLIENT_ID: string;
    GOOGLE_CLIENT_SECRET: string;
    MCP_TOKEN_KEY: string;
    DB: D1Database;
    TOAST_PERIOD: `${number}${"s" | "m" | "h" | "d"}`;
  }
}
