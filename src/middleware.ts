import { NextResponse, type NextRequest } from "next/server";

/*
 * The public paths of the MCP host and the routes that serve them. In production the website's
 * middleware does the same for requests to mcp.speechrevolutions.com; here every host gets them.
 */
const PATHS: Record<string, string> = {
  "/": "/remote-mcp/home",
  "/mcp": "/remote-mcp",
  "/mcp/try": "/remote-mcp/try",
  "/.well-known/oauth-protected-resource": "/remote-mcp/prm",
  "/.well-known/oauth-protected-resource/mcp": "/remote-mcp/prm",
  "/.well-known/mcp/server-card.json": "/remote-mcp/server-card",
  "/.well-known/mcp": "/remote-mcp/server-card",
};

export function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname.replace(/\/+$/, "") || "/";
  const target = PATHS[path];
  if (target) return NextResponse.rewrite(new URL(target, req.url));
  if (path.startsWith("/remote-mcp")) return NextResponse.next();
  return new NextResponse("Not found. The MCP endpoint is /mcp\n", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

export const config = {
  matcher: ["/((?!_next/).*)"],
};
