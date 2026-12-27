import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as zlib from "node:zlib";

import type { EnvironmentMachineKind } from "../shared/types.ts";

export interface LocalMachineInfo {
  readonly id: string;
  readonly label: string;
  readonly kind: EnvironmentMachineKind;
}

/** Recursively find files matching predicate under root directories. */
export function walkFiles(
  roots: ReadonlyArray<string>,
  match: (name: string, fullPath: string) => boolean,
): string[] {
  const results: string[] = [];
  const seenDirs = new Set<string>();

  const visit = (dir: string) => {
    let real: string;
    try {
      real = fs.realpathSync(dir);
    } catch {
      return;
    }
    if (seenDirs.has(real)) return;
    seenDirs.add(real);

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile() && match(entry.name, full)) {
        results.push(full);
      } else if (entry.isSymbolicLink()) {
        try {
          const stat = fs.statSync(full);
          if (stat.isDirectory()) visit(full);
          else if (stat.isFile() && match(entry.name, full)) results.push(full);
        } catch {
          // ignore broken symlink
        }
      }
    }
  };

  for (const root of roots) {
    if (fs.existsSync(root)) visit(root);
  }
  return results;
}

const nativeZstdDecompress = (
  zlib as unknown as { readonly zstdDecompressSync?: (buf: Buffer) => Buffer }
).zstdDecompressSync;

/** Read UTF-8 text from plain .jsonl or zstd-compressed .jsonl.zst. */
export function readMaybeZstdText(filePath: string): string | null {
  try {
    if (/\.zstd?$/.test(filePath)) {
      if (typeof nativeZstdDecompress === "function") {
        const buf = fs.readFileSync(filePath);
        if (buf.length < 4 || buf.readUInt32LE(0) !== 0xfd2fb528) return buf.toString("utf8");
        return nativeZstdDecompress(buf).toString("utf8");
      }
      return execFileSync("zstd", ["-dc", filePath], {
        maxBuffer: 128 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      }).toString("utf8");
    }
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

export function cleanThreadTitle(text: string): string | undefined {
  const cleaned = text
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return undefined;
  return cleaned.length > 72 ? `${cleaned.slice(0, 71)}…` : cleaned;
}

export function detectMachineInfo(labelOverride?: string): LocalMachineInfo {
  const host = os.hostname().replace(/\.local$/i, "");
  let label = labelOverride?.trim() || host;
  let kind: EnvironmentMachineKind = "desktop";

  if (process.platform === "darwin") {
    let model = "";
    try {
      model = execFileSync("sysctl", ["-n", "hw.model"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      })
        .trim()
        .toLowerCase();
    } catch {
      // ignore
    }
    if (!labelOverride) {
      try {
        const pretty = execFileSync("scutil", ["--get", "ComputerName"], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
        if (pretty) label = pretty;
      } catch {
        // keep hostname
      }
    }
    const lowerLabel = label.toLowerCase();
    if (model.includes("macbook") || lowerLabel.includes("macbook")) {
      kind = "laptop";
    } else if (model.includes("macmini") || lowerLabel.includes("mac mini") || lowerLabel.includes("mac-mini")) {
      kind = "mac-mini";
    } else if (model.includes("macstudio") || lowerLabel.includes("mac studio") || lowerLabel.includes("mac-studio")) {
      kind = "mac-studio";
    } else {
      // Apple Silicon MacBooks report generic "Mac15,x" / "Mac16,x" via hw.model; check battery.
      try {
        const batt = execFileSync("pmset", ["-g", "batt"], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        });
        kind = batt.includes("InternalBattery") ? "laptop" : "desktop";
      } catch {
        kind = "desktop";
      }
    }
  } else if (process.platform === "linux") {
    kind = "linux";
    try {
      const chassis = fs.readFileSync("/sys/class/dmi/id/chassis_type", "utf8").trim();
      if (["8", "9", "10", "14", "31"].includes(chassis)) kind = "laptop";
      else if (["17", "23", "28", "29"].includes(chassis)) kind = "server";
    } catch {
      // keep linux
    }
  } else if (process.platform === "win32") {
    kind = "desktop";
  }

  return {
    id: `machine:${host.toLowerCase()}`,
    label,
    kind,
  };
}
