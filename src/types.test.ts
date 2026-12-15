import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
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
