import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { getUnvisitedEventCountryISOs, isGbRegion } from "./countries.ts";

test("isGbRegion identifies GB regions and Crown dependencies", () => {
  deepStrictEqual(isGbRegion("gb-eng"), true);
  deepStrictEqual(isGbRegion("gb-sct"), true);
  deepStrictEqual(isGbRegion("je"), true);
  deepStrictEqual(isGbRegion("im"), true);
  deepStrictEqual(isGbRegion("au"), false);
  deepStrictEqual(isGbRegion("unknown"), false);
});

test("getUnvisitedEventCountryISOs returns countries without a visit", () => {
  deepStrictEqual(
    getUnvisitedEventCountryISOs(
      ["au", "gb", "us"],
      ["gb-eng", "gb-sct", "us"],
    ),
    ["au"],
  );
});

test("getUnvisitedEventCountryISOs does not map unknown countries to gb", () => {
  deepStrictEqual(
    getUnvisitedEventCountryISOs(["au", "gb", "us"], ["unknown-country", "us"]),
    ["au", "gb"],
  );
});

test("getUnvisitedEventCountryISOs handles Crown dependencies", () => {
  deepStrictEqual(
    getUnvisitedEventCountryISOs(["au", "gb", "us"], ["je", "us"]),
    ["au"],
  );
});
