import * as os from "node:os";
import * as path from "node:path";

import { type HistoryBuilder, inWrappedYear, isAutoReview } from "../builder.ts";
import { cleanThreadTitle, readMaybeZstdText, walkFiles } from "../utils.ts";

interface CodexLine {
  readonly timestamp?: string;
  readonly type?: string;
  readonly payload?: {
    readonly type?: string;
    readonly id?: string;
    readonly session_id?: string;
    readonly turn_id?: string;
    readonly model?: string;
    readonly source?: unknown;
    readonly originator?: string;
    readonly thread_source?: string;
    readonly parent_thread_id?: string;
    readonly timestamp?: string;
    readonly message?: string;
    readonly item?: {
      readonly id?: string;
      readonly type?: string;
      readonly content?: ReadonlyArray<{ readonly text?: string }>;
    };
  };
}

export function collectCodex(builder: HistoryBuilder): {
  readonly sessions: number;
  readonly prompts: number;
} {
  const codexHome = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), ".codex");
  const roots = [path.join(codexHome, "sessions"), path.join(codexHome, "archived_sessions")];
  const files = walkFiles(
    roots,
    (name) => name.endsWith(".jsonl") || name.endsWith(".jsonl.zst"),
  );
  if (files.length === 0) return { sessions: 0, prompts: 0 };

  // Prefer active `sessions/` over `archived_sessions/` when the same rollout ID exists in both.
  files.sort((a, b) => {
    const aArchived = a.includes(`${path.sep}archived_sessions${path.sep}`) ? 1 : 0;
    const bArchived = b.includes(`${path.sep}archived_sessions${path.sep}`) ? 1 : 0;
    return aArchived - bArchived;
  });

  // Continuations can share a rollout ID. Only skip events already present in a copy.
  const sessions = new Set<string>();
  const completed = new Set<string>();
  let promptsCount = 0;

  rollout: for (const filePath of files) {
    const raw = readMaybeZstdText(filePath);
    if (!raw) continue;

    const lines = raw.split("\n");
    const fallbackId = path.basename(filePath).replace(/\.jsonl(?:\.zst)?$/, "");
    let rolloutId = fallbackId;
    let parentThreadId: string | null = null;
    let isSubagent = false;
    let isAutomated = false;
    let activeTurn = "";
    const models = new Map<string, string>();
    const pending: Array<{ at: number; turn: string; text: string; id: string | undefined }> = [];
    const mirrors = new Set<string>();
    let launchedAt = NaN;
    let childModel: string | undefined;

    const durations: { key: string; turn: string; started: number; at: number }[] = [];
    const turnStarts = new Map<string, number>();
    let activeTurnStart = 0;
    let sessionHasPrompts = false;

    // Inspect header lines to get unique rollout id (`payload.id`) & subagent metadata.
    // Note: `payload.session_id` can be shared across forks and subagents; `payload.id` is unique per rollout.
    for (let i = 0; i < Math.min(lines.length, 15); i += 1) {
      const line = lines[i];
      if (!line || line[0] !== "{") continue;
      try {
        const entry = JSON.parse(line) as CodexLine;
        if (entry.type === "session_meta" && entry.payload) {
          rolloutId = entry.payload.id || entry.payload.session_id || rolloutId;
          launchedAt = Date.parse(entry.payload.timestamp || entry.timestamp || "");
          const src = entry.payload.source;
          // `codex exec` and the Claude Code plugin send prompts nobody typed.
          isAutomated = src === "exec" || entry.payload.originator === "Claude Code";
          if (entry.payload.thread_source === "guardian_review" || isAutoReview(entry.payload.model)) continue rollout;
          if (entry.payload.thread_source === "subagent") isSubagent = true;
          if (src && typeof src === "object" && "subagent" in src) {
            isSubagent = true;
            const sub = (src as { readonly subagent?: { readonly other?: string; readonly thread_spawn?: { readonly parent_thread_id?: string } } }).subagent;
            if (sub?.other === "guardian") continue rollout;
            if (sub && typeof sub === "object" && sub.thread_spawn?.parent_thread_id) {
              parentThreadId = sub.thread_spawn.parent_thread_id;
            }
          }
          if (isSubagent) parentThreadId ??= entry.payload.parent_thread_id ?? null;
          break;
        }
      } catch {
        // ignore
      }
    }

    if (isAutomated && !isSubagent) continue;

    const threadId = `codex:${rolloutId}`;

    for (const line of lines) {
      if (!line || line[0] !== "{") continue;
      if (line.includes('"type":"response_item"') || line.includes('"type":"world_state"')) continue;
      let entry: CodexLine;
      try {
        entry = JSON.parse(line) as CodexLine;
      } catch {
        continue;
      }

      const at = entry.timestamp ? Date.parse(entry.timestamp) : NaN;
      if (isSubagent && at < launchedAt) continue; // replayed parent history
      if (isSubagent && (entry.type === "turn_context" || entry.type === "token_usage_record")) {
        childModel ??= entry.payload?.model;
      }
      const p = entry.payload;
      if (!p) continue;

      const turn = p.turn_id || activeTurn;
      if (entry.type === "turn_context" && p.model) {
        activeTurn = turn || "context:" + at;
        models.set(activeTurn, p.model);
      } else if (entry.type === "token_usage_record" && p.model && turn) {
        if (isAutoReview(p.model) || !models.has(turn)) models.set(turn, p.model);
      } else if (entry.type === "event_msg") {
        if (p.type === "task_started") {
          activeTurn = p.turn_id || "start:" + at;
          if (Number.isFinite(at)) {
            if (p.turn_id) turnStarts.set(p.turn_id, at);
            activeTurnStart = at;
          }
        } else if (p.type === "turn_aborted") {
          turnStarts.delete(turn);
          if (turn === activeTurn) {
            activeTurn = "";
            activeTurnStart = 0;
          }
        } else if (p.type === "task_complete") {
          const started = (p.turn_id ? turnStarts.get(p.turn_id) : undefined) ?? activeTurnStart;
          if (started > 0 && Number.isFinite(at) && at > started && at - started <= 3 * 3_600_000) {
            const key = p.turn_id || JSON.stringify([rolloutId, started, at]);
            if (!turn.startsWith("external-import-")) {
              durations.push({ key, turn, started, at });
            }
          }
          if (p.turn_id) turnStarts.delete(p.turn_id);
          activeTurnStart = 0;
          if (turn === activeTurn) activeTurn = "";
        } else if (
          !isSubagent &&
          (p.type === "user_message" ||
            (p.type === "item_completed" && p.item?.type === "UserMessage"))
        ) {
          if (!inWrappedYear(at)) continue;
          const text =
            typeof p.message === "string"
              ? p.message
              : (p.item?.content ?? [])
                  .map((c) => c?.text ?? "")
                  .filter(Boolean)
                  .join("\n");
          const trimmed = text.trim();
          // Imported transcripts replay the original client’s prompts.
          if (turn.startsWith("external-import-") || /^<(?:task-notification|local-command-stdout|local-command-stderr)>/.test(trimmed)) continue;
          const itemId = p.item?.id || p.id;
          // A fork retains turn UUIDs, but independent sessions reuse item-N.
          const scope = p.turn_id || rolloutId;
          const id = itemId && /^item-\d+$/.test(itemId) ? scope + ":" + itemId : itemId;
          if (id) mirrors.add(JSON.stringify([turn || at, trimmed]));
          pending.push({ at, turn, text: trimmed, id });
        }
      }
    }

    // Usage records can identify the model after task_complete.
    for (const { key, turn, started, at } of durations) {
      if (isAutoReview(models.get(turn)) || completed.has(key)) continue;
      completed.add(key);
      builder.addTurn(threadId, started, at);
    }
    if (parentThreadId) builder.addDelegation("codex", parentThreadId, rolloutId, launchedAt, childModel);

    // Legacy user_message may mirror the richer item_completed event.
    for (const { at, turn, text, id } of pending) {
      if (!id && mirrors.has(JSON.stringify([turn || at, text]))) continue;
      const untyped = /^(?:\/|<command-name>\/|<command-message>)/.test(text);
      if (!builder.addPrompt({
        threadId, at, driver: "codex", sourceId: id,
        text: JSON.stringify([turn, text]), rawModel: models.get(turn), untyped,
      })) continue;
      if (text && !untyped) builder.setThreadTitle(threadId, cleanThreadTitle(text));
      promptsCount++;
      sessionHasPrompts = true;
    }

    if (sessionHasPrompts) sessions.add(rolloutId);
  }

  return { sessions: sessions.size, prompts: promptsCount };
}
