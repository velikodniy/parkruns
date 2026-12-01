import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { Run } from "./types.ts";
import { buildCalendarYearData } from "./calendar-data.ts";

function run(eventDate: string, eventId: number): Run {
  return {
    eventName: "Test",
    eventId,
    eventEdition: 1,
    eventDate,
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
}

function occupiedWeekKeys(runs: Run[]): string[] {
  return buildCalendarYearData(runs).flatMap(({ year, weeks }) =>
    weeks
      .filter(({ count }) => count > 0)
      .map(({ week, count }) => `${year}:${week.toISOString()}:${count}`),
  );
}

test("calendar data is empty when there are no runs", () => {
  deepStrictEqual(buildCalendarYearData([]), []);
});

test("calendar shares all runs in a cross-year overlap week", () => {
  const newYearEveRun = run("2021-12-31T00:00:00.000Z", 1);
  const newYearDayRun = run("2022-01-01T00:00:00.000Z", 2);
  const years = buildCalendarYearData([newYearEveRun, newYearDayRun]);
  const previousYearLastWeek = years[0].weeks.at(-1);
  const currentYearFirstWeek = years[1].weeks[0];

  deepStrictEqual(previousYearLastWeek?.week, currentYearFirstWeek.week);
  deepStrictEqual(previousYearLastWeek?.runs, [newYearEveRun, newYearDayRun]);
  deepStrictEqual(previousYearLastWeek?.count, 2);
  deepStrictEqual(currentYearFirstWeek.runs, [newYearEveRun, newYearDayRun]);
  deepStrictEqual(currentYearFirstWeek.count, 2);
});

test("calendar credits a New Year run to the same week in both rows", () => {
  const boundaryRun = run("2026-01-03T00:00:00.000Z", 2);
  const years = buildCalendarYearData([
    run("2025-01-04T00:00:00.000Z", 1),
    boundaryRun,
  ]);
  const previousYearLastWeek = years[0].weeks.at(-1);
  const currentYearFirstWeek = years[1].weeks[0];

  deepStrictEqual(previousYearLastWeek?.week, currentYearFirstWeek.week);
  deepStrictEqual(previousYearLastWeek?.runs, [boundaryRun]);
  deepStrictEqual(previousYearLastWeek?.count, 1);
  deepStrictEqual(currentYearFirstWeek.runs, [boundaryRun]);
  deepStrictEqual(currentYearFirstWeek.count, 1);
});

test("calendar keeps distinct weeks separate at a Sunday boundary", () => {
  const previousYearRun = run("2022-12-31T00:00:00.000Z", 1);
  const currentYearRun = run("2023-01-01T00:00:00.000Z", 2);
  const years = buildCalendarYearData([previousYearRun, currentYearRun]);
  const previousYearLastWeek = years[0].weeks.at(-1);
  const currentYearFirstWeek = years[1].weeks[0];

  deepStrictEqual(
    previousYearLastWeek?.week,
    new Date("2022-12-25T00:00:00.000Z"),
  );
  deepStrictEqual(previousYearLastWeek?.runs, [previousYearRun]);
  deepStrictEqual(previousYearLastWeek?.count, 1);
  deepStrictEqual(
    currentYearFirstWeek.week,
    new Date("2023-01-01T00:00:00.000Z"),
  );
  deepStrictEqual(currentYearFirstWeek.runs, [currentYearRun]);
  deepStrictEqual(currentYearFirstWeek.count, 1);
});

test("calendar week structure does not depend on run order", () => {
  const runs = [
    run("2021-01-01T00:00:00.000Z", 1),
    run("2022-06-18T00:00:00.000Z", 2),
    run("2023-12-30T00:00:00.000Z", 3),
  ];

  deepStrictEqual(occupiedWeekKeys(runs), occupiedWeekKeys(runs.toReversed()));
});
