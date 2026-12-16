/**
 * The same MCP server over stdio, for clients that start a local process and for Glama's build
 * checks. It reuses handle() from the hosted server, so the tools, prompts and replies are the
 * ones https://mcp.speechrevolutions.com/mcp serves.
 *
 * Messages are newline-delimited JSON-RPC on stdin and stdout; logs go to stderr. The API key
 * comes from SPEECHREVOLUTIONS_API_KEY. Without one the handshake, the tool and prompt lists and
 * try_example_transcription still work; other tools return an error telling you to set the key.
 */
import { createInterface } from "node:readline";
import { handle, type Rpc } from "./lib/remote-mcp";

const key = process.env.SPEECHREVOLUTIONS_API_KEY ?? "";

// Every reply is one line on stdout, the only thing stdout is used for.
const send = (msg: object) => process.stdout.write(`${JSON.stringify(msg)}\n`);

async function onLine(line: string) {
  if (!line.trim()) return;
  let body: unknown;
  try {
    body = JSON.parse(line);
  } catch {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }
  // No HTTP here, so the envelope headers the HTTP transport checks are absent.
  const ctx = { key, headers: new Headers(), maxWait: 300, notify: send };
  const messages = (Array.isArray(body) ? body : [body]) as Rpc[];
  for (const msg of messages) {
    const reply = await handle(msg, ctx);
    if (reply) send(reply);
  }
}

// Requests run concurrently, like separate HTTP calls; replies carry their ids.
createInterface({ input: process.stdin }).on("line", (line) => {
  onLine(line).catch((e) => console.error(e));
});

console.error(`Speech Revolutions MCP server on stdio${key ? "" : " (no SPEECHREVOLUTIONS_API_KEY: only try_example_transcription will run)"}`);
