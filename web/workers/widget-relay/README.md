# Master Claude widget relay Worker (Master 1.91)

**Not deployed. Not registered in Claude.** Deploy only on the developer's yes; the full list of outside steps is in
`~/Projects/ps-handover-notes/v191/widget-report.md` ("External steps that remain").

What it does: Claude's custom connectors are remote MCP servers that Anthropic's cloud calls over public HTTPS on port 443.
Master on the Mac keeps one outbound WebSocket here; this Worker passes each MCP call down it and the Mac's answer back. It checks
only that a call carries a well formed bearer key and that the Mac's socket is signed; the Mac checks everything else
(web `src/core/widgetconn.ts`).

- `POST /mcp/<room>`: Claude's MCP client (Streamable HTTP, JSON answers, no SSE, no sessions). `Authorization: Bearer psw_...`.
  The Mac gets only the key's SHA-256. No Mac connected: `503 {"error":"unavailable"}` (the same as Master locked).
- `GET /bridge/<room>`: the Mac's WebSocket, signed with the bridge key (HMAC-SHA256 of the time, method and path).

Nothing is stored: no storage, KV, D1, R2, cache or log line. A call's text is only in memory while it passes through (TLS ends
here, as at any HTTPS host). The only secret, never in a file: `PS_WIDGET_BRIDGE_KEY`.

Tests (no network, no Cloudflare):

```bash
node --test test/relay.test.js
```
