import { deepStrictEqual, notStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { formatDelta, getGenderSymbol, runKey } from "./run-utils.ts";
import type { Run } from "../types.ts";

function createMockRun(overrides: Partial<Run> = {}): Run {
  return {
    eventName: "Test parkrun",
    eventId: 1,
    eventEdition: 1,
    eventDate: "2024-01-01T09:00:00Z",
    finishTime: "20:00",
    finishTimeSeconds: 1200,
    position: 10,
    totalFinishers: 100,
    genderPosition: 5,
    ageGrade: 65.0,
    ageCategory: "VM35-39",
    wasPb: false,
    wasFirstVisit: false,
    ...overrides,
  };
}

// === formatDelta ===

test("formatDelta - returns null when there is no previous run", () => {
  deepStrictEqual(formatDelta(65.0, null), null);
});

test("formatDelta - improvement is a green up-arrow with a + sign", () => {
  deepStrictEqual(formatDelta(67.3, 65.0), { text: "↑ +2.3%", color: "green" });
});

test("formatDelta - decline is a red down-arrow carrying the minus sign", () => {
  deepStrictEqual(formatDelta(63.0, 65.5), { text: "↓ -2.5%", color: "red" });
});

test("formatDelta - no change is a neutral dimmed arrow, not a red drop", () => {
  deepStrictEqual(formatDelta(65.0, 65.0), { text: "→ 0.0%", color: "dimmed" });
});

test("formatDelta - a sub-0.05 change reads as flat (arrow matches digits)", () => {
  // Raw delta is +0.04 but rounds to 0.0%, so it must render as flat, not green.
  deepStrictEqual(formatDelta(65.04, 65.0), {
    text: "→ 0.0%",
    color: "dimmed",
  });
});

// === getGenderSymbol ===

test("getGenderSymbol - veteran and senior categories use the 2nd char", () => {
  deepStrictEqual(getGenderSymbol("VM35-39"), "♂");
  deepStrictEqual(getGenderSymbol("VW35-39"), "♀");
  deepStrictEqual(getGenderSymbol("SM30-34"), "♂");
  deepStrictEqual(getGenderSymbol("SW30-34"), "♀");
});

test("getGenderSymbol - junior categories fall back to the JM check", () => {
  deepStrictEqual(getGenderSymbol("JM11-14"), "♂");
  deepStrictEqual(getGenderSymbol("JW11-14"), "♀");
});

// === runKey ===

test("runKey distinguishes editions on the same day and venues with the same edition", () => {
  const run = createMockRun({ eventId: 42, eventEdition: 17 });
  notStrictEqual(runKey(run), runKey({ ...run, eventEdition: 18 }));
  notStrictEqual(runKey(run), runKey({ ...run, eventId: 43 }));
});

test("runKey stays the same when the date or event name changes", () => {
  const run = createMockRun();
  const updated = {
    ...run,
    eventName: "Renamed parkrun",
    eventDate: "2024-01-02T00:00:00.000Z",
  };
  deepStrictEqual(runKey(run), runKey(updated));
});
