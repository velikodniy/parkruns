import {
  deepStrictEqual,
  match,
  ok,
  rejects,
  strictEqual,
} from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { LatLng } from "../src/lib/parkrun/types.ts";
import { buildCloudflare } from "./cloudflare-build.ts";

const runFile = promisify(execFile);
const REPO = new URL("../", import.meta.url);
const PROFILE_FIXTURE = new URL("scripts/fixtures/profile.json", REPO);
const KV_OPTIONS = {
  accountId: "test-account",
  namespaceId: "test-namespace",
  apiToken: "test-token",
};
const KV_BASE =
  "https://api.cloudflare.com/client/v4/accounts/test-account" +
  "/storage/kv/namespaces/test-namespace/values/";
const LONDON: LatLng = [51.5, -0.1];
const EDINBURGH: LatLng = [55.95, -3.2];
const CARDIFF: LatLng = [51.48, -3.17];
const REGIONS_SEED = '{"-0.1,51.5":"gb-eng"}';
const WEATHER_SEED = "{}\n";
const REGION_URL = "https://nominatim.openstreetmap.org/reverse";

function recordKv(
  override?: (request: Request, key: string) => Response | undefined,
) {
  const values = new Map([
    ["regions.json", REGIONS_SEED],
    ["weather.json", WEATHER_SEED],
  ]);
  const writes: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const key = new URL(request.url).pathname.split("/").at(-1)!;
    strictEqual(request.url, KV_BASE + key);
    strictEqual(request.headers.get("Authorization"), "Bearer test-token");
    strictEqual(request.redirect, "error");
    if (request.method === "PUT") {
      strictEqual(
        request.headers.get("Content-Type"),
        "application/octet-stream",
      );
      writes.push(key);
      const body = await request.text();
      const failure = override?.(request, key);
      if (failure) return failure;
      values.set(key, body);
      return Response.json({ success: true });
    }
    strictEqual(request.method, "GET");
    return override?.(request, key) ?? new Response(values.get(key));
  };
  return {
    values,
    writes,
    run: (directory: string) =>
      buildCloudflare({ directory, ...KV_OPTIONS, fetchImpl }),
  };
}

async function withTempDir(fn: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "parkruns-cloudflare-"));
  try {
    await fn(directory);
  } finally {
    await rm(directory, { recursive: true });
  }
}

const MARK_DOWNLOAD = 'await fs.writeFile("downloaded", "");';
const MARK_BUILD = 'await fs.writeFile("built", "");';

async function tasks(
  directory: string,
  download: string,
  build = MARK_BUILD,
): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(
    `${directory}/package.json`,
    JSON.stringify({
      private: true,
      scripts: {
        download: "exec node download.mjs",
        build: "exec node build.mjs",
      },
    }),
  );
  const fsImport = 'import * as fs from "node:fs/promises";\n';
  await writeFile(`${directory}/download.mjs`, fsImport + download);
  await writeFile(`${directory}/build.mjs`, fsImport + build);
}

async function assertAbsent(path: string): Promise<void> {
  await rejects(() => stat(path), { code: "ENOENT" });
}

async function assertBuildFailure(
  run: () => Promise<number>,
  diagnostic: string,
): Promise<void> {
  await rejects(run, (error) => {
    ok(error instanceof Error);
    ok(error.message.includes(diagnostic));
    ok(!error.message.includes(KV_OPTIONS.apiToken));
    return true;
  });
}

const BUILD_REGION_SITE = `
await fs.mkdir("dist");
await fs.copyFile(new URL(${JSON.stringify(PROFILE_FIXTURE.href)}), "dist/data.json");
`;

async function regionTasks(
  directory: string,
  coordinates: readonly LatLng[],
  { status = 200, build = BUILD_REGION_SITE } = {},
): Promise<void> {
  const enrichUrl = new URL("src/lib/parkrun/enrich.ts", REPO).href;
  const regionsUrl = new URL("src/lib/parkrun/regions.ts", REPO).href;
  // A child process keeps the real cache's relative paths and the recorded
  // upstream fetch isolated from other tests and from the laptop cache.
  await tasks(
    directory,
    `
import { enrichRuns } from ${JSON.stringify(enrichUrl)};
import { resolveRegions } from ${JSON.stringify(regionsUrl)};

const requests = [];
globalThis.fetch = (input) => {
  const url = new URL(String(input));
  requests.push([
    url.origin + url.pathname,
    Number(url.searchParams.get("lat")),
    Number(url.searchParams.get("lon")),
  ]);
  return Promise.resolve(
    ${status} === 429 ? new Response(null, { status: 429 }) :
      Response.json({ address: { "ISO3166-2-lvl4": "GB-SCT" } })
  );
};
const coordinates = ${JSON.stringify(coordinates)};
const regions = await resolveRegions(coordinates);
const runs = enrichRuns(coordinates.map((point) => ({
  run: {
    eventName: "Sample parkrun",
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
  },
  event: {
    coordinates: point,
    countryISO: "gb",
    displayName: "Sample parkrun",
    eventUrl: null,
    resultsUrl: null,
  },
})), { regions, weather: new Map() });
await fs.writeFile("regions-result.json", JSON.stringify({
  requests,
  countries: runs.map((run) => run.countryISO),
}));
`,
    build,
  );
}

