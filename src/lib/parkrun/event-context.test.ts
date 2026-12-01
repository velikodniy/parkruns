import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { Run } from "../../types.ts";
import { contextualizeRuns, type EventContext } from "./event-context.ts";

const run: Run = {
  eventName: "Test parkrun",
  eventId: 1,
  eventEdition: 2,
  eventDate: "2026-08-15T00:00:00.000Z",
  finishTime: "20:00",
  finishTimeSeconds: 1200,
  position: 1,
  totalFinishers: 100,
  genderPosition: 1,
  ageGrade: 70,
  ageCategory: "VM35-39",
  wasPb: false,
  wasFirstVisit: false,
};

test("contextualizeRuns resolves each run once", () => {
  const event: EventContext = {
    coordinates: [51.4, -0.3],
    countryISO: "gb",
    displayName: "Test",
    eventUrl: null,
    resultsUrl: null,
  };
  let calls = 0;

  const result = contextualizeRuns([run], (input) => {
    calls++;
    deepStrictEqual(input, run);
    return event;
  });

  deepStrictEqual(calls, 1);
  deepStrictEqual(result, [{ run, event }]);
});
