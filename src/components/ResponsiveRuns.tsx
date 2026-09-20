import { useMemo } from "react";
import { Box, Card, Group, Stack, Title } from "@mantine/core";
import type { Run } from "../types.ts";
import { getTopFinishes } from "../stats.ts";
import { useRunsList } from "../hooks/useRunsList.ts";
import { RunsTable } from "./RunsTable.tsx";
import { RunsCardList } from "./RunsCardList.tsx";
import { runKey } from "./run-utils.ts";
import { PaginationControls } from "./PaginationControls.tsx";

interface Props {
  runs: Run[];
}

export function ResponsiveRuns({ runs }: Props) {
  const { items, pagination, totalPages, rangeText } = useRunsList(runs);
  // Computed once here and shared by both views (both mount via CSS visibility).
  const medalRanks = useMemo(
    () =>
      new Map(
        getTopFinishes(runs).map((finish) => [
          runKey(finish.run),
          finish.rank,
        ]),
      ),
    [runs],
  );

  const controls = (
    <PaginationControls
      rangeText={rangeText}
      total={totalPages}
      value={pagination.active}
      onChange={pagination.setPage}
    />
  );

  return (
    <Card withBorder mb="lg">
      <Stack gap="md">
        <Group justify="space-between" align="center">
          <Title order={3}>All Runs</Title>
          {controls}
        </Group>
        <Box hiddenFrom="sm">
          <RunsCardList items={items} medalRanks={medalRanks} />
        </Box>
        <Box visibleFrom="sm">
          <RunsTable items={items} medalRanks={medalRanks} />
        </Box>
        <Group justify="flex-end">{controls}</Group>
      </Stack>
    </Card>
  );
}
