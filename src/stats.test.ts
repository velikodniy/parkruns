import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  computeRunStats,
  getTopFinishes,
  nextRunMilestone,
  sortRunsByDateDesc,
} from "./stats.ts";
import type { Run } from "./types.ts";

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

test("sortRunsByDateDesc - sorts runs by date descending", () => {
  const runs: Run[] = [
    createMockRun({ eventDate: "2024-01-01T09:00:00Z" }),
    createMockRun({ eventDate: "2024-06-15T09:00:00Z" }),
    createMockRun({ eventDate: "2024-03-10T09:00:00Z" }),
  ];

  const sorted = sortRunsByDateDesc(runs);

  deepStrictEqual(sorted[0].eventDate, "2024-06-15T09:00:00Z");
  deepStrictEqual(sorted[1].eventDate, "2024-03-10T09:00:00Z");
  deepStrictEqual(sorted[2].eventDate, "2024-01-01T09:00:00Z");
});

test("sortRunsByDateDesc - does not mutate original array", () => {
  const runs: Run[] = [
    createMockRun({ eventDate: "2024-01-01T09:00:00Z" }),
    createMockRun({ eventDate: "2024-06-15T09:00:00Z" }),
  ];

  const sorted = sortRunsByDateDesc(runs);

  deepStrictEqual(runs[0].eventDate, "2024-01-01T09:00:00Z");
  deepStrictEqual(sorted !== runs, true);
});

test("computeRunStats - calculates total runs", () => {
  const runs = [createMockRun(), createMockRun(), createMockRun()];
  const stats = computeRunStats(runs);
  deepStrictEqual(stats.totalRuns, 3);
});

test("nextRunMilestone - returns the first milestone above the total", () => {
  deepStrictEqual(nextRunMilestone(47), 50);
  deepStrictEqual(nextRunMilestone(50), 100);
  deepStrictEqual(nextRunMilestone(2_500), 5_000);
  deepStrictEqual(nextRunMilestone(5_000), 7_500);
});

test("computeRunStats - finds fastest time", () => {
  const runs = [
    createMockRun({ finishTimeSeconds: 1500 }),
    createMockRun({ finishTimeSeconds: 1200 }),
    createMockRun({ finishTimeSeconds: 1350 }),
  ];
  const stats = computeRunStats(runs);
  deepStrictEqual(stats.fastestTime, 1200);
});

test("computeRunStats - finds best age grade", () => {
  const runs = [
    createMockRun({ ageGrade: 55.5 }),
    createMockRun({ ageGrade: 72.3 }),
    createMockRun({ ageGrade: 68.1 }),
  ];
  const stats = computeRunStats(runs);
  deepStrictEqual(stats.bestAgeGrade, 72.3);
});

test("computeRunStats - counts unique events", () => {
  const runs = [
    createMockRun({ eventId: 1, eventName: "Brighton" }),
    createMockRun({ eventId: 2, eventName: "Hove Promenade" }),
    createMockRun({ eventId: 1, eventName: "Brighton" }),
    createMockRun({ eventId: 3, eventName: "Worthing" }),
  ];
  const stats = computeRunStats(runs);
  deepStrictEqual(stats.uniqueEvents, 3);
});

test("computeRunStats identifies venues across renames and shared names", () => {
  const runs = [
    createMockRun({ eventId: 1, eventName: "Original name" }),
    createMockRun({ eventId: 1, eventName: "New name" }),
    createMockRun({ eventId: 2, eventName: "New name" }),
  ];
  deepStrictEqual(computeRunStats(runs).uniqueEvents, 2);
});

// === recentMedianTime tests ===

