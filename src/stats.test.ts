import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { nextRunMilestone, prepareRunHistory } from "./stats.ts";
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

test("prepared history orders dates without mutating input or reversing ties", () => {
  const oldestA = createMockRun({
    eventName: "First on the older date",
    eventEdition: 1,
    eventDate: "2024-01-01T09:00:00Z",
  });
  const oldestB = createMockRun({
    eventName: "Second on the older date",
    eventEdition: 2,
    eventDate: oldestA.eventDate,
  });
  const newestA = createMockRun({
    eventEdition: 3,
    eventDate: "2024-06-15T09:00:00Z",
    ageCategory: "VM50-54",
  });
  const newestB = createMockRun({
    eventEdition: 4,
    eventDate: newestA.eventDate,
    ageCategory: "VM55-59",
  });
  const runs = [oldestA, newestA, oldestB, newestB];

  const history = prepareRunHistory(runs);

  deepStrictEqual(runs, [oldestA, newestA, oldestB, newestB]);
  deepStrictEqual(history.newestFirst, [newestA, newestB, oldestA, oldestB]);
  deepStrictEqual(history.oldestFirst, [oldestA, oldestB, newestA, newestB]);
  deepStrictEqual(history.stats.bestAgeGradeCategory, "VM50-54");
  deepStrictEqual(history.medalRanks.get(oldestA), 1);
  deepStrictEqual(history.medalRanks.get(oldestB), undefined);
});

test("run stats count all runs", () => {
  const runs = [createMockRun(), createMockRun(), createMockRun()];
  const { stats } = prepareRunHistory(runs);
  deepStrictEqual(stats.totalRuns, 3);
});

test("nextRunMilestone - returns the first milestone above the total", () => {
  deepStrictEqual(nextRunMilestone(47), 50);
  deepStrictEqual(nextRunMilestone(50), 100);
  deepStrictEqual(nextRunMilestone(2_500), 5_000);
  deepStrictEqual(nextRunMilestone(5_000), 7_500);
});

test("run stats find the fastest time", () => {
  const runs = [
    createMockRun({ finishTimeSeconds: 1500 }),
    createMockRun({ finishTimeSeconds: 1200 }),
    createMockRun({ finishTimeSeconds: 1350 }),
  ];
  const { stats } = prepareRunHistory(runs);
  deepStrictEqual(stats.fastestTime, 1200);
});

test("run stats find the best age grade", () => {
  const runs = [
    createMockRun({ ageGrade: 55.5 }),
    createMockRun({ ageGrade: 72.3 }),
    createMockRun({ ageGrade: 68.1 }),
  ];
  const { stats } = prepareRunHistory(runs);
  deepStrictEqual(stats.bestAgeGrade, 72.3);
});

test("run stats count unique events", () => {
  const runs = [
    createMockRun({ eventId: 1, eventName: "Brighton" }),
    createMockRun({ eventId: 2, eventName: "Hove Promenade" }),
    createMockRun({ eventId: 1, eventName: "Brighton" }),
    createMockRun({ eventId: 3, eventName: "Worthing" }),
  ];
  const { stats } = prepareRunHistory(runs);
  deepStrictEqual(stats.uniqueEvents, 3);
});

test("run stats identify venues across renames and shared names", () => {
  const runs = [
    createMockRun({ eventId: 1, eventName: "Original name" }),
    createMockRun({ eventId: 1, eventName: "New name" }),
    createMockRun({ eventId: 2, eventName: "New name" }),
  ];
  deepStrictEqual(prepareRunHistory(runs).stats.uniqueEvents, 2);
});

// === recentMedianTime tests ===

test("recent median handles an odd number of runs", () => {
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
  const { stats } = prepareRunHistory(runs);
  // sorted times: 1000, 1100, 1200, 1300, 1400 → median = 1200
  deepStrictEqual(stats.recentMedianTime, 1200);
});

test("recent median handles an even number of runs", () => {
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
  const { stats } = prepareRunHistory(runs);
  // (1200 + 1400) / 2 = 1300
  deepStrictEqual(stats.recentMedianTime, 1300);
});

