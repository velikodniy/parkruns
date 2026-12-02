import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { formatPace, formatTime, formatTopPercent } from "./format.ts";

test("formatTime - formats seconds correctly", () => {
  deepStrictEqual(formatTime(1200), "20:00");
  deepStrictEqual(formatTime(1344), "22:24");
  deepStrictEqual(formatTime(3661), "1:01:01");
});

test("formatTime - handles edge cases", () => {
  deepStrictEqual(formatTime(0), "0:00");
  deepStrictEqual(formatTime(59), "0:59");
  deepStrictEqual(formatTime(60), "1:00");
  deepStrictEqual(formatTime(3600), "1:00:00");
});

test("formatPace - formats pace correctly", () => {
  deepStrictEqual(formatPace(1200), "4:00/km");
  deepStrictEqual(formatPace(1500), "5:00/km");
  deepStrictEqual(formatPace(1800), "6:00/km");
});

test("formatPace - handles rounding without producing m:60", () => {
  // This was a bug: 239.6 seconds would produce 3:60 instead of 4:00
  deepStrictEqual(formatPace(1198), "4:00/km"); // rounds to 240
  deepStrictEqual(formatPace(1199), "4:00/km");
  deepStrictEqual(formatPace(1201), "4:00/km");
});

test("formatPace - custom distance", () => {
  deepStrictEqual(formatPace(600, 2), "5:00/km");
  deepStrictEqual(formatPace(3000, 10), "5:00/km");
});

test("top percentages distinguish sub-1% finishes from 1% and last place", () => {
  deepStrictEqual(formatTopPercent(0.2), "Top <1%");
  deepStrictEqual(formatTopPercent(1), "Top 1%");
  deepStrictEqual(formatTopPercent(32.8), "Top 33%");
  deepStrictEqual(formatTopPercent(100), "Top 100%");
});
