import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { buildVisitedEvents } from "./map-data.ts";

test("the newest located visit supplies the marker and all visits count", () => {
  const events = buildVisitedEvents([
    { eventId: 1, eventName: "Unknown", coordinates: null },
    { eventId: 2, eventName: "Never located", coordinates: null },
    { eventId: 1, eventName: "New course", coordinates: [51, -1] },
    { eventId: 1, eventName: "Old course", coordinates: [50, -2] },
    { eventId: 1, eventName: "Unknown" },
  ]);
  deepStrictEqual(events, [
    { id: 1, name: "New course", coordinates: [51, -1], visitCount: 4 },
  ]);
});
