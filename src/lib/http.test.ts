import assert, { deepStrictEqual, rejects } from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { fetchWithRetry, isRetryableStatus, retryDelayMs } from "./http.ts";

// Fast, deterministic retry options for tests: no timer, no backoff wait.
const FAST = { timeoutMs: 0, baseDelayMs: 0 } as const;

test("fetchWithRetry does not start a canceled request", async () => {
  const controller = new AbortController();
  controller.abort(new Error("Canceled by caller"));
  let calls = 0;
  await rejects(
    () =>
      fetchWithRetry(
        "https://x.test",
        {
          signal: controller.signal,
        },
        {
          fetchImpl: () => {
            calls++;
            return Promise.resolve(new Response("ok"));
          },
        },
      ),
    (error) =>
      error instanceof Error && error.message.includes("Canceled by caller"),
  );
  deepStrictEqual(calls, 0);
});

test("fetchWithRetry preserves caller cancellation with and without a timeout", async () => {
  for (const timeoutMs of [0, 30_000]) {
    const controller = new AbortController();
    let calls = 0;
    await rejects(
      () =>
        fetchWithRetry(
          "https://x.test",
          {
            signal: controller.signal,
          },
          {
            timeoutMs,
            baseDelayMs: 0,
            fetchImpl: (_input, init) => {
              calls++;
              controller.abort(new Error("Canceled by caller"));
              assert(init?.signal?.aborted);
              return Promise.reject(init.signal.reason);
            },
          },
        ),
      (error) =>
        error instanceof Error && error.message.includes("Canceled by caller"),
    );
    deepStrictEqual(calls, 1);
  }
});

test("fetchWithRetry cancels discarded response bodies before retrying", async () => {
  let canceled = false;
  let calls = 0;
  const response = await fetchWithRetry(
    "https://x.test",
    {},
    {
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
    },
  );
  assert(response.ok);
  deepStrictEqual(response.body, "ok");
});

test("fetchWithRetry stops when canceled during backoff", async () => {
  const controller = new AbortController();
  let calls = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await rejects(
      () =>
        fetchWithRetry(
          "https://x.test",
          {
            signal: controller.signal,
          },
          {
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
          },
        ),
      (error) =>
        error instanceof Error &&
        error.message.includes("Canceled during backoff"),
    );
    deepStrictEqual(calls, 1);
  } finally {
    clearTimeout(timer);
  }
});

test("fetchWithRetry retries a timed-out attempt", async () => {
  let calls = 0;
  let timeout: unknown;
  const response = await fetchWithRetry(
    "https://x.test",
    {},
    {
      timeoutMs: 5,
      baseDelayMs: 0,
      fetchImpl: (_input, init) => {
        if (++calls > 1) return Promise.resolve(new Response("recovered"));
        const signal = init?.signal;
        assert(signal);
        const { promise, reject } = Promise.withResolvers<Response>();
        // AbortSignal.timeout uses an unreferenced timer in Node.
        const watchdog = setTimeout(
          () => reject(new Error("Timeout did not fire")),
          1_000,
        );
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(watchdog);
            timeout = signal.reason;
            reject(timeout);
          },
          { once: true },
        );
        return promise;
      },
    },
  );
  deepStrictEqual(calls, 2);
  assert(timeout instanceof DOMException);
  deepStrictEqual(timeout.name, "TimeoutError");
  assert(response.ok);
  deepStrictEqual(response.body, "recovered");
});