test("computeRunStats - calculates 5-run median with odd count", () => {
  // Runs sorted desc by date (most recent first)
  const runs = [
    createMockRun({
      finishTimeSeconds: 1100,
      eventDate: "2024-05-01T09:00:00Z",
    }),
    createMockRun({
      finishTimeSeconds: 1300,
      eventDate: "2024-04-01T09:00:00Z",
    }),
    createMockRun({
      finishTimeSeconds: 1000,
      eventDate: "2024-03-01T09:00:00Z",
    }),
    createMockRun({
      finishTimeSeconds: 1400,
      eventDate: "2024-02-01T09:00:00Z",
    }),
    createMockRun({
      finishTimeSeconds: 1200,
      eventDate: "2024-01-01T09:00:00Z",
    }),
  ];
  const sorted = sortRunsByDateDesc(runs);
  const stats = computeRunStats(sorted);
  // sorted times: 1000, 1100, 1200, 1300, 1400 → median = 1200
  deepStrictEqual(stats.recentMedianTime, 1200);
});

test("computeRunStats - calculates 5-run median with even count (2 runs)", () => {
  const runs = [
    createMockRun({
      finishTimeSeconds: 1200,
      eventDate: "2024-02-01T09:00:00Z",
    }),
    createMockRun({
      finishTimeSeconds: 1400,
      eventDate: "2024-01-01T09:00:00Z",
    }),
  ];
  const sorted = sortRunsByDateDesc(runs);
  const stats = computeRunStats(sorted);
  // (1200 + 1400) / 2 = 1300
  deepStrictEqual(stats.recentMedianTime, 1300);
});

test("computeRunStats - uses only most recent 5 runs for median", () => {
  const runs = [
    createMockRun({
      finishTimeSeconds: 1000,
      eventDate: "2024-06-01T09:00:00Z",
    }),
    createMockRun({
      finishTimeSeconds: 1100,
      eventDate: "2024-05-01T09:00:00Z",
    }),
    createMockRun({
      finishTimeSeconds: 1200,
      eventDate: "2024-04-01T09:00:00Z",
    }),
    createMockRun({
      finishTimeSeconds: 1300,
      eventDate: "2024-03-01T09:00:00Z",
    }),
    createMockRun({
      finishTimeSeconds: 1400,
      eventDate: "2024-02-01T09:00:00Z",
    }),
    createMockRun({
      finishTimeSeconds: 2000,
      eventDate: "2024-01-01T09:00:00Z",
    }), // ignored
  ];
  const sorted = sortRunsByDateDesc(runs);
  const stats = computeRunStats(sorted);
  // Only first 5: 1000, 1100, 1200, 1300, 1400 → median = 1200 (2000 excluded)
  deepStrictEqual(stats.recentMedianTime, 1200);
});

test("computeRunStats - handles single run for median", () => {
  const runs = [createMockRun({ finishTimeSeconds: 1500 })];
  const stats = computeRunStats(runs);
  deepStrictEqual(stats.recentMedianTime, 1500);
});

test("computeRunStats - calculates best top percent", () => {
  const runs = [
    createMockRun({ position: 50, totalFinishers: 200 }),
    createMockRun({ position: 10, totalFinishers: 100 }),
    createMockRun({ position: 30, totalFinishers: 150 }),
  ];
  const stats = computeRunStats(runs);
  deepStrictEqual(stats.bestTopPercent, 10);
  deepStrictEqual(stats.bestTopPercentRun, {
    position: 10,
    totalFinishers: 100,
  });
});

test("computeRunStats - bestTopPercent handles first place", () => {
  const runs = [createMockRun({ position: 1, totalFinishers: 500 })];
  const stats = computeRunStats(runs);
  deepStrictEqual(stats.bestTopPercent, 0.2);
});

test("computeRunStats - captures age category with best age grade", () => {
  const runs = [
    createMockRun({ ageGrade: 55.5, ageCategory: "VM35-39" }),
    createMockRun({ ageGrade: 72.3, ageCategory: "VM40-44" }),
    createMockRun({ ageGrade: 68.1, ageCategory: "VM45-49" }),
  ];
  const stats = computeRunStats(runs);
  deepStrictEqual(stats.bestAgeGrade, 72.3);
  deepStrictEqual(stats.bestAgeGradeCategory, "VM40-44");
});

test("computeRunStats - keeps a real result when every finish is last", () => {
  const runs = [
    createMockRun({ position: 40, totalFinishers: 40 }),
    createMockRun({ position: 25, totalFinishers: 25 }),
  ];
  const stats = computeRunStats(runs);
  deepStrictEqual(stats.bestTopPercent, 100);
  deepStrictEqual(stats.bestTopPercentRun, {
    position: 40,
    totalFinishers: 40,
  });
});

