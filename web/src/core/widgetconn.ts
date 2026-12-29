// The Claude widget connector (Master 1.91, local build only, not released): the ONE tool schema and the rules both ways in use.
//
// Why: Claude's Home Screen widgets (iPhone, iPad, Android; beta on Pro, Max and Ultra) read one connected app per widget, and a
// connected app is a remote MCP server that Anthropic's cloud calls over public HTTPS on port 443 (support.claude.com
// 11175166, read 17 Dec 2026: v191/widgets-research.md). Master's task API listens on 127.0.0.1 only, so a widget can never reach it.
//
// The two ways in, sharing this file:
//  - "relay" (for the phone widget): Claude's MCP client -> the relay Worker (workers/widget-relay, NOT deployed) -> the Mac's
//    own outbound WebSocket (ps-mac WidgetConn.swift) -> the main page (src/widgetconn.ts) -> handleWidget below.
//    The relay passes calls on and keeps nothing; it hands the Mac only the SHA-256 of the connector key, never the key.
//  - "local" (Claude Desktop and Claude Code on this Mac): tools/ps-widget-mcp.mjs (stdio) -> a private Unix socket in Master's
//    Application Support folder (0600, this user only) -> WidgetConn.swift -> the main page -> handleWidget.
//    The task API's 127.0.0.1:47836 listener and its key are not used, read or changed by either way.
//
// The rules (Settings, Claude widget):
//  - Off until switched on, and each way in has its own switch and its own keys (connector keys, never the task API key).
//  - Read only by default: one or more lists chosen by id (never "all": a list made later is never added by itself), and only
//    the task fields chosen (none until chosen). A task's id, its list and a short version stamp (rev) always come with it.
//  - Two separate opt ins: "Add to AI Inbox" and "Mark done". No delete, no edit, no other data, no other list.
//  - Mark done by the stable id plus the rev the widget saw: a repeat is fine (already done), a changed task is refused (stale),
//    a task not on a chosen list is "not found" (never says whether it exists).
//  - Add to AI Inbox needs a request_id: the same id again answers the first task (no second add); the same id with
//    another title is refused.
//  - A key is bound to the Master account it was made in and to its way in. Signed out, locked, another account open, Master
//    closed or offline: every call fails closed with the same "unavailable" (locked and offline look the same).
// The settings live in the vault's encrypted, owner only settings record (kind "settings", no workspace: private by default),
// so they never leave this account in the clear, and another account's vault simply has none.
// Never log a task's text or a key.
import { handleApi, taskViewOf, DEFAULT_SCOPES, type ApiStore, type ApiTask, type Scopes } from "./taskapi.ts";
import { INBOX, INBOX_NAME, listsCtx } from "./aiinbox.ts";
import { allPages, cleanNames, pageOrder } from "./lists.ts";

export const WIDGET_CONF_KEY = "widgetConn";
export const WIDGET_LEDGER_KEY = "widgetLedger";
export const WIDGET_BODY_MAX = 16 * 1024;
export const WIDGET_LISTS_MAX = 5;
export const WIDGET_CREDS_MAX = 6;
/** Round 1 review (9): how many revoked keys are remembered one by one (their SHA-256). Past that the oldest are folded into
 *  `floor` (revokedOf), so a stale copy never brings one back. */
export const WIDGET_REVOKED_MAX = 64;
export const WIDGET_LIST_LIMIT = 50;
export const WIDGET_TITLE_MAX = 200;
export const LEDGER_MAX = 200;
export const LEDGER_DAYS = 7;
/** MCP protocol versions this server speaks (newest first). An unknown one asked for gets the newest. */
export const MCP_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
export const SERVER_INFO = { name: "ps-tasks", title: "Master tasks", version: "1.91.0" };   // name: an identity, kept

