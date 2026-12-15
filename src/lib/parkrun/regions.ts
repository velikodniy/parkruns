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

export function resolveRegions(
  coordinates: readonly LatLng[],
): Promise<Map<string, string>> {
  const keyToCoords = new Map(
    coordinates.map((value) => [getRegionKey(value), value]),
  );

  return cache.resolve([...keyToCoords.keys()], async (missing) => {
    const results = new Map<string, string>();
    const count =
      process.env.VERCEL_ENV === "production"
        ? Math.min(missing.length, PRODUCTION_LOOKUP_LIMIT)
        : missing.length;
    console.log(`Fetching ${count} region(s) from Nominatim`);
    const deferred = missing.length - count;
    if (deferred > 0) {
      console.log(`Deferring ${deferred} region(s) to later builds`);
    }
    for (let i = 0; i < count; i++) {
      if (i > 0) {
        await new Promise((r) => setTimeout(r, NOMINATIM_REQUEST_INTERVAL_MS));
      }
      const region = await fetchRegion(keyToCoords.get(missing[i])!);
      if (region) results.set(missing[i], region);
      console.log(`  Region progress: ${i + 1}/${count}`);
    }
    return results;
  });
}

export function getRegionKey([latitude, longitude]: LatLng): string {
  // Preserve the longitude-first keys in existing region caches.
  return `${longitude},${latitude}`;
}
