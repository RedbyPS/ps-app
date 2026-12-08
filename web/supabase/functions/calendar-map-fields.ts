// Shared wire format for the client and the Calendar edge function.
export interface GoogleMapEvent {
  id: string;
  title: string;
  start: number | string;
  end: number | string;
  timeZone: string;
}
export type MapEventFields = GoogleMapEvent & { start: string; end: string };

function instant(value: unknown) {
  if (typeof value !== "number") {
    if (typeof value !== "string" || value.length > 32
      || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/.test(value)) return null;
    const day = value.slice(0, 10), midnight = new Date(day + "T00:00:00Z");
    if (!Number.isFinite(midnight.getTime()) || !midnight.toISOString().startsWith(day)) return null;
  }
  const date = new Date(value);
  date.setUTCMilliseconds(0); // Google templates support whole seconds.
  return date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999 ? date.toISOString() : null;
}

export function mapEventFields(input: unknown): MapEventFields | null {
  if (!input || typeof input !== "object") return null;
  const { id, title, start, end, timeZone } = input as GoogleMapEvent;
  if (typeof id !== "string" || !id.trim() || id.length > 256 || /[\x00-\x1f\x7f]/.test(id)
    || typeof title !== "string" || !title.trim() || title.length > 200 || /[\x00-\x1f\x7f]/.test(title)
    || typeof timeZone !== "string" || !/^[a-zA-Z][a-zA-Z0-9_+\-/]{0,79}$/.test(timeZone)) return null;
  try { new Intl.DateTimeFormat("en", { timeZone }); } catch { return null; }
  const from = instant(start), until = instant(end);
  if (!from || !until || until <= from || Date.parse(until) - Date.parse(from) > 7 * 86_400_000) return null;
  return { id, title: title.trim(), start: from, end: until, timeZone };
}
