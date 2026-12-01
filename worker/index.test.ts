import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { inspect } from "node:util";
import worker from "./index.ts";

const HOOK_SECRET = "test-hook-secret";
const ACCEPTED_BUILD = {
  success: true,
  errors: [],
  messages: [],
  result: {},
};

type HookRequest = {
  method: string | undefined;
  path: string | undefined;
  body: string;
};

async function withHook(
  respond: (request: HookRequest) => Response,
  run: (env: { DEPLOY_HOOK_URL: string }) => Promise<void>,
): Promise<void> {
  const server = createServer(async (request, reply) => {
    let body = "";
    for await (const chunk of request.setEncoding("utf8")) {
      body += chunk;
    }
    const response = respond({
      method: request.method,
      path: request.url,
      body,
    });
    reply.statusCode = response.status;
    response.headers.forEach((value, name) => reply.setHeader(name, value));
    reply.end(await response.text());
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  try {
    const { port } = server.address() as AddressInfo;
    await run({
      DEPLOY_HOOK_URL: `http://127.0.0.1:${port}/${HOOK_SECRET}`,
    });
  } finally {
    await server[Symbol.asyncDispose]();
  }
}

test("scheduled requests one build with an empty POST", async () => {
  const requests: HookRequest[] = [];
  await withHook(
    (request) => {
      requests.push(request);
      return Response.json(ACCEPTED_BUILD, { status: 202 });
    },
    (env) => worker.scheduled(undefined, env),
  );
  assert.deepEqual(requests, [
    {
      method: "POST",
      path: `/${HOOK_SECRET}`,
      body: "",
    },
  ]);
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
  test(`scheduled rejects ${name} without leaking the hook`, async () => {
    let calls = 0;
    await withHook(
      () => {
        calls++;
        return respond();
      },
      async (env) => {
        await assert.rejects(
          () => worker.scheduled(undefined, env),
          (error) => {
            assert.ok(error instanceof Error);
            assert.ok(error.message.includes(`HTTP ${status}`));
            assert.ok(!inspect(error).includes(HOOK_SECRET));
            return true;
          },
        );
      },
    );
    assert.equal(calls, 1);
  });
}

test("scheduled rejects redirects without following them or leaking the hook", async () => {
  const paths: HookRequest["path"][] = [];
  await withHook(
    (request) => {
      paths.push(request.path);
      return request.path === `/${HOOK_SECRET}`
        ? new Response(null, { status: 307, headers: { Location: "/target" } })
        : Response.json(ACCEPTED_BUILD);
    },
    async (env) => {
      await assert.rejects(
        () => worker.scheduled(undefined, env),
        (error) => {
          assert.ok(error instanceof Error);
          assert.ok(!inspect(error).includes(HOOK_SECRET));
          return true;
        },
      );
    },
  );
  assert.deepEqual(paths, [`/${HOOK_SECRET}`]);
});

test("unmatched HTTP requests return an empty 404 without calling the hook", async (t) => {
  const hookFetch = t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(Response.json(ACCEPTED_BUILD)),
  );
  const handleRequest: (
    request: Request,
    env: { DEPLOY_HOOK_URL: string },
  ) => Response | Promise<Response> = worker.fetch;
  for (const method of ["GET", "POST"]) {
    const response = await handleRequest(
      new Request("https://parkruns.vlcdn.dev/refresh", { method }),
      { DEPLOY_HOOK_URL: `https://hook.example/${HOOK_SECRET}` },
    );
    assert.equal(response.status, 404);
    assert.equal(response.body, null);
  }
  assert.equal(hookFetch.mock.callCount(), 0);
});