// ---------- the settings ----------
export type Via = "relay" | "local";
export const VIAS: Via[] = ["relay", "local"];
export type FieldId = "title" | "notes" | "due" | "priority" | "section";
/** The task fields a widget may be given. Words wait for approval (widget-report.md). */
export const WIDGET_FIELDS: { id: FieldId; label: string }[] = [
  { id: "title", label: "Task name" },
  { id: "due", label: "Due date" },
  { id: "priority", label: "Priority 1" },
  { id: "section", label: "Section name" },
  { id: "notes", label: "Notes" },
];
const FIELD_IDS = new Set<string>(WIDGET_FIELDS.map((f) => f.id));
export interface WidgetCred { id: string; via: Via; hash: string; account: string; made: number; tail: string }
export interface WidgetConf {
  on: boolean;          // the master switch
  relay: boolean;       // the phone widget, through the relay
  local: boolean;       // Claude Desktop and Claude Code on this Mac
  lists: string[];      // the chosen lists, by id ("inbox" is the AI Inbox); empty = nothing to read
  fields: FieldId[];    // the chosen task fields
  addInbox: boolean;    // opt in: add a task to the AI Inbox
  markDone: boolean;    // opt in: mark a task on a chosen list done
  room: string | null;  // the relay room (32 hex), made when the relay is first switched on
  creds: WidgetCred[];  // connector keys: only their SHA-256, the account and the way in
  revoked: Revoked[];   // round 1 review (9): every key revoked (its SHA-256 and when it was made), so no merge or stale copy brings it back
  floor: number;        // round 1 review (9): no key made at or before this moment (ms) is valid; it only rises (revokedOf)
}
export interface Revoked { hash: string; made: number }
/** Round 1 review (9): the revoked keys, at most WIDGET_REVOKED_MAX. The oldest past that are never just dropped: the floor
 *  rises to the newest of them, so every key made at or before it (those revoked ones too) stays invalid for good. */
export function revokedOf(list: Revoked[], floor: number): { revoked: Revoked[]; floor: number } {
  const byHash = new Map<string, Revoked>();
  for (const x of list) { const had = byHash.get(x.hash); if (!had || x.made > had.made) byHash.set(x.hash, x); }
  let out = [...byHash.values()].filter((x) => x.made > floor).sort((a, b) => a.made - b.made || (a.hash < b.hash ? -1 : 1));
  if (out.length > WIDGET_REVOKED_MAX) {
    floor = Math.max(floor, out[out.length - WIDGET_REVOKED_MAX - 1].made);
    out = out.filter((x) => x.made > floor);
  }
  return { revoked: out, floor };
}
/** Every switch off and nothing chosen (1.91 release rule: every widget and connector control is off by default). */
export const DEFAULT_WIDGET_CONF: WidgetConf = { on: false, relay: false, local: false, lists: [], fields: [], addInbox: false, markDone: false, room: null, creds: [], revoked: [], floor: 0 };
const HEX64 = /^[0-9a-f]{64}$/, HEX32 = /^[0-9a-f]{32}$/, HEX8 = /^[0-9a-f]{8}$/;
const LIST_ID = /^[A-Za-z0-9_-]{1,64}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Known settings only, each checked; anything odd takes its default (off). A wildcard list is never kept. */
export function cleanWidgetConf(v: unknown): WidgetConf {
  const o = isObj(v) ? v : {};
  const bool = (k: keyof WidgetConf) => (typeof o[k] === "boolean" ? (o[k] as boolean) : (DEFAULT_WIDGET_CONF[k] as boolean));
  const lists = Array.isArray(o.lists)
    ? [...new Set(o.lists.filter((x): x is string => typeof x === "string" && LIST_ID.test(x) && !["all", "any"].includes(x.toLowerCase())))].slice(0, WIDGET_LISTS_MAX)
    : [];
  const fields = Array.isArray(o.fields) ? [...new Set(o.fields.filter((x): x is FieldId => typeof x === "string" && FIELD_IDS.has(x)))] : [...DEFAULT_WIDGET_CONF.fields];
  const gone = revokedOf(Array.isArray(o.revoked) ? o.revoked.filter((x): x is Revoked => isObj(x) && typeof x.hash === "string" && HEX64.test(x.hash)
    && typeof x.made === "number" && Number.isFinite(x.made)).map((x) => ({ hash: x.hash, made: x.made })) : [],
    typeof o.floor === "number" && Number.isFinite(o.floor) && o.floor > 0 ? o.floor : 0);
  const revoked = new Set(gone.revoked.map((x) => x.hash));
  const creds = Array.isArray(o.creds)
    ? o.creds.filter((c): c is WidgetCred => isObj(c) && typeof c.id === "string" && HEX8.test(c.id) && VIAS.includes(c.via as Via)
      && typeof c.hash === "string" && HEX64.test(c.hash) && typeof c.account === "string" && c.account.length > 0 && c.account.length <= 80
      && typeof c.made === "number" && typeof c.tail === "string" && c.tail.length <= 4 && !revoked.has(c.hash) && c.made > gone.floor).slice(-WIDGET_CREDS_MAX)
      .map((c) => ({ id: c.id, via: c.via, hash: c.hash, account: c.account, made: c.made, tail: c.tail }))
    : [];
  return {
    on: bool("on"), relay: bool("relay"), local: bool("local"), lists, fields, addInbox: bool("addInbox"), markDone: bool("markDone"),
    room: typeof o.room === "string" && HEX32.test(o.room) ? o.room : null, creds, revoked: gone.revoked, floor: gone.floor,
  };
}

