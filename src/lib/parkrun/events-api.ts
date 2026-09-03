import { fetchWithRetry, type RetryOptions } from "../http.ts";
import { numericToISO } from "./countries.ts";

export const DEFAULT_GRAPHQL_ENDPOINT =
  "https://parkrun-events.vlcdn.dev/graphql";
const BATCH_SIZE = 100;

export interface ApiEvent {
  readonly id: number;
  readonly slug: string;
  readonly name: string;
  readonly shortName: string;
  readonly location: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly countryCode: number;
  readonly countryUrl: string;
  readonly url: string;
}

export interface ApiEventLookup {
  readonly status: "FOUND" | "NOT_FOUND" | "NO_ARCHIVE_COVERAGE";
  readonly requestedId?: number | null;
  readonly requestedSlug?: string | null;
  readonly requestedDate: string;
  readonly event: ApiEvent | null;
}

export interface EventLookupByIdInput {
  readonly id: number;
  readonly asOf: string;
}

export interface EventsApiOptions {
  endpoint?: string;
  fetchImpl?: typeof fetch;
  retryOptions?: RetryOptions;
}

const EVENTS_BY_ID_QUERY = `
  query EventsByIds($inputs: [EventLookupInput!]!) {
    events(inputs: $inputs) {
      status
      requestedId
      requestedSlug
      requestedDate
      event {
        id
        slug
        name
        shortName
        location
        latitude
        longitude
        countryCode
        countryUrl
        url
      }
    }
  }
`;

const COUNTRIES_QUERY = `
  query ActiveCountries {
    countries {
      code
    }
  }
`;

function getEndpoint(options?: EventsApiOptions): string {
  return options?.endpoint ??
    Deno.env.get("PARKRUN_EVENTS_API_URL") ??
    DEFAULT_GRAPHQL_ENDPOINT;
}

export async function fetchEventCountryISOs(
  options?: EventsApiOptions,
): Promise<string[]> {
  try {
    const endpoint = getEndpoint(options);
    const response = await fetchWithRetry(
      endpoint,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: COUNTRIES_QUERY }),
      },
      {
        fetchImpl: options?.fetchImpl,
        ...options?.retryOptions,
      },
    );

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }

    const json = await response.json() as {
      data?: { countries: { code: number }[] };
      errors?: unknown[];
    };

    if (json.data?.countries) {
      const isos = json.data.countries
        .map((c) => numericToISO(c.code))
        .filter((iso): iso is string => iso !== null);
      return [...new Set(isos)].sort();
    }
  } catch (err) {
    console.warn("Failed to fetch countries from parkrun-events API:", err);
  }
  return [];
}

export async function lookupEventsById(
  inputs: readonly EventLookupByIdInput[],
  options?: EventsApiOptions,
): Promise<readonly ApiEventLookup[]> {
  if (inputs.length === 0) return [];

  const endpoint = getEndpoint(options);
  const results: ApiEventLookup[] = [];

  for (let i = 0; i < inputs.length; i += BATCH_SIZE) {
    const batch = inputs.slice(i, i + BATCH_SIZE).map((input) => ({
      id: input.id,
      asOf: input.asOf,
      fallbackToEarliest: true,
    }));

    const response = await fetchWithRetry(
      endpoint,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: EVENTS_BY_ID_QUERY,
          variables: { inputs: batch },
        }),
      },
      {
        fetchImpl: options?.fetchImpl,
        ...options?.retryOptions,
      },
    );

    if (!response.ok) {
      throw new Error(
        `parkrun-events API error: ${response.status} ${response.statusText}`,
      );
    }

    const json = await response.json() as {
      data?: { events: ApiEventLookup[] };
      errors?: unknown[];
    };

    if (json.errors && json.errors.length > 0) {
      throw new Error(
        `parkrun-events API returned errors: ${JSON.stringify(json.errors)}`,
      );
    }

    results.push(...(json.data?.events ?? []));
  }

  return results;
}
