import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  eventDateToDate,
  eventDateToISOString,
  eventMonthKey,
  formatEventDate,
  formatEventWeekday,
} from "./event-date.ts";

test("event dates retain their calendar day in every viewer timezone", () => {
  const eventDate = "2026-08-15T00:00:00.000Z";

  deepStrictEqual(eventDateToDate(eventDate).toISOString(), eventDate);
  deepStrictEqual(eventDateToISOString("2026-08-15"), eventDate);
  deepStrictEqual(formatEventDate(eventDate, "en-GB"), "15/08/2026");
  deepStrictEqual(formatEventWeekday(eventDate), "Sat");
  deepStrictEqual(eventMonthKey(eventDate), "2026-08");
});
