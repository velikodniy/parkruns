import {
  assertEquals,
  assertFalse,
  assertRejects,
  assertStringIncludes,
} from "@std/assert";
import type { LatLng } from "../src/lib/parkrun/types.ts";
import { buildCloudflare } from "./cloudflare-build.ts";

const REPO = new URL("../", import.meta.url);
const KV_OPTIONS = {
  accountId: "test-account",
  namespaceId: "test-namespace",
  apiToken: "test-token",
};
const KV_BASE = "https://api.cloudflare.com/client/v4/accounts/test-account" +
  "/storage/kv/namespaces/test-namespace/values/";
const LONDON: LatLng = [51.5, -0.1];
const EDINBURGH: LatLng = [55.95, -3.2];
const CARDIFF: LatLng = [51.48, -3.17];
const REGIONS_SEED = '{\n  "-0.1,51.5": "gb-eng"\n}\n';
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
    assertEquals(request.url, KV_BASE + key);
    assertEquals(request.headers.get("Authorization"), "Bearer test-token");
    assertEquals(request.redirect, "error");
    if (request.method === "PUT") {
      assertEquals(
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
    assertEquals(request.method, "GET");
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
  const directory = await Deno.makeTempDir();
  try {
    await fn(directory);
  } finally {
    await Deno.remove(directory, { recursive: true });
  }
}

function evalTask(source: string): string {
  return `deno eval '${source}'`;
}

const MARK_DOWNLOAD = evalTask('await Deno.writeTextFile("downloaded", "");');
const MARK_BUILD = evalTask('await Deno.writeTextFile("built", "");');

async function tasks(
  directory: string,
  download: string,
  build = MARK_BUILD,
): Promise<void> {
  await Deno.mkdir(directory, { recursive: true });
  await Deno.writeTextFile(
    `${directory}/deno.json`,
    JSON.stringify({ tasks: { download, build } }),
  );
}

async function assertAbsent(path: string): Promise<void> {
  await assertRejects(() => Deno.stat(path), Deno.errors.NotFound);
}

const BUILD_REGION_SITE = evalTask(
  'await Deno.mkdir("dist"); await Deno.copyFile("regions-result.json", "dist/data.json");',
);

async function regionTasks(
  directory: string,
  coordinates: readonly LatLng[],
  { status = 200, build = BUILD_REGION_SITE } = {},
): Promise<void> {
  const config = await Deno.realPath(new URL("deno.json", REPO));
  await tasks(
    directory,
    `deno run -A --config ${JSON.stringify(config)} record-regions.ts`,
    build,
  );
  const enrichUrl = new URL("src/lib/parkrun/enrich.ts", REPO).href;
  const regionsUrl = new URL("src/lib/parkrun/regions.ts", REPO).href;
  // A child process keeps the real cache's relative paths and the recorded
  // upstream fetch isolated from other tests and from the laptop cache.
  await Deno.writeTextFile(
    `${directory}/record-regions.ts`,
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
await Deno.writeTextFile("regions-result.json", JSON.stringify({
  requests,
  countries: runs.map((run) => run.countryISO),
}));
`,
  );
}

async function assertRegionResult(
  path: string,
  countries: string[],
  requests: LatLng[],
): Promise<void> {
  assertEquals(
    JSON.parse(await Deno.readTextFile(path)),
    {
      countries,
      requests: requests.map((point) => [REGION_URL, ...point]),
    },
  );
}

async function runDownload(directory: string): Promise<void> {
  const result = await new Deno.Command(Deno.execPath(), {
    args: ["task", "download"],
    cwd: directory,
  }).output();
  assertEquals(result.code, 0, new TextDecoder().decode(result.stderr));
}

Deno.test("hosted and laptop publishers resolve and persist regions independently", async () => {
  await withTempDir(async (directory) => {
    const laptop = `${directory}/laptop`;
    const hosted = `${directory}/hosted`;
    const retry = `${directory}/retry`;
    const coordinates = [LONDON, EDINBURGH];
    await regionTasks(laptop, coordinates);
    await Deno.mkdir(`${laptop}/.cache`);
    await Deno.writeTextFile(`${laptop}/.cache/regions.json`, REGIONS_SEED);
    await Deno.writeTextFile(`${laptop}/.cache/weather.json`, WEATHER_SEED);
    await regionTasks(hosted, coordinates, {
      build: evalTask("Deno.exit(41)"),
    });
    const kv = recordKv();

    assertEquals(await kv.run(hosted), 41);
    await assertRegionResult(`${hosted}/regions-result.json`, [
      "gb-eng",
      "gb-sct",
    ], [
      EDINBURGH,
    ]);
    await assertAbsent(`${hosted}/dist/data.json`);
    const persisted = { "-0.1,51.5": "gb-eng", "-3.2,55.95": "gb-sct" };
    assertEquals(JSON.parse(kv.values.get("regions.json")!), persisted);
    assertEquals(kv.writes, ["regions.json"]);
    assertEquals(
      await Deno.readTextFile(`${laptop}/.cache/regions.json`),
      REGIONS_SEED,
    );

    await runDownload(laptop);
    await assertRegionResult(`${laptop}/regions-result.json`, [
      "gb-eng",
      "gb-sct",
    ], [
      EDINBURGH,
    ]);
    assertEquals(
      JSON.parse(await Deno.readTextFile(`${laptop}/.cache/regions.json`)),
      persisted,
    );
    await runDownload(laptop);
    await assertRegionResult(`${laptop}/regions-result.json`, [
      "gb-eng",
      "gb-sct",
    ], []);

    await regionTasks(retry, coordinates);
    assertEquals(await kv.run(retry), 0);
    await assertRegionResult(
      `${retry}/dist/data.json`,
      ["gb-eng", "gb-sct"],
      [],
    );
    assertEquals(kv.writes, ["regions.json"]);
  });
});

Deno.test("a recorded Nominatim 429 falls back to gb without persisting a region", async () => {
  await withTempDir(async (directory) => {
    await regionTasks(directory, [LONDON, CARDIFF], { status: 429 });
    const kv = recordKv();

    assertEquals(await kv.run(directory), 0);
    await assertRegionResult(`${directory}/dist/data.json`, ["gb-eng", "gb"], [
      CARDIFF,
    ]);
    assertEquals(kv.values.get("regions.json"), REGIONS_SEED);
    assertEquals(kv.writes, []);
  });
});

Deno.test("an unusable KV seed prevents download and build", async (t) => {
  for (
    const [name, status, body, diagnostic] of [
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
    ] as const
  ) {
    await t.step(name, async () => {
      await withTempDir(async (directory) => {
        await tasks(directory, MARK_DOWNLOAD);
        const kv = recordKv((_request, key) =>
          key === "weather.json" ? new Response(body, { status }) : undefined
        );
        const error = await assertRejects(
          () => kv.run(directory),
          Error,
          diagnostic,
        );
        assertFalse(error.message.includes(KV_OPTIONS.apiToken));
        await assertAbsent(`${directory}/downloaded`);
        await assertAbsent(`${directory}/built`);
        assertEquals(kv.writes, []);
      });
    });
  }
});

const NEW_WEATHER =
  '{ "51.5,-0.1,2024-01-06": { "temperatureC": 8, "weatherCode": 3, "windSpeedMs": 4, "windDirectionDeg": 180 } }\n';
const UPDATE_WEATHER = `await Deno.writeTextFile(".cache/weather.json", ${
  JSON.stringify(NEW_WEATHER)
});`;

Deno.test("a failed download still persists completed cache updates but does not build", async () => {
  await withTempDir(async (directory) => {
    await tasks(directory, evalTask(`${UPDATE_WEATHER} Deno.exit(23);`));
    const kv = recordKv();

    await assertRejects(
      () => kv.run(directory),
      Error,
      "Download task failed (exit 23)",
    );
    assertEquals(kv.values.get("weather.json"), NEW_WEATHER);
    assertEquals(kv.writes, ["weather.json"]);
    await assertAbsent(`${directory}/built`);
  });
});

Deno.test("a failed KV write prevents building", async (t) => {
  for (const status of [503, 200]) {
    await t.step(`HTTP ${status}`, async () => {
      await withTempDir(async (directory) => {
        await tasks(directory, evalTask(UPDATE_WEATHER));
        const kv = recordKv((request) =>
          request.method === "PUT"
            ? Response.json({ success: false, details: KV_OPTIONS.apiToken }, {
              status,
            })
            : undefined
        );

        const error = await assertRejects(
          () => kv.run(directory),
          Error,
          status === 503 ? "HTTP 503" : "did not confirm saving weather.json",
        );
        assertFalse(error.message.includes(KV_OPTIONS.apiToken));
        assertEquals(kv.writes, ["weather.json"]);
        assertEquals(kv.values.get("weather.json"), WEATHER_SEED);
        await assertAbsent(`${directory}/built`);
      });
    });
  }
});

Deno.test("an unreadable local cache prevents building without losing the other update", async () => {
  await withTempDir(async (directory) => {
    await tasks(
      directory,
      evalTask(`${UPDATE_WEATHER} await Deno.remove(".cache/regions.json");`),
    );
    const kv = recordKv();

    await assertRejects(
      () => kv.run(directory),
      Error,
      "Could not read the updated cache file regions.json",
    );
    assertEquals(kv.writes, ["weather.json"]);
    assertEquals(kv.values.get("weather.json"), NEW_WEATHER);
    await assertAbsent(`${directory}/built`);
  });
});

Deno.test("local publish with missing credentials does not upload an old dist", async () => {
  await withTempDir(async (directory) => {
    const config = JSON.parse(
      await Deno.readTextFile(new URL("deno.json", REPO)),
    );
    await Deno.writeTextFile(
      `${directory}/deno.json`,
      JSON.stringify({ ...config, nodeModulesDir: "none" }),
    );
    await Deno.copyFile(new URL("deno.lock", REPO), `${directory}/deno.lock`);
    for (const entry of ["scripts", "src"]) {
      await Deno.symlink(new URL(entry, REPO), `${directory}/${entry}`);
    }
    await Deno.writeTextFile(`${directory}/.env`, "# No credentials\n");
    await Deno.mkdir(`${directory}/dist`);
    await Deno.writeTextFile(`${directory}/dist/index.html`, "Previous build");
    const bin = `${directory}/bin`;
    await Deno.mkdir(bin);
    await Deno.writeTextFile(
      `${bin}/npx`,
      '#!/bin/sh\nprintf "%s\\n" "$@" > uploaded\n',
      { mode: 0o755 },
    );

    const env: Record<string, string> = {
      PATH: `${bin}:${Deno.env.get("PATH") ?? ""}`,
    };
    for (const key of ["HOME", "DENO_DIR", "XDG_CACHE_HOME", "TMPDIR"]) {
      const value = Deno.env.get(key);
      if (value !== undefined) env[key] = value;
    }
    const result = await new Deno.Command(Deno.execPath(), {
      args: ["task", "publish"],
      cwd: directory,
      clearEnv: true,
      env,
    }).output();

    assertFalse(result.success);
    assertStringIncludes(
      new TextDecoder().decode(result.stderr),
      "PARKRUN_ATHLETE_ID and PARKRUN_PASSWORD environment variables are required",
    );
    await assertAbsent(`${directory}/uploaded`);
    assertEquals(
      await Deno.readTextFile(`${directory}/dist/index.html`),
      "Previous build",
    );
  });
});
