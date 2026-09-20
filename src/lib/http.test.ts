import { assert, assertEquals, assertRejects } from "@std/assert";
import { fetchWithRetry, isRetryableStatus, retryDelayMs } from "./http.ts";

// Fast, deterministic retry options for tests: no timer, no backoff wait.
const FAST = { timeoutMs: 0, baseDelayMs: 0 } as const;

Deno.test("fetchWithRetry does not start a canceled request", async () => {
  const controller = new AbortController();
  controller.abort(new Error("Canceled by caller"));
  let calls = 0;
  await assertRejects(
    () =>
      fetchWithRetry("https://x.test", {
        signal: controller.signal,
      }, {
        fetchImpl: () => {
          calls++;
          return Promise.resolve(new Response("ok"));
        },
      }),
    Error,
    "Canceled by caller",
  );
  assertEquals(calls, 0);
});

Deno.test("fetchWithRetry preserves caller cancellation with and without a timeout", async () => {
  for (const timeoutMs of [0, 30_000]) {
    const controller = new AbortController();
    let calls = 0;
    await assertRejects(
      () =>
        fetchWithRetry("https://x.test", {
          signal: controller.signal,
        }, {
          timeoutMs,
          baseDelayMs: 0,
          fetchImpl: (_input, init) => {
            calls++;
            controller.abort(new Error("Canceled by caller"));
            assert(init?.signal?.aborted);
            return Promise.reject(init.signal.reason);
          },
        }),
      Error,
      "Canceled by caller",
    );
    assertEquals(calls, 1);
  }
});

Deno.test("fetchWithRetry cancels discarded response bodies before retrying", async () => {
  let canceled = false;
  let calls = 0;
  const response = await fetchWithRetry("https://x.test", {}, {
    ...FAST,
    fetchImpl: () => {
      if (++calls === 1) {
        return Promise.resolve(
          new Response(
            new ReadableStream({
              cancel() {
                canceled = true;
              },
            }),
            { status: 503 },
          ),
        );
      }
      assert(canceled);
      return Promise.resolve(new Response("ok"));
    },
  });
  assertEquals(await response.text(), "ok");
});

Deno.test("fetchWithRetry stops when canceled during backoff", async () => {
  const controller = new AbortController();
  let calls = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await assertRejects(
      () =>
        fetchWithRetry("https://x.test", {
          signal: controller.signal,
        }, {
          timeoutMs: 0,
          baseDelayMs: 60_000,
          maxDelayMs: 60_000,
          onRetry: () => {
            timer = setTimeout(
              () => controller.abort(new Error("Canceled during backoff")),
              0,
            );
          },
          fetchImpl: () => {
            calls++;
            return Promise.resolve(new Response(null, { status: 503 }));
          },
        }),
      Error,
      "Canceled during backoff",
    );
    assertEquals(calls, 1);
  } finally {
    clearTimeout(timer);
  }
});

Deno.test("fetchWithRetry retries a timed-out attempt", async () => {
  let calls = 0;
  const response = await fetchWithRetry("https://x.test", {}, {
    timeoutMs: 5,
    baseDelayMs: 0,
    fetchImpl: (_input, init) => {
      if (++calls > 1) return Promise.resolve(new Response("recovered"));
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => reject(init.signal?.reason),
          { once: true },
        );
      });
    },
  });
  assertEquals(calls, 2);
  assertEquals(await response.text(), "recovered");
});

Deno.test("isRetryableStatus - retries on 429 and 5xx only", () => {
  assertEquals(isRetryableStatus(429), true);
  assertEquals(isRetryableStatus(500), true);
  assertEquals(isRetryableStatus(503), true);
  assertEquals(isRetryableStatus(200), false);
  assertEquals(isRetryableStatus(400), false);
  assertEquals(isRetryableStatus(404), false);
});

Deno.test("retryDelayMs - doubles each attempt and caps at maxDelay", () => {
  assertEquals(retryDelayMs(0, 500, 8000), 500);
  assertEquals(retryDelayMs(1, 500, 8000), 1000);
  assertEquals(retryDelayMs(2, 500, 8000), 2000);
  assertEquals(retryDelayMs(5, 500, 8000), 8000); // 16000 capped to 8000
});

Deno.test("fetchWithRetry - returns immediately on success without retrying", async () => {
  let calls = 0;
  const res = await fetchWithRetry("https://x.test", {}, {
    ...FAST,
    fetchImpl: () => {
      calls++;
      return Promise.resolve(new Response("ok", { status: 200 }));
    },
  });
  assertEquals(calls, 1);
  assertEquals(res.status, 200);
});

Deno.test("fetchWithRetry - retries 5xx then succeeds", async () => {
  let calls = 0;
  const res = await fetchWithRetry("https://x.test", {}, {
    ...FAST,
    retries: 3,
    fetchImpl: () => {
      calls++;
      const status = calls < 3 ? 503 : 200;
      return Promise.resolve(new Response("", { status }));
    },
  });
  assertEquals(calls, 3); // 503, 503, 200
  assertEquals(res.status, 200);
});

Deno.test("fetchWithRetry - does not retry a 404", async () => {
  let calls = 0;
  const res = await fetchWithRetry("https://x.test", {}, {
    ...FAST,
    fetchImpl: () => {
      calls++;
      return Promise.resolve(new Response("nope", { status: 404 }));
    },
  });
  assertEquals(calls, 1);
  assertEquals(res.status, 404);
});

Deno.test("fetchWithRetry - returns the last response when retries are exhausted", async () => {
  let calls = 0;
  const res = await fetchWithRetry("https://x.test", {}, {
    ...FAST,
    retries: 2,
    fetchImpl: () => {
      calls++;
      return Promise.resolve(new Response("", { status: 503 }));
    },
  });
  assertEquals(calls, 3); // initial + 2 retries
  assertEquals(res.status, 503);
});

Deno.test("fetchWithRetry - retries network errors then succeeds", async () => {
  let calls = 0;
  const res = await fetchWithRetry("https://x.test", {}, {
    ...FAST,
    retries: 3,
    fetchImpl: () => {
      calls++;
      if (calls < 2) return Promise.reject(new TypeError("network down"));
      return Promise.resolve(new Response("", { status: 200 }));
    },
  });
  assertEquals(calls, 2);
  assertEquals(res.status, 200);
});

Deno.test("fetchWithRetry - rethrows after exhausting retries on persistent errors", async () => {
  let calls = 0;
  await assertRejects(
    () =>
      fetchWithRetry("https://x.test", {}, {
        ...FAST,
        retries: 2,
        fetchImpl: () => {
          calls++;
          return Promise.reject(new TypeError("network down"));
        },
      }),
    TypeError,
    "network down",
  );
  assertEquals(calls, 3); // initial + 2 retries
});

Deno.test("fetchWithRetry - reports each retry through onRetry", async () => {
  const reasons: string[] = [];
  let calls = 0;
  await fetchWithRetry("https://x.test", {}, {
    ...FAST,
    retries: 3,
    onRetry: (_attempt, why) => reasons.push(why),
    fetchImpl: () => {
      calls++;
      const status = calls < 3 ? 500 : 200;
      return Promise.resolve(new Response("", { status }));
    },
  });
  assertEquals(reasons, ["status 500", "status 500"]);
});
