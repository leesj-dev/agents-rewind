import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";

const targets = process.argv.includes("--all")
  ? ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "win32-x64"]
  : [process.platform + "-" + process.arch];
chmodSync("dist/cli.mjs", 0o755);
for (const target of targets) {
  const file = target.startsWith("win32-") ? "wrapped-engine.exe" : "wrapped-engine";
  chmodSync(join("dist/native", target, file), 0o755);
}
mkdirSync("release", { recursive: true });
const [pkg] = JSON.parse(execFileSync("npm", ["pack", "--json", "--pack-destination", "release"], {
  encoding: "utf8", shell: process.platform === "win32",
}));
renameSync(join("release", pkg.filename), "release/agents-rewind.tgz");
console.log("release/agents-rewind.tgz", pkg.size, "bytes");
