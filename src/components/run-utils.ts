import type { Run } from "../types.ts";
import { runEditionKey } from "../run-key.ts";

export function getGenderSymbol(ageCategory: string): string {
  if (ageCategory.startsWith("V") || ageCategory.startsWith("S")) {
    return ageCategory.charAt(1) === "M" ? "♂" : "♀";
  }
  return ageCategory.startsWith("JM") ? "♂" : "♀";
}

export function runKey(run: Run): string {
  return runEditionKey(run.eventId, run.eventEdition);
}

export function formatDelta(
  current: number,
  previous: number | null,
): { text: string; color: string } | null {
  if (previous === null) return null;

  // Decide direction from the value as displayed (1 decimal) so the arrow and
  // colour can never disagree with the number — e.g. a +0.04 delta reads as
  // "0.0%", which should look flat, not like an improvement.
  const delta = Number((current - previous).toFixed(1));

  if (delta > 0) {
    return { text: `↑ +${delta.toFixed(1)}%`, color: "green" };
  }
  if (delta < 0) {
    // toFixed already carries the minus sign for negatives.
    return { text: `↓ ${delta.toFixed(1)}%`, color: "red" };
  }
  return { text: "→ 0.0%", color: "dimmed" };
}
