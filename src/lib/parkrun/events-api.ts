import { fetchWithRetry, type RetryOptions } from "../http.ts";
import { numericToISO } from "./countries.ts";
import { z } from "zod";

export const DEFAULT_GRAPHQL_ENDPOINT =
  "https://parkrun-events.vlcdn.dev/graphql";
const BATCH_SIZE = 100;

const HttpUrlSchema = z
  .string()
  .url()
  .refine((value) => ["http:", "https:"].includes(new URL(value).protocol));

const ApiEventSchema = z.object({
  id: z.number().int().positive(),
  slug: z.string().min(1),
  name: z.string().min(1),
  shortName: z.string().min(1),
  location: z.string(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  countryCode: z.number().int(),
  countryUrl: HttpUrlSchema,
  url: HttpUrlSchema,
});

const ApiEventLookupSchema = z
  .object({
    requestedId: z.number().int().positive(),
    requestedDate: z.string().date(),
  })
  .and(
    z.discriminatedUnion("status", [
      z.object({ status: z.literal("FOUND"), event: ApiEventSchema }),
      z.object({ status: z.literal("NOT_FOUND"), event: z.null() }),
      z.object({ status: z.literal("NO_ARCHIVE_COVERAGE"), event: z.null() }),
    ]),
  );

export type ApiEvent = z.infer<typeof ApiEventSchema>;
export type ApiEventLookup = z.infer<typeof ApiEventLookupSchema>;

const EventsResponseSchema = z.object({
  events: z.array(ApiEventLookupSchema),
});
const CountriesResponseSchema = z.object({
  countries: z.array(z.object({ code: z.number().int() })),
});
const GraphQLEnvelopeSchema = z.object({
  data: z.unknown(),
  errors: z.array(z.object({ message: z.string() })).optional(),
});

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
  return (
    options?.endpoint ??
    process.env.PARKRUN_EVENTS_API_URL ??
    DEFAULT_GRAPHQL_ENDPOINT
  );
}

async function requestGraphQL<T>(
  query: string,
  variables: Record<string, unknown>,
  schema: z.ZodType<T>,
  options?: EventsApiOptions,
): Promise<T> {
  const response = await fetchWithRetry(
    getEndpoint(options),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    },
    {
      ...options?.retryOptions,
      fetchImpl: options?.fetchImpl ?? options?.retryOptions?.fetchImpl,
    },
  );

  if (!response.ok) {
    throw new Error(
      `parkrun-events API error: ${response.status} ${response.statusText}`,
    );
  }

  const envelope = GraphQLEnvelopeSchema.parse(await response.json());
  if (envelope.errors?.length) {
    throw new Error(
      `parkrun-events API returned errors: ${envelope.errors
        .map((error) => error.message)
        .join(", ")}`,
    );
  }
  return schema.parse(envelope.data);
}

export function eventLookupKey(id: number, date: string): string {
  return `${id}:${date}`;
}

export async function fetchEventCountryISOs(
  options?: EventsApiOptions,
): Promise<string[]> {
  try {
    const data = await requestGraphQL(
      COUNTRIES_QUERY,
      {},
      CountriesResponseSchema,
      options,
    );
    const isos = data.countries
      .map((country) => numericToISO(country.code))
      .filter((iso): iso is string => iso !== null);
    return [...new Set(isos)].sort();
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

  const results: ApiEventLookup[] = [];

  for (let i = 0; i < inputs.length; i += BATCH_SIZE) {
    const batch = inputs.slice(i, i + BATCH_SIZE).map((input) => ({
      id: input.id,
      asOf: input.asOf,
      fallbackToEarliest: true,
    }));

    const data = await requestGraphQL(
      EVENTS_BY_ID_QUERY,
      { inputs: batch },
      EventsResponseSchema,
      options,
    );
    const remaining = new Set(
      batch.map((input) => eventLookupKey(input.id, input.asOf)),
    );
    for (const lookup of data.events) {
      const key = eventLookupKey(lookup.requestedId, lookup.requestedDate);
      if (
        !remaining.delete(key) ||
        (lookup.event && lookup.event.id !== lookup.requestedId)
      ) {
        throw new Error("Unexpected event lookup identity in API response");
      }
    }
    if (remaining.size > 0) {
      throw new Error("Incomplete event lookup batch in API response");
    }
    results.push(...data.events);
  }

  return results;
}
