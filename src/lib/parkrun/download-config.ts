export class DownloadConfigError extends Error {}

function requireValue(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value?.trim()) throw new DownloadConfigError(`${name} is required.`);
  return value;
}

export function readDownloadConfig(env: NodeJS.ProcessEnv) {
  const username = requireValue(env, "PARKRUN_ATHLETE_ID");
  const athleteId = Number(/^A?(\d+)$/i.exec(username)?.[1]);
  if (!Number.isSafeInteger(athleteId) || athleteId <= 0) {
    throw new DownloadConfigError(
      "PARKRUN_ATHLETE_ID must be a positive safe integer, optionally prefixed with A.",
    );
  }

  return {
    username,
    athleteId,
    password: requireValue(env, "PARKRUN_PASSWORD"),
    credentials: {
      user: requireValue(env, "PARKRUN_CLIENT_ID"),
      pass: requireValue(env, "PARKRUN_CLIENT_SECRET"),
    },
  };
}
