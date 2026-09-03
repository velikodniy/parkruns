import { assertEquals, assertRejects } from "@std/assert";
import { fetchEventCountryISOs, lookupEventsById } from "./events-api.ts";

const mockEvent = {
  id: 1,
  slug: "bushy",
  name: "Bushy parkrun",
  shortName: "Bushy Park",
  location: "Teddington",
  latitude: 51.410992,
  longitude: -0.335791,
  countryCode: 97,
  countryUrl: "https://www.parkrun.org.uk",
  url: "https://www.parkrun.org.uk/bushy/",
};

Deno.test("lookupEventsById returns empty array for empty inputs", async () => {
  const result = await lookupEventsById([]);
  assertEquals(result, []);
});

Deno.test("lookupEventsById parses well-formed GraphQL response", async () => {
  const mockFetch: typeof fetch = (_input, init) => {
    const body = JSON.parse(init?.body as string);
    assertEquals(body.variables.inputs, [
      { id: 1, asOf: "2026-08-24", fallbackToEarliest: true },
    ]);

    return Promise.resolve(
      new Response(
        JSON.stringify({
          data: {
            events: [
              {
                status: "FOUND",
                requestedId: 1,
                requestedDate: "2026-08-24",
                event: mockEvent,
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
  };

  const result = await lookupEventsById(
    [{ id: 1, asOf: "2026-08-24" }],
    { fetchImpl: mockFetch },
  );

  assertEquals(result.length, 1);
  assertEquals(result[0]!.status, "FOUND");
  assertEquals(result[0]!.event?.id, 1);
  assertEquals(result[0]!.event?.slug, "bushy");
  assertEquals(result[0]!.event?.shortName, "Bushy Park");
});

Deno.test("lookupEventsById throws on GraphQL errors", async () => {
  const mockFetch: typeof fetch = () =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          errors: [{ message: "Invalid query" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

  await assertRejects(
    () =>
      lookupEventsById([{ id: 1, asOf: "2026-08-24" }], {
        fetchImpl: mockFetch,
        retryOptions: { retries: 0 },
      }),
    Error,
    "Invalid query",
  );
});

Deno.test("lookupEventsById chunks requests larger than 100", async () => {
  let callCount = 0;
  const mockFetch: typeof fetch = (_input, init) => {
    callCount++;
    const body = JSON.parse(init?.body as string);
    const count = body.variables.inputs.length;
    return Promise.resolve(
      new Response(
        JSON.stringify({
          data: {
            events: Array.from({ length: count }, (_, i) => ({
              status: "FOUND",
              requestedId: i,
              requestedDate: "2026-08-24",
              event: mockEvent,
            })),
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
  };

  const inputs = Array.from({ length: 150 }, (_, i) => ({
    id: i + 1,
    asOf: "2026-08-24",
  }));

  const result = await lookupEventsById(inputs, { fetchImpl: mockFetch });
  assertEquals(callCount, 2);
  assertEquals(result.length, 150);
});

Deno.test("fetchEventCountryISOs maps country codes to ISOs", async () => {
  const mockFetch: typeof fetch = () =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          data: {
            countries: [
              { code: 97 },
              { code: 3 },
              { code: 42 },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

  const isos = await fetchEventCountryISOs({ fetchImpl: mockFetch });
  assertEquals(isos, ["au", "gb", "ie"]);
});
