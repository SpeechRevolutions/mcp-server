# Speech Revolutions MCP server

[![SpeechRevolutions/mcp-server MCP server](https://glama.ai/mcp/servers/SpeechRevolutions/mcp-server/badges/score.svg)](https://glama.ai/mcp/servers/SpeechRevolutions/mcp-server)

The source of the hosted MCP server at **`https://mcp.speechrevolutions.com/mcp`**: speech-to-text
from Claude, ChatGPT, Cursor and other MCP clients. Transcripts come back with word timestamps,
language detection and optional speaker labels, billed to your Speech Revolutions account.

To use it, add the server URL to your MCP client and sign in. Setup for each client:
https://docs.speechrevolutions.com/mcp/

## Install

**Claude Code** (plugin):

```
/plugin install speech-revolutions --marketplace SpeechRevolutions/mcp-server
```

Or add the server directly: `claude mcp add --transport http speech-revolutions https://mcp.speechrevolutions.com/mcp`

**Gemini CLI** (extension): `gemini extensions install https://github.com/SpeechRevolutions/mcp-server`

**Cursor, ChatGPT, Claude.ai and other clients**: add `https://mcp.speechrevolutions.com/mcp` as a
remote MCP server. Steps per client: https://docs.speechrevolutions.com/mcp/

The first tool call that needs your account opens a sign-in; `try_example_transcription` works without one.

## What it does

It is a thin layer over the public REST API (`https://api.speechrevolutions.com`). Each tool call
is forwarded to the API with the caller's own credential; the server stores nothing.

| Tool | What it does |
|---|---|
| `transcribe_audio_url` | Transcribe a public audio or video URL and return the transcript |
| `submit_transcription_job` | Start a job for a URL and return its id without waiting |
| `create_upload_link` | Make an upload link for a local file |
| `complete_upload` | Start transcribing a file once it is uploaded |
| `check_job` | A job's status |
| `get_transcript` | A finished job's transcript, as readable text or raw JSON |
| `list_jobs` | Your recent jobs |

Prompts: `meeting_notes` and `quote_finder`.

**Sign-in.** OAuth 2.1, with `https://console.speechrevolutions.com` as the authorization server.
The access token it issues is an ordinary API key, so billing, limits and revocation work as they
do for direct API use. An API key also works: `Authorization: Bearer <key>`. A request without a
credential can connect, list the tools and prompts, and call `try_example_transcription`; a call
to any other tool gets HTTP 401 with a `WWW-Authenticate` header that points at the
protected-resource metadata, which is what starts the sign-in in MCP clients.

**Transport.** Stateless Streamable HTTP, written without an MCP SDK. A `tools/call` from a client
that accepts `text/event-stream` gets progress notifications while it waits.

## Layout

| Path | Serves |
|---|---|
| `src/lib/remote-mcp.ts` | The server: tools, prompts, the REST calls, JSON-RPC handling |
| `src/app/remote-mcp/route.ts` | `POST /mcp` (and `/mcp/try`, an alias) |
| `src/lib/remote-mcp-http.ts` | Origin check, the 401 that starts OAuth, JSON or SSE reply |
| `src/app/remote-mcp/prm/route.ts` | `/.well-known/oauth-protected-resource` (RFC 9728) |
| `src/app/remote-mcp/server-card/route.ts` | `/.well-known/mcp/server-card.json` |
| `src/app/remote-mcp/home/route.ts` | `/`: a short description |
| `src/middleware.ts` | Maps the public paths above to those routes |

In production these files run inside the Speech Revolutions website (Next.js), which serves them
on the `mcp.speechrevolutions.com` host. This repository is kept in sync with that copy.

## Run it locally

Needs Node 18.18 or later. These commands point it at the sandbox (test mode), which needs no
account: it takes the public key `stt_test_example` and returns example transcripts.

```bash
npm install
export SR_API_BASE=https://test-api.speechrevolutions.com
export REMOTE_MCP_ORIGIN=http://localhost:3010
npm run build
npm start
```

In another terminal:

```bash
# The tool list is public
curl -s http://localhost:3010/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

# Everything else needs a key
curl -s http://localhost:3010/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json' \
  -H 'Authorization: Bearer stt_test_example' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"transcribe_audio_url","arguments":{"audio_url":"https://www.speechrevolutions.com/sample.mp3"}}}'
```

| Variable | Default |
|---|---|
| `SR_API_BASE` | `https://api.speechrevolutions.com` |
| `REMOTE_MCP_ORIGIN` | `https://mcp.speechrevolutions.com` |
| `CONSOLE_PUBLIC_URL` | `https://console.speechrevolutions.com` (the authorization server) |

Set them before `npm run build`: the metadata routes are built once, with the values in place at
build time.

## Run it over stdio

The same tools as a local process, for clients that launch a command instead of connecting to a URL:

```bash
npm install
SPEECHREVOLUTIONS_API_KEY=stt_... npm run stdio
```

As a client entry: `{"command": "npm", "args": ["run", "stdio", "--prefix", "/path/to/mcp-server"], "env": {"SPEECHREVOLUTIONS_API_KEY": "stt_..."}}`.
Without a key, `try_example_transcription` still works. Set `SR_API_BASE=https://test-api.speechrevolutions.com`
and the key `stt_test_example` to try every tool against the sandbox.

## On Glama

The server's [Glama listing](https://glama.ai/mcp/servers/SpeechRevolutions/mcp-server) lets you
browse its tools and quality score, and try it in the browser with the
[MCP Inspector](https://glama.ai/mcp/inspector) before installing anything.

## Links

- Docs: https://docs.speechrevolutions.com/mcp/
- API reference: https://docs.speechrevolutions.com/api-reference/
- A local (stdio) MCP server ships in the Node SDK: `npx speechrevolutions mcp`
  ([node-sdk](https://github.com/SpeechRevolutions/node-sdk))

## License

MIT
