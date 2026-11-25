declare namespace Cloudflare {
  interface Env {
    VOODOO_URL: string;
    OWNER_ID: string;
    OWNER_BYPASS?: string;
    TOAST_PERIOD: `${number}${"s" | "m" | "h" | "d"}`;
  }
}
