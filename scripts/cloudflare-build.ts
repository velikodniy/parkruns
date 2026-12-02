import { spawn } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { writeTextFileAtomic } from "../src/lib/fs.ts";
import { readProfileAsset } from "./profile-asset.ts";

const CACHE_FILES = ["regions.json", "weather.json"] as const;
type CacheFile = (typeof CACHE_FILES)[number];

interface BuildOptions {
  directory: string;
  accountId: string;
  namespaceId: string;
  apiToken: string;
  fetchImpl?: typeof fetch;
}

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

export async function buildCloudflare({
  directory,
  accountId,
  namespaceId,
  apiToken,
  fetchImpl = fetch,
}: BuildOptions): Promise<number> {
  const account = encodeURIComponent(accountId);
  const namespace = encodeURIComponent(namespaceId);
  const baseUrl = `https://api.cloudflare.com/client/v4/accounts/${account}/storage/kv/namespaces/${namespace}/values`;

  async function request(file: CacheFile, text?: string): Promise<Response> {
    const saving = text !== undefined;
    const action = saving ? "save" : "restore";
    const message = `Could not ${action} Cloudflare build cache ${file}`;
    const headers = new Headers({ Authorization: `Bearer ${apiToken}` });
    if (saving) headers.set("Content-Type", "application/octet-stream");

    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}/${file}`, {
        method: saving ? "PUT" : "GET",
        headers,
        body: text,
        redirect: "error",
      });
    } catch {
      throw new BuildError(`${message}.`);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new BuildError(`${message} (HTTP ${response.status}).`);
    }
    return response;
  }

  async function readSeed(
    file: CacheFile,
    response: Response,
  ): Promise<string> {
    try {
      const text = await response.text();
      const value: unknown = JSON.parse(text);
      if (
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value)
      ) {
        return text;
      }
    } catch {
      // Use the same recovery error for unreadable and malformed seeds.
    }
    throw new BuildError(
      `Invalid Cloudflare build cache seed ${file}. Restore a valid JSON object before building.`,
    );
  }

  const seeds = new Map<CacheFile, string>();
  for (const file of CACHE_FILES) {
    const text = await readSeed(file, await request(file));
    try {
      await writeTextFileAtomic(`${directory}/.cache/${file}`, text);
    } catch {
      throw new BuildError(`Could not write the restored cache file ${file}.`);
    }
    seeds.set(file, text);
  }

  const download = await runTask("download", directory);

  // A failed download can still have saved useful cache entries. Try both
  // keys, even if saving one fails, before deciding whether to build.
  const saves = await Promise.allSettled(
    Array.from(seeds, async ([file, original]) => {
      let text: string;
      try {
        text = await readFile(`${directory}/.cache/${file}`, "utf8");
      } catch {
        throw new BuildError(`Could not read the updated cache file ${file}.`);
      }
      if (text === original) return;

      const response = await request(file, text);
      const result: unknown = await response.json().catch(() => null);
      if (
        typeof result !== "object" ||
        result === null ||
        !("success" in result) ||
        result.success !== true
      ) {
        throw new BuildError(`Cloudflare did not confirm saving ${file}.`);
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

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new BuildError(`${name} is required.`);
  return value;
}

if (import.meta.main) {
  try {
    process.exitCode = await buildCloudflare({
      directory: await realpath(fileURLToPath(new URL("../", import.meta.url))),
      accountId: requireEnv("CLOUDFLARE_ACCOUNT_ID"),
      namespaceId: requireEnv("BUILD_CACHE_NAMESPACE_ID"),
      apiToken: requireEnv("BUILD_CACHE_API_TOKEN"),
    });
  } catch (error) {
    console.error(
      error instanceof BuildError ? error.message : "Cloudflare build failed.",
    );
    process.exitCode = 1;
  }
}
