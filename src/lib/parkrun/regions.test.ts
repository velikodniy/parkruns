import { deepStrictEqual } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { fetchRegion, getRegionKey, resolveRegions } from "./regions.ts";
import type { LatLng } from "./types.ts";

test("resolveRegions spaces requests and retries misses only on a later resolution", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "parkruns-regions-"));
  const previousDirectory = process.cwd();
  process.chdir(directory);
  t.after(async () => {
    process.chdir(previousDirectory);
    await rm(directory, { recursive: true, force: true });
  });

  const timers = t.mock.timers;
  timers.enable({ apis: ["Date", "setTimeout"], now: 0 });

  const england: LatLng = [51.5, -0.1];
  const scotland: LatLng = [55.9, -3.2];
  const wales: LatLng = [51.4, -3.5];
  const coordinates: LatLng[] = [england, scotland, wales, [...england]];
  const requests: [string, number][] = [];
  const firstRequest = Promise.withResolvers<void>();
  const nextResolution = Promise.withResolvers<void>();
  const responses = [
    Response.json({ address: { "ISO3166-2-lvl4": "GB-ENG" } }),
    new Response(null, { status: 429 }),
    Response.json({ address: { "ISO3166-2-lvl4": "GB-WLS" } }),
    Response.json({ address: { "ISO3166-2-lvl4": "GB-SCT" } }),
  ];
  t.mock.method(globalThis, "fetch", (input: string | URL | Request) => {
    const { searchParams } = new URL(String(input));
    const index = requests.length;
    requests.push([
      `${searchParams.get("lon")},${searchParams.get("lat")}`,
      Date.now(),
    ]);
    if (index === 0) firstRequest.resolve();
    if (index === 3) nextResolution.resolve();
    return Promise.resolve(responses[index]);
  });

  const first = resolveRegions(coordinates);
  await Promise.race([first, firstRequest.promise]);
  await setImmediate();
  deepStrictEqual(requests, [[getRegionKey(england), 0]]);

  timers.tick(14_999);
  await setImmediate();
  deepStrictEqual(requests.length, 1);
  timers.tick(1);
  await setImmediate();
  deepStrictEqual(requests[1], [getRegionKey(scotland), 15_000]);

  timers.tick(14_999);
  await setImmediate();
  deepStrictEqual(requests.length, 2);
  timers.tick(1);
  await setImmediate();
  deepStrictEqual(requests[2], [getRegionKey(wales), 30_000]);
  timers.tick(15_000);
  await setImmediate();
  deepStrictEqual(requests.length, 3);

  const successes = new Map([
    [getRegionKey(england), "gb-eng"],
    [getRegionKey(wales), "gb-wls"],
  ]);
  deepStrictEqual(await first, successes);

  timers.tick(60_000);
  const second = resolveRegions(coordinates);
  await Promise.race([second, nextResolution.promise]);
  await setImmediate();
  timers.tick(15_000);
  await setImmediate();
  const retried = requests.slice(3).map(([key]) => key);
  deepStrictEqual(retried, [getRegionKey(scotland)]);
  successes.set(getRegionKey(scotland), "gb-sct");
  deepStrictEqual(await second, successes);
});

test("fetchRegion leaves transient failures uncached", async () => {
  const region = await fetchRegion([51.5, -0.1], () =>
    Promise.resolve(new Response(null, { status: 429 })),
  );

  deepStrictEqual(region, null);
});

test("fetchRegion does not retry body failures outside the request interval", async () => {
  let calls = 0;
  const region = await fetchRegion([51.5, -0.1], () => {
    calls++;
    return Promise.resolve(
      new Response(
        new ReadableStream({
          pull(stream) {
            stream.error(new TypeError("Connection closed"));
          },
        }),
      ),
    );
  });
  deepStrictEqual(region, null);
  deepStrictEqual(calls, 1);
});

test("regions use latitude-first inputs and preserve existing cache keys", async () => {
  deepStrictEqual(getRegionKey([51.5, -0.1]), "-0.1,51.5");
  const region = await fetchRegion([51.5, -0.1], (input) => {
    const url = new URL(String(input));
    deepStrictEqual(url.searchParams.get("lat"), "51.5");
    deepStrictEqual(url.searchParams.get("lon"), "-0.1");
    return Promise.resolve(
      Response.json({ address: { "ISO3166-2-lvl4": "GB-ENG" } }),
    );
  });
  deepStrictEqual(region, "gb-eng");
});