async function assertRegionResult(
  path: string,
  countries: string[],
  requests: LatLng[],
): Promise<void> {
  deepStrictEqual(JSON.parse(await readFile(path, "utf8")), {
    countries,
    requests: requests.map((point) => [REGION_URL, ...point]),
  });
}

async function runDownload(directory: string): Promise<void> {
  await runFile("npm", ["run", "download"], { cwd: directory });
}

test("hosted and laptop publishers resolve and persist regions independently", async () => {
  await withTempDir(async (directory) => {
    const laptop = `${directory}/laptop`;
    const hosted = `${directory}/hosted`;
    const retry = `${directory}/retry`;
    const coordinates = [LONDON, EDINBURGH];
    await regionTasks(laptop, coordinates);
    await mkdir(`${laptop}/.cache`);
    await writeFile(`${laptop}/.cache/regions.json`, REGIONS_SEED);
    await writeFile(`${laptop}/.cache/weather.json`, WEATHER_SEED);
    await regionTasks(hosted, coordinates, {
      build: "process.exitCode = 41;",
    });
    const kv = recordKv();

    strictEqual(await kv.run(hosted), 41);
    await assertRegionResult(
      `${hosted}/regions-result.json`,
      ["gb-eng", "gb-sct"],
      [EDINBURGH],
    );
    await assertAbsent(`${hosted}/dist/data.json`);
    const persisted = { "-0.1,51.5": "gb-eng", "-3.2,55.95": "gb-sct" };
    deepStrictEqual(JSON.parse(kv.values.get("regions.json")!), persisted);
    deepStrictEqual(kv.writes, ["regions.json"]);
    strictEqual(
      await readFile(`${laptop}/.cache/regions.json`, "utf8"),
      REGIONS_SEED,
    );

    await runDownload(laptop);
    await assertRegionResult(
      `${laptop}/regions-result.json`,
      ["gb-eng", "gb-sct"],
      [EDINBURGH],
    );
    deepStrictEqual(
      JSON.parse(await readFile(`${laptop}/.cache/regions.json`, "utf8")),
      persisted,
    );
    await runDownload(laptop);
    await assertRegionResult(
      `${laptop}/regions-result.json`,
      ["gb-eng", "gb-sct"],
      [],
    );

    await regionTasks(retry, coordinates);
    strictEqual(await kv.run(retry), 0);
    await assertRegionResult(
      `${retry}/regions-result.json`,
      ["gb-eng", "gb-sct"],
      [],
    );
    deepStrictEqual(kv.writes, ["regions.json"]);
  });
});

test("a recorded Nominatim 429 falls back to gb without persisting a region", async () => {
  await withTempDir(async (directory) => {
    await regionTasks(directory, [LONDON, CARDIFF], { status: 429 });
    const kv = recordKv();

    strictEqual(await kv.run(directory), 0);
    await assertRegionResult(
      `${directory}/regions-result.json`,
      ["gb-eng", "gb"],
      [CARDIFF],
    );
    strictEqual(
      await readFile(`${directory}/.cache/regions.json`, "utf8"),
      REGIONS_SEED,
    );
    strictEqual(kv.values.get("regions.json"), REGIONS_SEED);
    deepStrictEqual(kv.writes, []);

    await regionTasks(`${directory}/retry`, [LONDON, CARDIFF]);
    strictEqual(await kv.run(`${directory}/retry`), 0);
    await assertRegionResult(
      `${directory}/retry/regions-result.json`,
      ["gb-eng", "gb-sct"],
      [CARDIFF],
    );
    deepStrictEqual(kv.writes, ["regions.json"]);
  });
});

test("an unusable KV seed prevents download and build", async (t) => {
  for (const [name, status, body, diagnostic] of [
    ["missing seed", 404, KV_OPTIONS.apiToken, "HTTP 404"],
    ["forbidden seed", 403, KV_OPTIONS.apiToken, "HTTP 403"],
    [
      "malformed JSON",
      200,
      `{broken:${KV_OPTIONS.apiToken}`,
      "Restore a valid JSON object",
    ],
    ["array seed", 200, "[]", "Restore a valid JSON object"],
    ["null seed", 200, "null", "Restore a valid JSON object"],
  ] as const) {
    await t.test(name, async () => {
      await withTempDir(async (directory) => {
        await tasks(directory, MARK_DOWNLOAD);
        const kv = recordKv((_request, key) =>
          key === "weather.json" ? new Response(body, { status }) : undefined,
        );
        await assertBuildFailure(() => kv.run(directory), diagnostic);
        await assertAbsent(`${directory}/downloaded`);
        await assertAbsent(`${directory}/built`);
        deepStrictEqual(kv.writes, []);
      });
    });
  }
});

