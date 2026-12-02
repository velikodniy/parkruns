import type { Run } from "./types.ts";
import { eventDateToDate } from "./event-date.ts";

const MEDAL_COUNT = 3;

const RUN_MILESTONES = [25, 50, 100, 250, 500, 1_000, 2_500, 5_000];

/** The first standard run milestone above the completed run count. */
export function nextRunMilestone(totalRuns: number): number {
  const milestone = RUN_MILESTONES.find((milestone) => milestone > totalRuns);
  if (milestone !== undefined) return milestone;

  return (Math.floor(totalRuns / 2_500) + 1) * 2_500;
}

export interface TopFinish {
  /** 1 = fastest, 2 = second fastest, ... */
  rank: number;
  finishTimeSeconds: number;
  /** The earliest run that achieved this time (for tooltips). */
  run: Run;
}

/**
 * The three fastest distinct finish times and the earliest run for each time.
 * Runs arrive oldest first, with input order preserved for equal dates.
 */
function getTopFinishes(oldestFirst: Run[]): TopFinish[] {
  const bestRuns: Run[] = [];
  for (const run of oldestFirst) {
    const index = bestRuns.findIndex(
      (best) => best.finishTimeSeconds >= run.finishTimeSeconds,
    );
    if (index < 0) {
      if (bestRuns.length < MEDAL_COUNT) bestRuns.push(run);
    } else if (bestRuns[index].finishTimeSeconds !== run.finishTimeSeconds) {
      bestRuns.splice(index, 0, run);
      if (bestRuns.length > MEDAL_COUNT) bestRuns.pop();
    }
  }

  return bestRuns.map((run, index) => ({
    rank: index + 1,
    finishTimeSeconds: run.finishTimeSeconds,
    run,
  }));
}

/**
 * Median of a pre-sorted numeric array. The even-length average is rounded to a
 * whole number because the only caller (recentMedianTime) is in whole seconds.
 */
function median(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  }
  return sorted[mid];
}

const MS_PER_DAY = 86400000;
const MS_PER_WEEK = 7 * MS_PER_DAY;
const SATURDAY_EPOCH = Date.UTC(1970, 0, 3);

/**
 * Saturday-to-Friday parkrun week bucket, computed from the UTC calendar date
 * so the result is independent of the viewer's timezone.
 */
function parkrunWeekIndex(date: Date): number {
  const utcMidnight = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
  );
  return Math.floor((utcMidnight - SATURDAY_EPOCH) / MS_PER_WEEK);
}

/** Count consecutive weeks ending in the current Saturday-Friday week. */
function countCurrentStreak(weeks: Set<number>, currentWeek: number): number {
  let streak = 0;
  let week = currentWeek;
  while (weeks.has(week)) {
    streak++;
    week--;
  }
  return streak;
}

/** Longest run of consecutive weeks, given the weeks in newest-first order. */
function countBestStreak(weeks: Set<number>): number {
  let best = 0;
  let streak = 0;
  let prev: number | null = null;

  for (const week of weeks) {
    streak = prev !== null && week === prev - 1 ? streak + 1 : 1;
    best = Math.max(best, streak);
    prev = week;
  }
  return best;
}

function computeStreak(
  newestFirst: Run[],
  today: Date,
): { current: number; best: number } {
  const weeks = new Set<number>();
  for (const run of newestFirst) {
    weeks.add(parkrunWeekIndex(eventDateToDate(run.eventDate)));
  }

  return {
    current: countCurrentStreak(weeks, parkrunWeekIndex(today)),
    best: countBestStreak(weeks),
  };
}

interface RunStats {
  totalRuns: number;
  fastestTime: number;
  recentMedianTime: number; // 5-run median
  bestAgeGrade: number;
  bestAgeGradeCategory: string;
  bestTopPercent: number; // best (lowest) top % finish
  bestTopPercentRun: { position: number; totalFinishers: number } | null;
  uniqueEvents: number;
  streak: { current: number; best: number };
}

function computeRunStats(
  newestFirst: Run[],
  fastestTime: number,
  today: Date,
): RunStats {
  if (newestFirst.length === 0) {
    return {
      totalRuns: 0,
      fastestTime,
      recentMedianTime: 0,
      bestAgeGrade: 0,
      bestAgeGradeCategory: "",
      bestTopPercent: 100,
      bestTopPercentRun: null,
      uniqueEvents: 0,
      streak: { current: 0, best: 0 },
    };
  }

  const firstRun = newestFirst[0];
  let bestAgeGradeRun = firstRun;
  let bestTopPercentRun = firstRun;
  let bestTopPercent = (firstRun.position / firstRun.totalFinishers) * 100;
  const events = new Set<number>();

  for (const run of newestFirst) {
    if (run.ageGrade > bestAgeGradeRun.ageGrade) {
      bestAgeGradeRun = run;
    }

    const topPercent = (run.position / run.totalFinishers) * 100;
    if (topPercent < bestTopPercent) {
      bestTopPercent = topPercent;
      bestTopPercentRun = run;
    }

    events.add(run.eventId);
  }

  const recentTimes = newestFirst
    .slice(0, 5)
    .map((r) => r.finishTimeSeconds)
    .sort((a, b) => a - b);

  return {
    totalRuns: newestFirst.length,
    fastestTime,
    recentMedianTime: median(recentTimes),
    bestAgeGrade: bestAgeGradeRun.ageGrade,
    bestAgeGradeCategory: bestAgeGradeRun.ageCategory,
    bestTopPercent,
    bestTopPercentRun: {
      position: bestTopPercentRun.position,
      totalFinishers: bestTopPercentRun.totalFinishers,
    },
    uniqueEvents: events.size,
    streak: computeStreak(newestFirst, today),
  };
}

export interface RunHistory {
  newestFirst: Run[];
  oldestFirst: Run[];
  topFinishes: TopFinish[];
  medalRanks: ReadonlyMap<Run, number>;
  stats: RunStats;
  visitedCountries: string[];
}

/** Prepare unsorted profile runs without mutating them or reordering date ties. */
export function prepareRunHistory(runs: Run[], today = new Date()): RunHistory {
  const newestFirst = [...runs].sort((a, b) =>
    b.eventDate.localeCompare(a.eventDate),
  );
  const oldestFirst: Run[] = [];

  // Reverse the date groups, not the runs in each group, so same-date
  // chart points and medal representatives still follow input order.
  for (let end = newestFirst.length; end > 0;) {
    const date = newestFirst[end - 1].eventDate;
    let start = end - 1;
    while (start > 0 && newestFirst[start - 1].eventDate === date) start--;
    for (let i = start; i < end; i++) oldestFirst.push(newestFirst[i]);
    end = start;
  }

  const visitedCountries = new Set<string>();
  for (let i = newestFirst.length - 1; i >= 0; i--) {
    const { countryISO } = newestFirst[i];
    if (countryISO) visitedCountries.add(countryISO);
  }

  const topFinishes = getTopFinishes(oldestFirst);
  return {
    newestFirst,
    oldestFirst,
    topFinishes,
    medalRanks: new Map(topFinishes.map(({ run, rank }) => [run, rank])),
    stats: computeRunStats(
      newestFirst,
      topFinishes[0]?.finishTimeSeconds ?? Number.POSITIVE_INFINITY,
      today,
    ),
    visitedCountries: [...visitedCountries],
  };
}
