import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";

// npx never refetches a URL it has cached, so each release needs its own.
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const urls = readFileSync("README.md", "utf8").match(/releases\/\S+\.tgz/g) ?? [];
if (!urls.length || urls.some(url => url !== `releases/download/v${version}/agents-rewind.tgz`)) {
  throw new Error(`README.md must link to v${version}`);
}
if (process.env.GITHUB_REF_TYPE === "tag" && process.env.GITHUB_REF_NAME !== "v" + version) {
  throw new Error(`Tag ${process.env.GITHUB_REF_NAME} does not match package version ${version}`);
}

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
