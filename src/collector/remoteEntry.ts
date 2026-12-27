import { collectLocalMachine } from "./index.ts";

async function main() {
  const args = process.argv.slice(2);
  let label: string | undefined;
  let offline = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--label" && args[i + 1]) {
      label = args[++i];
    } else if (arg === "--offline") {
      offline = true;
    }
  }

  const payload = await collectLocalMachine({ label, offline });
  const { threadTitles: _, ...safe } = payload;
  process.stdout.write(JSON.stringify(safe));
}

await main().catch((error: unknown) => {
  process.stderr.write(
    `agents-rewind collector error: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
