import type { Athlete, Run } from "../../types.ts";
import { eventDateToISOString } from "../../event-date.ts";
import { runEditionKey } from "../../run-key.ts";
import { fetchWithRetry } from "../http.ts";
import { z } from "zod";

export type AccessToken = string;

/**
 * DISCLAIMER: This module uses the unofficial parkrun API.
 *
 * The API credentials are reverse-engineered from the official parkrun mobile app.
 * This project is NOT affiliated with, endorsed by, or connected to parkrun Limited.
 * Use at your own risk and responsibility.
 *
 * The credentials are loaded from environment variables to avoid exposing them
 * in the source code. They are required only during the data download phase
 * (CI/CD or local development), not in the browser runtime.
 */
const API_BASE = "https://api.parkrun.com";
const USER_AGENT = "parkrun/1.2.7 CFNetwork/1121.2.2 Darwin/19.3.0";

function getClientCredentials(): { user: string; pass: string } {
  return {
    user: process.env.PARKRUN_CLIENT_ID ?? "",
    pass: process.env.PARKRUN_CLIENT_SECRET ?? "",
  };
}

const PositiveIntegerStringSchema = z.string().refine((value) => {
  if (!/^\d+$/.test(value)) return false;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0;
});

const NonNegativeNumberStringSchema = z
  .string()
  .refine(
    (value) => /^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value)),
  );

const EventDateSchema = z.string().refine((value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, value.length) === value
  );
});

const FinishTimeSchema = z
  .string()
  .regex(/^\d{1,2}:[0-5]\d(?::[0-5]\d)?$/)
  .refine((value) => value.split(":").some((part) => Number(part) > 0));

const AUTH_RESPONSE_ERROR = "Unexpected authentication response";
const ATHLETE_RESPONSE_ERROR = "Unexpected athlete response";
const RUN_STATS_RESPONSE_ERROR = "Unexpected run summary response";
const RESULTS_RESPONSE_ERROR = "Unexpected runs response";

const AuthResponseSchema = z.object({
  access_token: z.string().min(1),
});

const AthleteResponseSchema = z.object({
  data: z.object({
    Athletes: z
      .array(
        z.object({
          AthleteID: PositiveIntegerStringSchema,
          FirstName: z.string(),
          LastName: z.string(),
          ClubName: z.string().nullish(),
          HomeRunName: z.string().nullish(),
        }),
      )
      .min(1),
  }),
});

const RunResultResponseSchema = z.object({
  AgeCategory: z.string().min(1),
  AgeGrading: NonNegativeNumberStringSchema,
  EventDate: EventDateSchema,
  EventLongName: z.string().min(1),
  EventNumber: PositiveIntegerStringSchema,
  FinishPosition: PositiveIntegerStringSchema,
  FirstTimer: z.enum(["0", "1"]),
  GenderPosition: PositiveIntegerStringSchema,
  RunTime: FinishTimeSchema,
  WasPbRun: z.enum(["0", "1"]),
  abstractId: PositiveIntegerStringSchema,
});

const ResultsResponseSchema = z.object({
  data: z.object({
    // The API omits this field, or returns null, after the final page.
    Results: z.array(RunResultResponseSchema).nullish(),
  }),
});

type RunResultResponse = z.infer<typeof RunResultResponseSchema>;

function parsePrivateJson(body: string, errorMessage: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    // JSON syntax errors can quote private response bytes.
    throw new Error(errorMessage);
  }
}

function parseResponse<T>(
  schema: z.ZodType<T>,
  json: unknown,
  errorMessage: string,
): T {
  const result = schema.safeParse(json);
  if (!result.success) {
    // Athlete responses can contain PII, so never include the payload or Zod's
    // value-bearing diagnostics in errors that may be written to CI logs.
    throw new Error(errorMessage);
  }
  return result.data;
}

export function parseAuthenticationResponse(json: unknown): AccessToken {
  return parseResponse(AuthResponseSchema, json, AUTH_RESPONSE_ERROR)
    .access_token;
}

export function parseAthleteResponse(json: unknown): Athlete {
  const data = parseResponse(
    AthleteResponseSchema,
    json,
    ATHLETE_RESPONSE_ERROR,
  ).data.Athletes[0];

  return {
    id: Number(data.AthleteID),
    firstName: data.FirstName,
    lastName: data.LastName,
    clubName: data.ClubName || null,
    homeRun: data.HomeRunName || null,
  };
}

export function parseResultsResponse(json: unknown): RunResultResponse[] {
  return (
    parseResponse(ResultsResponseSchema, json, RESULTS_RESPONSE_ERROR).data
      .Results ?? []
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parsePositiveInteger(value: unknown, field: string): number {
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new Error(`Unexpected run summary: invalid ${field}`);
  }

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`Unexpected run summary: invalid ${field}`);
  }
  return parsed;
}

export function parseRunStatsResponse(json: unknown): Map<string, number> {
  if (
    !isRecord(json) ||
    !isRecord(json.data) ||
    !Array.isArray(json.data.Runs)
  ) {
    throw new Error(`${RUN_STATS_RESPONSE_ERROR}: missing data.Runs`);
  }

  const stats = new Map<string, number>();
  for (const value of json.data.Runs) {
    if (!isRecord(value)) {
      throw new Error("Unexpected run summary: expected an object");
    }

    const eventId = parsePositiveInteger(value.EventNumber, "EventNumber");
    const edition = parsePositiveInteger(value.abstractId, "abstractId");
    const finishers = parsePositiveInteger(
      value.NumberRunners,
      "NumberRunners",
    );
    const key = runEditionKey(eventId, edition);
    if (stats.has(key)) {
      throw new Error(`Duplicate run summary for event ${key}`);
    }
    stats.set(key, finishers);
  }
  return stats;
}

