import { deepStrictEqual, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { JsonCache } from "./cache.ts";

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "parkruns-cache-"));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("JsonCache ignores invalid cached values", async () => {
  await withTempDir(async (directory) => {
    await writeFile(
      `${directory}/values.json`,
      JSON.stringify({ valid: "value", invalid: null }),
    );
    const cache = new JsonCache<string>("values.json", {
      directory,
      schema: z.string(),
    });

    deepStrictEqual(await cache.load(), new Map([["valid", "value"]]));
  });
});

test("JsonCache preserves its file when no valid new entry is fetched", async () => {
  await withTempDir(async (directory) => {
    const path = `${directory}/values.json`;
    const seed = '{"known":"value"}';
    await writeFile(path, seed);
    const cache = new JsonCache<string>("values.json", {
      directory,
      schema: z.string().min(1),
    });
    const unresolved = await cache.resolve(["known", "missing"], (missing) => {
      deepStrictEqual(missing, ["missing"]);
      return Promise.resolve(
        new Map([
          ["known", "replacement"],
          ["missing", ""],
        ]),
      );
    });
    deepStrictEqual(unresolved, new Map([["known", "value"]]));
    strictEqual(await readFile(path, "utf8"), seed);

    await cache.resolve(["known", "missing"], (missing) => {
      deepStrictEqual(missing, ["missing"]);
      return Promise.resolve(new Map([["missing", "recovered"]]));
    });
    deepStrictEqual(JSON.parse(await readFile(path, "utf8")), {
      known: "value",
      missing: "recovered",
    });
  });
});

test("JsonCache retains parsed schema output", async () => {
  await withTempDir(async (directory) => {
    await writeFile(
      `${directory}/values.json`,
      JSON.stringify({ key: " value " }),
    );
    const cache = new JsonCache<string>("values.json", {
      directory,
      schema: z.string().transform((value) => value.trim()),
    });

    deepStrictEqual(await cache.load(), new Map([["key", "value"]]));
  });
});

test("JsonCache rebuilds corrupt JSON but propagates read errors", async () => {
  await withTempDir(async (directory) => {
    const path = `${directory}/values.json`;
    const cache = new JsonCache("values.json", {
      directory,
      schema: z.string(),
    });

    await writeFile(path, "{");
    deepStrictEqual(await cache.load(), new Map());

    await rm(path);
    await mkdir(path);
    await rejects(() => cache.load(), { code: "EISDIR" });
  });
});
