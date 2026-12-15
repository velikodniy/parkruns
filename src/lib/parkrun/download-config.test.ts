import { deepStrictEqual, throws } from "node:assert/strict";
import { test } from "node:test";
import { DownloadConfigError, readDownloadConfig } from "./download-config.ts";

const ENV = {
  PARKRUN_ATHLETE_ID: "a00042",
  PARKRUN_PASSWORD: " test password ",
  PARKRUN_CLIENT_ID: " test client ",
  PARKRUN_CLIENT_SECRET: " test secret ",
};

test("readDownloadConfig preserves credentials and parses a separate athlete ID", () => {
  deepStrictEqual(readDownloadConfig(ENV), {
    username: "a00042",
    athleteId: 42,
    password: " test password ",
    credentials: { user: " test client ", pass: " test secret " },
  });
  deepStrictEqual(
    readDownloadConfig({ ...ENV, PARKRUN_ATHLETE_ID: "9007199254740991" })
      .athleteId,
    Number.MAX_SAFE_INTEGER,
  );
});

test("readDownloadConfig rejects incomplete or invalid athlete IDs", () => {
  for (const id of [
    "A",
    "AA123",
    "A123private",
    "123\n",
    " 123",
    "+123",
    "-123",
    "1.0",
    "1e3",
    "A0",
    "A9007199254740992",
  ]) {
    throws(() => readDownloadConfig({ ...ENV, PARKRUN_ATHLETE_ID: id }), {
      constructor: DownloadConfigError,
      message:
        "PARKRUN_ATHLETE_ID must be a positive safe integer, optionally prefixed with A.",
    });
  }
});

test("readDownloadConfig requires all four non-blank credentials", () => {
  for (const name of Object.keys(ENV)) {
    for (const value of [undefined, "", " \t"]) {
      throws(() => readDownloadConfig({ ...ENV, [name]: value }), {
        constructor: DownloadConfigError,
        message: `${name} is required.`,
      });
    }
  }
});
