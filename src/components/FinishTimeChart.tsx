import { useCallback, useId, useState } from "react";
import { SegmentedControl } from "@mantine/core";
import * as d3 from "d3";
import type { ChartProps } from "../types.ts";
import { formatPace, formatTime, PARKRUN_DISTANCE_KM } from "../format.ts";
import { type ChartRenderer, useD3Chart } from "../hooks/useD3Chart.ts";
import {
  attachTooltipHandlers,
  createTimeXScale,
  renderJitteredPoints,
  renderRunLine,
  renderXAxis,
  renderYAxis,
} from "../d3-utils.ts";
import type { TopFinish } from "../stats.ts";
import { eventDateToDate, formatEventDate } from "../event-date.ts";
import {
  FINISH_TIME_RUN_LIMIT,
  type FinishTimeChartData,
} from "../chart-data.ts";
// Minimum vertical spacing between right-end time labels when best times cluster.
const MEDAL_LABEL_MIN_GAP = 12;

// Indexed by rank - 1.
const MEDAL_GLYPHS = ["🥇", "🥈", "🥉"];
const MEDAL_ORDINALS = ["1st", "2nd", "3rd"];

/** Gutter label and non-overlapping hit area for a best-time line. */
interface MedalLabel {
  finish: TopFinish;
  labelY: number;
  top: number;
  bottom: number;
}

/** Which value the y-axis (and its gutter labels) display. */
type Metric = "time" | "pace";

// Pace labels ("4:25/km") are wider than time labels ("22:05"), so the axis
// gutters need extra room when pace is shown.
const TIME_MARGIN = { top: 36, right: 36, bottom: 40, left: 45 };
const PACE_MARGIN = { top: 36, right: 52, bottom: 40, left: 58 };

