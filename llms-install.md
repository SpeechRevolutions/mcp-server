# Installing the Speech Revolutions MCP server

Use the hosted server. There is nothing to clone or build.

1. Add this entry to the MCP settings (for Cline: `cline_mcp_settings.json`):

   ```json
   {
     "mcpServers": {
       "speech-revolutions": {
         "type": "streamableHttp",
         "url": "https://mcp.speechrevolutions.com/mcp"
       }
     }
   }
   ```

2. Check it works: call `try_example_transcription`. It needs no account and returns an example
   transcript.

3. The first call to any other tool returns 401 and starts an OAuth sign-in in the browser
   (Speech Revolutions account; new accounts get $10 of free credit, no card). If the client
   cannot do OAuth, add a header instead: `"headers": {"Authorization": "Bearer stt_..."}`, with a
   key from https://console.speechrevolutions.com.

## Local alternative (stdio)

Only if a URL-based server is not possible:

```bash
git clone https://github.com/SpeechRevolutions/mcp-server && cd mcp-server && npm install
```

```json
{
  "mcpServers": {
    "speech-revolutions": {
      "command": "npm",
      "args": ["run", "stdio", "--prefix", "/absolute/path/to/mcp-server"],
      "env": { "SPEECHREVOLUTIONS_API_KEY": "stt_..." }
    }
  }
}
```
