import { productivityOn } from "./productivity.ts";
import type { Doc, Settings, Todo } from "./model";

export const ACTION_MAX = 160;
export const SOURCE_MAX = 2048;
export interface ResumeContext { action: string; source?: string }

// Store the browser's canonical HTTPS spelling so Foundation opens the same destination.
export function resumeSource(value: unknown): string | null {
  if (typeof value !== "string" || value.length > SOURCE_MAX || !/^https:\/\/[^/\\?#\s]/i.test(value)
    || /[\s\\\p{Cc}\p{Cf}]/u.test(value) || /^https:\/\/[^/?#]*@/i.test(value)) return null;
  try {
    const url = new URL(value);
    return url.hostname && !url.username && !url.password && url.href.length <= SOURCE_MAX ? url.href : null;
  } catch { return null; }
}

export function resumeContext(raw: unknown): ResumeContext | null {
  if (!raw || typeof raw !== "object") return null;
  const { action, source } = raw as Partial<ResumeContext>;
  if (typeof action !== "string" || !action.trim() || action.length > ACTION_MAX || /[\p{Cc}]/u.test(action)) return null;
  if (source === undefined) return { action: action.trim() };
  const safe = resumeSource(source);
  return safe ? { action: action.trim(), source: safe } : null;
}

export function openPrivateTodo(d: Doc | undefined): d is Doc<Todo> {
  return !!d && d.kind === "todo" && d.ws === null && !!d.data && !d.data.done && !d.data.clearedAt;
}

// Both the editor and the Tab relay enter here before writing to the encrypted owner record.
export function resumeEdit(
  s: { status: string; role: string | null; userId: string | null; docs: Map<string, Doc> },
  settings: Partial<Settings>, account: unknown, task: unknown, value: unknown, before: unknown,
) {
  if (settings.privateMode || !productivityOn(settings, "resume-context") || s.status !== "unlocked" || s.role !== "owner" || !account || account !== s.userId || account === "ps-overlay"
    || typeof task !== "string" || !task || task.length > 200) return null;
  const d = s.docs.get(task);
  if (!openPrivateTodo(d)) return null;
  const context = resumeContext(value);
  if (!context && value !== null) return null;
  const previous = resumeContext(before);
  if (!previous && before !== null) return null;
  const saved = JSON.stringify(resumeContext(d.data.resumeContext));
  if (saved !== JSON.stringify(previous) && saved !== JSON.stringify(context)) return null;
  return { doc: d, context };
}
