import type { Run } from "../../types.ts";
import { numericToISO } from "./countries.ts";
import type {
  EventContext,
  EventContextInput,
  EventContextResolver,
} from "./event-context.ts";
import {
  type ApiEvent,
  eventLookupKey,
  type EventsApiOptions,
  lookupEventsById,
} from "./events-api.ts";
import type { LatLng, LngLat } from "./types.ts";

export function apiEventToContext(
  apiEvent: ApiEvent,
  eventEdition: number,
): EventContext {
  const normalizedUrl = apiEvent.url.endsWith("/")
    ? apiEvent.url
    : `${apiEvent.url}/`;

  return {
    coordinates: [apiEvent.latitude, apiEvent.longitude] as LatLng,
    regionCoordinates: [apiEvent.longitude, apiEvent.latitude] as LngLat,
    countryISO: numericToISO(apiEvent.countryCode),
    displayName: apiEvent.shortName,
    eventUrl: normalizedUrl,
    resultsUrl: `${normalizedUrl}results/${eventEdition}/`,
  };
}

export function fallbackEventContext(input: EventContextInput): EventContext {
  return {
    coordinates: null,
    regionCoordinates: null,
    countryISO: null,
    displayName: input.eventName.replace(/ parkrun$/i, ""),
    eventUrl: null,
    resultsUrl: null,
  };
}

export async function resolveEventContexts(
  runs: readonly Run[],
  options?: {
    log?: (message: string) => void;
    apiOptions?: EventsApiOptions;
  },
): Promise<EventContextResolver> {
  const lookupMap = new Map<string, { id: number; asOf: string }>();
  for (const run of runs) {
    const asOf = run.eventDate.slice(0, 10);
    const key = eventLookupKey(run.eventId, asOf);
    if (!lookupMap.has(key)) {
      lookupMap.set(key, { id: run.eventId, asOf });
    }
  }

  const inputs = [...lookupMap.values()];

  options?.log?.(
    `Looking up ${inputs.length} event dates from parkrun-events archive...`,
  );
  const results = await lookupEventsById(inputs, options?.apiOptions);

  const eventMap = new Map<string, ApiEvent>();
  for (const result of results) {
    if (result.status === "FOUND") {
      eventMap.set(
        eventLookupKey(result.requestedId, result.requestedDate),
        result.event,
      );
    }
  }

  options?.log?.(`Archive: ${eventMap.size}/${inputs.length} events resolved.`);

  return (input: EventContextInput): EventContext => {
    const asOf = input.eventDate ? input.eventDate.slice(0, 10) : null;
    const key = asOf ? eventLookupKey(input.eventId, asOf) : null;
    const event = key ? eventMap.get(key) : undefined;

    if (event) {
      return apiEventToContext(event, input.eventEdition);
    }

    return fallbackEventContext(input);
  };
}
