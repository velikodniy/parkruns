import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { getRegionKey, resolveRegions } from "./regions.ts";
import type { LatLng } from "./types.ts";

test("production region resolution stays within budget and extends the cache on the next build", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "parkruns-regions-budget-"));
  const previousDirectory = process.cwd();
  const previousVercelEnv = process.env.VERCEL_ENV;
  process.chdir(directory);
  process.env.VERCEL_ENV = "production";
  t.after(async () => {
    if (previousVercelEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousVercelEnv;
    process.chdir(previousDirectory);
    await rm(directory, { recursive: true, force: true });
  });

  const timers = t.mock.timers;
  timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  t.mock.method(console, "log", () => {});

  const coordinates = Array.from({ length: 181 }, (_, i): LatLng => [
    51 + i / 1000,
    -0.1,
  ]);
  const attempts: string[] = [];
  let requestStarted: () => void;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const { searchParams } = new URL(String(input));
    attempts.push(`${searchParams.get("lon")},${searchParams.get("lat")}`);
    requestStarted();
    // Successful requests can take nearly the full 30-second timeout.
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 29_999);
    await promise;
    return Response.json({ address: { "ISO3166-2-lvl4": "GB-ENG" } });
  });

  async function resolveWithClock() {
    const { promise: started, resolve } = Promise.withResolvers<void>();
    requestStarted = resolve;
    const startedAt = Date.now();
    const pending = resolveRegions(coordinates);
    await Promise.race([pending, started]);
    for (let i = 0; i < coordinates.length; i++) {
      const count = attempts.length;
      timers.tick(29_999);
      await setImmediate();
      timers.tick(15_000);
      await setImmediate();
      if (attempts.length === count) break;
    }
    const regions = await pending;
    return { regions, elapsed: Date.now() - startedAt };
  }

  const first = await resolveWithClock();
  const firstBatchSize = attempts.length;
  ok(firstBatchSize > 0 && firstBatchSize < coordinates.length);
  ok(first.elapsed <= 30 * 60_000);
  deepStrictEqual(
    first.regions,
    new Map(attempts.map((key) => [key, "gb-eng"])),
  );

  const second = await resolveWithClock();
  ok(attempts.length > firstBatchSize && attempts.length < coordinates.length);
  ok(second.elapsed <= 30 * 60_000);
  strictEqual(new Set(attempts).size, attempts.length);
  deepStrictEqual(
    second.regions,
    new Map(attempts.map((key) => [key, "gb-eng"])),
  );

  delete process.env.VERCEL_ENV;
  const local = await resolveWithClock();
  strictEqual(attempts.length, coordinates.length);
  deepStrictEqual(
    local.regions,
    new Map(coordinates.map((point) => [getRegionKey(point), "gb-eng"])),
  );
});
