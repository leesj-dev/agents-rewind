import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("./index.ts", import.meta.url));
const run = (...args: string[]) =>
  spawnSync(process.execPath, [entry, "--no-local", ...args], { encoding: "utf8" });

function ask(port: number, path: string, method = "GET", headers: Record<string, string> = {}) {
  return new Promise<number | undefined>((resolve, reject) => {
    request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on("error", reject).end();
  });
}

test("rejects unknown options, missing values and invalid ports", () => {
  for (const args of [["--jsn"], ["--input"], ["--out", "--json"], ["--port", "80x"], ["--port", "70000"]]) {
    const result = run("--json", ...args);
    assert.equal(result.status, 1, args.join(" "));
    assert.equal(result.stdout, "");
  }
});

test("reports an unusable input file without exporting it", () => {
  const dir = mkdtempSync(join(tmpdir(), "rewind-"));
  try {
    const file = join(dir, "bad.json");
    for (const body of ["{}", "null", '{"machines":[{"id":"a","label":"a","history":{}}]}']) {
      writeFileSync(file, body);
      const result = run("--json", "--input", file);
      const { machines, statuses } = JSON.parse(result.stdout);
      assert.equal(result.status, 1);
      assert.deepEqual(machines, []);
      assert.equal(statuses[0].status, "failed");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("serves only local hosts, survives bad URLs and explains a taken port", async () => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  const taken = run("--no-open", "--port", String(port));
  assert.equal(taken.status, 1);
  assert.match(taken.stderr, /already in use/);
  assert.doesNotMatch(taken.stderr, /Scanning/);
  probe.close();
  await once(probe, "close");

  const child = spawn(process.execPath, [entry, "--no-local", "--no-open", "--port", String(port)], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  try {
    let log = "";
    for await (const chunk of child.stderr) {
      log += chunk;
      if (log.includes("ready at")) break;
    }
    assert.equal(await ask(port, "//"), 400);
    assert.equal(await ask(port, "/api/wrapped"), 200);
    assert.equal(await ask(port, "/api/wrapped", "GET", { host: `localhost:${port}` }), 200);
    assert.equal(await ask(port, "/api/wrapped", "GET", { host: `evil.example:${port}` }), 403);
    assert.equal(await ask(port, "/api/wrapped", "POST", { origin: "http://evil.example" }), 403);
    assert.equal(await ask(port, "/api/wrapped", "POST", { origin: `http://127.0.0.1:${port}` }), 200);
  } finally {
    child.kill();
  }
});
