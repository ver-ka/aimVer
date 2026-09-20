import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { isValidId } from "./id";
import type { ShareableResult } from "./types";

// File-based storage: fine for a single-process self-hosted deployment,
// matching the spec's "roughly a day of work" scope for this endpoint pair.
// A serverless/multi-instance deployment would need a real datastore here —
// swap this module out, nothing else changes.
const DATA_DIR = path.join(process.cwd(), ".data", "shares");

async function ensureDir(): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
}

function idToPath(id: string): string {
  return path.join(DATA_DIR, `${id}.json`);
}

export async function saveShare(result: ShareableResult): Promise<void> {
  await ensureDir();
  await writeFile(idToPath(result.id), JSON.stringify(result), "utf-8");
}

export async function loadShare(id: string): Promise<ShareableResult | null> {
  if (!isValidId(id)) return null;
  try {
    const raw = await readFile(idToPath(id), "utf-8");
    return JSON.parse(raw) as ShareableResult;
  } catch {
    return null;
  }
}
