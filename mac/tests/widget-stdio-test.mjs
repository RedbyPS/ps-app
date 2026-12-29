// The stdio way in for Claude Desktop and Claude Code (tools/ps-widget-mcp.mjs), against a stand-in for Master's Unix socket in a
// scratch folder. Run: node tests/widget-stdio-test.mjs. No network, no Master, no real key, nothing outside the scratch folder.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// PS_WIDGET_SHIM: tests only, to run these same checks against the copy inside a built app (release stage verification).
const SHIM = process.env.PS_WIDGET_SHIM || path.join(HERE, "..", "tools", "ps-widget-mcp.mjs");
const KEY = `psw_${"T".repeat(40)}abc`;   // fictional
const dir = mkdtempSync(path.join(os.tmpdir(), "psw-"));
const sock = path.join(dir, "mcp.sock");
let n = 0;
const ok = (name) => { n++; console.log("ok -", name); };

/** A stand-in for Master: checks the frame, answers like WidgetConn.swift and the page would. */
const seen = [];
let mode = "open";
const server = net.createServer((c) => {
  let buf = "";
  c.setEncoding("utf8");
  c.on("data", (d) => {
    buf += d;
    const nl = buf.indexOf("\n");
    if (nl < 0) return;
    const f = JSON.parse(buf.slice(0, nl));
    seen.push(f);
    assert.deepEqual(Object.keys(f).sort(), ["body", "key"]);
    const m = JSON.parse(f.body);
    const reply = (status, body) => c.end(JSON.stringify({ status, body }) + "\n");
    if (mode === "locked") return reply(503, { error: "unavailable" });
    if (f.key !== KEY) return reply(401, { error: "unauthorized" });
    if (!("id" in m)) return reply(202, null);
    return reply(200, { jsonrpc: "2.0", id: m.id, result: { echo: m.method } });
  });
});
await new Promise((r) => server.listen(sock, r));

function run(lines, env = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SHIM], { env: { PATH: process.env.PATH, HOME: dir, PS_WIDGET_KEY: KEY, PS_WIDGET_SOCKET: sock, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { err += d; });
    p.on("close", (code) => resolve({ code, out: out.split("\n").filter(Boolean).map((l) => JSON.parse(l)), err, raw: out }));
    for (const l of lines) p.stdin.write(l + "\n");
    p.stdin.end();
  });
}
const req = (id, method) => JSON.stringify({ jsonrpc: "2.0", id, method });

try {
  {
    const r = await run([req(1, "initialize"), JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), req(2, "tools/list"), req(3, "tools/call")]);
    assert.equal(r.code, 0);
    assert.deepEqual(r.out.map((o) => o.id), [1, 2, 3], "answers in order; a notification gets none");
    assert.deepEqual(r.out.map((o) => o.result.echo), ["initialize", "tools/list", "tools/call"]);
    assert.ok(!r.raw.includes(KEY) && !r.err.includes(KEY), "the key never comes out");
    ok("passes each line to Master and its answer back, in order");
  }
  {
    const r = await run([req(4, "tools/list")], { PS_WIDGET_KEY: `psw_${"W".repeat(40)}abc` });
    assert.equal(r.out[0].error.code, -32002);
    ok("a refused key is a JSON-RPC error the client can show");
  }
  {
    mode = "locked";
    const r = await run([req(5, "tools/list")]);
    assert.equal(r.out[0].error.code, -32001);
    mode = "open";
    ok("Master locked: fails closed with -32001");
  }
  {
    const r = await run([req(6, "tools/list")], { PS_WIDGET_SOCKET: path.join(dir, "nothing.sock") });
    assert.equal(r.out[0].error.code, -32001);
    ok("Master closed (no socket): fails closed with -32001");
  }
  {
    const r = await run([req(7, "ping")], { PS_WIDGET_KEY: "" });
    assert.equal(r.code, 2); assert.equal(r.out.length, 0);
    const r2 = await run([req(7, "ping")], { PS_WIDGET_KEY: "ps_abcdefghijklmnopqrstuvwxyz0123456789ABCD" });
    assert.equal(r2.code, 2, "a task API key is not a connector key");
    ok("no connector key, or the task API's kind of key: it does not start");
  }
  {
    const before = seen.length;
    const r = await run([JSON.stringify({ jsonrpc: "2.0", id: 8, method: "x", params: { pad: "y".repeat(17 * 1024) } })]);
    assert.equal(r.out[0].error.code, -32600);
    assert.equal(seen.length, before, "too big: never sent to Master");
    ok("a line over 16 KB never reaches Master");
  }
  {
    const src = readFileSync(SHIM, "utf8");
    const code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    assert.ok(!/47836|api-key|127\.0\.0\.1|localhost|https?:|fetch\(|createServer|writeFile/.test(code), "no task API, no network, no files written");
    ok("the shim never touches the task API, the network or the disk");
  }
  console.log(`${n} passed`);
} finally {
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