test("fetchWithRetry retries a timeout after response headers arrive", async () => {
  let calls = 0;
  let timeout: unknown;
  const response = await fetchWithRetry(
    "https://x.test",
    {},
    {
      timeoutMs: 5,
      baseDelayMs: 0,
      fetchImpl: (_input, init) => {
        if (++calls > 1) return Promise.resolve(new Response("recovered"));
        const signal = init?.signal;
        assert(signal);
        return Promise.resolve(
          new Response(
            new ReadableStream({
              start(stream) {
                // Keep Node alive because AbortSignal.timeout does not.
                const watchdog = setTimeout(
                  () => stream.error(new Error("Timeout did not fire")),
                  1_000,
                );
                signal.addEventListener(
                  "abort",
                  () => {
                    clearTimeout(watchdog);
                    timeout = signal.reason;
                    stream.error(timeout);
                  },
                  { once: true },
                );
              },
            }),
          ),
        );
      },
    },
  );
  deepStrictEqual(calls, 2);
  assert(timeout instanceof DOMException);
  deepStrictEqual(timeout.name, "TimeoutError");
  assert(response.ok);
  deepStrictEqual(response.body, "recovered");
});

test("fetchWithRetry preserves caller cancellation during the body read", async () => {
  const controller = new AbortController();
  const reason = new Error("Canceled by caller");
  const reading = Promise.withResolvers<void>();
  let calls = 0;
  const pending = fetchWithRetry(
    "https://x.test",
    { signal: controller.signal },
    {
      baseDelayMs: 0,
      fetchImpl: (_input, init) => {
        calls++;
        const signal = init?.signal;
        assert(signal);
        return Promise.resolve(
          new Response(
            new ReadableStream(
              {
                pull(stream) {
                  signal.addEventListener(
                    "abort",
                    () =>
                      stream.error(new DOMException("Aborted", "AbortError")),
                    { once: true },
                  );
                  reading.resolve();
                },
              },
              { highWaterMark: 0 },
            ),
          ),
        );
      },
    },
  );
  await reading.promise;
  controller.abort(reason);
  await rejects(pending, (error) => error === reason);
  deepStrictEqual(calls, 1);
});

test("isRetryableStatus - retries on 429 and 5xx only", () => {
  deepStrictEqual(isRetryableStatus(429), true);
  deepStrictEqual(isRetryableStatus(500), true);
  deepStrictEqual(isRetryableStatus(503), true);
  deepStrictEqual(isRetryableStatus(200), false);
  deepStrictEqual(isRetryableStatus(400), false);
  deepStrictEqual(isRetryableStatus(404), false);
});

test("retryDelayMs - doubles each attempt and caps at maxDelay", () => {
  deepStrictEqual(retryDelayMs(0, 500, 8000), 500);
  deepStrictEqual(retryDelayMs(1, 500, 8000), 1000);
  deepStrictEqual(retryDelayMs(2, 500, 8000), 2000);
  deepStrictEqual(retryDelayMs(5, 500, 8000), 8000); // 16000 capped to 8000
});

test("fetchWithRetry - returns immediately on success without retrying", async () => {
  let calls = 0;
  const res = await fetchWithRetry(
    "https://x.test",
    {},
    {
      ...FAST,
      fetchImpl: () => {
        calls++;
        return Promise.resolve(new Response("ok", { status: 200 }));
      },
    },
  );
  deepStrictEqual(calls, 1);
  assert(res.ok);
  deepStrictEqual(res.body, "ok");
});

test("fetchWithRetry - retries 5xx then succeeds", async () => {
  let calls = 0;
  const res = await fetchWithRetry(
    "https://x.test",
    {},
    {
      ...FAST,
      retries: 3,
      fetchImpl: () => {
        calls++;
        const status = calls < 3 ? 503 : 200;
        return Promise.resolve(new Response("", { status }));
      },
    },
  );
  deepStrictEqual(calls, 3); // 503, 503, 200
  assert(res.ok);
});

test("fetchWithRetry - does not retry a 404", async () => {
  let calls = 0;
  const res = await fetchWithRetry(
    "https://x.test",
    {},
    {
      ...FAST,
      fetchImpl: () => {
        calls++;
        return Promise.resolve(new Response("nope", { status: 404 }));
      },
    },
  );
  deepStrictEqual(calls, 1);
  assert(!res.ok);
  deepStrictEqual(res.status, 404);
});