/** Round 2 review (9): every revoked key of `extra` (and its floor) is also revoked in `kept`, so removing `extra` loses none. */
export function revocationsCovered(extra: unknown, kept: unknown): boolean {
  const x = cleanWidgetConf(extra), k = cleanWidgetConf(kept);
  if (x.floor > k.floor) return false;
  const have = new Set(k.revoked.map((r) => r.hash));
  return x.revoked.every((r) => have.has(r.hash) || r.made <= k.floor);
}
/** Round 1 review (9): two copies of the connector's settings joined permission by permission (core/cardsync.ts
 *  mergeSettings), never one whole copy over the other. `base`: the copy both were changed from; undefined when it is not
 *  known. A switch or a list changed on one side only takes that side; a list or field taken off on either side stays off
 *  and one added on either side is added; a key is kept only while neither side removed it, and a revoked key (its
 *  SHA-256 in `revoked`, joined from both sides, and the higher `floor`) never comes back, not even from a stale device that
 *  reconnects later.
 *  With no base known, the narrower of the two is kept (a switch on only if on in both, only the lists and fields in
 *  both). */
export function mergeWidgetConf(base: unknown, local: unknown, remote: unknown): WidgetConf {
  const known = base !== undefined;
  const b = cleanWidgetConf(base), l = cleanWidgetConf(local), r = cleanWidgetConf(remote);
  const gone = revokedOf([...r.revoked, ...l.revoked], Math.max(r.floor, l.floor));
  const bool = (k: "on" | "relay" | "local" | "addInbox" | "markDone") => !known ? l[k] && r[k] : l[k] !== b[k] ? l[k] : r[k];
  // Item by item: one in the base stays only while both sides kept it; one not in the base comes from either side.
  const items = <T>(bs: T[], ls: T[], rs: T[], key: (x: T) => string): T[] => {
    const inB = new Set(bs.map(key)), inL = new Set(ls.map(key)), inR = new Set(rs.map(key));
    const keep = (x: T) => !known ? inL.has(key(x)) && inR.has(key(x)) : inB.has(key(x)) ? inL.has(key(x)) && inR.has(key(x)) : true;
    const out = new Map<string, T>();
    for (const x of [...rs, ...ls]) if (!out.has(key(x)) && keep(x)) out.set(key(x), x);
    return [...out.values()];
  };
  const room = known && l.room !== b.room && r.room === b.room ? l.room : r.room ?? l.room;
  return cleanWidgetConf({
    on: bool("on"), relay: bool("relay"), local: bool("local"), addInbox: bool("addInbox"), markDone: bool("markDone"),
    lists: items(b.lists, l.lists, r.lists, (x) => x), fields: items(b.fields, l.fields, r.fields, (x) => x),
    room, creds: items(b.creds, l.creds, r.creds, (c) => c.hash), revoked: gone.revoked, floor: gone.floor,
  });
}

/** The ledger that makes "Add to AI Inbox" safe to repeat: request id -> the task it made. */
export interface LedgerRow { r: string; id: string; h: string; at: number }
export function cleanLedger(v: unknown, now: number): LedgerRow[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is LedgerRow => isObj(x) && typeof x.r === "string" && REQ_ID.test(x.r) && typeof x.id === "string" && typeof x.h === "string"
    && typeof x.at === "number" && now - x.at < LEDGER_DAYS * 86_400_000).slice(-LEDGER_MAX);
}

// ---------- the ONE tool schema ----------
export type ToolNeed = "addInbox" | "markDone" | null;
export interface WidgetTool {
  name: string; title: string; description: string;
  inputSchema: JsonSchema; outputSchema: JsonSchema;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
  needs: ToolNeed;
}
export interface JsonSchema { type: string; properties?: Record<string, JsonSchema>; required?: string[]; additionalProperties?: boolean;
  items?: JsonSchema; minLength?: number; maxLength?: number; pattern?: string; minimum?: number; maximum?: number; description?: string; enum?: unknown[] }
