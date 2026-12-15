import { JsonCache } from "../cache.ts";
import { fetchWithRetry } from "../http.ts";
import type { LatLng } from "./types.ts";
import { z } from "zod";

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/reverse";
const USER_AGENT = "parkrun-dashboard/1.0";
// Regularly-run scripts are limited to four requests per minute.
// https://operations.osmfoundation.org/policies/nominatim/
const NOMINATIM_REQUEST_INTERVAL_MS = 15_000;
const NOMINATIM_TIMEOUT_MS = 30_000;
// Leave at least 15 minutes of the 45-minute Vercel build for other work.
const PRODUCTION_LOOKUP_LIMIT = Math.floor(
  (30 * 60_000) / (NOMINATIM_TIMEOUT_MS + NOMINATIM_REQUEST_INTERVAL_MS),
);

const ResolvedRegionSchema = z
  .string()
  .min(1)
  .refine((value) => value !== "gb");

const cache = new JsonCache<string>("regions.json", {
  schema: ResolvedRegionSchema,
});

// Coordinate keys always contain a comma. Store the next untried key in the
// same atomic file as the results, even if a whole batch failed.
const NEXT_LOOKUP = "$nextLookup";

export async function fetchRegion(
  coordinates: LatLng,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const [latitude, longitude] = coordinates;
  const url = `${NOMINATIM_URL}?format=json&lat=${latitude}&lon=${longitude}&zoom=5`;

  try {
    const resp = await fetchWithRetry(
      url,
      {
        headers: { "User-Agent": USER_AGENT },
      },
      {
        // The outer loop controls the Nominatim request interval.
        retries: 0,
        timeoutMs: NOMINATIM_TIMEOUT_MS,
        fetchImpl,
      },
    );
    if (!resp.ok) {
      console.error(
        `Nominatim error: ${resp.status} for ${latitude},${longitude}`,
      );
      return null;
    }
    const data = JSON.parse(resp.body);

    const iso2 = data.address?.["ISO3166-2-lvl4"] as string | undefined;
    if (iso2) return iso2.toLowerCase();

    const country = data.address?.country_code as string | undefined;
    if (country && country.toLowerCase() !== "gb") {
      return country.toLowerCase();
    }

    return null;
  } catch (error) {
    console.error(
      `Failed to fetch region for ${latitude},${longitude}:`,
      error,
    );
    return null;
  }
}

export async function resolveRegions(
  coordinates: readonly LatLng[],
): Promise<Map<string, string>> {
  const keyToCoords = new Map(
    coordinates.map((value) => [getRegionKey(value), value]),
  );

  const regions = await cache.load();
  const next = regions.get(NEXT_LOOKUP);
  regions.delete(NEXT_LOOKUP);
  const previousSize = regions.size;
  const missing = [...keyToCoords.keys()].filter((key) => !regions.has(key));
  const count =
    process.env.VERCEL_ENV === "production"
      ? Math.min(missing.length, PRODUCTION_LOOKUP_LIMIT)
      : missing.length;
  const deferred = missing.length - count;
  let start = 0;
  if (deferred > 0) {
    // Run order can change between builds. Resume in stable coordinate order.
    missing.sort();
    if (next)
      start = Math.max(
        0,
        missing.findIndex((key) => key >= next),
      );
    regions.set(NEXT_LOOKUP, missing[(start + count) % missing.length]);
    console.log(`Deferring ${deferred} region(s) to later builds`);
  }
  if (count) console.log(`Fetching ${count} region(s) from Nominatim`);
  for (let i = 0; i < count; i++) {
    if (i > 0) {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, NOMINATIM_REQUEST_INTERVAL_MS);
      await promise;
    }
    const key = missing[(start + i) % missing.length];
    const region = await fetchRegion(keyToCoords.get(key)!);
    if (region && ResolvedRegionSchema.safeParse(region).success) {
      regions.set(key, region);
    }
    console.log(`  Region progress: ${i + 1}/${count}`);
  }
  if (next || regions.size > previousSize) await cache.save(regions);
  regions.delete(NEXT_LOOKUP);
  return regions;
}

export function getRegionKey([latitude, longitude]: LatLng): string {
  // Preserve the longitude-first keys in existing region caches.
  return `${longitude},${latitude}`;
}
