import { deepStrictEqual, rejects, throws } from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import {
  authenticate,
  getAthlete,
  getRuns,
  parseAthleteResponse,
  parseAuthenticationResponse,
  parseResultsResponse,
  parseRunStatsResponse,
} from "./api.ts";

function runResult(overrides: Record<string, unknown> = {}) {
  return {
    AgeCategory: "VM40-44",
    AgeGrading: "0.7134",
    AthleteID: "private-athlete-id",
    EventDate: "2026-08-15",
    EventLongName: "Example parkrun",
    EventNumber: "12",
    FinishPosition: "23",
    FirstTimer: "0",
    GenderPosition: "18",
    RunTime: "00:22:24",
    WasPbRun: "1",
    abstractId: "678",
    ...overrides,
  };
}

test("parseAuthenticationResponse returns a validated token", () => {
  deepStrictEqual(
    parseAuthenticationResponse({
      access_token: "token-value",
      expires_in: 7200,
    }),
    "token-value",
  );
});

test("private endpoints do not expose malformed response bytes", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(new Response('private-response-value"')),
  );
  for (const [request, message] of [
    [
      () => authenticate("1", "password", { user: "client", pass: "secret" }),
      "Unexpected authentication response",
    ],
    [() => getAthlete("test-token", 1), "Unexpected athlete response"],
  ] as const) {
    await rejects(request, (error) => {
      if (!(error instanceof Error)) return false;
      deepStrictEqual(error.message, message);
      deepStrictEqual(error.cause, undefined);
      return true;
    });
  }
  deepStrictEqual(fetchMock.mock.callCount(), 2);
});

test("authenticate retries a failed response body", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", () => {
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
    return Promise.resolve(Response.json({ access_token: "test-token" }));
  });
  const token = await authenticate("1", "password", {
    user: "client",
    pass: "secret",
  });
  deepStrictEqual(token, "test-token");
  deepStrictEqual(calls, 2);
});