const REQ_ID_SRC = "^[A-Za-z0-9_-]{8,64}$", TASK_ID_SRC = "^[A-Za-z0-9-]{1,64}$", REV_SRC = "^[0-9a-f]{16}$";
const REQ_ID = new RegExp(REQ_ID_SRC);
const taskOut: JsonSchema = {
  type: "object", required: ["id", "list", "rev"], additionalProperties: false,
  properties: {
    id: { type: "string", description: "The task's stable id." }, list: { type: "string", description: "The id of the list it is on." },
    rev: { type: "string", description: "A version stamp: pass it to mark_done." },
    title: { type: "string" }, notes: { type: "string" }, due: { type: "string" }, priority: { type: "boolean" }, section: { type: "string" },
  },
};
const errOut: JsonSchema = { type: "object", properties: { code: { type: "string" }, message: { type: "string" } }, required: ["code", "message"], additionalProperties: false };
export const WIDGET_TOOLS: WidgetTool[] = [
  {
    name: "list_tasks", title: "List tasks",
    description: "The open tasks on the lists the person chose for this connector, with only the fields they chose. Read only.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      list: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$", description: "One chosen list's id. Leave out for every chosen list." },
      limit: { type: "integer", minimum: 1, maximum: WIDGET_LIST_LIMIT, description: `At most this many tasks (default 20, up to ${WIDGET_LIST_LIMIT}).` },
    } },
    outputSchema: { type: "object", additionalProperties: false, properties: {
      lists: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "name"], properties: { id: { type: "string" }, name: { type: "string" } } } },
      tasks: { type: "array", items: taskOut }, more: { type: "boolean" }, error: errOut,
    } },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    needs: null,
  },
  {
    name: "add_to_inbox", title: "Add to AI Inbox",
    description: "Adds one task to the person's AI Inbox, where they sort it later. Send a fresh request_id per new task; sending the same request_id again never adds a second task.",
    inputSchema: { type: "object", additionalProperties: false, required: ["title", "request_id"], properties: {
      title: { type: "string", minLength: 1, maxLength: WIDGET_TITLE_MAX, description: "The task, one line." },
      request_id: { type: "string", pattern: REQ_ID_SRC, description: "8 to 64 letters, digits, _ or -, unique per new task." },
    } },
    outputSchema: { type: "object", additionalProperties: false, properties: { id: { type: "string" }, list: { type: "string" }, duplicate: { type: "boolean" }, error: errOut } },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    needs: "addInbox",
  },
  {
    name: "mark_done", title: "Mark done",
    description: "Marks one task on a chosen list done, by its id and the rev list_tasks gave. Done already: fine, nothing changes. Changed since: refused, read the list again.",
    inputSchema: { type: "object", additionalProperties: false, required: ["id", "rev"], properties: {
      id: { type: "string", pattern: TASK_ID_SRC, description: "The task's id from list_tasks." },
      rev: { type: "string", pattern: REV_SRC, description: "The task's rev from list_tasks." },
    } },
    outputSchema: { type: "object", additionalProperties: false, properties: { id: { type: "string" }, done: { type: "boolean" }, already: { type: "boolean" }, error: errOut } },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    needs: "markDone",
  },
];
/** The tools this connector offers with these settings (a switched off one is not offered and cannot be called). */
export function offeredTools(conf: WidgetConf): WidgetTool[] {
  return WIDGET_TOOLS.filter((t) => t.needs === null || conf[t.needs]);
}
/** As MCP's tools/list gives them. */
export const toolForList = (t: WidgetTool) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, outputSchema: t.outputSchema, annotations: t.annotations });

/** Checks arguments against this file's narrow schemas (object, known keys, required, types, lengths, patterns, ranges). */
export function checkArgs(schema: JsonSchema, v: unknown): string | null {
  if (schema.type !== "object") return "schema";
  const o = v === undefined || v === null ? {} : v;
  if (!isObj(o)) return "The arguments must be an object.";
  const props = schema.properties ?? {};
  for (const k of Object.keys(o)) if (!(k in props) && schema.additionalProperties === false) return `Unknown argument "${k}".`;
  for (const k of schema.required ?? []) if (!(k in o)) return `"${k}" is required.`;
  for (const [k, p] of Object.entries(props)) {
    if (!(k in o)) continue;
    const x = o[k];
    if (p.type === "string") {
      if (typeof x !== "string") return `"${k}" must be text.`;
      if (p.minLength !== undefined && x.length < p.minLength) return `"${k}" is too short.`;
      if (p.maxLength !== undefined && x.length > p.maxLength) return `"${k}" is too long.`;
      if (p.pattern && !new RegExp(p.pattern).test(x)) return `"${k}" is not in the right form.`;
    } else if (p.type === "integer") {
      if (typeof x !== "number" || !Number.isInteger(x)) return `"${k}" must be a whole number.`;
      if (p.minimum !== undefined && x < p.minimum) return `"${k}" is too small.`;
      if (p.maximum !== undefined && x > p.maximum) return `"${k}" is too large.`;
    } else if (p.type === "boolean") { if (typeof x !== "boolean") return `"${k}" must be true or false.`; }
  }
  return null;
}

