import { instanceKey } from "@/lib/instance";
import { kvGet, kvSet } from "@/lib/offline-db";

const LOG_KEY = "offline.diagnostic-log";
const MAX_LINES = 200;
const OPFS_DIR = `${instanceKey}_pos_logs`;

type LogLine = { at: string; message: string };

async function writeOpfs(lines: LogLine[]): Promise<boolean> {
  if (typeof navigator === "undefined" || typeof navigator.storage?.getDirectory !== "function") {
    return false;
  }
  try {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(OPFS_DIR, { create: true });
    const handle = await dir.getFileHandle("sync.log", { create: true });
    if (typeof handle.createWritable !== "function") {
      return false;
    }
    const stream = await handle.createWritable();
    await stream.write(lines.map((line) => `${line.at} ${line.message}`).join("\n"));
    await stream.close();
    return true;
  } catch (error) {
    console.warn("diagnostic log OPFS write failed", error);
    return false;
  }
}

/** Appends a diagnostic line to OPFS, falling back to IndexedDB. */
export async function appendDiagnosticLog(message: string): Promise<void> {
  const previous = (await kvGet<LogLine[]>(LOG_KEY)) ?? [];
  const lines = [...previous, { at: new Date().toISOString(), message }].slice(-MAX_LINES);
  await kvSet(LOG_KEY, lines);
  await writeOpfs(lines);
}

export async function readDiagnosticLog(): Promise<LogLine[]> {
  return (await kvGet<LogLine[]>(LOG_KEY)) ?? [];
}