test("fetchWithRetry does not replay a POST after a cross-origin redirect", async (t) => {
  let targetRequests = 0;
  const target = createServer((request, reply) => {
    targetRequests++;
    request.resume();
    reply.end("unexpected");
  });
  await once(target.listen(0, "127.0.0.1"), "listening");
  t.after(() => target[Symbol.asyncDispose]());
  const targetOrigin = `http://127.0.0.1:${(target.address() as AddressInfo).port}`;

  const requests: string[] = [];
  const source = createServer((request, reply) => {
    requests.push(request.method ?? "");
    request.resume();
    reply
      .writeHead(307, { Location: `${targetOrigin}/target?token=target-token` })
      .end();
  });
  await once(source.listen(0, "127.0.0.1"), "listening");
  t.after(() => source[Symbol.asyncDispose]());
  const endpoint = `http://127.0.0.1:${(source.address() as AddressInfo).port}/archive`;

  await rejects(
    fetchWithRetry(
      `${endpoint}?token=source-token`,
      { method: "POST", body: "synthetic POST data", redirect: "follow" },
      FAST,
    ),
    {
      message: `Request to ${endpoint} redirected (307); destination origin: ${targetOrigin}`,
    },
  );
  deepStrictEqual(requests, ["POST"]);
  deepStrictEqual(targetRequests, 0);
});

test("fetchWithRetry discards redirect bodies and reports unavailable origins safely", async () => {
  for (const headers of [
    undefined,
    { Location: "http://[?token=target-token" },
  ]) {
    let canceled = false;
    await rejects(
      fetchWithRetry(
        "https://source-user:source-password@source.test/download?token=source-token",
        {},
        {
          ...FAST,
          fetchImpl: () =>
            Promise.resolve(
              new Response(
                new ReadableStream({
                  cancel() {
                    canceled = true;
                  },
                }),
                { status: 307, headers },
              ),
            ),
          onRetry: () => assert.fail("Redirect was retried"),
        },
      ),
      {
        message:
          "Request to https://source.test/download redirected (307); destination origin: unavailable",
      },
    );
    assert(canceled);
  }
});

test("fetchWithRetry - returns the last response when retries are exhausted", async () => {
  let calls = 0;
  const res = await fetchWithRetry(
    "https://x.test",
    {},
    {
      ...FAST,
      retries: 2,
      fetchImpl: () => {
        calls++;
        return Promise.resolve(new Response("", { status: 503 }));
      },
    },
  );
  deepStrictEqual(calls, 3); // initial + 2 retries
  assert(!res.ok);
  deepStrictEqual(res.status, 503);
});

test("fetchWithRetry - retries network errors then succeeds", async () => {
  let calls = 0;
  const res = await fetchWithRetry(
    "https://x.test",
    {},
    {
      ...FAST,
      retries: 3,
      fetchImpl: () => {
        calls++;
        if (calls < 2) return Promise.reject(new TypeError("network down"));
        return Promise.resolve(new Response("", { status: 200 }));
      },
    },
  );
  deepStrictEqual(calls, 2);
  assert(res.ok);
});

test("fetchWithRetry - rethrows after exhausting retries on persistent errors", async () => {
  let calls = 0;
  await rejects(
    () =>
      fetchWithRetry(
        "https://x.test",
        {},
        {
          ...FAST,
          retries: 2,
          fetchImpl: () => {
            calls++;
            return Promise.reject(new TypeError("network down"));
          },
        },
      ),
    (error) =>
      error instanceof TypeError && error.message.includes("network down"),
  );
  deepStrictEqual(calls, 3); // initial + 2 retries
});

test("fetchWithRetry - reports each retry through onRetry", async () => {
  const reasons: string[] = [];
  let calls = 0;
  await fetchWithRetry(
    "https://x.test",
    {},
    {
      ...FAST,
      retries: 3,
      onRetry: (_attempt, why) => reasons.push(why),
      fetchImpl: () => {
        calls++;
        const status = calls < 3 ? 500 : 200;
        return Promise.resolve(new Response("", { status }));
      },
    },
  );
  deepStrictEqual(reasons, ["status 500", "status 500"]);
});
