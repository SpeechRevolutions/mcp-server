import {
  checkKey,
  credential,
  handle,
  httpStatusFor,
  MCP_ORIGIN,
  precheck,
  type Rpc,
  wwwAuthenticate,
} from "@/lib/remote-mcp";

/**
 * POST https://mcp.speechrevolutions.com/mcp (middleware rewrites that host's /mcp here).
 * The server itself lives in lib/remote-mcp.ts; this is the HTTP edge: origin guard, the 401
 * that starts OAuth (a lone tools/list or prompts/list is public), and the choice between a JSON reply and an SSE stream.
 *
 * A tools/call from a client that accepts text/event-stream is answered as a stream: progress
 * notifications while transcribe_audio_url waits, and a comment every 15 s so the load
 * balancer's 60 s idle timeout never cuts a long wait. A JSON-only client gets at most a 45 s
 * wait and, past it, the job id to fetch later.
 */

export const dynamic = "force-dynamic";

// Served on the MCP host only (and locally), so the OAuth resource it names is the URL in use.
function wrongHost(req: Request): boolean {
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(":")[0];
  return !(host === new URL(MCP_ORIGIN).hostname || host === "localhost" || host === "127.0.0.1");
}

/*
 * Origin check the transport spec asks for (DNS rebinding). Rebinding endangers servers on a
 * private network that trust whoever reaches them; this one is public and every call carries a
 * token, with no cookie a hostile page could ride on. So any https origin is served (browser
 * clients such as web inspectors and agents need that), plus local development; plain-http
 * origins elsewhere are refused. Server-side clients send no Origin and are unaffected.
 */
const ALLOWED_ORIGIN = /^https:\/\/[a-z0-9.-]+(:\d+)?$|^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

const HEADERS = {
  // Discovery: the catalog this server is listed in (ARD v0.91 link relation), as on the docs MCP.
  Link: '<https://www.speechrevolutions.com/.well-known/ard.json>; rel="ard"',
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, X-API-Key, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Mcp-Method, Mcp-Name",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
  "Cache-Control": "no-store",
};

function text(body: string, status: number, extra: Record<string, string> = {}) {
  return new Response(body, { status, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8", ...extra } });
}

function unauthorized(error?: string) {
  return Response.json(
    { error: error ?? "unauthorized", error_description: "Sign in with Speech Revolutions (OAuth), or send Authorization: Bearer <API key>." },
    { status: 401, headers: { ...HEADERS, "WWW-Authenticate": wwwAuthenticate(error) } },
  );
}

export async function POST(req: Request) {
  if (wrongHost(req)) return text("Not found\n", 404);
  const origin = req.headers.get("origin");
  if (origin && !ALLOWED_ORIGIN.test(origin)) return text("Forbidden origin\n", 403);

  const key = credential(req);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    if (!key) return unauthorized();
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400, headers: HEADERS });
  }

  /*
   * The tool and prompt lists are public (they are in the docs and the registry listing), so a
   * lone tools/list or prompts/list is answered without a credential: directories and scanners
   * can grade the tools without signing in. Everything else, initialize included, still gets
   * the 401 that starts OAuth, so connecting a client works exactly as before.
   */
  if (!key) {
    const lone = !Array.isArray(body) ? (body as Rpc | null) : null;
    if (lone && (lone.method === "tools/list" || lone.method === "prompts/list")) {
      const reply = await handle(lone, { key: "", headers: req.headers, maxWait: 0 });
      if (reply) return Response.json(reply, { status: httpStatusFor(reply), headers: HEADERS });
    }
    return unauthorized();
  }
  const valid = await checkKey(key);
  if (valid === "invalid") return unauthorized("invalid_token");
  const batch = Array.isArray(body);
  const messages = (batch ? body : [body]) as Rpc[];
  if (batch && messages.length === 0) {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } }, { status: 400, headers: HEADERS });
  }

  const accept = req.headers.get("accept") ?? "";
  const single = !batch ? messages[0] : null;
  const stream = /text\/event-stream/i.test(accept) && single?.method === "tools/call";

  if (!stream) {
    const ctx = { key, headers: req.headers, maxWait: 45 };
    const replies = (await Promise.all(messages.map((m) => handle(m, ctx)))).filter((r): r is object => r !== null);
    if (!replies.length) return new Response(null, { status: 202, headers: HEADERS });
    const status = batch ? 200 : httpStatusFor(replies[0]);
    return Response.json(batch ? replies : replies[0], { status, headers: HEADERS });
  }

  const rejected = precheck(single!, req.headers);
  if (rejected) return Response.json(rejected, { status: httpStatusFor(rejected), headers: HEADERS });

  const enc = new TextEncoder();
  const sse = new ReadableStream({
    async start(controller) {
      const send = (msg: object) => controller.enqueue(enc.encode(`event: message\ndata: ${JSON.stringify(msg)}\n\n`));
      const ping = setInterval(() => controller.enqueue(enc.encode(": keep-alive\n\n")), 15_000);
      try {
        const reply = await handle(single!, { key, headers: req.headers, maxWait: 300, notify: send });
        if (reply) send(reply);
      } finally {
        clearInterval(ping);
        controller.close();
      }
    },
  });
  return new Response(sse, {
    headers: { ...HEADERS, "Content-Type": "text/event-stream", "X-Accel-Buffering": "no" },
  });
}

// No server-to-client stream and no sessions: the transport allows 405 for both.
export function GET(req: Request) {
  if (wrongHost(req)) return text("Not found\n", 404);
  return text(
    `This is the Speech Revolutions MCP server (Streamable HTTP). POST JSON-RPC here. Sign-in: OAuth, see ${MCP_ORIGIN}/.well-known/oauth-protected-resource/mcp\n`,
    405,
    { Allow: "POST, OPTIONS" },
  );
}

export function DELETE(req: Request) {
  if (wrongHost(req)) return text("Not found\n", 404);
  return text("Stateless server: there is no session to end.\n", 405, { Allow: "POST, OPTIONS" });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: HEADERS });
}
