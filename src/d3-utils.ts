import * as d3 from "d3";
import type { Run } from "./types.ts";
import type { ChartColors } from "./hooks/useChartTheme.ts";
import { eventDateToDate } from "./event-date.ts";

/** A single line of tooltip content */
export interface TooltipLine {
  text: string;
  bold?: boolean;
}

export type TooltipContent = TooltipLine[];

export function createTooltip(colors: ChartColors) {
  return d3
    .select("body")
    .append("div")
    .attr("class", "chart-tooltip")
    .style("position", "absolute")
    .style("background", colors.background)
    .style("border", `1px solid ${colors.border}`)
    .style("border-radius", "4px")
    .style("padding", "8px")
    .style("font-size", "12px")
    .style("color", colors.text)
    .style("pointer-events", "none")
    .style("opacity", 0);
}

export function createTimeXScale(
  runs: Run[],
  innerWidth: number,
): d3.ScaleTime<number, number> {
  const extent = d3.extent(runs, (d: Run) => eventDateToDate(d.eventDate)) as [
    Date,
    Date,
  ];
  return d3.scaleUtc().domain(extent).range([0, innerWidth]);
}

export function renderXAxis(
  g: d3.Selection<SVGGElement, unknown, null, undefined>,
  scale: d3.ScaleTime<number, number>,
  innerHeight: number,
  innerWidth: number,
  colors: ChartColors,
): void {
  const count = Math.max(2, Math.min(10, Math.floor(innerWidth / 80)));
  // Runs have calendar dates, not times. Drop intraday ticks on short ranges.
  const ticks = scale.ticks(count).filter((date) => date.getUTCHours() === 0);
  const showDays = ticks.length < 2 || d3.utcDay.count(ticks[0], ticks[1]) < 28;
  const axis = d3
    .axisBottom<Date>(scale)
    .tickValues(ticks)
    .tickFormat(d3.utcFormat(showDays ? "%d %b" : "%b '%y"))
    .tickPadding(8);

  g.append("g")
    .attr("transform", `translate(0,${innerHeight})`)
    .call(axis)
    .attr("color", colors.axis);
}

export function renderYAxis(
  g: d3.Selection<SVGGElement, unknown, null, undefined>,
  scale: d3.ScaleLinear<number, number>,
  colors: ChartColors,
  tickFormat: (d: d3.NumberValue) => string,
  minTickStep = 1,
): void {
  const [min, max] = scale.domain();
  const count = Math.min(10, Math.floor((max - min) / minTickStep));
  const axis = d3.axisLeft(scale).ticks(count).tickFormat(tickFormat);
  g.append("g").call(axis).attr("color", colors.axis);
}

export interface PointerPosition {
  pageX: number;
  pageY: number;
}

export function showTooltip(
  tooltip: d3.Selection<HTMLDivElement, unknown, HTMLElement, undefined>,
  position: PointerPosition,
  content: TooltipContent,
): void {
  tooltip.selectAll("*").remove();

  content.forEach((line, i) => {
    if (i > 0) tooltip.append("br");
    if (line.bold) {
      tooltip.append("strong").text(line.text);
    } else {
      tooltip.append("span").text(line.text);
    }
  });

  tooltip
    .style("opacity", 1)
    .style("left", `${position.pageX + 10}px`)
    .style("top", `${position.pageY - 10}px`);
}

export function hideTooltip(
  tooltip: d3.Selection<HTMLDivElement, unknown, HTMLElement, undefined>,
): void {
  tooltip.style("opacity", 0);
}

/**
 * Creates a jitter offset function for runs on the same date.
 * Used to prevent overlapping points in scatter plots.
 */
export function createJitterOffset(runs: Run[]): (run: Run) => number {
  const runsByDate = d3.group(runs, (d: Run) => d.eventDate);
  return (run: Run): number => {
    const runsOnDate = runsByDate.get(run.eventDate) ?? [];
    if (runsOnDate.length <= 1) return 0;
    const idx = runsOnDate.indexOf(run);
    return (idx - (runsOnDate.length - 1) / 2) * 5;
  };
}

/**
 * Draws a connecting line through runs, x by event date and y by `value`.
 * Shared by the time-series scatter charts.
 */
export function renderRunLine(
  g: d3.Selection<SVGGElement, unknown, null, undefined>,
  runs: Run[],
  x: d3.ScaleTime<number, number>,
  y: d3.ScaleLinear<number, number>,
  value: (d: Run) => number,
  color: string,
  strokeWidth = 1.5,
): void {
  const line = d3
    .line<Run>()
    .x((d: Run) => x(eventDateToDate(d.eventDate)))
    .y((d: Run) => y(value(d)));

  g.append("path")
    .datum(runs)
    .attr("fill", "none")
    .attr("stroke", color)
    .attr("stroke-width", strokeWidth)
    .attr("d", line);
}

export interface JitteredPointsOptions {
  /** Vertical position accessor. */
  value: (d: Run) => number;
  /** Circle radius accessor (default: constant 3). */
  radius?: (d: Run) => number;
  /** Fill colour accessor. */
  fill: (d: Run) => string;
  /** Circle opacity (default: 0.8). */
  opacity?: number;
}

/**
 * Renders one circle per run, x-jittered so runs sharing a date don't overlap.
 * Returns the circle selection so the caller can attach tooltip handlers.
 */
export function renderJitteredPoints(
  g: d3.Selection<SVGGElement, unknown, null, undefined>,
  runs: Run[],
  x: d3.ScaleTime<number, number>,
  y: d3.ScaleLinear<number, number>,
  options: JitteredPointsOptions,
): d3.Selection<SVGCircleElement, Run, SVGGElement, unknown> {
  const { value, radius = () => 3, fill, opacity = 0.8 } = options;
  const jitter = createJitterOffset(runs);

  return g
    .selectAll<SVGCircleElement, Run>(".point")
    .data(runs)
    .enter()
    .append("circle")
    .attr("class", "point")
    .attr("cx", (d: Run) => x(eventDateToDate(d.eventDate)) + jitter(d))
    .attr("cy", (d: Run) => y(value(d)))
    .attr("r", radius)
    .attr("fill", fill)
    .attr("opacity", opacity);
}

/** Type alias for tooltip selection */
export type TooltipSelection = d3.Selection<
  HTMLDivElement,
  unknown,
  HTMLElement,
  undefined
>;

/**
 * Attaches type-safe tooltip hover handlers to a D3 selection.
 * Removes the need for `d: unknown` and type assertions in chart code.
 *
 * @example
 * attachTooltipHandlers(
 *   g.selectAll<SVGCircleElement, Run>(".point"),
 *   tooltip,
 *   (run) => [{ text: run.eventName, bold: true }]
 * );
 */
export function attachTooltipHandlers<
  Element extends SVGElement,
  Datum,
  Parent extends d3.BaseType,
  ParentDatum,
>(
  selection: d3.Selection<Element, Datum, Parent, ParentDatum>,
  tooltip: TooltipSelection,
  contentFn: (d: Datum) => TooltipContent,
): void {
  selection
    .on("mouseover", (event, d) => {
      // D3's event map cannot resolve "mouseover" for a generic SVG subtype.
      showTooltip(tooltip, event as MouseEvent, contentFn(d));
    })
    .on("mouseout", () => hideTooltip(tooltip));
}