// ---------- what handleWidget needs ----------
export interface WidgetEnv {
  store: ApiStore;
  /** The open vault's account id, or null when signed out or locked. */
  account(): string | null;
  conf(): WidgetConf;
  ledger(): LedgerRow[];
  /** A read, change and write of the ledger against the settings as they are when the save runs (never a stale copy). */
  saveLedger(change: (rows: LedgerRow[]) => LedgerRow[], account: string): Promise<void>;
  /** The task API's store, bound to one account: every write throws if another account is open by then, and runs `guard`
   *  in its own queue right before writing (core/actions.ts addTodo and setTodoDone): a reason back means nothing is written.
   *  `id` (round 1 review 11): the id an add gives its task (inboxTaskId). */
  bound(account: string, guard: () => string | null, id?: string): ApiStore;
  sha256(s: string): Promise<string>;
}
export interface WidgetReq { via: Via; auth: string | null; body: string }
export interface WidgetRes { status: number; body: unknown }
const UNAVAILABLE: WidgetRes = { status: 503, body: { error: "unavailable" } };
const UNAUTHORIZED: WidgetRes = { status: 401, body: { error: "unauthorized" } };

/** Equal in constant time for two strings of the same length. */
export function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
/** The key this call carries, if it is one of ours for this way in and this account. */
export function findCred(conf: WidgetConf, via: Via, account: string, auth: string | null): WidgetCred | null {
  if (!auth || !HEX64.test(auth)) return null;
  let found: WidgetCred | null = null;
  for (const c of conf.creds) if (sameHex(c.hash, auth) && c.via === via && c.account === account) found = c;   // every one compared
  return found;
}

const rpcErr = (id: unknown, code: number, message: string, status = 200): WidgetRes => ({ status, body: { jsonrpc: "2.0", id: id ?? null, error: { code, message } } });
const rpcOk = (id: unknown, result: unknown): WidgetRes => ({ status: 200, body: { jsonrpc: "2.0", id, result } });
const toolOk = (data: Record<string, unknown>) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data, isError: false });
const toolErr = (code: string, message: string) => ({ content: [{ type: "text", text: message }], structuredContent: { error: { code, message } }, isError: true });

/** One MCP call (a JSON-RPC message as text), from either way in. The answer is the HTTP status and the JSON body. */
export async function handleWidget(req: WidgetReq, env: WidgetEnv): Promise<WidgetRes> {
  try { return await route(req, env); } catch { return UNAVAILABLE; }
}
/** What a call was allowed against: checked again at the answer, so nothing read under one account, key or choice of lists
 *  and fields is handed out after any of them changed (review 1.91: an account switch, a lock or a revoked key mid await). */
