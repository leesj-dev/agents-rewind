import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const target = process.platform + "-" + process.arch;
const name = process.platform === "win32" ? "wrapped-engine.exe" : "wrapped-engine";
const out = join("dist", "native", target);
execFileSync("cargo", ["build", "--release", "--locked", "--target-dir", "target"], {
  cwd: "engine", stdio: "inherit",
});
mkdirSync(out, { recursive: true });
copyFileSync(join("engine", "target", "release", name), join(out, name));
chmodSync(join(out, name), 0o755);