const NEW_WEATHER =
  '{ "51.5,-0.1,2024-01-06": { "temperatureC": 8, "weatherCode": 3, "windSpeedMs": 4, "windDirectionDeg": 180 } }\n';
const UPDATE_WEATHER = `await fs.writeFile(".cache/weather.json", ${JSON.stringify(
  NEW_WEATHER,
)});`;

test("a failed download still persists completed cache updates but does not build", async () => {
  await withTempDir(async (directory) => {
    await tasks(directory, `${UPDATE_WEATHER} process.exitCode = 23;`);
    const kv = recordKv();

    await assertBuildFailure(
      () => kv.run(directory),
      "Download task failed (exit 23)",
    );
    strictEqual(kv.values.get("weather.json"), NEW_WEATHER);
    deepStrictEqual(kv.writes, ["weather.json"]);
    await assertAbsent(`${directory}/built`);
  });
});

test("a download task killed by a signal fails with exit 1 and blocks build", async () => {
  await withTempDir(async (directory) => {
    // The npm script replaces its shell with Node, so the parent is npm itself.
    await tasks(
      directory,
      `${MARK_DOWNLOAD} process.kill(process.ppid, "SIGKILL");`,
    );
    const kv = recordKv();

    await assertBuildFailure(
      () => kv.run(directory),
      "Download task failed (exit 1).",
    );
    strictEqual(await readFile(`${directory}/downloaded`, "utf8"), "");
    await assertAbsent(`${directory}/built`);
  });
});

test("a failed KV write prevents building", async (t) => {
  for (const status of [503, 200]) {
    await t.test(`HTTP ${status}`, async () => {
      await withTempDir(async (directory) => {
        await tasks(directory, UPDATE_WEATHER);
        const kv = recordKv((request) =>
          request.method === "PUT"
            ? Response.json(
                { success: false, details: KV_OPTIONS.apiToken },
                {
                  status,
                },
              )
            : undefined,
        );

        await assertBuildFailure(
          () => kv.run(directory),
          status === 503 ? "HTTP 503" : "did not confirm saving weather.json",
        );
        deepStrictEqual(kv.writes, ["weather.json"]);
        strictEqual(kv.values.get("weather.json"), WEATHER_SEED);
        await assertAbsent(`${directory}/built`);
      });
    });
  }
});

test("an unreadable local cache prevents building without losing the other update", async () => {
  await withTempDir(async (directory) => {
    await tasks(
      directory,
      `${UPDATE_WEATHER} await fs.rm(".cache/regions.json");`,
    );
    const kv = recordKv();

    await assertBuildFailure(
      () => kv.run(directory),
      "Could not read the updated cache file regions.json",
    );
    deepStrictEqual(kv.writes, ["weather.json"]);
    strictEqual(kv.values.get("weather.json"), NEW_WEATHER);
    await assertAbsent(`${directory}/built`);
  });
});

const INVALID_PROFILES = [
  ["missing profile", null],
  ["malformed JSON", "{private-marker"],
  ["invalid schema", "{}"],
] as const;

test("hosted Pages refuses a missing or invalid output profile", async (t) => {
  for (const [name, profile] of INVALID_PROFILES) {
    await t.test(name, async () => {
      await withTempDir(async (directory) => {
        await mkdir(`${directory}/public`);
        await copyFile(PROFILE_FIXTURE, `${directory}/public/data.json`);
        const build =
          profile === null
            ? MARK_BUILD
            : `await fs.mkdir("dist"); await fs.writeFile("dist/data.json", ${JSON.stringify(profile)});`;
        await tasks(directory, MARK_DOWNLOAD, build);

        await assertBuildFailure(
          () => recordKv().run(directory),
          "The build did not produce a valid dist/data.json.",
        );
      });
    });
  }
});

