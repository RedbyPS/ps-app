#!/usr/bin/env node
// Master Claude widget connector, the way in for Claude Desktop and Claude Code on this Mac (Master 1.91): a stdio MCP server that
// passes each JSON-RPC line to Master's private Unix socket and Master's answer back. It has no tools of its own: the ONE tool schema
// and every rule are in Master (web core/widgetconn.ts), the same ones the phone widget's relay reaches.
//
// It never touches the AI task API: not 127.0.0.1:47836, not ~/.config/ps/api-key. It needs its own connector key, made in
// Master (Settings, Claude widget, Claude on this Mac, New key for this Mac), given as the environment variable PS_WIDGET_KEY.
// No network: a Unix socket only. Nothing is written to disk; nothing but a short reason goes to stderr (never a key or body).
//
// Claude Code:    claude mcp add ps-tasks --env PS_WIDGET_KEY=<key> -- node /path/to/ps-widget-mcp.mjs
// Claude Desktop: claude_desktop_config.json, "mcpServers": {"ps-tasks": {"command": "node", "args": ["/path/to/ps-widget-mcp.mjs"],
//                 "env": {"PS_WIDGET_KEY": "<key>"}}}
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const KEY_RE = /^psw_[A-Za-z0-9_-]{43}$/;
const MAX_LINE = 16 * 1024;
const WAIT_MS = 15_000;
const key = process.env.PS_WIDGET_KEY ?? "";
// PS_WIDGET_SOCKET is for the tests only; Master itself always uses this path.
const sock = process.env.PS_WIDGET_SOCKET || path.join(os.homedir(), "Library", "Application Support", "PS", "widget", "mcp.sock");

if (!KEY_RE.test(key)) {
  process.stderr.write("ps-widget-mcp: set PS_WIDGET_KEY to a key from Master, Settings, Claude widget.\n");
  process.exit(2);
}

const ERRORS = {
  401: [-32002, "Master refused the connector key. Make a new one in Master, Settings, Claude widget."],
  503: [-32001, "Master is locked, closed or not set up for Claude on this Mac."],
};
const rpcError = (id, status) => {
  const [code, message] = ERRORS[status] ?? [-32600, "Master could not take that request."];
  return { jsonrpc: "2.0", id, error: { code, message } };
};
const idOf = (line) => { try { const o = JSON.parse(line); return o && typeof o === "object" && !Array.isArray(o) && "method" in o && "id" in o ? o.id : undefined; } catch { return null; } };

/** One call: one line to Master, one line back. Any trouble is 503 (fails closed). */
function ask(body) {
  return new Promise((resolve) => {
    let buf = "", done = false;
    const finish = (r) => { if (!done) { done = true; c.destroy(); resolve(r); } };
    const c = net.createConnection(sock);
    c.setEncoding("utf8");
    c.setTimeout(WAIT_MS, () => finish({ status: 503, body: null }));
    c.on("connect", () => c.write(JSON.stringify({ key, body }) + "\n"));
    c.on("data", (d) => {
      buf += d;
      if (buf.length > 512 * 1024) return finish({ status: 503, body: null });
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      try { const o = JSON.parse(buf.slice(0, nl)); finish(Number.isInteger(o.status) ? o : { status: 503, body: null }); } catch { finish({ status: 503, body: null }); }
    });
    c.on("error", () => finish({ status: 503, body: null }));
    c.on("end", () => finish({ status: 503, body: null }));
  });
}

const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
let lane = Promise.resolve();
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (raw) => {
  const line = raw.trim();
  if (!line) return;
  // One at a time, in order, so a retry always comes after the first try's answer.
  lane = lane.then(async () => {
    const id = idOf(line);
    if (line.length > MAX_LINE) { if (id !== undefined) out(rpcError(id ?? null, 413)); return; }
    const r = await ask(line);
    if (r.status === 202) return;
    if (r.status === 200 && r.body && typeof r.body === "object") return out(r.body);
    if (r.body && typeof r.body === "object" && r.body.jsonrpc === "2.0") return out(r.body);   // Master's own JSON-RPC error (400, 413)
    if (id !== undefined) out(rpcError(id ?? null, r.status));   // a notification never gets an answer
  });
});
rl.on("close", () => { void lane.then(() => process.exit(0)); });