interface Grant { via: Via; account: string; auth: string | null; shape: string }
const shapeOf = (c: WidgetConf) => JSON.stringify([c.on, c.relay, c.local, c.lists, c.fields, c.addInbox, c.markDone]);
/** null when the grant still holds now; else the fail closed answer. */
function recheck(g: Grant, env: WidgetEnv): WidgetRes | null {
  if (env.store.state() !== "ok" || env.account() !== g.account) return UNAVAILABLE;
  const conf = env.conf();
  if (!findCred(conf, g.via, g.account, g.auth)) return UNAUTHORIZED;
  if (shapeOf(conf) !== g.shape) return UNAVAILABLE;
  return null;
}
async function route(req: WidgetReq, env: WidgetEnv): Promise<WidgetRes> {
  // 1. Fail closed: signed out, locked, another kind of vault, switched off, this way in off.
  if (env.store.state() !== "ok") return UNAVAILABLE;
  const account = env.account();
  if (!account) return UNAVAILABLE;
  const conf = env.conf();
  if (!conf.on || !(req.via === "relay" ? conf.relay : conf.local)) return UNAVAILABLE;
  // 2. The key: only its SHA-256 ever reaches this page.
  const cred = findCred(conf, req.via, account, req.auth);
  if (!cred) return UNAUTHORIZED;
  const grant: Grant = { via: req.via, account, auth: req.auth, shape: shapeOf(conf) };
  // 3. One JSON-RPC message.
  if (typeof req.body !== "string" || req.body.length > WIDGET_BODY_MAX) return rpcErr(null, -32600, "The request is too large.", 413);
  let msg: unknown;
  try { msg = JSON.parse(req.body); } catch { return rpcErr(null, -32700, "Parse error.", 400); }
  if (Array.isArray(msg)) return rpcErr(null, -32600, "Batches are not supported.", 400);
  if (!isObj(msg) || msg.jsonrpc !== "2.0") return rpcErr(null, -32600, "Not a JSON-RPC 2.0 message.", 400);
  const hasId = "id" in msg && (typeof msg.id === "string" || (typeof msg.id === "number" && Number.isFinite(msg.id)));
  if (typeof msg.method !== "string") return hasId || "result" in msg || "error" in msg ? { status: 202, body: null } : rpcErr(null, -32600, "No method.", 400);
  if (!hasId) return "id" in msg ? rpcErr(null, -32600, "The id must be a string or a number.", 400) : { status: 202, body: null };   // a notification
  const id = msg.id;
  const params = isObj(msg.params) ? msg.params : {};
  switch (msg.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return rpcOk(id, {
        protocolVersion: MCP_VERSIONS.includes(asked) ? asked : MCP_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: "The person's Master tasks, limited to the lists and fields they chose. Call list_tasks to read. add_to_inbox and mark_done exist only when they switched them on.",
      });
    }
    case "ping": return rpcOk(id, {});
    case "tools/list": return rpcOk(id, { tools: offeredTools(conf).map(toolForList) });
    case "tools/call": {
      const tool = offeredTools(conf).find((t) => t.name === params.name);
      if (!tool) return rpcErr(id, -32602, "Unknown tool.");
      const bad = checkArgs(tool.inputSchema, params.arguments);
      if (bad) return rpcOk(id, toolErr("bad_arguments", bad));
      const args = (isObj(params.arguments) ? params.arguments : {}) as Record<string, unknown>;
      const result = tool.name === "list_tasks" ? await listTasks(args, conf, env.store, env)
        : tool.name === "add_to_inbox" ? await addToInbox(args, env, account, grant)
        : await markDone(args, conf, env, account, grant);
      // The answer boundary: still the same open account, the same key (not revoked) and the same choices, or nothing is given.
      return recheck(grant, env) ?? rpcOk(id, result);
    }
    default: return rpcErr(id, -32601, "Method not found.");
  }
}

// ---------- the tools, through the task API's own rules (core/taskapi.ts handleApi) with only the switches each needs ----------
const only = (on: Partial<Scopes>): Scopes => {
  const s = Object.fromEntries(Object.keys(DEFAULT_SCOPES).map((k) => [k, false])) as Scopes;
  return { ...s, ...on };
};
const where = (list: string): Partial<Scopes> => (list === INBOX ? { inbox: true } : { lists: true });
const isOpenHere = (t: ApiTask) => !t.done && t.waitsUntil === null && t.scheduled !== true;

function pick(t: ApiTask, fields: FieldId[]): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const f of fields) {
    if (f === "title") o.title = t.title;
    else if (f === "notes") { if (t.notes) o.notes = t.notes; }
    else if (f === "due") { if (t.due) o.due = t.due; }
    else if (f === "priority") o.priority = t.p1;
    else if (f === "section") o.section = t.sectionName;
  }
  return o;
}
/** What the version stamp is made from: the task's id, list, section and kind and the chosen fields only (never a field not
 *  chosen). Synchronous, so the write boundary can compare it with no await in between. */
export function revMaterial(t: ApiTask, fields: FieldId[]): string {
  const chosen = pick(t, fields);
  return JSON.stringify([t.id, t.list, t.section, t.kind, ...WIDGET_FIELDS.map((f) => chosen[f.id] ?? null)]);
}
/** The version stamp: 16 hex of the material's SHA-256. */
export async function revOf(t: ApiTask, fields: FieldId[], sha256: (s: string) => Promise<string>): Promise<string> {
  return (await sha256(revMaterial(t, fields))).slice(0, 16);
}
function listNames(store: ApiStore): Map<string, string> {
  const st = store.settings();
  const { pages } = listsCtx(st);
  const m = new Map(allPages(pages, cleanNames(st.tmNames), pageOrder(st.tmPageOrder, pages)).map((p) => [p.id, p.name]));
  m.set(INBOX, INBOX_NAME);
  return m;
}

