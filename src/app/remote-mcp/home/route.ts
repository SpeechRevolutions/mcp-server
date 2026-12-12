import { MCP_RESOURCE, PRM_URL, TOOLS } from "@/lib/remote-mcp";

// What a person or agent sees at https://mcp.speechrevolutions.com/.
export const dynamic = "force-static";

export function GET() {
  const body = `# Speech Revolutions MCP server

Transcribe audio and video from Claude, ChatGPT, Cursor and other MCP clients: transcripts with word timestamps, language detection and optional speaker labels, billed to your Speech Revolutions account.

- Server URL (Streamable HTTP): ${MCP_RESOURCE}
- Sign-in: OAuth 2.1 with your Speech Revolutions account (metadata: ${PRM_URL}). An API key also works: \`Authorization: Bearer <key>\`.
- Setup guide: https://docs.speechrevolutions.com/mcp/
- Pricing: https://www.speechrevolutions.com/pricing.md

## Tools

${TOOLS.map((t) => `- \`${t.name}\`: ${t.description}`).join("\n")}
`;
  return new Response(body, { headers: { "Content-Type": "text/markdown; charset=utf-8" } });
}
