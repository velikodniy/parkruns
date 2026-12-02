import { readFileSync } from "node:fs";
import { ProfileSchema, type Profile } from "../src/types.ts";

export function readProfileAsset(path: string): Profile | null {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    // A parse error can include text from the profile.
    return null;
  }
  const result = ProfileSchema.safeParse(value);
  return result.success ? result.data : null;
}

if (import.meta.main && !readProfileAsset("dist/data.json")) {
  console.error(
    "Missing or invalid dist/data.json. Run npm run build with a valid public/data.json before deploying.",
  );
  process.exitCode = 1;
}
