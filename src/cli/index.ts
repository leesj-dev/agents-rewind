#!/usr/bin/env node
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { collectLocalMachine } from "../collector/index.ts";
import type { WrappedMachinePayload } from "../shared/types.ts";
import { parsePayload } from "./payload.ts";
import { collectRemoteSsh, parseSshTarget, type SshTarget } from "./ssh.ts";

interface CliOptions {
  readonly sshTargets: SshTarget[];
  readonly inputFiles: string[];
  readonly includeLocal: boolean;
  readonly localLabel?: string | undefined;
  readonly port: number;
  readonly openBrowser: boolean;
  readonly offline: boolean;
  readonly jsonOut?: string | "stdout" | undefined;
  readonly showHelp: boolean;
}

interface MachineStatus {
  readonly id: string;
  readonly label: string;
  readonly status: "ready" | "failed";
  readonly prompts?: number | undefined;
  readonly error?: string | undefined;
}

function parseArgs(argv: ReadonlyArray<string>): CliOptions {
  const sshTargets: SshTarget[] = [];
  const inputFiles: string[] = [];
  let includeLocal = true;
  let localLabel: string | undefined;
  let port = 4773;
  let openBrowser = true;
  let offline = false;
  let jsonOut: string | "stdout" | undefined;
  let showHelp = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const value = () => {
      const next = argv[++i];
      if (!next || next.startsWith("--")) throw new Error(`${arg} needs a value. See --help.`);
      return next;
    };
    if (arg === "-h" || arg === "--help") {
      showHelp = true;
    } else if (arg === "--ssh") {
      sshTargets.push(parseSshTarget(value()));
    } else if (arg === "--input") {
      inputFiles.push(value());
    } else if (arg === "--no-local") {
      includeLocal = false;
    } else if (arg === "--label") {
      localLabel = value();
    } else if (arg === "--port") {
      const raw = value();
      port = Number(raw);
      if (!/^\d+$/.test(raw) || port < 1 || port > 65535) throw new Error(`Invalid port: ${raw}`);
    } else if (arg === "--no-open") {
      openBrowser = false;
    } else if (arg === "--offline") {
      offline = true;
    } else if (arg === "--json") {
      jsonOut = "stdout";
    } else if (arg === "--out") {
      jsonOut = value();
    } else {
      throw new Error(`Unknown option: ${arg}. See --help.`);
    }
  }

  return {
    sshTargets,
    inputFiles,
    includeLocal,
    localLabel,
    port,
    openBrowser,
    offline,
    jsonOut,
    showHelp,
  };
}

function printHelp() {
  process.stdout.write(`agents-rewind — Year-in-review for your local AI coding agents

Usage:
  agents-rewind [options]

Options:
  --ssh <host[=Label]>   Collect logs from a remote machine over SSH (repeatable)
  --input <file.json>    Load a saved WrappedMachinePayload JSON file (repeatable)
  --no-local             Skip scanning the local machine
  --label <name>         Custom display name for the local machine
  --port <port>          Local HTTP server port (default: 4773)
  --no-open              Do not automatically open the browser
  --offline              Use cached tokscale pricing only
  --json                 Print collected payload JSON to stdout and exit
  --out <file.json>      Write collected payload JSON to a file and exit
  -h, --help             Show this help
`);
}

function loadInputFile(filePath: string): WrappedMachinePayload[] {
  const parsed: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (parsed && typeof parsed === "object" && "machines" in parsed && Array.isArray(parsed.machines)) {
    return parsed.machines.map(parsePayload);
  }
  return [parsePayload(parsed)];
}

interface GatherResult {
  readonly machines: WrappedMachinePayload[];
  readonly statuses: MachineStatus[];
}

