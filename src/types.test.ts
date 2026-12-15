import { deepStrictEqual } from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readProfileAsset } from "../scripts/profile-asset.ts";
import { RunSchema, WeatherSchema } from "./types.ts";

const validRun = {
  eventName: "Test parkrun",
  eventId: 1,
  eventEdition: 1,
  eventDate: "2026-08-15T00:00:00.000Z",
  finishTime: "20:00",
  finishTimeSeconds: 1200,
  position: 1,
  totalFinishers: 100,
  genderPosition: 1,
  ageGrade: 65,
  ageCategory: "VM35-39",
  wasPb: false,
  wasFirstVisit: false,
};

test("public assets reject extra fields at every level", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "parkruns-asset-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "data.json");
  const fixture = readProfileAsset("scripts/fixtures/profile.json")!;
  const weather = {
    temperatureC: 9,
    weatherCode: 3,
    windSpeedMs: 5,
    windDirectionDeg: 180,
  };
  const run = { ...validRun, weather };
  const profile = { ...fixture, runs: [run] };
  await writeFile(path, JSON.stringify(profile));
  deepStrictEqual(readProfileAsset(path), profile);

  for (const extra of [
    { access_token: "private" },
    { athlete: { ...fixture.athlete, eMailID: "private@example.com" } },
    { runs: [{ ...run, DOB: "private" }] },
    { runs: [{ ...run, weather: { ...weather, Postcode: "private" } }] },
  ]) {
    await writeFile(path, JSON.stringify({ ...profile, ...extra }));
    deepStrictEqual(readProfileAsset(path), null);
  }
});

test("RunSchema accepts record-setting age grades above 100%", () => {
  deepStrictEqual(
    RunSchema.safeParse({ ...validRun, ageGrade: 101.1 }).success,
    true,
  );
});

test("RunSchema still rejects negative age grades", () => {
  deepStrictEqual(
    RunSchema.safeParse({ ...validRun, ageGrade: -0.1 }).success,
    false,
  );
});

test("WeatherSchema rejects non-finite observations", () => {
  deepStrictEqual(
    WeatherSchema.safeParse({
      temperatureC: Number.POSITIVE_INFINITY,
      weatherCode: 1,
      windSpeedMs: 2,
      windDirectionDeg: 180,
    }).success,
    false,
  );
});

test("last place is valid but positions beyond the field are not", () => {
  const last = { ...validRun, position: 100 };
  deepStrictEqual(RunSchema.parse(last), last);
  deepStrictEqual(
    RunSchema.safeParse({ ...last, position: 101 }).success,
    false,
  );
});