function parseTimeToSeconds(time: string): number {
  const parts = time.split(":").map(Number);
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

async function apiRequest(
  path: string,
  responseError: string,
  options: {
    params?: Record<string, string>;
    auth?: { user: string; pass: string };
    method?: string;
    body?: string;
    contentType?: string;
  },
): Promise<unknown> {
  const url = new URL(path, API_BASE);
  if (options.params) {
    for (const [key, value] of Object.entries(options.params)) {
      url.searchParams.set(key, value);
    }
  }

  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
  };

  if (options.auth) {
    headers.Authorization = `Basic ${btoa(
      `${options.auth.user}:${options.auth.pass}`,
    )}`;
  }

  if (options.contentType) {
    headers["Content-Type"] = options.contentType;
  }

  const response = await fetchWithRetry(
    url.toString(),
    {
      method: options.method ?? "GET",
      headers,
      body: options.body,
      // A redirect can replay the login body or expose a token in the URL.
      redirect: "manual",
    },
    {
      onRetry: (attempt, why) =>
        console.warn(`Retrying ${path} (attempt ${attempt + 1}): ${why}`),
    },
  );

  if (!response.ok) {
    if (response.status >= 300 && response.status < 400) {
      throw new Error(`API request redirected: ${response.status}`);
    }
    throw new Error(`API error: ${response.status} ${response.statusText}`);
  }

  return parsePrivateJson(response.body, responseError);
}

export async function authenticate(
  athleteId: string,
  password: string,
  credentials = getClientCredentials(),
): Promise<AccessToken> {
  const params = new URLSearchParams({
    username: athleteId,
    password: password,
    scope: "app",
    grant_type: "password",
  });

  const json = await apiRequest("/user_auth.php", AUTH_RESPONSE_ERROR, {
    method: "POST",
    auth: credentials,
    body: params.toString(),
    contentType: "application/x-www-form-urlencoded",
  });

  return parseAuthenticationResponse(json);
}

export async function getAthlete(
  accessToken: AccessToken,
  athleteId: number,
): Promise<Athlete> {
  const json = await apiRequest(
    `/v1/athletes/${athleteId}`,
    ATHLETE_RESPONSE_ERROR,
    {
      params: {
        access_token: accessToken,
        scope: "app",
        expandedDetails: "true",
      },
    },
  );

  return parseAthleteResponse(json);
}

async function getRunStats(
  accessToken: AccessToken,
  athleteId: number,
): Promise<Map<string, number>> {
  const json = await apiRequest(
    `/v1/athletes/${athleteId}/runs`,
    RUN_STATS_RESPONSE_ERROR,
    {
      params: {
        access_token: accessToken,
        scope: "app",
      },
    },
  );

  return parseRunStatsResponse(json);
}

export async function getRuns(
  accessToken: AccessToken,
  athleteId: number,
): Promise<Run[]> {
  const runStats = await getRunStats(accessToken, athleteId);

  const allRuns: Run[] = [];
  const seenRuns = new Set<string>();
  let offset = 0;
  const limit = 100;
  // Safety valve: if the API ever ignored `offset` it would page forever. No
  // athlete has anywhere near 100k runs, so this only ever trips on a bug.
  const maxPages = 1000;

  for (let page = 0; page < maxPages; page++) {
    const json = await apiRequest("/v1/results", RESULTS_RESPONSE_ERROR, {
      params: {
        access_token: accessToken,
        scope: "app",
        expandedDetails: "true",
        athleteId: athleteId.toString(),
        limit: limit.toString(),
        offset: offset.toString(),
      },
    });

    // Fail loud on malformed envelopes or rows rather than treating them as
    // the end of pagination and silently truncating the run history.
    const results = parseResultsResponse(json);

    for (const r of results) {
      const eventId = Number(r.EventNumber);
      const eventEdition = Number(r.abstractId);
      const statsKey = runEditionKey(eventId, eventEdition);
      if (seenRuns.has(statsKey)) {
        throw new Error(`Duplicate run in results for event ${statsKey}`);
      }
      const totalFinishers = runStats.get(statsKey);
      if (totalFinishers === undefined) {
        throw new Error(`Missing run summary for event ${statsKey}`);
      }
      seenRuns.add(statsKey);
      allRuns.push({
        eventName: r.EventLongName,
        eventId,
        eventEdition,
        eventDate: eventDateToISOString(r.EventDate),
        finishTime: r.RunTime,
        finishTimeSeconds: parseTimeToSeconds(r.RunTime),
        position: Number.parseInt(r.FinishPosition),
        totalFinishers,
        genderPosition: Number.parseInt(r.GenderPosition),
        ageGrade: Number.parseFloat(r.AgeGrading) * 100,
        ageCategory: r.AgeCategory,
        wasPb: r.WasPbRun === "1",
        wasFirstVisit: r.FirstTimer === "1",
      });
    }

    if (results.length < limit) {
      if (seenRuns.size !== runStats.size) {
        throw new Error(
          `Incomplete run history: received ${seenRuns.size} of ${runStats.size} runs`,
        );
      }
      return allRuns;
    }
    offset += limit;
  }

  throw new Error(`Run results exceeded the limit of ${maxPages} pages`);
}
