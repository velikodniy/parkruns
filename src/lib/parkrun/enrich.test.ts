import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { Run, Weather } from "../../types.ts";
import { getCountryName, getUnvisitedEventCountryISOs } from "./countries.ts";
import type { ContextualRun, EventContext } from "./event-context.ts";
import { type EnrichmentData, enrichRuns } from "./enrich.ts";
import { getRegionKey } from "./regions.ts";
import { getWeatherKey } from "./weather.ts";

const SAMPLE_WEATHER: Weather = {
  temperatureC: 9,
  weatherCode: 3,
  windSpeedMs: 4,
  windDirectionDeg: 180,
};

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    eventName: "Brighton parkrun",
    eventId: 1,
    eventEdition: 100,
    eventDate: "2024-01-06T00:00:00.000Z",
    finishTime: "20:00",
    finishTimeSeconds: 1200,
    position: 10,
    totalFinishers: 100,
    genderPosition: 5,
    ageGrade: 65,
    ageCategory: "VM35-39",
    wasPb: false,
    wasFirstVisit: false,
    ...overrides,
  };
}

function makeEvent(overrides: Partial<EventContext> = {}): EventContext {
  return {
    coordinates: [50.8, -0.1],
    countryISO: "fr",
    displayName: "Brighton",
    eventUrl: "https://parkrun.org.uk/brighton/",
    resultsUrl: "https://parkrun.org.uk/brighton/results/100/",
    ...overrides,
  };
}

function contextualRun(
  runOverrides: Partial<Run> = {},
  eventOverrides: Partial<EventContext> = {},
): ContextualRun {
  return {
    run: makeRun(runOverrides),
    event: makeEvent(eventOverrides),
  };
}

function emptyData(): EnrichmentData {
  return { weather: new Map(), regions: new Map() };
}

test("enrichRuns - attaches weather and normalized event metadata", () => {
  const contextual = contextualRun();
  const data: EnrichmentData = {
    weather: new Map([
      [
        getWeatherKey(contextual.event.coordinates!, contextual.run.eventDate),
        SAMPLE_WEATHER,
      ],
    ]),
    regions: new Map(),
  };

  const [enriched] = enrichRuns([contextual], data);

  deepStrictEqual(enriched.weather, SAMPLE_WEATHER);
  deepStrictEqual(enriched.countryISO, "fr");
  deepStrictEqual(enriched.eventName, "Brighton");
  deepStrictEqual(enriched.eventUrl, "https://parkrun.org.uk/brighton/");
  deepStrictEqual(
    enriched.resultsUrl,
    "https://parkrun.org.uk/brighton/results/100/",
  );
  deepStrictEqual(enriched.coordinates, [50.8, -0.1]);
});

test("enrichRuns - refines a GB country to its region", () => {
  const contextual = contextualRun({}, { countryISO: "gb" });
  const data: EnrichmentData = {
    weather: new Map(),
    regions: new Map([[getRegionKey(contextual.event.coordinates!), "gb-sct"]]),
  };

  const [enriched] = enrichRuns([contextual], data);

  deepStrictEqual(enriched.countryISO, "gb-sct");
});

test("GB-organized overseas events credit GB but display the territory", () => {
  const context = contextualRun({}, { countryISO: "gb" });
  for (const [region, iso, name] of [
    ["ky", "ky", "Cayman Islands"],
    ["sh", "sh", "Saint Helena"],
    ["sh-hl", "sh", "Saint Helena"],
  ]) {
    const [run] = enrichRuns([context], {
      weather: new Map(),
      regions: new Map([[getRegionKey(context.event.coordinates!), region]]),
    });
    deepStrictEqual(run.countryISO, iso);
    deepStrictEqual(getCountryName(iso), name);
    deepStrictEqual(
      getUnvisitedEventCountryISOs(["gb", "ie"], [run.countryISO!]),
      ["ie"],
    );
  }
});

test("enrichRuns - keeps 'gb' when no region match exists", () => {
  const [enriched] = enrichRuns(
    [contextualRun({}, { countryISO: "gb" })],
    emptyData(),
  );
  deepStrictEqual(enriched.countryISO, "gb");
});

test("enrichRuns - leaves weather null when coordinates are missing", () => {
  const [enriched] = enrichRuns(
    [
      contextualRun(
        {},
        {
          coordinates: null,
        },
      ),
    ],
    emptyData(),
  );
  deepStrictEqual(enriched.weather, null);
  deepStrictEqual(enriched.coordinates, null);
});

test("enrichRuns - leaves weather null when the lookup is missing", () => {
  const [enriched] = enrichRuns([contextualRun()], emptyData());
  deepStrictEqual(enriched.weather, null);
});
