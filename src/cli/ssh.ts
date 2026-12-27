import { gzipSync } from "node:zlib";
import { enginePath } from "../collector/usage.ts";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import type { WrappedMachinePayload } from "../shared/types.ts";
import { parsePayload } from "./payload.ts";

export interface SshTarget {
  readonly host: string;
  readonly label?: string | undefined;
}

export function parseSshTarget(raw: string): SshTarget {
  const eq = raw.indexOf("=");
  if (eq > 0) {
    return {
      host: raw.slice(0, eq).trim(),
      label: raw.slice(eq + 1).trim() || undefined,
    };
  }
  return { host: raw.trim() };
}

function findCollectorBundle(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "collector.mjs"),
    path.resolve(here, "..", "..", "dist", "collector.mjs"),
    path.resolve(process.cwd(), "dist", "collector.mjs"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    "Collector bundle (dist/collector.mjs) not found. Run `bun run build` before using --ssh.",
  );
}

/**
 * Pipes the self-contained collector bundle to a remote host over SSH and parses the
 * compact WrappedMachinePayload JSON emitted on stdout. No remote installation required.
 */
export async function collectRemoteSsh(
  target: SshTarget,
  options?: { readonly offline?: boolean; readonly timeoutMs?: number },
): Promise<WrappedMachinePayload> {
  const bundlePath = findCollectorBundle();
  const timeoutMs = options?.timeoutMs ?? 900_000;
  const binary = gzipSync(fs.readFileSync(enginePath()), { level: 1 }).toString("base64");
  // Only constant commands go through the shell. Transfer both files over stdin.
  const bundleSource = `
    import fs from "node:fs";
    import os from "node:os";
    import path from "node:path";
    import { pathToFileURL } from "node:url";
    import { gunzipSync } from "node:zlib";
    process.env.TZ = ${JSON.stringify(Intl.DateTimeFormat().resolvedOptions().timeZone)};
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agents-rewind-"));
    try {
      const native = path.join(dir, "native", process.platform + "-" + process.arch);
      fs.mkdirSync(native, { recursive: true });
      const executable = path.join(native, "wrapped-engine");
      if (process.platform === ${JSON.stringify(process.platform)} && process.arch === ${JSON.stringify(process.arch)}) {
        fs.writeFileSync(executable, gunzipSync(Buffer.from("${binary}", "base64")), {mode: 0o700});
      } else {
        const installed = path.join(os.homedir(), ".local/bin/wrapped-engine");
        if (!fs.existsSync(installed)) throw new Error("Cross-platform SSH requires ~/.local/bin/wrapped-engine on the target");
        fs.symlinkSync(installed, executable);
      }
      const entry = path.join(dir, "collector.mjs");
      fs.writeFileSync(entry, ${JSON.stringify(fs.readFileSync(bundlePath, "utf8"))});
      await import(pathToFileURL(entry).href);
    } finally {
      fs.rmSync(dir, {recursive: true, force: true});
    }
  `;
  const argStr = options?.offline ? "--offline" : "";

  // Non-interactive SSH shells often miss Homebrew / nvm / bun paths.
  const remoteCmd = [
    'export PATH="$HOME/.local/bin:$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"',
    'if [ -d "$HOME/.nvm/versions/node" ]; then NVM_BIN="$(ls -1d "$HOME/.nvm/versions/node"/*/bin 2>/dev/null | tail -n 1)"; [ -n "$NVM_BIN" ] && export PATH="$NVM_BIN:$PATH"; fi',
    `if command -v node >/dev/null 2>&1; then exec node --input-type=module - ${argStr}; elif command -v bun >/dev/null 2>&1; then exec bun run - ${argStr}; else echo "node or bun is required on remote host" >&2; exit 127; fi`,
  ].join("; ");

  return new Promise<WrappedMachinePayload>((resolve, reject) => {
    const child = spawn(
      "ssh",
      [
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=12",
        "--",
        target.host,
        remoteCmd,
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGTERM");
      reject(new Error(`SSH collection timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stderr = Buffer.concat(stderrChunks).toString("utf8").trim();
      if (code !== 0) {
        reject(new Error(stderr || `ssh exited with code ${code}`));
        return;
      }
      const stdout = Buffer.concat(stdoutChunks).toString("utf8").trim();
      try {
        const payload = parsePayload(JSON.parse(stdout));
        if (target.label && payload.label !== target.label) {
          resolve({ ...payload, label: target.label });
        } else {
          resolve(payload);
        }
      } catch (err) {
        reject(
          new Error(
            `Invalid report from ${target.host}: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
      }
    });

    child.stdin.on("error", () => { /* The SSH exit status reports connection failures. */ });
    child.stdin.write(bundleSource);
    child.stdin.end();
  });
}