test("private requests do not follow redirects", async (t) => {
  const requests: string[] = [];
  const server = createServer((request, reply) => {
    requests.push(`${request.method} ${request.url?.split("?")[0]}`);
    request.resume();
    if (request.url?.startsWith("/redirect-target")) {
      reply.end('{"access_token":"unexpected"}');
      return;
    }
    reply
      .writeHead(307, { Location: "/redirect-target?token=redirect-token" })
      .end();
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  try {
    const originalFetch = globalThis.fetch;
    const { port } = server.address() as AddressInfo;
    const origin = `http://127.0.0.1:${port}`;
    t.mock.method(globalThis, "fetch", (input: string, init: RequestInit) => {
      const { pathname, search } = new URL(input);
      return originalFetch(`${origin}${pathname}${search}`, init);
    });

    await rejects(
      () => authenticate("1", "password", { user: "client", pass: "secret" }),
      {
        message: `Request to ${origin}/user_auth.php redirected (307); destination origin: ${origin}`,
      },
    );
    await rejects(() => getAthlete("test-token", 1), {
      message: `Request to ${origin}/v1/athletes/1 redirected (307); destination origin: ${origin}`,
    });
    deepStrictEqual(requests, ["POST /user_auth.php", "GET /v1/athletes/1"]);
  } finally {
    await server[Symbol.asyncDispose]();
  }
});

async function withRunsApi(
  rows: {
    EventNumber: unknown;
    abstractId: unknown;
    NumberRunners?: unknown;
  }[],
  page: (offset: number) => object[] | null | undefined,
  test: (offsets: number[]) => Promise<void>,
): Promise<void> {
  const originalFetch = globalThis.fetch;
  const offsets: number[] = [];
  globalThis.fetch = (input) => {
    const url = new URL(String(input));
    if (
      url.pathname === "/v1/runs" &&
      url.searchParams.get("athleteId") === "1"
    ) {
      return Promise.resolve(
        Response.json({
          data: {
            Runs: rows.map((row) => ({
              EventNumber: row.EventNumber,
              abstractId: row.abstractId,
              NumberRunners: row.NumberRunners ?? "100",
            })),
          },
        }),
      );
    }
    if (url.pathname !== "/v1/results") {
      return Promise.resolve(new Response(null, { status: 404 }));
    }
    const offset = Number(url.searchParams.get("offset"));
    offsets.push(offset);
    return Promise.resolve(Response.json({ data: { Results: page(offset) } }));
  };
  try {
    await test(offsets);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("getRuns joins summaries by venue and edition, not by date", async () => {
  const rows = [
    runResult({ NumberRunners: "100" }),
    runResult({ EventNumber: "19", NumberRunners: "200" }),
    runResult({ abstractId: "679", NumberRunners: "300" }),
  ];
  await withRunsApi(
    rows,
    () =>
      rows.map((row) => ({
        ...row,
        EventNumber: `0${row.EventNumber}`,
        abstractId: `0${row.abstractId}`,
      })),
    async () => {
      const runs = await getRuns("test-token", 1);
      deepStrictEqual(
        runs.map(({ eventId, eventEdition, totalFinishers }) => [
          eventId,
          eventEdition,
          totalFinishers,
        ]),
        [
          [12, 678, 100],
          [19, 678, 200],
          [12, 679, 300],
        ],
      );
    },
  );
});

test("getRuns reads successive pages without dropping results", async () => {
  const rows = Array.from({ length: 101 }, (_, index) =>
    runResult({ abstractId: String(index + 1) }),
  );
  await withRunsApi(
    rows,
    (offset) => rows.slice(offset, offset + 100),
    async (offsets) => {
      const runs = await getRuns("test-token", 1);
      deepStrictEqual(offsets, [0, 100]);
      deepStrictEqual(runs.length, 101);
      deepStrictEqual(runs.at(-1)?.eventEdition, 101);
    },
  );
});

test("getRuns stops when a full page is followed by an empty page", async () => {
  const rows = Array.from({ length: 100 }, (_, index) =>
    runResult({ abstractId: String(index + 1) }),
  );
  await withRunsApi(
    rows,
    (offset) => rows.slice(offset, offset + 100),
    async (offsets) => {
      deepStrictEqual((await getRuns("test-token", 1)).length, 100);
      deepStrictEqual(offsets, [0, 100]);
    },
  );
});

test("getRuns rejects a short page before all summaries are matched", async () => {
  const rows = Array.from({ length: 101 }, (_, index) =>
    runResult({ abstractId: String(index + 1) }),
  );
  await withRunsApi(
    rows,
    () => rows.slice(0, 90),
    async (offsets) => {
      await rejects(() => getRuns("test-token", 1), {
        message: "Incomplete run history: received 90 of 101 runs",
      });
      deepStrictEqual(offsets, [0]);
    },
  );
});

test("getRuns reconciles summaries when the next page has no results", async () => {
  const rows = Array.from({ length: 101 }, (_, index) =>
    runResult({ abstractId: String(index + 1) }),
  );
  for (const finalPage of [[], undefined, null]) {
    await withRunsApi(
      rows,
      (offset) => (offset === 0 ? rows.slice(0, 100) : finalPage),
      async (offsets) => {
        await rejects(() => getRuns("test-token", 1), {
          message: "Incomplete run history: received 100 of 101 runs",
        });
        deepStrictEqual(offsets, [0, 100]);
      },
    );
  }
});

test("getRuns accepts no results when there are no run summaries", async () => {
  await withRunsApi(
    [],
    () => undefined,
    async () => {
      deepStrictEqual(await getRuns("test-token", 1), []);
    },
  );
});

test("getRuns rejects a result that does not match a summary", async () => {
  await withRunsApi(
    [runResult()],
    () => [runResult({ abstractId: "679" })],
    async () => {
      await rejects(() => getRuns("test-token", 1), {
        message: "Missing run summary for event 12-679",
      });
    },
  );
});

test("getRuns rejects duplicate run summaries", async () => {
  await withRunsApi(
    [runResult(), runResult({ EventNumber: "012", abstractId: "0678" })],
    () => [runResult()],
    async (offsets) => {
      await rejects(() => getRuns("test-token", 1), {
        message: "Duplicate run summary for event 12-678",
      });
      deepStrictEqual(offsets, []);
    },
  );
});

test("getRuns rejects repeated pages", async () => {
  const rows = Array.from({ length: 100 }, (_, index) =>
    runResult({ abstractId: String(index + 1) }),
  );
  await withRunsApi(
    rows,
    () => rows,
    async (offsets) => {
      await rejects(
        () => getRuns("test-token", 1),
        (error) =>
          error instanceof Error && error.message.includes("Duplicate run"),
      );
      deepStrictEqual(offsets, [0, 100]);
    },
  );
});

test("getRuns rejects duplicates within a page", async () => {
  const row = runResult();
  await withRunsApi(
    [row],
    () => [row, row],
    async () => {
      await rejects(
        () => getRuns("test-token", 1),
        (error) =>
          error instanceof Error && error.message.includes("Duplicate run"),
      );
    },
  );
});

test("getRuns rejects an incomplete history at the page limit", async () => {
  const rows = Array.from({ length: 100_000 }, (_, index) =>
    runResult({ abstractId: String(index + 1) }),
  );
  await withRunsApi(
    rows,
    (offset) => rows.slice(offset, offset + 100),
    async (offsets) => {
      await rejects(
        () => getRuns("test-token", 1),
        (error) =>
          error instanceof Error &&
          error.message.includes("exceeded the limit"),
      );
      deepStrictEqual(offsets.length, 1000);
    },
  );
});

test("parseAuthenticationResponse uses a generic validation error", () => {
  throws(
    () =>
      parseAuthenticationResponse({
        access_token: null,
        error_description: "private authentication details",
      }),
    (error) =>
      error instanceof Error &&
      error.message === "Unexpected authentication response",
  );
});

test("parseAthleteResponse maps nullable and optional profile fields", () => {
  deepStrictEqual(
    parseAthleteResponse({
      data: {
        Athletes: [
          {
            AthleteID: "123456",
            FirstName: "Ada",
            LastName: "Lovelace",
            ClubName: null,
            // The expanded endpoint includes fields that must not be retained.
            eMailID: "private@example.com",
            Postcode: "PRIVATE",
          },
        ],
      },
    }),
    {
      id: 123456,
      firstName: "Ada",
      lastName: "Lovelace",
      clubName: null,
      homeRun: null,
    },
  );
});

test("parseAthleteResponse does not expose PII in validation errors", () => {
  throws(
    () =>
      parseAthleteResponse({
        data: {
          Athletes: [
            {
              AthleteID: "invalid",
              FirstName: "Private",
              LastName: "Person",
              eMailID: "private@example.com",
            },
          ],
        },
      }),
    (error) =>
      error instanceof Error && error.message === "Unexpected athlete response",
  );
});

test("getAthlete rejects responses without exactly one matching athlete", async (t) => {
  for (const [name, ids] of [
    ["a different athlete", ["2"]],
    ["multiple athletes", ["1", "2"]],
    ["duplicate requested athletes", ["1", "1"]],
  ] as const) {
    await t.test(name, async (t) => {
      t.mock.method(globalThis, "fetch", () =>
        Promise.resolve(
          Response.json({
            data: {
              Athletes: ids.map((AthleteID) => ({
                AthleteID,
                FirstName: "Test",
                LastName: "Athlete",
              })),
            },
          }),
        ),
      );
      await rejects(() => getAthlete("test-token", 1), {
        message: "Unexpected athlete response",
      });
    });
  }
});

test("parseResultsResponse validates date-only run results", () => {
  deepStrictEqual(parseResultsResponse({ data: { Results: [runResult()] } }), [
    {
      AgeCategory: "VM40-44",
      AgeGrading: "0.7134",
      EventDate: "2026-08-15",
      EventLongName: "Example parkrun",
      EventNumber: "12",
      FinishPosition: "23",
      FirstTimer: "0",
      GenderPosition: "18",
      RunTime: "00:22:24",
      WasPbRun: "1",
      abstractId: "678",
    },
  ]);
});

test("parseResultsResponse accepts omitted or null final pages", () => {
  deepStrictEqual(parseResultsResponse({ data: {} }), []);
  deepStrictEqual(parseResultsResponse({ data: { Results: null } }), []);
});

test("parseResultsResponse rejects malformed rows generically", () => {
  for (const malformed of [
    runResult({ EventDate: "2026-08-15T00:00:00Z" }),
    runResult({ EventDate: "2026-02-30" }),
    runResult({ EventNumber: "12invalid" }),
    runResult({ FirstTimer: true }),
    runResult({ RunTime: "not a time" }),
  ]) {
    throws(
      () => parseResultsResponse({ data: { Results: [malformed] } }),
      (error) =>
        error instanceof Error && error.message === "Unexpected runs response",
    );
  }
});

test("parseRunStatsResponse validates and indexes run summaries", () => {
  const stats = parseRunStatsResponse({
    data: {
      Runs: [
        {
          EventNumber: "12",
          EventDate: "2026-08-15",
          NumberRunners: "345",
          abstractId: "678",
        },
      ],
    },
  });

  deepStrictEqual(stats, new Map([["12-678", 345]]));
});

test("parseRunStatsResponse rejects a missing Runs array", () => {
  throws(
    () => parseRunStatsResponse({ data: {} }),
    (error) =>
      error instanceof Error && error.message.includes("missing data.Runs"),
  );
});

test("parseRunStatsResponse rejects invalid finisher totals", () => {
  throws(
    () =>
      parseRunStatsResponse({
        data: {
          Runs: [
            {
              EventNumber: "12",
              EventDate: "2026-08-15",
              NumberRunners: "unknown",
              abstractId: "678",
            },
          ],
        },
      }),
    (error) =>
      error instanceof Error && error.message.includes("invalid NumberRunners"),
  );
});