test("computeRunStats - keeps a real category when every age grade is zero", () => {
  const runs = [
    createMockRun({ ageGrade: 0, ageCategory: "VM45-49" }),
    createMockRun({ ageGrade: 0, ageCategory: "VM40-44" }),
  ];
  const stats = computeRunStats(runs);
  deepStrictEqual(stats.bestAgeGrade, 0);
  deepStrictEqual(stats.bestAgeGradeCategory, "VM45-49");
});

test("computeRunStats - streak counts consecutive weeks", () => {
  const runs = [
    createMockRun({ eventDate: "2024-01-20T09:00:00Z" }),
    createMockRun({ eventDate: "2024-01-13T09:00:00Z" }),
    createMockRun({ eventDate: "2024-01-06T09:00:00Z" }),
  ];
  const stats = computeRunStats(runs);
  deepStrictEqual(stats.streak.best, 3);
});

test("computeRunStats - streak breaks on gap week", () => {
  const runs = [
    createMockRun({ eventDate: "2024-01-20T09:00:00Z" }),
    createMockRun({ eventDate: "2024-01-06T09:00:00Z" }),
  ];
  const stats = computeRunStats(runs);
  deepStrictEqual(stats.streak.best, 1);
});

test("computeRunStats - streak handles year boundary", () => {
  const runs = [
    createMockRun({ eventDate: "2024-01-06T09:00:00Z" }),
    createMockRun({ eventDate: "2023-12-30T09:00:00Z" }),
  ];
  const stats = computeRunStats(runs);
  deepStrictEqual(stats.streak.best, 2);
});

test("computeRunStats - multiple runs same week count as 1", () => {
  const runs = [
    createMockRun({ eventDate: "2024-01-08T09:00:00Z" }),
    createMockRun({ eventDate: "2024-01-09T09:00:00Z" }),
  ];
  const stats = computeRunStats(runs);
  deepStrictEqual(stats.streak.best, 1);
});

test("computeRunStats - streak spans 53-week year boundary", () => {
  // 2020 is a 53-week ISO year; 2020-12-26 and 2021-01-02 are consecutive
  // Saturdays. The old YYYY-WW scheme hardcoded 52 and broke this.
  const runs = [
    createMockRun({ eventDate: "2021-01-02T09:00:00Z" }),
    createMockRun({ eventDate: "2020-12-26T09:00:00Z" }),
  ];
  const stats = computeRunStats(runs);
  deepStrictEqual(stats.streak.best, 2);
});

test("computeRunStats - current streak ends after a missed Saturday", () => {
  const runs = [
    createMockRun({ eventDate: "2026-08-08T00:00:00.000Z" }),
    createMockRun({ eventDate: "2026-08-01T00:00:00.000Z" }),
  ];

  const stats = computeRunStats(runs, new Date("2026-08-17T12:00:00.000Z"));

  deepStrictEqual(stats.streak, { current: 0, best: 2 });
});

test("computeRunStats - current streak remains active before Saturday", () => {
  const runs = [
    createMockRun({ eventDate: "2026-08-08T00:00:00.000Z" }),
    createMockRun({ eventDate: "2026-08-01T00:00:00.000Z" }),
  ];

  const stats = computeRunStats(runs, new Date("2026-08-14T12:00:00.000Z"));

  deepStrictEqual(stats.streak, { current: 2, best: 2 });
});

test("computeRunStats - recentMedianTime uses 5 newest regardless of input order", () => {
  // Deliberately unsorted; computeRunStats must select the 5 newest by date
  // itself, excluding the oldest run (2000), rather than trusting input order.
  const runs = [
    createMockRun({
      finishTimeSeconds: 1300,
      eventDate: "2024-03-01T09:00:00Z",
    }),
    createMockRun({
      finishTimeSeconds: 2000,
      eventDate: "2024-01-01T09:00:00Z",
    }),
    createMockRun({
      finishTimeSeconds: 1000,
      eventDate: "2024-06-01T09:00:00Z",
    }),
    createMockRun({
      finishTimeSeconds: 1200,
      eventDate: "2024-04-01T09:00:00Z",
    }),
    createMockRun({
      finishTimeSeconds: 1100,
      eventDate: "2024-05-01T09:00:00Z",
    }),
    createMockRun({
      finishTimeSeconds: 1400,
      eventDate: "2024-02-01T09:00:00Z",
    }),
  ];
  const stats = computeRunStats(runs);
  // 5 newest by date: 1000, 1100, 1200, 1300, 1400 → median 1200 (2000 excluded)
  deepStrictEqual(stats.recentMedianTime, 1200);
});

