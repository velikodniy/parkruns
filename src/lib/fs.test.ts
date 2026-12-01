import { deepStrictEqual, rejects } from "node:assert/strict";
import { test } from "node:test";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeTextFileAtomic } from "./fs.ts";

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "parkruns-fs-"));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("writeTextFileAtomic - writes content readable in full", async () => {
  await withTempDir(async (dir) => {
    const path = `${dir}/data.json`;
    await writeTextFileAtomic(path, '{"a":1}');
    deepStrictEqual(await readFile(path, "utf8"), '{"a":1}');
  });
});

test("writeTextFileAtomic - creates missing parent directories", async () => {
  await withTempDir(async (dir) => {
    const path = `${dir}/nested/deeper/data.json`;
    await writeTextFileAtomic(path, "hello");
    deepStrictEqual(await readFile(path, "utf8"), "hello");
  });
});

test("writeTextFileAtomic - overwrites an existing file", async () => {
  await withTempDir(async (dir) => {
    const path = `${dir}/data.json`;
    await writeFile(path, "old");
    await writeTextFileAtomic(path, "new");
    deepStrictEqual(await readFile(path, "utf8"), "new");
  });
});

test("writeTextFileAtomic - leaves no temp files behind", async () => {
  await withTempDir(async (dir) => {
    await writeTextFileAtomic(`${dir}/data.json`, "x");
    deepStrictEqual(await readdir(dir), ["data.json"]);
  });
});

test("writeTextFileAtomic cleans up after a failed rename", async () => {
  await withTempDir(async (dir) => {
    const path = `${dir}/data.json`;
    await mkdir(path);
    await rejects(() => writeTextFileAtomic(path, "new"), { code: "EISDIR" });
    deepStrictEqual(await readdir(dir), ["data.json"]);
  });
});
