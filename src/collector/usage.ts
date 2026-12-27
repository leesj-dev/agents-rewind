import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { HistoryBuilder } from "./builder.ts";

export function enginePath() {
  const here = dirname(fileURLToPath(import.meta.url));
  const file = process.platform === "win32" ? "wrapped-engine.exe" : "wrapped-engine";
  const target = process.platform + "-" + process.arch;
  const candidates = [
    join(here, "native", target, file),
    join(here, "../../dist/native", target, file),
  ];
  const path = candidates.find(p => existsSync(p));
  if (!path) throw new Error("No packaged usage engine for " + target + ". Build from source with bun run build.");
  return path;
}

export async function collectUsage(builder: HistoryBuilder, offline = false) {
  const child = spawn(enginePath(), offline ? ["--offline"] : [], { stdio: ["ignore", "pipe", "pipe"] });
  const closed = once(child, "close");
  let names: Record<string, string> | undefined;
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  try {
    const [[code]] = await Promise.all([closed, (async () => {
      for await (const line of lines) {
        const row = JSON.parse(line);
        if (!names) {
          if (!row || Array.isArray(row) || typeof row !== "object") throw new Error("Invalid usage engine header");
          names = row;
          continue;
        }
        if (!Array.isArray(row) || row.length !== 6) throw new Error("Invalid usage event");
        builder.addUsage(...row as Parameters<HistoryBuilder["addUsage"]>);
      }
    })()]);
    if (code !== 0) throw new Error(stderr.trim() || "Usage engine failed");
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
  // Do not forward source paths or parser diagnostics in exported reports.
  if (!names) throw new Error("Missing usage engine header");
  const warnings = stderr.trim() ? ["Some source records or prices may be incomplete."] : [];
  return { names, warnings };
}