test("hosted Pages builds and validates the profile from the Rsbuild output", async () => {
  await withTempDir(async (directory) => {
    const project = JSON.parse(
      await readFile(new URL("package.json", REPO), "utf8"),
    );
    project.scripts.download = 'node -e ""';
    await writeFile(`${directory}/package.json`, JSON.stringify(project));
    await linkProjectEntry(directory, "node_modules");
    await linkProjectEntry(directory, "scripts");
    await copyFile(
      new URL("rsbuild.config.ts", REPO),
      `${directory}/rsbuild.config.ts`,
    );
    await mkdir(`${directory}/src`);
    await linkProjectEntry(directory, "src/theme.ts");
    await writeFile(`${directory}/src/index.tsx`, "export {};\n");
    await mkdir(`${directory}/public`);

    const kv = recordKv();
    strictEqual(await kv.run(directory), 1);
    await assertAbsent(`${directory}/dist/data.json`);

    await copyFile(PROFILE_FIXTURE, `${directory}/public/data.json`);
    strictEqual(await kv.run(directory), 0);
    strictEqual(
      await readFile(`${directory}/dist/data.json`, "utf8"),
      await readFile(PROFILE_FIXTURE, "utf8"),
    );
    match(
      await readFile(`${directory}/dist/index.html`, "utf8"),
      /Alex Runner — Parkrun Profile/,
    );
  });
});

async function linkProjectEntry(directory: string, entry: string) {
  await symlink(fileURLToPath(new URL(entry, REPO)), `${directory}/${entry}`);
}

async function prepareLocalPublisher(directory: string) {
  await copyFile(new URL("package.json", REPO), `${directory}/package.json`);
  await linkProjectEntry(directory, "scripts");
  const bin = `${directory}/node_modules/.bin`;
  await mkdir(bin, { recursive: true });
  await writeFile(
    `${bin}/wrangler`,
    '#!/bin/sh\nprintf "%s\\n" "$@" > uploaded\n',
    { mode: 0o755 },
  );
}

test("direct Pages upload requires a valid built profile, not a source profile", async (t) => {
  await withTempDir(async (directory) => {
    await prepareLocalPublisher(directory);
    await mkdir(`${directory}/dist`);
    const path = `${directory}/dist/data.json`;
    const deploy = () =>
      runFile("npm", ["run", "deploy:assets"], {
        cwd: directory,
        env: { PATH: process.env.PATH, HOME: directory },
      });

    for (const [name, profile] of INVALID_PROFILES) {
      await t.test(name, async () => {
        if (profile !== null) await writeFile(path, profile);
        await rejects(deploy, (error) => {
          ok(error instanceof Error);
          ok("stderr" in error && typeof error.stderr === "string");
          match(error.stderr, /Missing or invalid dist\/data\.json/);
          ok(!error.stderr.includes("private-marker"));
          return true;
        });
        await assertAbsent(`${directory}/uploaded`);
      });
    }

    await copyFile(PROFILE_FIXTURE, path);
    await deploy();
    strictEqual(
      await readFile(`${directory}/uploaded`, "utf8"),
      "pages\ndeploy\ndist\n--project-name\nparkruns\n--branch\nmain\n",
    );
  });
});

test("local publish with missing credentials does not upload an old dist", async (t) => {
  const dotenvCredentials =
    "PARKRUN_ATHLETE_ID=123\nPARKRUN_PASSWORD=fixture-password\n";
  for (const [name, dotenv, inherited] of [
    ["missing credentials", "# No credentials\n", {}],
    [
      "empty inherited athlete ID",
      dotenvCredentials,
      { PARKRUN_ATHLETE_ID: "" },
    ],
    ["empty inherited password", dotenvCredentials, { PARKRUN_PASSWORD: "" }],
  ] as const) {
    await t.test(name, async () => {
      await withTempDir(async (directory) => {
        await prepareLocalPublisher(directory);
        await writeFile(`${directory}/.env`, dotenv);
        await mkdir(`${directory}/dist`);
        await writeFile(`${directory}/dist/index.html`, "Previous build");
        await copyFile(PROFILE_FIXTURE, `${directory}/dist/data.json`);
        // Keep a broken credential guard from sending the fixture credentials.
        await writeFile(
          `${directory}/block-requests.mjs`,
          `import { writeFileSync } from "node:fs";
globalThis.fetch = async () => {
  writeFileSync("requested", "");
  return new Response(null, { status: 403 });
};
`,
        );
        const env = {
          PATH: process.env.PATH,
          TMPDIR: process.env.TMPDIR,
          HOME: directory,
          NODE_OPTIONS: "--import=./block-requests.mjs",
          ...inherited,
        };

        await rejects(
          runFile("npm", ["run", "publish:dist"], { cwd: directory, env }),
          (error) => {
            ok(error instanceof Error);
            ok(
              "code" in error &&
                typeof error.code === "number" &&
                error.code !== 0,
            );
            ok("stderr" in error && typeof error.stderr === "string");
            match(
              error.stderr,
              /PARKRUN_ATHLETE_ID and PARKRUN_PASSWORD environment variables are required/,
            );
            return true;
          },
        );
        await assertAbsent(`${directory}/requested`);
        await assertAbsent(`${directory}/uploaded`);
        strictEqual(
          await readFile(`${directory}/dist/index.html`, "utf8"),
          "Previous build",
        );
      });
    });
  }
});
