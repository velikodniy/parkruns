import { deepStrictEqual } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  clusterDates,
  fetchWeatherForRuns,
  getWeatherKey,
  type OpenMeteoResponse,
  OpenMeteoResponseSchema,
  parseWeatherKey,
  weatherByDateAt9am,
} from "./weather.ts";

const RESPONSE: OpenMeteoResponse = {
  hourly: {
    time: ["2026-05-09T08:00", "2026-05-09T09:00"],
    temperature_2m: [8, 9],
    weather_code: [2, 3],
    wind_speed_10m: [4, 5],
    wind_direction_10m: [180, 190],
  },
};

test("getWeatherKey - identifies the 9am sample by location and date", () => {
  const coordinates: [number, number] = [51.5, -0.1];
  deepStrictEqual(
    getWeatherKey(coordinates, "2026-05-09T00:00:00.000Z"),
    "51.5000,-0.1000,2026-05-09,9",
  );
});

test("parseWeatherKey - parses valid weather keys", () => {
  deepStrictEqual(parseWeatherKey("51.5000,-0.1000,2026-05-09,9"), {
    latitude: 51.5,
    longitude: -0.1,
    date: "2026-05-09",
    hour: 9,
  });
  deepStrictEqual(parseWeatherKey("invalid"), null);
});

test("clusterDates - groups nearby dates and separates distant dates", () => {
  deepStrictEqual(clusterDates([]), []);
  deepStrictEqual(clusterDates(["2024-01-01"]), [["2024-01-01"]]);
  deepStrictEqual(
    clusterDates([
      "2024-01-01",
      "2024-01-08",
      "2024-01-15",
      "2024-06-01",
      "2024-06-08",
    ]),
    [
      ["2024-01-01", "2024-01-08", "2024-01-15"],
      ["2024-06-01", "2024-06-08"],
    ],
  );
});

test("weatherByDateAt9am - selects 9am local time", () => {
  deepStrictEqual(weatherByDateAt9am(RESPONSE).get("2026-05-09"), {
    temperatureC: 9,
    weatherCode: 3,
    windSpeedMs: 5,
    windDirectionDeg: 190,
  });
});

test("weatherByDateAt9am - skips nullable observations", () => {
  const response = OpenMeteoResponseSchema.parse({
    hourly: {
      time: ["2026-05-09T09:00", "2026-05-10T09:00"],
      temperature_2m: [8, null],
      weather_code: [2, 3],
      wind_speed_10m: [4, 5],
      wind_direction_10m: [180, 190],
    },
  });

  deepStrictEqual(
    weatherByDateAt9am(response),
    new Map([
      [
        "2026-05-09",
        {
          temperatureC: 8,
          weatherCode: 2,
          windSpeedMs: 4,
          windDirectionDeg: 180,
        },
      ],
    ]),
  );
});

test("OpenMeteoResponseSchema rejects mismatched hourly arrays", () => {
  const response = structuredClone(RESPONSE);
  response.hourly.weather_code.pop();

  deepStrictEqual(OpenMeteoResponseSchema.safeParse(response).success, false);
});

async function isolateCache(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "parkruns-weather-"));
  const previousDirectory = process.cwd();
  process.chdir(directory);
  t.after(async () => {
    process.chdir(previousDirectory);
    await rm(directory, { recursive: true, force: true });
  });
}

test("rounded negative zero keeps weather available on cold and warm reads", async (t) => {
  await isolateCache(t);
  const requests = t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(Response.json(RESPONSE)),
  );
  const coordinates: [number, number] = [51.5, -0.00001];
  const eventDate = "2026-05-09";
  const key = getWeatherKey(coordinates, eventDate);
  for (let attempt = 0; attempt < 2; attempt++) {
    const observations = await fetchWeatherForRuns([
      { coordinates, eventDate },
    ]);
    deepStrictEqual(observations.get(key)?.temperatureC, 9);
  }
  deepStrictEqual(requests.mock.callCount(), 1);
});

test("fetchWeatherForRuns retries a failed Open-Meteo response body", async (t) => {
  await isolateCache(t);

  let calls = 0;
  t.mock.method(globalThis, "fetch", () => {
    if (++calls === 1) {
      return Promise.resolve(
        new Response(
          new ReadableStream({
            pull(stream) {
              stream.error(new TypeError("Connection closed"));
            },
          }),
        ),
      );
    }
    return Promise.resolve(Response.json(RESPONSE));
  });

  const coordinates: [number, number] = [51.5, -0.1];
  const eventDate = "2026-05-09";
  const observations = await fetchWeatherForRuns([{ coordinates, eventDate }]);
  deepStrictEqual(observations.get(getWeatherKey(coordinates, eventDate)), {
    temperatureC: 9,
    weatherCode: 3,
    windSpeedMs: 5,
    windDirectionDeg: 190,
  });
  deepStrictEqual(calls, 2);
});
