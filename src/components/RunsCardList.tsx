import { Stack } from "@mantine/core";
import { RunCard } from "./RunCard.tsx";
import type { RunsListItem } from "../hooks/useRunsList.ts";
import { runKey } from "./run-utils.ts";

interface Props {
  items: RunsListItem[];
  medalRanks: ReadonlyMap<string, number>;
}

export function RunsCardList({ items, medalRanks }: Props) {
  return (
    <Stack gap="sm">
      {items.map(({ run, previousRun }) => (
        <RunCard
          key={runKey(run)}
          run={run}
          medalRank={medalRanks.get(runKey(run))}
          previousAgeGrade={previousRun?.ageGrade ?? null}
        />
      ))}
    </Stack>
  );
}
