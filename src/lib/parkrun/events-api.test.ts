import { deepStrictEqual, rejects } from "node:assert/strict";
import { test } from "node:test";
import { fetchEventCountryISOs, lookupEventsById } from "./events-api.ts";

const mockEvent = {
  id: 1,
  shortName: "Bushy Park",
  latitude: 51.410992,
  longitude: -0.335791,
  countryCode: 97,
  url: "https://www.parkrun.org.uk/bushy/",
};

test("lookupEventsById returns empty array for empty inputs", async () => {
  const result = await lookupEventsById([]);
  deepStrictEqual(result, []);
});

test("lookupEventsById parses well-formed GraphQL response", async () => {
  const mockFetch: typeof fetch = (_input, init) => {
    const body = JSON.parse(init?.body as string);
    deepStrictEqual(body.variables.inputs, [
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

  const result = await lookupEventsById([{ id: 1, asOf: "2026-08-24" }], {
    fetchImpl: mockFetch,
  });

  deepStrictEqual(result, [
    {
      status: "FOUND",
      requestedId: 1,
      requestedDate: "2026-08-24",
      event: mockEvent,
    },
  ]);
});

test("lookupEventsById throws on GraphQL errors", async () => {
  const mockFetch: typeof fetch = () =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          errors: [{ message: "Invalid query" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

  await rejects(
    () =>
      lookupEventsById([{ id: 1, asOf: "2026-08-24" }], {
        fetchImpl: mockFetch,
        retryOptions: { retries: 0 },
      }),
    (error) =>
      error instanceof Error && error.message.includes("Invalid query"),
  );
});

test("lookupEventsById chunks requests larger than 100", async () => {
  let callCount = 0;
  const mockFetch: typeof fetch = (_input, init) => {
    callCount++;
    const body = JSON.parse(init?.body as string);
    return Promise.resolve(
      new Response(
        JSON.stringify({
          data: {
            events: body.variables.inputs.map(
              (input: { id: number; asOf: string }) => ({
                status: "FOUND",
                requestedId: input.id,
                requestedDate: input.asOf,
                event: { ...mockEvent, id: input.id },
              }),
            ),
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
  deepStrictEqual(callCount, 2);
  deepStrictEqual(result.length, 150);
  deepStrictEqual(result[149].requestedId, 150);
});

test("lookupEventsById rejects malformed or incomplete batches", async () => {
  const lookup = {
    status: "FOUND",
    requestedId: 1,
    requestedDate: "2026-08-24",
    event: mockEvent,
  };
  for (const response of [
    {},
    { data: {} },
    { data: { events: [] } },
    { data: { events: [lookup, lookup] } },
    { data: { events: [{ ...lookup, requestedId: 2 }] } },
    { data: { events: [{ ...lookup, requestedDate: "2026-08-25" }] } },
    { data: { events: [{ ...lookup, event: { ...mockEvent, id: 2 } }] } },
    {
      data: {
        events: [{ ...lookup, event: { ...mockEvent, latitude: 91 } }],
      },
    },
    {
      data: {
        events: [
          {
            ...lookup,
            event: { ...mockEvent, url: "javascript:alert(1)" },
          },
        ],
      },
    },
    { data: { events: [{ ...lookup, event: null }] } },
    { data: { events: [{ ...lookup, status: "NOT_FOUND" }] } },
  ]) {
    await rejects(() =>
      lookupEventsById([{ id: 1, asOf: "2026-08-24" }], {
        fetchImpl: () => Promise.resolve(Response.json(response)),
      }),
    );
  }
});

test("fetchEventCountryISOs falls back after malformed data or GraphQL errors", async () => {
  for (const response of [
    { data: { countries: [{ code: "97" }] } },
    {
      data: { countries: [{ code: 97 }] },
      errors: [{ message: "Partial failure" }],
    },
  ]) {
    deepStrictEqual(
      await fetchEventCountryISOs({
        fetchImpl: () => Promise.resolve(Response.json(response)),
      }),
      [],
    );
  }
});

test("fetchEventCountryISOs retries a failed GraphQL response body", async () => {
  let calls = 0;
  const isos = await fetchEventCountryISOs({
    retryOptions: { baseDelayMs: 0 },
    fetchImpl: () => {
      if (++calls === 1) {
        return Promise.resolve(
          new Response(
            new ReadableStream({
              pull(stream) {
                stream.error(new TypeError("Connection closed"));
              },
            }),
          ),
        );
      }
      return Promise.resolve(
        Response.json({ data: { countries: [{ code: 97 }] } }),
      );
    },
  });

  deepStrictEqual(isos, ["gb"]);
  deepStrictEqual(calls, 2);
});

test("lookupEventsById does not retry invalid JSON or schema", async () => {
  for (const body of ["{", '{"data":{"events":null}}']) {
    let calls = 0;
    await rejects(() =>
      lookupEventsById([{ id: 1, asOf: "2026-08-24" }], {
        retryOptions: { baseDelayMs: 0 },
        fetchImpl: () => {
          calls++;
          return Promise.resolve(new Response(body));
        },
      }),
    );
    deepStrictEqual(calls, 1);
  }
});

test("fetchEventCountryISOs maps country codes to ISOs", async () => {
  const mockFetch: typeof fetch = () =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          data: {
            countries: [{ code: 97 }, { code: 3 }, { code: 42 }],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

  const isos = await fetchEventCountryISOs({ fetchImpl: mockFetch });
  deepStrictEqual(isos, ["au", "gb", "ie"]);
});