test("recent median uses only the five most recent runs, even if unsorted", () => {
  const runs = [
    createMockRun({
      finishTimeSeconds: 900,
      eventDate: "2024-01-01T09:00:00Z",
    }),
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
  ];
  const { stats } = prepareRunHistory(runs);
  // The oldest run (900) is excluded, so the middle time is 1200.
  deepStrictEqual(stats.recentMedianTime, 1200);
});

test("recent median handles a single run", () => {
  const runs = [createMockRun({ finishTimeSeconds: 1500 })];
  const { stats } = prepareRunHistory(runs);
  deepStrictEqual(stats.recentMedianTime, 1500);
});

test("run stats find the best top percent", () => {
  const runs = [
    createMockRun({ position: 50, totalFinishers: 200 }),
    createMockRun({ position: 10, totalFinishers: 100 }),
    createMockRun({ position: 30, totalFinishers: 150 }),
  ];
  const { stats } = prepareRunHistory(runs);
  deepStrictEqual(stats.bestTopPercent, 10);
  deepStrictEqual(stats.bestTopPercentRun, {
    position: 10,
    totalFinishers: 100,
  });
});

test("best top percent handles first place", () => {
  const runs = [createMockRun({ position: 1, totalFinishers: 500 })];
  const { stats } = prepareRunHistory(runs);
  deepStrictEqual(stats.bestTopPercent, 0.2);
});

test("run stats capture the category with the best age grade", () => {
  const runs = [
    createMockRun({ ageGrade: 55.5, ageCategory: "VM35-39" }),
    createMockRun({ ageGrade: 72.3, ageCategory: "VM40-44" }),
    createMockRun({ ageGrade: 68.1, ageCategory: "VM45-49" }),
  ];
  const { stats } = prepareRunHistory(runs);
  deepStrictEqual(stats.bestAgeGrade, 72.3);
  deepStrictEqual(stats.bestAgeGradeCategory, "VM40-44");
});

test("run stats keep a real result when every finish is last", () => {
  const runs = [
    createMockRun({ position: 40, totalFinishers: 40 }),
    createMockRun({ position: 25, totalFinishers: 25 }),
  ];
  const { stats } = prepareRunHistory(runs);
  deepStrictEqual(stats.bestTopPercent, 100);
  deepStrictEqual(stats.bestTopPercentRun, {
    position: 40,
    totalFinishers: 40,
  });
});

test("run stats keep a real category when every age grade is zero", () => {
  const runs = [
    createMockRun({ ageGrade: 0, ageCategory: "VM45-49" }),
    createMockRun({ ageGrade: 0, ageCategory: "VM40-44" }),
  ];
  const { stats } = prepareRunHistory(runs);
  deepStrictEqual(stats.bestAgeGrade, 0);
  deepStrictEqual(stats.bestAgeGradeCategory, "VM45-49");
});

test("streak counts consecutive weeks", () => {
  const runs = [
    createMockRun({ eventDate: "2024-01-20T09:00:00Z" }),
    createMockRun({ eventDate: "2024-01-13T09:00:00Z" }),
    createMockRun({ eventDate: "2024-01-06T09:00:00Z" }),
  ];
  const { stats } = prepareRunHistory(runs);
  deepStrictEqual(stats.streak.best, 3);
});

test("streak breaks on a gap week", () => {
  const runs = [
    createMockRun({ eventDate: "2024-01-20T09:00:00Z" }),
    createMockRun({ eventDate: "2024-01-06T09:00:00Z" }),
  ];
  const { stats } = prepareRunHistory(runs);
  deepStrictEqual(stats.streak.best, 1);
});

test("streak handles the year boundary", () => {
  const runs = [
    createMockRun({ eventDate: "2024-01-06T09:00:00Z" }),
    createMockRun({ eventDate: "2023-12-30T09:00:00Z" }),
  ];
  const { stats } = prepareRunHistory(runs);
  deepStrictEqual(stats.streak.best, 2);
});

