import { collectTranscripts } from "./providers/transcripts.ts";
import type { WrappedMachinePayload } from "../shared/types.ts";
import { HistoryBuilder } from "./builder.ts";
import { collectUsage } from "./usage.ts";
import { collectAntigravity } from "./providers/antigravity.ts";
import { collectClaude } from "./providers/claude.ts";
import { collectCodex } from "./providers/codex.ts";
import { detectMachineInfo } from "./utils.ts";

export interface CollectOptions {
  readonly label?: string | undefined;
  readonly offline?: boolean | undefined;
}

export async function collectLocalMachine(
  options?: CollectOptions,
): Promise<WrappedMachinePayload> {
  const startedAt = Date.now();
  const machine = detectMachineInfo(options?.label);
  const builder = new HistoryBuilder();
  const { names, warnings } = await collectUsage(builder, options?.offline);

  const claude = collectClaude(builder);
  const codex = collectCodex(builder);
  const antigravity = await collectAntigravity(builder, warnings);

  const extra = await collectTranscripts(builder, warnings);
  const { history, threadTitles } = builder.build();

  return {
    id: machine.id,
    label: machine.label,
    kind: machine.kind,
    history,
    threadTitles,
    stats: {
      warnings,
      clientNames: names,
      providers: {
        claude,
        codex,
        antigravity,
        ...extra,
      },
      durationMs: Date.now() - startedAt,
    },
  };
}
