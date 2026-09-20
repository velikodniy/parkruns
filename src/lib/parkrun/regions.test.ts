import { assertEquals, assertGreaterOrEqual } from "@std/assert";
import {
  fetchRegion,
  getRegionKey,
  NOMINATIM_REQUEST_INTERVAL_MS,
} from "./regions.ts";

Deno.test("Nominatim requests stay within the recurring-script limit", () => {
  const minimumInterval = 60_000 / 4;
  assertGreaterOrEqual(NOMINATIM_REQUEST_INTERVAL_MS, minimumInterval);
});

Deno.test("fetchRegion leaves transient failures uncached", async () => {
  const region = await fetchRegion(
    [51.5, -0.1],
    () => Promise.resolve(new Response(null, { status: 429 })),
  );

  assertEquals(region, null);
});

Deno.test("regions use latitude-first inputs and preserve existing cache keys", async () => {
  assertEquals(getRegionKey([51.5, -0.1]), "-0.1,51.5");
  const region = await fetchRegion([51.5, -0.1], (input) => {
    const url = new URL(String(input));
    assertEquals(url.searchParams.get("lat"), "51.5");
    assertEquals(url.searchParams.get("lon"), "-0.1");
    return Promise.resolve(
      Response.json({ address: { "ISO3166-2-lvl4": "GB-ENG" } }),
    );
  });
  assertEquals(region, "gb-eng");
});
