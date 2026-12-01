import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Writes text to `path` atomically: write a sibling temp file, then rename it
 * over the target. Because the temp file lives in the same directory, the
 * rename stays on one filesystem and is atomic — a concurrent reader (or a
 * process killed mid-write) sees either the whole old file or the whole new
 * one, never a truncated mix. The parent directory is created if needed.
 */
export async function writeTextFileAtomic(
  path: string,
  data: string,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    await writeFile(tmp, data, "utf8");
    await rename(tmp, path);
  } catch (error) {
    // Do not hide the original error if cleanup also fails.
    await rm(tmp).catch(() => {});
    throw error;
  }
}
