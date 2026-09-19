import { assertEquals } from "@std/assert";
import type { Run } from "../../types.ts";
import {
  apiEventToContext,
  fallbackEventContext,
  resolveEventContexts,
} from "./resolve-events.ts";
import type { ApiEvent, ApiEventLookup } from "./events-api.ts";

const mockBushy: ApiEvent = {
  id: 1,
  slug: "bushy",
  name: "Bushy parkrun",
  shortName: "Bushy Park",
  location: "Bushy Park, Teddington",
  latitude: 51.410992,
  longitude: -0.335791,
  countryCode: 97,
  countryUrl: "https://www.parkrun.org.uk",
  url: "https://www.parkrun.org.uk/bushy/",
};

function createRun(overrides: Partial<Run> = {}): Run {
  return {
    eventName: "Bushy parkrun",
    eventId: 1,
    eventEdition: 100,
    eventDate: "2026-08-24T00:00:00.000Z",
    finishTime: "20:00",
    finishTimeSeconds: 1200,
    position: 10,
    totalFinishers: 1000,
    genderPosition: 10,
    ageGrade: 65,
    ageCategory: "VM40-44",
    wasPb: false,
    wasFirstVisit: false,
    ...overrides,
  };
}

Deno.test("apiEventToContext correctly constructs EventContext", () => {
  const context = apiEventToContext(mockBushy, 500);

  assertEquals(context, {
    coordinates: [51.410992, -0.335791],
    regionCoordinates: [-0.335791, 51.410992],
    countryISO: "gb",
    displayName: "Bushy Park",
    eventUrl: "https://www.parkrun.org.uk/bushy/",
    resultsUrl: "https://www.parkrun.org.uk/bushy/results/500/",
  });
});

Deno.test("fallbackEventContext cleanly handles unknown events", () => {
  const context = fallbackEventContext({
    eventId: 9999,
    eventEdition: 1,
    eventName: "Unknown parkrun",
  });

  assertEquals(context, {
    coordinates: null,
    regionCoordinates: null,
    countryISO: null,
    displayName: "Unknown",
    eventUrl: null,
    resultsUrl: null,
  });
});

Deno.test("resolveEventContexts resolves runs via mock API", async () => {
  const runs = [
    createRun({
      eventId: 1,
      eventEdition: 100,
      eventDate: "2026-08-24T00:00:00.000Z",
    }),
    createRun({
      eventId: 1,
      eventEdition: 101,
      eventDate: "2026-08-31T00:00:00.000Z",
    }),
    createRun({
      eventId: 999,
      eventEdition: 1,
      eventDate: "2026-08-24T00:00:00.000Z",
      eventName: "Missing parkrun",
    }),
  ];

  const mockFetch: typeof fetch = () => {
    const lookups: ApiEventLookup[] = [
      {
        status: "FOUND",
        requestedId: 1,
        requestedDate: "2026-08-24",
        event: { ...mockBushy, shortName: "Historic Bushy" },
      },
      {
        status: "FOUND",
        requestedId: 1,
        requestedDate: "2026-08-31",
        event: mockBushy,
      },
      {
        status: "NOT_FOUND",
        requestedId: 999,
        requestedDate: "2026-08-24",
        event: null,
      },
    ];

    return Promise.resolve(
      new Response(
        JSON.stringify({ data: { events: lookups.toReversed() } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
  };

  const resolver = await resolveEventContexts(runs, {
    apiOptions: { fetchImpl: mockFetch },
  });

  // Check first Bushy run
  const context1 = resolver(runs[0]!);
  assertEquals(context1.displayName, "Historic Bushy");
  assertEquals(
    context1.resultsUrl,
    "https://www.parkrun.org.uk/bushy/results/100/",
  );
  assertEquals(context1.coordinates, [51.410992, -0.335791]);

  // Check second Bushy run (edition 101)
  const context2 = resolver(runs[1]!);
  assertEquals(context2.displayName, "Bushy Park");
  assertEquals(
    context2.resultsUrl,
    "https://www.parkrun.org.uk/bushy/results/101/",
  );

  // Check missing event fallback
  const context3 = resolver(runs[2]!);
  assertEquals(context3.displayName, "Missing");
  assertEquals(context3.coordinates, null);
  assertEquals(context3.eventUrl, null);
});
