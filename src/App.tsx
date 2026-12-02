import {
  Alert,
  Container,
  Group,
  SimpleGrid,
  Text,
  Title,
} from "@mantine/core";
import { IconHome, IconUsers } from "@tabler/icons-react";
import { useState } from "react";
import {
  AgeGradeChart,
  ChartCard,
  CountryFlag,
  ErrorState,
  EventsMap,
  FinishTimeChart,
  FinishTimeDistribution,
  LoadingState,
  ResponsiveCalendar,
  ResponsiveChartCard,
  ResponsiveRuns,
  StatsCard,
  ThemeToggle,
} from "./components/index.ts";
import { formatPace, formatTime, formatTopPercent } from "./format.ts";
import { nextRunMilestone } from "./stats.ts";
import {
  getCountryName,
  getUnvisitedEventCountryISOs,
} from "./lib/parkrun/countries.ts";
import { useProfileData } from "./hooks/useProfileData.ts";
import { useRunStats } from "./hooks/useRunStats.ts";

export function App() {
  const { profile, loading, error } = useProfileData();
  const prepared = useRunStats(profile);
  const [showUnvisitedCountries, setShowUnvisitedCountries] = useState(false);

  if (loading) {
    return <LoadingState />;
  }

  if (error) {
    return <ErrorState title="Error loading data" message={error} />;
  }

  if (!profile) return null;

  const { athlete } = profile;

  if (!prepared || prepared.history.stats.totalRuns === 0) {
    return (
      <Container size="lg" py="xl">
        <Title order={1} mb="xs">
          {athlete.fullName}
        </Title>
        <Alert color="blue" title="No runs yet">
          No parkrun results to display.
        </Alert>
      </Container>
    );
  }

  const { newestFirst, medalRanks, stats, visitedCountries } = prepared.history;
  const { finishTime, ageGrade, monthlyFinishTime } = prepared.charts;
  const unvisitedCountries = getUnvisitedEventCountryISOs(
    profile.eventCountries,
    visitedCountries,
  );
  const nextMilestone = nextRunMilestone(stats.totalRuns);

  return (
    <Container size="lg" py="xl">
      <Group justify="space-between" align="flex-start" mb={4}>
        <Title order={1}>{athlete.fullName}</Title>
        <ThemeToggle />
      </Group>

      <Group gap="md" mb={12}>
        {athlete.homeRun && (
          <Group gap={6}>
            <IconHome size={20} color="gray" />
            <Text size="lg" c="dimmed" fw={500}>
              {athlete.homeRunShortName ?? athlete.homeRun}
            </Text>
          </Group>
        )}

        {athlete.clubName && athlete.clubName !== "Unattached" && (
          <Group gap={6}>
            <IconUsers size={20} color="gray" />
            <Text size="lg" c="dimmed" fw={500}>
              {athlete.clubName}
            </Text>
          </Group>
        )}
      </Group>

      {visitedCountries.length > 0 && (
        <button
          type="button"
          onClick={() => setShowUnvisitedCountries((visible) => !visible)}
          aria-expanded={showUnvisitedCountries}
          aria-label={
            showUnvisitedCountries
              ? "Hide unvisited parkrun countries"
              : "Show unvisited parkrun countries"
          }
          title={
            showUnvisitedCountries
              ? "Hide unvisited countries"
              : "Show unvisited countries"
          }
          style={{
            display: "block",
            marginBottom: "var(--mantine-spacing-xl)",
            border: 0,
            padding: 0,
            background: "none",
            cursor: "pointer",
          }}
        >
          <Group gap="xs">
            {visitedCountries.map((iso) => (
              <CountryFlag
                key={iso}
                countryCode={iso}
                size={18}
                title={getCountryName(iso) ?? iso}
              />
            ))}
            {showUnvisitedCountries &&
              unvisitedCountries.map((iso) => {
                const countryName = getCountryName(iso) ?? iso;
                return (
                  <CountryFlag
                    key={iso}
                    countryCode={iso}
                    size={18}
                    title={`${countryName} (not visited)`}
                    dimmed
                  />
                );
              })}
          </Group>
        </button>
      )}

      <SimpleGrid cols={{ base: 2, sm: 3, md: 6 }} mb="xl">
        <StatsCard
          label="Runs"
          value={stats.totalRuns}
          secondary={`${
            nextMilestone - stats.totalRuns
          } runs to ${nextMilestone}`}
        />
        <StatsCard
          label="Fastest"
          value={formatTime(stats.fastestTime)}
          secondary={formatPace(stats.fastestTime)}
        />
        <StatsCard
          label="Last 5 Median"
          value={formatTime(stats.recentMedianTime)}
          secondary={formatPace(stats.recentMedianTime)}
        />
        <StatsCard
          label="Best Age Grade"
          value={`${stats.bestAgeGrade.toFixed(1)}%`}
          secondary={stats.bestAgeGradeCategory}
        />
        <StatsCard
          label="Best Top %"
          value={formatTopPercent(stats.bestTopPercent)}
          secondary={
            stats.bestTopPercentRun
              ? `${stats.bestTopPercentRun.position}\u00A0/\u00A0${stats.bestTopPercentRun.totalFinishers}`
              : undefined
          }
        />
        <StatsCard
          label="Streak"
          value={`${stats.streak.current} weeks`}
          secondary={`Best: ${stats.streak.best}`}
        />
      </SimpleGrid>

      <ResponsiveRuns runs={newestFirst} medalRanks={medalRanks} />

      <ChartCard title="Events Visited">
        <EventsMap runs={newestFirst} height={400} />
      </ChartCard>

      <ChartCard title="Consistency Calendar">
        <ResponsiveCalendar runs={newestFirst} />
      </ChartCard>

      <SimpleGrid cols={{ base: 1, md: 2 }} mb="xl">
        <ResponsiveChartCard title="Finish Times">
          {(width) => (
            <FinishTimeChart data={finishTime} width={width} height={280} />
          )}
        </ResponsiveChartCard>

        <ResponsiveChartCard title="Age Grade Over Time">
          {(width) => (
            <AgeGradeChart data={ageGrade} width={width} height={280} />
          )}
        </ResponsiveChartCard>

        <ResponsiveChartCard title="Finish Time Distribution">
          {(width) => (
            <FinishTimeDistribution
              data={monthlyFinishTime}
              width={width}
              height={280}
            />
          )}
        </ResponsiveChartCard>
      </SimpleGrid>

      <Text size="xs" c="dimmed" ta="center" mt="xl">
        Last updated: {new Date(profile.generatedAt).toLocaleString()}
      </Text>
    </Container>
  );
}
