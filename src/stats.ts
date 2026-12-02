import type { Run } from "./types.ts";
import { eventDateToDate } from "./event-date.ts";

export function sortRunsByDateAsc(runs: Run[]): Run[] {
  return [...runs].sort((a, b) => a.eventDate.localeCompare(b.eventDate));
}

export function sortRunsByDateDesc(runs: Run[]): Run[] {
  return [...runs].sort((a, b) => b.eventDate.localeCompare(a.eventDate));
}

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
 * The `count` fastest *distinct* finish times across all runs, each paired with
 * the earliest run that achieved it. Distinct times (rather than the raw N
 * fastest runs) avoid duplicate entries when a time has been tied, so callers
 * drawing one marker per entry never get overlapping markers. Returns fewer
 * than `count` entries when there are fewer distinct times.
 */
export function getTopFinishes(runs: Run[], count = 3): TopFinish[] {
  const earliestByTime = new Map<number, Run>();
  for (const run of runs) {
    const existing = earliestByTime.get(run.finishTimeSeconds);
    if (!existing || run.eventDate.localeCompare(existing.eventDate) < 0) {
      earliestByTime.set(run.finishTimeSeconds, run);
    }
  }

  return [...earliestByTime.keys()]
    .sort((a, b) => a - b)
    .slice(0, count)
    .map((finishTimeSeconds, i) => ({
      rank: i + 1,
      finishTimeSeconds,
      run: earliestByTime.get(finishTimeSeconds) as Run,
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

/** Longest run of consecutive weeks anywhere in the history. */
function countBestStreak(weeks: Set<number>): number {
  const sorted = [...weeks].sort((a, b) => a - b);
  let best = 0;
  let streak = 0;
  let prev: number | null = null;

  for (const week of sorted) {
    streak = prev !== null && week === prev + 1 ? streak + 1 : 1;
    best = Math.max(best, streak);
    prev = week;
  }
  return best;
}

function computeStreak(
  runs: Run[],
  today: Date,
): { current: number; best: number } {
  if (runs.length === 0) return { current: 0, best: 0 };

  const weeks = new Set<number>();
  for (const run of runs) {
    weeks.add(parkrunWeekIndex(eventDateToDate(run.eventDate)));
  }

  return {
    current: countCurrentStreak(weeks, parkrunWeekIndex(today)),
    best: countBestStreak(weeks),
  };
}

export interface RunStats {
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

export function computeRunStats(runs: Run[], today = new Date()): RunStats {
  if (runs.length === 0) {
    return {
      totalRuns: 0,
      fastestTime: Number.POSITIVE_INFINITY,
      recentMedianTime: 0,
      bestAgeGrade: 0,
      bestAgeGradeCategory: "",
      bestTopPercent: 100,
      bestTopPercentRun: null,
      uniqueEvents: 0,
      streak: { current: 0, best: 0 },
    };
  }

  const firstRun = runs[0];
  let fastestTime = firstRun.finishTimeSeconds;
  let bestAgeGradeRun = firstRun;
  let bestTopPercentRun = firstRun;
  let bestTopPercent = (firstRun.position / firstRun.totalFinishers) * 100;
  const events = new Set<number>();

  for (const run of runs) {
    if (run.finishTimeSeconds < fastestTime) {
      fastestTime = run.finishTimeSeconds;
    }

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

  // Self-contained: take the 5 most recent runs by date regardless of the
  // caller's ordering, so the median can't silently depend on input order.
  const recentTimes = sortRunsByDateDesc(runs)
    .slice(0, 5)
    .map((r) => r.finishTimeSeconds)
    .sort((a, b) => a - b);

  return {
    totalRuns: runs.length,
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
    streak: computeStreak(runs, today),
  };
}