test("streak counts multiple runs in the same week as one", () => {
  const runs = [
    createMockRun({ eventDate: "2024-01-08T09:00:00Z" }),
    createMockRun({ eventDate: "2024-01-09T09:00:00Z" }),
  ];
  const { stats } = prepareRunHistory(runs);
  deepStrictEqual(stats.streak.best, 1);
});

test("streak spans a 53-week year boundary", () => {
  // 2020 is a 53-week ISO year; 2020-12-26 and 2021-01-02 are consecutive
  // Saturdays. The old YYYY-WW scheme hardcoded 52 and broke this.
  const runs = [
    createMockRun({ eventDate: "2021-01-02T09:00:00Z" }),
    createMockRun({ eventDate: "2020-12-26T09:00:00Z" }),
  ];
  const { stats } = prepareRunHistory(runs);
  deepStrictEqual(stats.streak.best, 2);
});

test("current streak ends after a missed Saturday", () => {
  const runs = [
    createMockRun({ eventDate: "2026-08-08T00:00:00.000Z" }),
    createMockRun({ eventDate: "2026-08-01T00:00:00.000Z" }),
  ];

  const { stats } = prepareRunHistory(
    runs,
    new Date("2026-08-17T12:00:00.000Z"),
  );

  deepStrictEqual(stats.streak, { current: 0, best: 2 });
});

test("current streak remains active before Saturday", () => {
  const runs = [
    createMockRun({ eventDate: "2026-08-08T00:00:00.000Z" }),
    createMockRun({ eventDate: "2026-08-01T00:00:00.000Z" }),
  ];

  const { stats } = prepareRunHistory(
    runs,
    new Date("2026-08-14T12:00:00.000Z"),
  );

  deepStrictEqual(stats.streak, { current: 2, best: 2 });
});

test("run stats handle empty history", () => {
  const { stats } = prepareRunHistory([]);
  deepStrictEqual(stats.totalRuns, 0);
  deepStrictEqual(stats.fastestTime, Number.POSITIVE_INFINITY);
  deepStrictEqual(stats.bestAgeGrade, 0);
  deepStrictEqual(stats.uniqueEvents, 0);
  deepStrictEqual(stats.streak, { current: 0, best: 0 });
});

test("medals rank the three fastest distinct times", () => {
  const runs = [
    createMockRun({ finishTimeSeconds: 1500 }),
    createMockRun({ finishTimeSeconds: 1200 }),
    createMockRun({ finishTimeSeconds: 1350 }),
    createMockRun({ finishTimeSeconds: 1280 }),
  ];
  const { topFinishes: top } = prepareRunHistory(runs);
  deepStrictEqual(
    top.map((t) => t.finishTimeSeconds),
    [1200, 1280, 1350],
  );
  deepStrictEqual(
    top.map((t) => t.rank),
    [1, 2, 3],
  );
});

test("medals deduplicate tied times so lines never overlap", () => {
  const runs = [
    createMockRun({ finishTimeSeconds: 1200 }),
    createMockRun({ finishTimeSeconds: 1200 }),
    createMockRun({ finishTimeSeconds: 1300 }),
    createMockRun({ finishTimeSeconds: 1400 }),
  ];
  const { topFinishes: top } = prepareRunHistory(runs);
  // 1200 appears once, not twice
  deepStrictEqual(
    top.map((t) => t.finishTimeSeconds),
    [1200, 1300, 1400],
  );
});

test("medals assign only one rank when all times are tied", () => {
  const runs = [
    createMockRun({ finishTimeSeconds: 1200 }),
    createMockRun({ finishTimeSeconds: 1200 }),
  ];
  const { topFinishes: top } = prepareRunHistory(runs);
  deepStrictEqual(top.length, 1);
  deepStrictEqual(top[0].rank, 1);
});

test("a medal represents the earliest occurrence of a time", () => {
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
  const { topFinishes: top } = prepareRunHistory(runs);
  deepStrictEqual(top[0].run.eventName, "First PB");
});

test("medals handle empty history", () => {
  deepStrictEqual(prepareRunHistory([]).topFinishes, []);
});
