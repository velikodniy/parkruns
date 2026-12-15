import { spawn } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { BlobPreconditionFailedError, get, put } from "@vercel/blob";
import { writeTextFileAtomic } from "../src/lib/fs.ts";
import {
  DownloadConfigError,
  readDownloadConfig,
} from "../src/lib/parkrun/download-config.ts";
import { readProfileAsset } from "./profile-asset.ts";

const CACHE_FILES = ["regions.json", "weather.json"] as const;
type CacheFile = (typeof CACHE_FILES)[number];
type CacheSeed = { text: string; etag?: string };

// Only these messages are safe to print. Fetch errors and API bodies can
// contain request details.
class BuildError extends Error {}

async function runTask(
  task: "download" | "build",
  directory: string,
): Promise<number> {
  try {
    const { promise, resolve, reject } = Promise.withResolvers<number>();
    const child = spawn("npm", ["run", task], {
      cwd: directory,
      stdio: "inherit",
    });
    child.once("error", reject);
    child.once("close", (code) => resolve(code ?? 1));
    return await promise;
  } catch {
    throw new BuildError(`Could not run the ${task} task.`);
  }
}

async function readSeed(file: CacheFile): Promise<CacheSeed> {
  const result = await get(file, { access: "private", useCache: false });
  // Only a confirmed miss can start cold. Never reuse a previous build's files.
  if (result === null) return { text: "{}\n" };
  if (
    result.statusCode !== 200 ||
    !result.stream ||
    !result.blob.etag?.trim()
  ) {
    throw new Error("Missing cache data or ETag.");
  }
  const text = await new Response(result.stream).text();
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Invalid cache seed.");
  }
  return { text, etag: result.blob.etag };
}

async function buildVercel(): Promise<number> {
  if (process.env.VERCEL_ENV !== "production") {
    throw new BuildError("The Vercel build requires production.");
  }
  requireEnv("BLOB_STORE_ID");
  readDownloadConfig(process.env);
  requireEnv("DEPLOY_HOOK_URL");

  const directory = await realpath(
    fileURLToPath(new URL("../", import.meta.url)),
  );
  const seeds = new Map<CacheFile, CacheSeed>();
  for (const file of CACHE_FILES) {
    try {
      const seed = await readSeed(file);
      await writeTextFileAtomic(`${directory}/.cache/${file}`, seed.text);
      seeds.set(file, seed);
    } catch {
      throw new BuildError(`Could not restore build cache ${file}.`);
    }
  }

  const download = await runTask("download", directory);

  // A failed download can still have saved useful cache entries. Try both
  // keys, even if saving one fails, before deciding whether to build.
  const saves = await Promise.allSettled(
    Array.from(seeds, async ([file, original]) => {
      try {
        const text = await readFile(`${directory}/.cache/${file}`, "utf8");
        if (text === original.text) return;
        await put(file, text, {
          access: "private",
          contentType: "application/json",
          addRandomSuffix: false,
          allowOverwrite: original.etag !== undefined,
          ifMatch: original.etag,
        });
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError) {
          throw new BuildError(
            `Build cache changed concurrently: ${file}. Rerun the build.`,
          );
        }
        throw new BuildError(`Could not save build cache ${file}.`);
      }
    }),
  );
  for (const save of saves) {
    if (save.status === "rejected") throw save.reason;
  }
  if (download !== 0) {
    throw new BuildError(`Download task failed (exit ${download}).`);
  }
  const build = await runTask("build", directory);
  if (build !== 0) return build;
  if (!readProfileAsset(`${directory}/dist/data.json`)) {
    throw new BuildError("The build did not produce a valid dist/data.json.");
  }
  return 0;
}

function requireEnv(name: string): void {
  if (!process.env[name]?.trim()) throw new BuildError(`${name} is required.`);
}

if (import.meta.main) {
  try {
    process.exitCode = await buildVercel();
  } catch (error) {
    console.error(
      error instanceof BuildError || error instanceof DownloadConfigError
        ? error.message
        : "Vercel build failed.",
    );
    process.exitCode = 1;
  }
}
