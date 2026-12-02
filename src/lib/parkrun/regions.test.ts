import { deepStrictEqual, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  fetchRegion,
  getRegionKey,
  NOMINATIM_REQUEST_INTERVAL_MS,
} from "./regions.ts";

test("Nominatim requests stay within the recurring-script limit", () => {
  const minimumInterval = 60_000 / 4;
  ok(NOMINATIM_REQUEST_INTERVAL_MS >= minimumInterval);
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
