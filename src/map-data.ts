import type { Run } from "./types.ts";

type MapRun = Pick<Run, "eventId" | "eventName" | "coordinates">;

export interface VisitedEvent {
  id: number;
  name: string;
  coordinates: NonNullable<Run["coordinates"]>;
  visitCount: number;
}

/** Keep the newest located visit as the marker, but count every visit. */
export function buildVisitedEvents(
  newestFirst: readonly MapRun[],
): VisitedEvent[] {
  const counts = new Map<number, number>();
  for (const { eventId } of newestFirst) {
    counts.set(eventId, (counts.get(eventId) ?? 0) + 1);
  }

  const events: VisitedEvent[] = [];
  for (const { eventId, eventName, coordinates } of newestFirst) {
    if (!coordinates) continue;
    const visitCount = counts.get(eventId);
    if (visitCount === undefined) continue;
    events.push({ id: eventId, name: eventName, coordinates, visitCount });
    counts.delete(eventId);
  }
  return events;
}
