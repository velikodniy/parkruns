import {
  assertEquals,
  assertFalse,
  assertRejects,
  assertStringIncludes,
} from "@std/assert";
import worker from "./index.ts";

const HOOK_SECRET = "test-hook-secret";
const ACCEPTED_BUILD = {
  success: true,
  errors: [],
  messages: [],
  result: {},
};

async function withHook(
  respond: (request: Request) => Response | Promise<Response>,
  test: (env: { DEPLOY_HOOK_URL: string }) => Promise<void>,
): Promise<void> {
  const abort = new AbortController();
  const server = Deno.serve({
    hostname: "127.0.0.1",
    port: 0,
    signal: abort.signal,
    onListen() {},
  }, respond);
  try {
    await test({
      DEPLOY_HOOK_URL: `http://127.0.0.1:${server.addr.port}/${HOOK_SECRET}`,
    });
  } finally {
    abort.abort();
    await server.finished;
  }
}

Deno.test("scheduled requests one build with an empty POST", async () => {
  const requests: { method: string; path: string; body: string }[] = [];
  await withHook(
    async (request) => {
      requests.push({
        method: request.method,
        path: new URL(request.url).pathname,
        body: await request.text(),
      });
      return Response.json(ACCEPTED_BUILD, { status: 202 });
    },
    (env) => worker.scheduled(undefined, env),
  );
  assertEquals(requests, [{
    method: "POST",
    path: `/${HOOK_SECRET}`,
    body: "",
  }]);
});

const failures = [
  {
    name: "an HTTP failure even when the API reports success",
    status: 503,
    respond: () => Response.json(ACCEPTED_BUILD, { status: 503 }),
  },
  {
    name: "an API failure on a successful HTTP response",
    status: 200,
    respond: () => Response.json({ success: false, errors: [HOOK_SECRET] }),
  },
  {
    name: "a response without a boolean success flag",
    status: 200,
    respond: () => Response.json({ success: "true", result: HOOK_SECRET }),
  },
  {
    name: "malformed JSON",
    status: 200,
    respond: () => new Response(HOOK_SECRET),
  },
];

for (const { name, status, respond } of failures) {
  Deno.test(`scheduled rejects ${name} without leaking the hook`, async () => {
    let calls = 0;
    await withHook(() => {
      calls++;
      return respond();
    }, async (env) => {
      const error = await assertRejects(
        () => worker.scheduled(undefined, env),
        Error,
      );
      assertStringIncludes(error.message, `HTTP ${status}`);
      assertFalse(Deno.inspect(error).includes(HOOK_SECRET));
    });
    assertEquals(calls, 1);
  });
}

Deno.test("scheduled rejects redirects without following them or leaking the hook", async () => {
  const paths: string[] = [];
  await withHook((request) => {
    const url = new URL(request.url);
    paths.push(url.pathname);
    return url.pathname === `/${HOOK_SECRET}`
      ? Response.redirect(new URL("/target", url), 307)
      : Response.json(ACCEPTED_BUILD);
  }, async (env) => {
    const error = await assertRejects(
      () => worker.scheduled(undefined, env),
      Error,
    );
    assertFalse(Deno.inspect(error).includes(HOOK_SECRET));
  });
  assertEquals(paths, [`/${HOOK_SECRET}`]);
});

Deno.test("unmatched HTTP requests return an empty 404 without calling the hook", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => {
    calls++;
    return Promise.resolve(Response.json(ACCEPTED_BUILD));
  };
  try {
    const handleRequest: (
      request: Request,
      env: { DEPLOY_HOOK_URL: string },
    ) => Response | Promise<Response> = worker.fetch;
    for (const method of ["GET", "POST"]) {
      const response = await handleRequest(
        new Request("https://parkruns.vlcdn.dev/refresh", { method }),
        { DEPLOY_HOOK_URL: `https://hook.example/${HOOK_SECRET}` },
      );
      assertEquals(response.status, 404);
      assertEquals(response.body, null);
    }
    assertEquals(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
