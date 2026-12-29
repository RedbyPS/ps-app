// 1.93 Grace: which kept versions the Kept versions screen may act on, and how it shows them (design section 3 and R5).
// Pure: no imports of the vault, so tests/keptkinds.test.ts runs it with plain values.

/** Copyable user data: Put back, Restore as a copy, Delete again. */
export const COPYABLE = new Set(["todo", "note", "journal", "draft", "quote", "psnote", "tzperson", "ctask"]);
/** One record per thing: Put back and Delete again, never a copy. */
export const PUT_BACK_ONLY = new Set(["daylog", "fit", "fsleep", "fprog", "fwork", "fact", "remind", "tzzones", "tablayout", "phonelayout",
  "client", "project", "wsmeta", "update", "tick", "meeting", "agenda", "brief"]);
/** Every other kind (settings, machine, mail, relay, Second Computer, secrets, files, unknown): read only. */
export type KindClass = "copyable" | "putback" | "readonly";
export const kindClass = (kind: string | null): KindClass => !kind ? "readonly" : COPYABLE.has(kind) ? "copyable" : PUT_BACK_ONLY.has(kind) ? "putback" : "readonly";

/** Fields Put back never replays (they keep the current record's value): keys, invites, membership, authorship. */
const PROTECTED: Record<string, string[]> = {
  client: ["keys", "key", "invite", "invites", "agent", "agentId", "wsKey", "members"],
  wsmeta: ["members", "invite", "invites", "keys", "owner"],
  project: ["clientWs", "keys"],
  tick: ["author", "by"],
  ctask: ["author", "by"],
};
/** Field names never shown in a preview (their value is replaced by the "Hidden" line). */
const SECRET = /key|token|secret|pass|invite|agent|private|cookie|auth|session/i;

/** Web review r1 finding 4: what Put back may write back, per kind. Kinds that hold shared or account data name their fields
 *  (positive list); a kind whose record is wholly the person's own content takes it all, still without protected fields. */
const PUT_BACK_FIELDS: Record<string, string[]> = {
  client: ["name", "company", "email", "phone", "notes", "website", "address"],
  project: ["name", "title", "status", "notes", "due", "stage"],
  wsmeta: ["name", "title"],
  tick: ["done"],
  // Review round 2: shared client workspace records name their fields too. Web review round 3: a project task's whole
  // content (core/model.ts CTask: its project, title, detail, due and order), so a copy shows in its project.
  ctask: ["projectId", "title", "detail", "due", "order", "notes", "status", "done"],
  update: ["title", "text", "body"],
};
const NEVER = /key|token|secret|pass|invite|agent|private|priv|cookie|auth|session|member|owner|author/i;
/** Put back (R5): the kept fields over the current record, keeping its protected fields; no times or send marks from the
 *  kept envelope (the edit gets fresh change stamps when it is saved). */
export function putBackData(kind: string, kept: unknown, current: unknown): unknown {
  if (!kept || typeof kept !== "object" || Array.isArray(kept)) return kept;
  const k = kept as Record<string, unknown>;
  const cur = current && typeof current === "object" ? current as Record<string, unknown> : {};
  const named = PUT_BACK_FIELDS[kind];
  const next: Record<string, unknown> = named ? { ...cur } : { ...k };
  if (named) { for (const f of named) if (f in k) next[f] = k[f]; }
  // Put back never moves a live project task to another project (a copy, with no current record, keeps its kept project).
  if (kind === "ctask" && typeof cur.projectId === "string") next.projectId = cur.projectId;
  delete next._t; delete next.__t; delete next.times;
  for (const f of new Set([...(PROTECTED[kind] ?? []), ...Object.keys(next).filter((x) => NEVER.test(x))])) { if (f in cur) next[f] = cur[f]; else delete next[f]; }
  return next;
}
/** Restore as a copy: the kept fields without identity, authorship or protected fields. */
export function copyData(kind: string, kept: unknown): unknown {
  const d = putBackData(kind, kept, {});
  if (d && typeof d === "object") { const o = d as Record<string, unknown>; delete o.id; delete o.author; delete o.by; }
  return d;
}

export type PreviewLine = { label: string; value: string; hidden?: boolean };
/** Web review r1 finding 2: what a preview may show, per kind, by name (a positive list). A kind not listed shows no field at
 *  all (its title line only), so a key, a token, a private key or anything nested in a list is never shown. List fields show
 *  only their items' title or text. */
const PREVIEW_FIELDS: Record<string, string[]> = {
  todo: ["title", "notes", "due", "done", "priority", "list", "subtasks"], note: ["title", "html"], journal: ["date", "title", "text"],
  draft: ["subject", "to", "body", "text"], quote: ["title", "client", "total", "text"], psnote: ["title", "text"], tzperson: ["name", "zone", "city"],
  ctask: ["title", "notes", "due", "status"], daylog: ["date", "items"], remind: ["items"], client: ["name", "company", "email", "phone", "notes"],
  project: ["name", "title", "status", "notes"], wsmeta: ["name", "title"], update: ["title", "text"], tick: ["title", "done"],
  meeting: ["title", "when", "notes"], agenda: ["title", "text"], brief: ["title", "text"], bgdev: ["name"], screentime: ["day"],
  tzzones: ["zones"], fit: ["name", "date"], fsleep: ["date"], fprog: ["name"], fwork: ["name", "date"], fact: ["date"],
};
const LINES = 12, CHARS = 200;
const plain = (v: string) => v.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, CHARS);
/** A passive, plain text projection (design section 3): labels and short text only; nothing is mounted, fetched or opened. */
export function preview(kind: string | null, data: unknown): PreviewLine[] {
  const fields = kind ? PREVIEW_FIELDS[kind] : undefined;
  if (!fields || !data || typeof data !== "object" || Array.isArray(data)) return [];
  const o = data as Record<string, unknown>, out: PreviewLine[] = [];
  for (const f of fields) {
    if (out.length >= LINES) break;
    const v = o[f];
    if (typeof v === "string" && v.trim()) out.push({ label: f, value: plain(v) });
    else if (typeof v === "number" || typeof v === "boolean") out.push({ label: f, value: String(v) });
    else if (Array.isArray(v)) {
      for (const [n, x] of v.slice(0, LINES).entries()) {
        if (out.length >= LINES) break;
        const t = typeof x === "string" ? x : x && typeof x === "object" ? (x as Record<string, unknown>).title ?? (x as Record<string, unknown>).text ?? (x as Record<string, unknown>).name : null;
        if (typeof t === "string" && t.trim()) out.push({ label: `${f} ${n + 1}`, value: plain(t) });
      }
    }
  }
  return out;
}
/** Web review r1 finding 1: kinds only Master itself writes (never a person's typing): only these keep just the first and the
 *  latest version of a record. A positive list; anything not on it (a device name, private project notes, a typed reply,
 *  every unknown kind) keeps every version. */
export const MACHINE_ONLY = new Set(["screentime", "linkdev", "phonedev", "cstats", "iemail", "ithread", "irep", "meetfire", "meetdismiss", "sstat", "sidx"]);
/** Kinds whose record points at a separate sealed file the version does not contain. */
export const HAS_FILE = new Set(["rcpt", "doc", "srec"]);