test("sortRunsByDateDesc - handles empty array", () => {
  const sorted = sortRunsByDateDesc([]);
  deepStrictEqual(sorted, []);
});

test("sortRunsByDateDesc - handles single run", () => {
  const runs = [createMockRun({ eventDate: "2024-01-01T09:00:00Z" })];
  const sorted = sortRunsByDateDesc(runs);
  deepStrictEqual(sorted.length, 1);
});

test("sortRunsByDateDesc - handles same dates", () => {
  const runs = [
    createMockRun({ eventDate: "2024-01-01T09:00:00Z", eventName: "A" }),
    createMockRun({ eventDate: "2024-01-01T09:00:00Z", eventName: "B" }),
  ];
  const sorted = sortRunsByDateDesc(runs);
  deepStrictEqual(sorted.length, 2);
});

test("computeRunStats - handles empty array", () => {
  const stats = computeRunStats([]);
  deepStrictEqual(stats.totalRuns, 0);
  deepStrictEqual(stats.fastestTime, Number.POSITIVE_INFINITY);
  deepStrictEqual(stats.bestAgeGrade, 0);
  deepStrictEqual(stats.uniqueEvents, 0);
  deepStrictEqual(stats.streak, { current: 0, best: 0 });
});

// === getTopFinishes tests ===

test("getTopFinishes - returns three fastest times ranked ascending", () => {
  const runs = [
    createMockRun({ finishTimeSeconds: 1500 }),
    createMockRun({ finishTimeSeconds: 1200 }),
    createMockRun({ finishTimeSeconds: 1350 }),
    createMockRun({ finishTimeSeconds: 1280 }),
  ];
  const top = getTopFinishes(runs, 3);
  deepStrictEqual(
    top.map((t) => t.finishTimeSeconds),
    [1200, 1280, 1350],
  );
  deepStrictEqual(
    top.map((t) => t.rank),
    [1, 2, 3],
  );
});

test("getTopFinishes - dedupes tied times so lines never overlap", () => {
  const runs = [
    createMockRun({ finishTimeSeconds: 1200 }),
    createMockRun({ finishTimeSeconds: 1200 }),
    createMockRun({ finishTimeSeconds: 1300 }),
    createMockRun({ finishTimeSeconds: 1400 }),
  ];
  const top = getTopFinishes(runs, 3);
  // 1200 appears once, not twice
  deepStrictEqual(
    top.map((t) => t.finishTimeSeconds),
    [1200, 1300, 1400],
  );
});

test("getTopFinishes - returns fewer entries than requested when distinct times are few", () => {
  const runs = [
    createMockRun({ finishTimeSeconds: 1200 }),
    createMockRun({ finishTimeSeconds: 1200 }),
  ];
  const top = getTopFinishes(runs, 3);
  deepStrictEqual(top.length, 1);
  deepStrictEqual(top[0].rank, 1);
});

test("getTopFinishes - representative run is the earliest occurrence of a time", () => {
  const runs = [
    createMockRun({
      finishTimeSeconds: 1200,
      eventDate: "2024-05-01T09:00:00Z",
      eventName: "Later PB",
    }),
    createMockRun({
      finishTimeSeconds: 1200,
      eventDate: "2024-01-01T09:00:00Z",
      eventName: "First PB",
    }),
  ];
  const top = getTopFinishes(runs, 3);
  deepStrictEqual(top[0].run.eventName, "First PB");
});

test("getTopFinishes - handles empty array", () => {
  deepStrictEqual(getTopFinishes([], 3), []);
});
