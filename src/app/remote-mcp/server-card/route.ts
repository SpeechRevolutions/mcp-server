import { remoteServerCard } from "@/lib/remote-mcp";

// MCP server card for the transcription server, at /.well-known/mcp/server-card.json on its host.
export const dynamic = "force-static";

export function GET() {
  return new Response(JSON.stringify(remoteServerCard(), null, 2), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" },
  });
}