async function listTasks(args: Record<string, unknown>, conf: WidgetConf, store: ApiStore, env: WidgetEnv) {
  if (!conf.lists.length) return toolErr("no_lists", "No list is chosen for this connector yet.");
  if (typeof args.list === "string" && !conf.lists.includes(args.list)) return toolErr("not_found", "No such list.");
  const which = typeof args.list === "string" ? [args.list] : conf.lists;
  const limit = typeof args.limit === "number" ? args.limit : 20;
  const names = listNames(store);
  const lists: { id: string; name: string }[] = [];
  const rows: ApiTask[] = [];
  for (const list of which) {
    if (!names.has(list)) continue;   // a chosen list deleted since: it shows nothing
    const r = await handleApi({ method: "GET", path: "/v1/tasks", query: { list, status: "open", limit: "500" } }, only({ read: true, ...where(list) }), store);
    if (r.status !== 200) continue;
    lists.push({ id: list, name: names.get(list)! });
    for (const t of (r.body as { tasks: ApiTask[] }).tasks) if (t.list === list && isOpenHere(t)) rows.push(t);
  }
  const tasks = [];
  for (const t of rows.slice(0, limit)) tasks.push({ id: t.id, list: t.list, rev: await revOf(t, conf.fields, env.sha256), ...pick(t, conf.fields) });
  return toolOk({ lists, tasks, more: rows.length > limit });
}

/** Round 1 review (11): the task id one request id gives in one account, the same on every Mac (a UUID made from the SHA-256
 *  of the account and the request id). A retry that reaches another Mac before the first task synced writes the same
 *  record, so sync keeps one task, never two. */
