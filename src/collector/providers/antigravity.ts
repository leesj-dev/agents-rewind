import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import * as os from "node:os";
import * as path from "node:path";

import { type HistoryBuilder, inWrappedYear } from "../builder.ts";
import { cleanThreadTitle, readMaybeZstdText, walkFiles } from "../utils.ts";

interface AntigravityLine {
  readonly step_index?: number;
  readonly source?: string;
  readonly type?: string;
  readonly created_at?: string;
  readonly content?: string;
  readonly model?: string;
}

const MAX_TURN_GAP_MS = 15 * 60_000;

function extractUserRequest(content: string | undefined): string {
  if (!content) return "";
  const match = content.match(/<USER_REQUEST>\s*([\s\S]*?)\s*(?:<\/USER_REQUEST>|$)/);
  return (match ? match[1]! : content).trim();
}

interface Summaries {
  readonly parents: ReadonlyMap<string, string>;
  /** Conversations another agent started, including those whose parent was not recorded. */
  readonly spawned: ReadonlySet<string>;
}

async function readSummaries(file: string, warnings: string[]): Promise<Summaries> {
  const parents = new Map<string, string>();
  const spawned = new Set<string>();
  if (!existsSync(file)) return { parents, spawned };
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      // Older databases do not name the agent.
      const named = db.prepare("PRAGMA table_info(conversation_summaries)").all().some((c) => c.name === "agent_name");
      const agent = named ? "agent_name" : "''";
      const rows = db.prepare(`SELECT conversation_id, parent_conversation_id, ${agent} AS agent
        FROM conversation_summaries WHERE parent_conversation_id <> '' OR ${agent} <> ''`).all();
      for (const row of rows) {
        const id = String(row.conversation_id);
        const parent = String(row.parent_conversation_id ?? "");
        if (parent && id !== parent) parents.set(id, parent);
        if (row.agent) spawned.add(id);
      }
    } finally {
      db.close();
    }
  } catch {
    warnings.push("Antigravity delegation metadata unavailable.");
  }
  return { parents, spawned };
}

export async function collectAntigravity(builder: HistoryBuilder, warnings: string[] = [], home = os.homedir()): Promise<{
  readonly sessions: number;
  readonly prompts: number;
}> {
  const sources: ReadonlyArray<{
    readonly driver: string;
    readonly brainDir: string;
  }> = [
    {
      driver: "antigravity",
      brainDir: path.join(home, ".gemini", "antigravity", "brain"),
    },
    {
      driver: "antigravity-cli",
      brainDir: path.join(home, ".gemini", "antigravity-cli", "brain"),
    },
  ];

  let sessionsCount = 0;
  let promptsCount = 0;

  for (const { driver, brainDir } of sources) {
    const { parents, spawned } = await readSummaries(path.join(brainDir, "..", "conversation_summaries.db"), warnings);
    const files = walkFiles([brainDir], (name) => name === "transcript.jsonl");
    for (const filePath of files) {
      const raw = readMaybeZstdText(filePath);
      if (!raw) continue;

      const rel = path.relative(brainDir, filePath);
      const convId = rel.split(path.sep)[0] || path.basename(path.dirname(filePath));
      if (spawned.has(convId) && !parents.has(convId)) continue;
      const threadId = `${driver}:${convId}`;

      const lines = raw.split("\n");
      const pendingPrompts: Array<{
        readonly text: string;
        readonly sourceId: string | undefined;
        readonly at: number;
        readonly untyped: boolean;
        model: string | null;
        endedAt: number;
      }> = [];
      const parent = parents.get(convId);
      let startedAt = Infinity;
      let childModel: string | undefined;

      for (const line of lines) {
        if (!line || line[0] !== "{") continue;
        if (!parent && !line.includes('"USER_INPUT"') && !line.includes('"PLANNER_RESPONSE"')) continue;
        let entry: AntigravityLine;
        try {
          entry = JSON.parse(line) as AntigravityLine;
        } catch {
          continue;
        }
        const at = entry.created_at ? Date.parse(entry.created_at) : NaN;
        if (parent) {
          if (Number.isFinite(at)) startedAt = Math.min(startedAt, at);
          childModel ??= entry.model;
          continue;
        }

        if (entry.type === "USER_INPUT" && entry.source === "USER_EXPLICIT") {
          if (!inWrappedYear(at)) continue;
          const text = extractUserRequest(entry.content);
          if (!text) continue;
          const untyped = text.startsWith("/");
          if (text && !untyped) {
            builder.setThreadTitle(threadId, cleanThreadTitle(text));
          }
          pendingPrompts.push({
            at,
            text,
            sourceId: entry.step_index == null ? undefined : `${convId}:${entry.step_index}`,
            untyped,
            model: null,
            endedAt: at,
          });
        } else if (entry.type === "PLANNER_RESPONSE") {
          const current = pendingPrompts.at(-1);
          if (entry.model) {
            if (current) current.model ??= entry.model;
          }
          if (current && at > current.endedAt && at - current.endedAt <= MAX_TURN_GAP_MS) {
            current.endedAt = at;
          }
        }
      }
      if (parent) {
        builder.addDelegation(driver, parent, convId, startedAt, childModel);
        continue;
      }
      const usageId = createHash("sha256").update(JSON.stringify(convId)).digest("hex");

      if (pendingPrompts.length > 0) {
        sessionsCount += 1;
        for (const [index, prompt] of pendingPrompts.entries()) {
          // Transcript timestamps have second precision, usage retains milliseconds.
          const end = Math.min(pendingPrompts[index + 1]?.at ?? Infinity, prompt.endedAt + 1000);
          if (!builder.addPrompt({
            text: prompt.text,
            sourceId: prompt.sourceId,
            threadId,
            at: prompt.at,
            driver,
            rawModel: prompt.model ?? builder.plannerModel(usageId, prompt.at, end),
            untyped: prompt.untyped,
          })) continue;
          promptsCount += 1;
          if (prompt.endedAt > prompt.at) {
            builder.addTurn(threadId, prompt.at, prompt.endedAt);
          }
        }
      }
    }
  }

  return { sessions: sessionsCount, prompts: promptsCount };
}
