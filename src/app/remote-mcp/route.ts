import { serve } from "@/lib/remote-mcp-http";

/** POST https://mcp.speechrevolutions.com/mcp (middleware rewrites that host's /mcp here). See lib/remote-mcp-http.ts. */

export const dynamic = "force-dynamic";

export function POST(req: Request) {
  return serve(req);
}

export { DELETE, GET, OPTIONS } from "@/lib/remote-mcp-http";
