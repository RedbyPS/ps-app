import assert from "node:assert/strict";
import test from "node:test";
import { requestGoogleMapEvent } from "../src/core/google-map-event.ts";

const account = "test-owner";
const event = { id: "map-occurrence-17", title: "Lesson & review?", start: "2026-11-01T01:30:00-04:00", end: "2026-11-01T01:30:00-05:00", timeZone: "America/New_York" };

test("Google template retains both instants through a DST fold and only includes the approved fields", async () => {
  const input = { ...event, notes: "private", attendees: ["someone@example.com"] };
  const r = await requestGoogleMapEvent(input, account, account);
  assert.equal(r.kind, "needs-confirmation");
  if (r.kind !== "needs-confirmation") throw new Error("Expected template");
  const url = new URL(r.url);
  assert.equal(url.origin + url.pathname, "https://calendar.google.com/calendar/render");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    action: "TEMPLATE", text: "Lesson & review?", dates: "20261101T053000Z/20261101T063000Z", ctz: "America/New_York",
  });
});

test("only the active account can prepare a Google form", () => {
  assert.equal(requestGoogleMapEvent(event, account, null).kind,"unavailable");
  assert.equal(requestGoogleMapEvent(event, account, "other-owner").kind,"unavailable");
  assert.equal(requestGoogleMapEvent(event, account, account).kind,"needs-confirmation");
});

test("invalid inputs do not produce a Google form", () => {
  for (const patch of [{ id: "" }, { title: " " }, { title: "a".repeat(201) }, { start: "2026-12-08" },
    { start: "2026-02-30T09:00:00Z", end: "2026-03-02T10:00:00Z" },
    { end: "2027-12-08T09:00:00Z" }, { timeZone: "invalid tz" }, { end: event.start }]) {
    assert.equal(requestGoogleMapEvent({ ...event, ...patch }, account, account).kind, "unavailable");
  }
});
