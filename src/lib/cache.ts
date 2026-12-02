import { readFile } from "node:fs/promises";
import { writeTextFileAtomic } from "./fs.ts";

const CACHE_DIR = ".cache";

interface CacheSchema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

interface JsonCacheOptions<T> {
  directory?: string;
  schema: CacheSchema<T>;
}

export class JsonCache<T> {
  private path: string;
  private schema: CacheSchema<T>;

  constructor(filename: string, options: JsonCacheOptions<T>) {
    this.path = `${options.directory ?? CACHE_DIR}/${filename}`;
    this.schema = options.schema;
  }

  async load(): Promise<Map<string, T>> {
    let text: string;
    try {
      text = await readFile(this.path, "utf8");
    } catch (e) {
      if (e instanceof Error && "code" in e && e.code === "ENOENT") {
        return new Map();
      }
      throw e;
    }

    try {
      const parsed: unknown = JSON.parse(text);
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        Array.isArray(parsed)
      ) {
        console.warn(`Ignoring invalid cache ${this.path}; rebuilding.`);
        return new Map();
      }

      const entries: [string, T][] = [];
      for (const [key, value] of Object.entries(parsed)) {
        const result = this.schema.safeParse(value);
        if (result.success) entries.push([key, result.data]);
      }
      if (entries.length !== Object.keys(parsed).length) {
        console.warn(`Ignoring invalid entries in cache ${this.path}.`);
      }
      return new Map(entries);
    } catch (e) {
      // A corrupt cache shouldn't poison every future run — drop it and
      // rebuild. Atomic saves make this near-impossible going forward.
      if (e instanceof SyntaxError) {
        console.warn(`Ignoring corrupt cache ${this.path}; rebuilding.`);
        return new Map();
      }
      throw e;
    }
  }

  async save(data: Map<string, T>): Promise<void> {
    const obj = Object.fromEntries(data);
    await writeTextFileAtomic(this.path, JSON.stringify(obj, null, 2) + "\n");
  }

  async resolve(
    keys: string[],
    fetchMissing: (keys: string[]) => Promise<Map<string, T>>,
  ): Promise<Map<string, T>> {
    const cached = await this.load();
    const missing = [...new Set(keys)].filter((k) => !cached.has(k));

    if (missing.length > 0) {
      const fetched = await fetchMissing(missing);
      const previousSize = cached.size;
      for (const [k, v] of fetched) {
        if (cached.has(k)) continue;
        const result = this.schema.safeParse(v);
        if (result.success) cached.set(k, result.data);
      }
      if (cached.size > previousSize) await this.save(cached);
    }

    return cached;
  }
}
