import * as d3 from "d3";
import { eventMonthKey } from "./event-date.ts";
import type { RunHistory, TopFinish } from "./stats.ts";
import type { Run } from "./types.ts";

const AXIS_GAP_SECONDS = 15;
const MAX_TIME_SECONDS = 3600;

export const FINISH_TIME_RUN_LIMIT = 25;

export interface AgeGradeChartData {
  runs: Run[];
  domain: [number, number];
}

function getAgeGradeDomain(runs: Run[]): [number, number] {
  const minimum = Math.min(40, d3.min(runs, (run: Run) => run.ageGrade) ?? 40);
  const maximum = d3.max(runs, (run: Run) => run.ageGrade) ?? 100;
  return [minimum - 5, maximum > 100 ? maximum + 5 : 100];
}

export interface FinishTimeChartData {
  visibleRuns: Run[];
  topFinishes: TopFinish[];
  medalRanks: ReadonlyMap<Run, number>;
  domain: [number, number];
  rollingMedian: number[] | null;
}

function getFinishTimeDomain(
  visibleRuns: Run[],
  topFinishes: TopFinish[],
): [number, number] {
  const [visibleMin, visibleMax] = d3.extent(
    visibleRuns,
    (run) => run.finishTimeSeconds,
  );
  const [medalMin, medalMax] = d3.extent(
    topFinishes,
    (finish) => finish.finishTimeSeconds,
  );
  const minTime = visibleMin ?? medalMin ?? 0;
  const maxTime = visibleMax ?? medalMax ?? MAX_TIME_SECONDS;

  return [
    Math.min(minTime, medalMin ?? minTime) - AXIS_GAP_SECONDS,
    Math.max(maxTime, medalMax ?? maxTime) + AXIS_GAP_SECONDS,
  ];
}

function buildFinishTimeChartData({
  oldestFirst,
  topFinishes,
  medalRanks,
}: RunHistory): FinishTimeChartData {
  const visibleRuns = oldestFirst.slice(-FINISH_TIME_RUN_LIMIT);
  const windowSize = Math.min(7, Math.floor(visibleRuns.length / 3));
  const rollingMedian =
    windowSize > 1
      ? visibleRuns.map((_: Run, index: number) => {
          const start = Math.max(0, index - windowSize + 1);
          return (
            d3.median(
              visibleRuns.slice(start, index + 1),
              (run: Run) => run.finishTimeSeconds,
            ) ?? 0
          );
        })
      : null;

  return {
    visibleRuns,
    topFinishes,
    medalRanks,
    domain: getFinishTimeDomain(visibleRuns, topFinishes),
    rollingMedian,
  };
}

interface FinishTimeSummary {
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  count: number;
}

export interface MonthlyFinishTimeData extends FinishTimeSummary {
  month: string;
}

export interface MonthlyFinishTimeChartData {
  months: MonthlyFinishTimeData[];
  domain: [number, number];
}

function summarizeFinishTimes(times: number[]): FinishTimeSummary {
  times.sort(d3.ascending);
  return {
    min: times[0],
    q1: Math.round(d3.quantileSorted(times, 0.25)!),
    median: Math.round(d3.quantileSorted(times, 0.5)!),
    q3: Math.round(d3.quantileSorted(times, 0.75)!),
    max: times[times.length - 1],
    count: times.length,
  };
}

function buildMonthlyFinishTimeData(
  oldestFirst: Run[],
): MonthlyFinishTimeChartData {
  const timesByMonth = new Map<string, number[]>();
  for (const run of oldestFirst) {
    const month = eventMonthKey(run.eventDate);
    const times = timesByMonth.get(month) ?? [];
    times.push(run.finishTimeSeconds);
    timesByMonth.set(month, times);
  }

  const months = Array.from(timesByMonth, ([month, times]) => ({
    month,
    ...summarizeFinishTimes(times),
  }));
  const minTime = d3.min(months, (month) => month.min) ?? 0;
  const maxTime = d3.max(months, (month) => month.max) ?? 0;
  return { months, domain: [minTime - 30, maxTime + 30] };
}

export function prepareRunCharts(history: RunHistory) {
  const ageGrade: AgeGradeChartData = {
    runs: history.oldestFirst,
    domain: getAgeGradeDomain(history.oldestFirst),
  };
  return {
    finishTime: buildFinishTimeChartData(history),
    ageGrade,
    monthlyFinishTime: buildMonthlyFinishTimeData(history.oldestFirst),
  };
}