export function FinishTimeChart({
  data,
  width = 600,
  height = 300,
}: ChartProps<FinishTimeChartData>) {
  const [metric, setMetric] = useState<Metric>("time");
  const plotClipId = `finish-time-plot-${useId().replaceAll(":", "")}`;
  // The finish-time and pace lines are the same curve (every parkrun is 5km),
  // so the toggle only swaps how the y-axis and gutter labels are formatted.
  const formatMetric = metric === "pace" ? formatPace : formatTime;

  const renderChart = useCallback<ChartRenderer>(
    ({ svg, g, tooltip, dimensions, colors }) => {
      const { innerWidth, innerHeight } = dimensions;
      const { visibleRuns, topFinishes, medalRanks, domain, rollingMedian } =
        data;
      const medalColor = (rank: number) =>
        [colors.medal.gold, colors.medal.silver, colors.medal.bronze][rank - 1];

      const x = createTimeXScale(visibleRuns, innerWidth);

      const y = d3.scaleLinear().domain(domain).range([innerHeight, 0]);

      renderXAxis(g, x, innerHeight, innerWidth, colors);
      // One second per kilometre spans five seconds on the finish-time scale.
      renderYAxis(
        g,
        y,
        colors,
        (d) => formatMetric(+d),
        metric === "pace" ? PARKRUN_DISTANCE_KM : 1,
      );

      svg
        .append("defs")
        .append("clipPath")
        .attr("id", plotClipId)
        .append("rect")
        .attr("width", innerWidth)
        .attr("height", innerHeight);

      const plot = g.append("g").attr("clip-path", `url(#${plotClipId})`);

      renderRunLine(
        plot,
        visibleRuns,
        x,
        y,
        (d) => d.finishTimeSeconds,
        colors.primary,
      );

      if (rollingMedian) {
        const medianLine = d3
          .line<number>()
          .x((_: number, i: number) =>
            x(eventDateToDate(visibleRuns[i].eventDate)),
          )
          .y((d: number) => y(d))
          .curve(d3.curveMonotoneX);

        plot
          .append("path")
          .datum(rollingMedian)
          .attr("fill", "none")
          .attr("stroke", colors.warning)
          .attr("stroke-width", 2)
          .attr("stroke-dasharray", "5,5")
          .attr("d", medianLine);
      }

      // --- All-time best reference lines (gold/silver/bronze) ---
      // Keep the medal hit targets below the run points so the actual run wins
      // when a point and a medal line share the same finish time.
      const medalGroup = plot.append("g").attr("class", "medal-lines");

      medalGroup
        .selectAll<SVGLineElement, TopFinish>(".medal-line")
        .data(topFinishes)
        .enter()
        .append("line")
        .attr("class", "medal-line")
        .attr("x1", 0)
        .attr("x2", innerWidth)
        .attr("y1", (d: TopFinish) => y(d.finishTimeSeconds))
        .attr("y2", (d: TopFinish) => y(d.finishTimeSeconds))
        .attr("stroke", (d: TopFinish) => medalColor(d.rank))
        .attr("stroke-width", 1)
        .attr("stroke-dasharray", "4,4")
        .attr("opacity", 0.5);

      // Time labels live in the right gutter (outside the plot) so they never
      // overlap the data, mirroring the Age Grade chart's band labels. Best
      // times can be only seconds apart, so nudge labels apart vertically to
      // keep them legible when the lines nearly coincide.
      const labelLayout: MedalLabel[] = topFinishes
        .map((finish) => {
          const lineY = y(finish.finishTimeSeconds);
          return { finish, labelY: lineY, top: lineY - 5, bottom: lineY + 5 };
        })
        .reverse();
      for (let i = 0; i < labelLayout.length; i++) {
        const label = labelLayout[i];
        const previous = labelLayout[i - 1];
        if (previous) {
          label.labelY = Math.max(
            label.labelY,
            previous.labelY + MEDAL_LABEL_MIN_GAP,
          );
          // Split overlapping targets halfway between their reference lines.
          if (label.top < previous.bottom) {
            label.top = previous.bottom = (label.top + previous.bottom) / 2;
          }
        }
        const remaining = labelLayout.length - i - 1;
        label.labelY = Math.min(
          label.labelY,
          innerHeight - 5 - remaining * MEDAL_LABEL_MIN_GAP,
        );
      }

      const labels = g
        .selectAll<SVGTextElement, MedalLabel>(".medal-label")
        .data(labelLayout)
        .enter()
        .append("text")
        .attr("class", "medal-label")
        .attr("x", innerWidth + 5)
        .attr("y", (d: MedalLabel) => d.labelY)
        .attr("dy", "0.35em")
        .attr("font-size", "10px")
        .attr("fill", (d: MedalLabel) => medalColor(d.finish.rank))
        .attr("cursor", "help")
        .text((d: MedalLabel) => formatMetric(d.finish.finishTimeSeconds));

      const medalHitAreas = medalGroup
        .selectAll<SVGRectElement, MedalLabel>(".medal-hit")
        .data(labelLayout)
        .enter()
        .append("rect")
        .attr("class", "medal-hit")
        .attr("width", innerWidth)
        .attr("y", (d) => d.top)
        .attr("height", (d) => d.bottom - d.top)
        .attr("fill", "transparent")
        .attr("cursor", "help");

      const medalTooltip = ({ finish }: MedalLabel) => [
        {
          text: `${MEDAL_GLYPHS[finish.rank - 1]} ${
            MEDAL_ORDINALS[finish.rank - 1]
          } best`,
          bold: true,
        },
        { text: finish.run.eventName },
        { text: formatEventDate(finish.run.eventDate) },
        { text: `Time: ${formatTime(finish.finishTimeSeconds)}` },
        { text: `Pace: ${formatPace(finish.finishTimeSeconds)}` },
      ];
      attachTooltipHandlers(medalHitAreas, tooltip, medalTooltip);
      attachTooltipHandlers(labels, tooltip, medalTooltip);

      // The end dates sit on the plot boundary. Keep the entire marker and
      // its same-day jitter outside the line layer's clip path.
      const points = renderJitteredPoints(g, visibleRuns, x, y, {
        value: (d) => d.finishTimeSeconds,
        radius: (d) => (medalRanks.has(d) || d.wasPb ? 6 : 3),
        fill: (d) => {
          const rank = medalRanks.get(d);
          if (rank) return medalColor(rank);
          return d.wasPb ? colors.success : colors.primary;
        },
      });

      attachTooltipHandlers(points, tooltip, (run) => [
        { text: run.eventName, bold: true },
        { text: formatEventDate(run.eventDate) },
        {
          text: `Time: ${formatTime(run.finishTimeSeconds)}${
            run.wasPb ? " (PB!)" : ""
          }`,
        },
        { text: `Pace: ${formatPace(run.finishTimeSeconds)}` },
      ]);
    },
    [data, formatMetric, plotClipId],
  );
  const svgRef = useD3Chart(
    renderChart,
    width,
    height,
    metric === "pace" ? PACE_MARGIN : TIME_MARGIN,
  );

  return (
    <div style={{ position: "relative" }}>
      <SegmentedControl
        size="xs"
        value={metric}
        onChange={(value) => setMetric(value as Metric)}
        data={[
          { label: "Time", value: "time" },
          { label: "Pace", value: "pace" },
        ]}
        aria-label="Show finish time or pace on the y-axis"
        style={{ position: "absolute", top: 0, right: 0, zIndex: 1 }}
      />
      <svg
        ref={svgRef}
        width={width}
        height={height}
        role="img"
        aria-label={`Line chart of finish ${
          metric === "pace" ? "pace" : "times"
        } for the last ${FINISH_TIME_RUN_LIMIT} runs, with gold, silver and bronze reference lines for the three fastest finishes overall`}
      />
    </div>
  );
}