export async function inboxTaskId(account: string, r: string, sha256: (s: string) => Promise<string>): Promise<string> {
  const h = await sha256(`ps-widget-inbox-v1\n${account}\n${r}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
/** "<request id>:<16 hex of the title's SHA-256>", saved on the task in the same write that adds it. */
const markerOf = (r: string, h: string) => `${r}:${h}`;
/** The task that carries this request id, if any (read now, synchronously). */
function markedTask(store: ApiStore, r: string): { id: string; h: string } | null {
  const prefix = `${r}:`;
  const d = store.todos().find((x) => typeof x.data.widgetReq === "string" && x.data.widgetReq.startsWith(prefix));
  return d ? { id: d.id, h: d.data.widgetReq!.slice(prefix.length) } : null;
}
type Refusal = "gone" | "done" | "stale" | "ambiguous" | "grant" | "duplicate";
const REFUSALS = new Set<string>(["gone", "done", "stale", "ambiguous", "grant", "duplicate"]);

async function addToInbox(args: Record<string, unknown>, env: WidgetEnv, account: string, grant: Grant) {
  const title = String(args.title).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!title) return toolErr("bad_arguments", "\"title\" is empty.");
  const r = String(args.request_id);
  const h = (await env.sha256(title)).slice(0, 16);
  const tid = await inboxTaskId(account, r, env.sha256);
  const conflict = toolErr("conflict", "That request_id was already used for another task. Send a new request_id.");
  // A repeat (review 1.91: the ledger save failed, or the answer was lost after the task was saved): the task itself carries
  // the request id, so it is found first; the ledger also covers a task deleted or cleared since.
  const seenNow = () => markedTask(env.store, r) ?? env.ledger().find((x) => x.r === r) ?? null;
  const answerSeen = (seen: { id: string; h: string }) => (sameHex(seen.h, h) ? toolOk({ id: seen.id, list: INBOX, duplicate: true }) : conflict);
  const seen = seenNow();
  if (seen) return answerSeen(seen);
  // The write boundary (review 1.91): checked again inside the add queue when the add really runs, right before the
  // encrypted write: the same open account, the key not revoked, the same choices with Add to AI Inbox still on, and no
  // task with this request id added meanwhile. Any change: nothing is written.
  let refused: Refusal | null = null;
  const guard = (): string | null => {
    const why: Refusal | null = recheck(grant, env) || !env.conf().addInbox ? "grant" : markedTask(env.store, r) ? "duplicate" : null;
    refused = why;
    return why;
  };
  // The marker goes into the same add as the task (one encrypted record), never a second write after it.
  const bound = env.bound(account, guard, tid);
  const marked: ApiStore = { ...bound, add: (t) => bound.add({ ...t, widgetReq: markerOf(r, h) }) };
  const res = await handleApi({ method: "POST", path: "/v1/tasks", body: { title } }, only({ add: true, inbox: true }), marked);
  const why = refused as Refusal | null;
  if (why === "duplicate") { const again = seenNow(); return again ? answerSeen(again) : toolErr("not_added", "The task was not added."); }
  if (why) return toolErr("refused", "Not added: the connector's settings changed. Nothing was saved.");   // the answer boundary says no anyway
  if (res.status !== 201) {
    const e = (res.body as { error?: { code?: string } }).error;
    return toolErr(e?.code === "inbox_full" ? "inbox_full" : "not_added", e?.code === "inbox_full" ? "The AI Inbox is full." : "The task was not added.");
  }
  const id = (res.body as { task: ApiTask }).task.id;
  // Best effort: the marker on the task already makes a retry safe, so a failed ledger save never fails the add.
  const at = env.store.now();
  try { await env.saveLedger((rows) => [...rows.filter((x) => x.r !== r), { r, id, h, at }].slice(-LEDGER_MAX), account); } catch { /* the marker holds */ }
  return toolOk({ id, list: INBOX, duplicate: false });
}

/** The task as it is now (read synchronously), if it is open and on a chosen list (current settings); else why not. */
function current(id: string, env: WidgetEnv): { t: ApiTask } | "gone" | "done" | "ambiguous" {
  const same = env.store.todos().filter((d) => d.id === id);
  if (same.length > 1) return "ambiguous";
  if (!same.length) return "gone";
  const t = taskViewOf(env.store, id);
  if (!t || !env.conf().lists.includes(t.list)) return "gone";   // never says whether it exists elsewhere
  if (t.done) return "done";
  if (!isOpenHere(t)) return "gone";
  return { t };
}
async function markDone(args: Record<string, unknown>, conf: WidgetConf, env: WidgetEnv, account: string, grant: Grant) {
  const id = String(args.id), rev = String(args.rev);
  const gone = toolErr("not_found", "That task is not on a chosen list any more. Read the list again.");
  const stale = toolErr("stale", "That task changed since the list was read. Read it again, then try.");
  const ambiguous = toolErr("ambiguous", "More than one task has that id. Nothing was changed.");
  const now = current(id, env);
  if (now === "ambiguous") return ambiguous;
  if (now === "gone") return gone;
  if (now === "done") return toolOk({ id, done: true, already: true });
  if (!sameHex(await revOf(now.t, conf.fields, env.sha256), rev)) return stale;
  const seenMaterial = revMaterial(now.t, conf.fields);
  // The write boundary (review 1.91): checked again inside the task queue when the tick really runs (core/actions.ts
  // setTodoDone), with no await before the write: the grant (account, key, choices, Mark done still on), the task still open
  // on a chosen list, and unchanged since the rev was checked. Any change: nothing is written.
  let refused: Refusal | null = null;
  const guard = (): string | null => {
    let why: Refusal | null = null;
    if (recheck(grant, env) || !env.conf().markDone) why = "grant";
    else {
      const again = current(id, env);
      why = typeof again === "string" ? again : revMaterial(again.t, env.conf().fields) !== seenMaterial ? "stale" : null;
    }
    refused = why;
    return why;
  };
  const res = await handleApi({ method: "POST", path: `/v1/tasks/${encodeURIComponent(id)}/complete` }, only({ done: true, ...where(now.t.list) }), env.bound(account, guard));
  const why = refused as Refusal | null;
  if (why === "done") return toolOk({ id, done: true, already: true });   // ticked by someone else in between: nothing more to do
  if (why) return why === "stale" ? stale : why === "ambiguous" ? ambiguous : gone;   // "grant": the answer boundary says no anyway
  if (res.status !== 200) return toolErr("not_done", "The task was not marked done.");
  return toolOk({ id, done: true, already: false });
}
/** True when an error is one of the guard's refusals (for the page's logs: a refusal is expected, not a fault). */
export const isRefusal = (e: unknown) => e instanceof Error && REFUSALS.has(e.message);

// ---------- for Settings ----------
/** The lists a person can choose from: the AI Inbox, then their lists in order. */
export function choosableLists(store: Pick<ApiStore, "settings">): { id: string; name: string }[] {
  const st = store.settings();
  const { pages } = listsCtx(st);
  return [{ id: INBOX, name: INBOX_NAME }, ...allPages(pages, cleanNames(st.tmNames), pageOrder(st.tmPageOrder, pages)).filter((p) => pages.find((x) => x.id === p.id)?.kind !== "panels")];
}
/** The connector's address on the relay, for the person to paste into Claude (Settings, Connectors, Add custom connector). */
export function connectorUrl(relayUrl: string | null, room: string | null): string | null {
  if (!relayUrl || !room || !HEX32.test(room) || !/^https:\/\/[a-z0-9.-]+(:443)?\/?$/i.test(relayUrl)) return null;
  return `${relayUrl.replace(/\/$/, "").replace(/:443$/, "")}/mcp/${room}`;
}
