import { protectedResourceMetadata } from "@/lib/remote-mcp";

// RFC 9728 metadata for the MCP server, served on its host at
// /.well-known/oauth-protected-resource/mcp and /.well-known/oauth-protected-resource (middleware).
export const dynamic = "force-static";

export function GET() {
  return Response.json(protectedResourceMetadata(), {
    headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=3600" },
  });
}