async function gatherAll(opts: CliOptions): Promise<GatherResult> {
  const machines: WrappedMachinePayload[] = [];
  const statuses: MachineStatus[] = [];

  const tasks: Array<Promise<void>> = [];

  if (opts.includeLocal) {
    tasks.push(
      collectLocalMachine({ label: opts.localLabel, offline: opts.offline })
        .then((payload) => {
          machines.push(payload);
          statuses.push({
            id: payload.id,
            label: payload.label,
            status: "ready",
            prompts: payload.history.prompts.filter((p) => p.untyped !== 1).length,
          });
        })
        .catch((err: unknown) => {
          statuses.push({
            id: "local",
            label: opts.localLabel ?? "Local machine",
            status: "failed",
            error: err instanceof Error ? err.message : String(err),
          });
        }),
    );
  }

  for (const target of opts.sshTargets) {
    tasks.push(
      collectRemoteSsh(target, { offline: opts.offline })
        .then((payload) => {
          machines.push(payload);
          statuses.push({
            id: payload.id,
            label: payload.label,
            status: "ready",
            prompts: payload.history.prompts.filter((p) => p.untyped !== 1).length,
          });
        })
        .catch((err: unknown) => {
          statuses.push({
            id: `ssh:${target.host}`,
            label: target.label ?? target.host,
            status: "failed",
            error: err instanceof Error ? err.message : String(err),
          });
        }),
    );
  }

  for (const inputFile of opts.inputFiles) {
    try {
      const loaded = loadInputFile(inputFile);
      for (const payload of loaded) {
        machines.push(payload);
        statuses.push({
          id: payload.id,
          label: payload.label,
          status: "ready",
          prompts: payload.history.prompts.filter((p) => p.untyped !== 1).length,
        });
      }
    } catch (err) {
      statuses.push({
        id: `file:${inputFile}`,
        label: path.basename(inputFile),
        status: "failed",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  await Promise.all(tasks);
  return { machines, statuses };
}

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

function isLocalUrl(url: string): boolean {
  return (
    URL.canParse(url) && ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname)
  );
}

function findWebDistDir(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "web"),
    path.resolve(here, "..", "..", "dist", "web"),
    path.resolve(process.cwd(), "dist", "web"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "index.html"))) return dir;
  }
  return null;
}

function openUrl(url: string) {
  const cmd =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "cmd"
        : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    const child = spawn(cmd, args, { stdio: "ignore", detached: true });
    child.on("error", () => process.stderr.write("Open the printed URL in your browser.\n"));
    child.unref();
  } catch {
    // ignore browser launch failure
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.showHelp) {
    printHelp();
    return;
  }

  if (opts.jsonOut) {
    const result = await gatherAll(opts);
    const body = JSON.stringify(result, (key, value) => key === "threadTitles" ? undefined : value, 2);
    if (result.statuses.some(s => s.status === "failed")) process.exitCode = 1;
    if (opts.jsonOut === "stdout") {
      process.stdout.write(`${body}\n`);
    } else {
      fs.writeFileSync(opts.jsonOut, body);
      process.stderr.write(`Wrote ${opts.jsonOut}\n`);
    }
    return;
  }

  let latest: GatherResult | undefined;
  let pending: Promise<GatherResult> | undefined;
  // Requests that arrive during a scan share it.
  const scan = () =>
    (pending ??= gatherAll(opts)
      .then((result) => (latest = result))
      .finally(() => {
        pending = undefined;
      }));

  const webDir = findWebDistDir();
  const server = http.createServer((req, res) => {
    const fail = (status: number, message: string) => {
      if (!res.headersSent) res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(message);
    };
    handle(req, res, fail).catch(() => fail(500, "Internal error"));
  });

  async function handle(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    fail: (status: number, message: string) => void,
  ) {
    // The report holds prompt excerpts. Another site can point its own name at this address.
    if (!isLocalUrl(`http://${req.headers.host ?? ""}`)) return fail(403, "Forbidden host");
    const base = "http://127.0.0.1";
    if (!URL.canParse(req.url ?? "/", base)) return fail(400, "Bad request");
    const { pathname } = new URL(req.url ?? "/", base);

    if (pathname === "/api/wrapped") {
      const refresh = req.method === "POST";
      if (refresh && req.headers.origin !== undefined && !isLocalUrl(req.headers.origin)) {
        return fail(403, "Forbidden origin");
      }
      const body = JSON.stringify(refresh ? await scan() : (latest ?? (await scan())));
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(body);
      return;
    }

    if (!webDir) return fail(500, "Web UI build not found. Run `bun run build` or `bun run dev`.");

    const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const safePath = path.resolve(webDir, relPath);
    const target =
      safePath.startsWith(webDir + path.sep) && fs.existsSync(safePath) && fs.statSync(safePath).isFile()
        ? safePath
        : path.join(webDir, "index.html");

    const ext = path.extname(target);
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream" });
    fs.createReadStream(target).pipe(res);
  }

  // Take the port first, so a conflict shows before a long scan.
  await new Promise<void>((resolve, reject) => {
    server.once("error", (err: NodeJS.ErrnoException) =>
      reject(
        err.code === "EADDRINUSE"
          ? new Error(`Port ${opts.port} is already in use. Choose another with --port.`)
          : err,
      ),
    );
    server.listen(opts.port, "127.0.0.1", resolve);
  });

  process.stderr.write("Scanning agent logs...\n");
  for (const status of (await scan()).statuses) {
    if (status.status === "ready") {
      process.stderr.write(`  ✓ ${status.label} (${status.prompts ?? 0} prompts)\n`);
    } else {
      process.stderr.write(`  ✗ ${status.label}: ${status.error ?? "failed"}\n`);
    }
  }
  const url = `http://127.0.0.1:${opts.port}`;
  process.stderr.write(`\nAgents Rewind ready at ${url}\nPress Ctrl+C to stop.\n`);
  if (opts.openBrowser) openUrl(url);
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
