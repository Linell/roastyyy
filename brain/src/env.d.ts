declare namespace Cloudflare {
  interface Env {
    BRAIN_URL: string;
    FRAME_SECRET: string;
    FRAMES: R2Bucket;
    ANTHROPIC_API_KEY: string;
    GOOGLE_CLIENT_ID: string;
    GOOGLE_CLIENT_SECRET: string;
    MCP_TOKEN_KEY: string;
    DB: D1Database;
    VAPID_PUBLIC_KEY: string;
    VAPID_PRIVATE_KEY: string;
    VAPID_SUBJECT: string;
    BREW_PERIOD: `${number}${"s" | "m" | "h" | "d"}`;
  }
}
