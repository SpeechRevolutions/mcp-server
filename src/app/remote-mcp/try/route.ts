import { serve } from "@/lib/remote-mcp-http";

/**
 * POST https://mcp.speechrevolutions.com/mcp/try: kept as an alias of /mcp, which now behaves the
 * same (sign-in only when a real tool is called). Connectors added during the 2026-12-13 test use it.
 */

export const dynamic = "force-dynamic";

export function POST(req: Request) {
  return serve(req);
}

export { DELETE, GET, OPTIONS } from "@/lib/remote-mcp-http";
