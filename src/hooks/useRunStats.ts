import { useMemo } from "react";
import type { Profile } from "../types.ts";
import { prepareRunHistory } from "../stats.ts";
import { prepareRunCharts } from "../chart-data.ts";

export function useRunStats(profile: Profile | null) {
  return useMemo(() => {
    if (!profile) return null;
    const history = prepareRunHistory(profile.runs);
    return { history, charts: prepareRunCharts(history) };
  }, [profile]);
}
