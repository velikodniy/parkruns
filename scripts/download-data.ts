import { authenticate, getAthlete, getRuns } from "../src/lib/parkrun/api.ts";
import {
  fetchEventCountryISOs,
  getAllEventCountryISOs,
  getShortNameByLongName,
  resolveEventContexts,
} from "../src/lib/parkrun/index.ts";
import { resolveRegions } from "../src/lib/parkrun/regions.ts";
import { writeTextFileAtomic } from "../src/lib/fs.ts";
import { fetchWeatherForRuns } from "../src/lib/parkrun/weather.ts";
import { buildProfile } from "../src/lib/parkrun/profile.ts";
import { readDownloadConfig } from "../src/lib/parkrun/download-config.ts";

async function downloadData(): Promise<void> {
  const { username, athleteId, password, credentials } = readDownloadConfig(
    process.env,
  );
  console.log("Authenticating...");
  const accessToken = await authenticate(username, password, credentials);

  console.log(`Fetching athlete ${athleteId}...`);
  const athlete = await getAthlete(accessToken, athleteId);

  console.log("Fetching runs...");
  const runs = await getRuns(accessToken, athleteId);

  console.log("Resolving events from archive...");
  const resolveEventContext = await resolveEventContexts(runs, {
    log: console.log,
  });

  const dynamicCountries = await fetchEventCountryISOs();
  const eventCountries =
    dynamicCountries.length > 0 ? dynamicCountries : getAllEventCountryISOs();

  const profile = await buildProfile({
    athlete,
    runs,
    eventCountries,
    resolveEventContext,
    getShortNameByLongName,
    fetchWeather: fetchWeatherForRuns,
    resolveRegions,
    now: () => new Date(),
    log: console.log,
    warn: console.warn,
  });

  const outputPath = "public/data.json";
  await writeTextFileAtomic(outputPath, JSON.stringify(profile));
  console.log(`Written ${runs.length} runs to ${outputPath}`);
}

downloadData().catch((err: Error) => {
  console.error("Failed:", err.message);
  process.exitCode = 1;
});
