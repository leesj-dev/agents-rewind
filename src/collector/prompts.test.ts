import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HistoryBuilder } from "./builder.ts";
import { collectAntigravity } from "./providers/antigravity.ts";
import { collectClaude } from "./providers/claude.ts";
import { collectCodex } from "./providers/codex.ts";
import { buildWrappedReport } from "../shared/wrappedReport.ts";
import { COMPARED_FROM_MS, COMPARED_UNTIL_MS } from "../shared/wrappedEveryone.ts";

test("keeps distinct inputs, links later models, and ignores mirrors, imports and fork copies", () => {
  const home = mkdtempSync(join(tmpdir(), "rewind-"));
  const old = [process.env.CODEX_HOME, process.env.CLAUDE_CONFIG_DIR];
  const timestamp = "2026-06-30T15:00:00Z";
  function fixture(dir: string, id: string, rows: object[]) {
    mkdirSync(join(home, dir), { recursive: true });
    writeFileSync(join(home, dir, id + ".jsonl"), rows.map(r => JSON.stringify({ timestamp, ...r })).join("\n"));
  }
  try {
    process.env.CODEX_HOME = process.env.CLAUDE_CONFIG_DIR = home;
    const message = "private words";
    const item = (turn_id: string, id: string) => ({
      type: "event_msg", payload: { type: "item_completed", turn_id,
        item: { type: "UserMessage", id, content: [{ text: message }] } },
    });
    fixture("sessions", "a", [
      item("a", "item-1"), item("a", "item-1"), item("a", "uuid"),
      { type: "event_msg", payload: { type: "user_message", turn_id: "a", message } },
      { type: "turn_context", payload: { turn_id: "a", model: "gpt-5.4" } },
      item("b", "another"), item("external-import-turn-1", "imported"),
    ]);
    fixture("sessions", "b", [item("a", "uuid"), item("a", "item-1"), item("c", "item-1")]);
    fixture("sessions", "mixed", [
      { type: "event_msg", payload: { type: "task_started", turn_id: "review" } },
      item("review", "review-input"),
      { timestamp: "2026-06-30T15:01:00Z", type: "event_msg", payload: { type: "task_complete", turn_id: "review" } },
      { type: "token_usage_record", payload: { turn_id: "review", model: "codex-auto-review" } },
      item("normal", "normal-input"),
      { type: "turn_context", payload: { turn_id: "normal", model: "gpt-5.4" } },
    ]);
    fixture("sessions", "guardian", [
      { type: "session_meta", payload: { thread_source: "guardian_review", parent_thread_id: "a" } },
      item("guardian", "guardian-input"),
    ]);
    const user = { type: "user", uuid: "u", message: { content: message } };
    fixture("projects", "a", [
      user, { type: "assistant", message: { model: "claude-opus-5-5" } },
      { type: "attachment", uuid: "v", attachment: { type: "queued_command", prompt: message } },
    ]);
    fixture("projects", "b", [{ ...user, uuid: "copy", forkedFrom: { messageUuid: "u" } }]);
    const builder = new HistoryBuilder();
    builder.addUsage("codex", "review", "codex-auto-review", Date.parse(timestamp), 500, 7);
    builder.addDelegation("codex", "parent", "review", Date.parse(timestamp), "codex-auto-review");
    collectClaude(builder);
    collectCodex(builder);
    const { history } = builder.build();
    assert.equal(history.turns.length, 0);
    assert.equal(history.tasks?.length ?? 0, 0);
    assert.equal(history.spend?.items.length ?? 0, 0);
    assert.equal(history.prompts.length, 7);
    assert.equal(history.prompts.filter(p => p.m === undefined).length, 3);
    assert.ok(!JSON.stringify(history).includes(message));
    assert.equal(buildWrappedReport([history, history], "UTC").prompts, 7);
  } finally {
    for (const [i, key] of ["CODEX_HOME", "CLAUDE_CONFIG_DIR"].entries()) {
      if (old[i] === undefined) delete process.env[key];
      else process.env[key] = old[i];
    }
    rmSync(home, { recursive: true, force: true });
  }
});

test("civil midnight for activity and spend, fixed UTC boundaries for T3", () => {
  const b = new HistoryBuilder();
  const midnight = new Date(2026, 6, 1).getTime();
  for (let i = -10; i < 10; i++) {
    b.addPrompt({ threadId: "t", at: midnight + i, driver: "codex" });
  }
  b.addUsage("codex", "t", "gpt-5", midnight, 1, 40);
  // Only the two turns that end inside the window overlap for the ranking.
  for (const [i, at] of [COMPARED_FROM_MS - 1, COMPARED_FROM_MS, COMPARED_UNTIL_MS - 1, COMPARED_UNTIL_MS].entries()) {
    for (let n = 0; n < 50 + i; n++) b.addTurn(`t${n}`, at - 1000, at);
  }
  for (const at of [COMPARED_FROM_MS - 1, COMPARED_FROM_MS, COMPARED_UNTIL_MS - 1, COMPARED_UNTIL_MS]) {
    b.addUsage("codex", "t", "gpt-5", at, 1, 2);
  }
  const r = buildWrappedReport([b.build().history], "UTC");
  assert.equal(r.spend?.recentUsd, 4);
  assert.deepEqual(r.daily, [{ day: "2026-06-30", prompts: 10 }, { day: "2026-07-01", prompts: 10 }]);
  assert.equal(r.spend?.peakDay?.day, "2026-07-01");
  assert.equal(r.peakAgents, 105);
  assert.equal(r.rankings.find(({ stat }) => stat === "agentsAtOnce")?.value, 52);
});

test("keeps new prompts in a continuation with the same rollout ID", () => {
  const home = mkdtempSync(join(tmpdir(), "rewind-"));
  const old = process.env.CODEX_HOME;
  const timestamp = "2026-03-14T00:00:00Z";
  try {
    process.env.CODEX_HOME = home;
    mkdirSync(join(home, "sessions"));
    for (const file of ["a", "b"]) {
      const rows = [
        { type: "session_meta", payload: { id: "same" } },
        ...["shared", file].map(id => ({ type: "event_msg",
          payload: { type: "item_completed", turn_id: id, item: { type: "UserMessage", id } } })),
      ];
      writeFileSync(join(home, "sessions", file + ".jsonl"),
        rows.map(row => JSON.stringify({ ...row, timestamp })).join("\n"));
    }
    const b = new HistoryBuilder();
    assert.deepEqual(collectCodex(b), { sessions: 1, prompts: 3 });
    const report = buildWrappedReport([b.build().history], "UTC");
    assert.deepEqual(report.promptModels, [{ name: "Unknown", count: 3 }]);
  } finally {
    if (old === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = old;
    rmSync(home, { recursive: true, force: true });
  }
});

test("leaves out prompts that programs and other agents sent", async () => {
  const home = mkdtempSync(join(tmpdir(), "rewind-"));
  const old = [process.env.CODEX_HOME, process.env.CLAUDE_CONFIG_DIR];
  const start = "2026-12-01T00:00:00Z";
  const end = "2026-12-01T00:00:30Z";
  const write = (path: string, rows: object[]) => {
    mkdirSync(join(home, path, ".."), { recursive: true });
    writeFileSync(join(home, path), rows.map(row => JSON.stringify(row)).join("\n"));
  };
  try {
    process.env.CODEX_HOME = process.env.CLAUDE_CONFIG_DIR = home;
    for (const [id, meta] of Object.entries({
      typed: { source: "vscode", originator: "Codex Desktop" },
      exec: { source: "exec", originator: "codex_exec" },
      plugin: { source: "vscode", originator: "Claude Code" },
    })) {
      write(`sessions/${id}.jsonl`, [
        { type: "session_meta", timestamp: start, payload: { id, ...meta } },
        { type: "event_msg", timestamp: start, payload: { type: "task_started", turn_id: id } },
        { type: "event_msg", timestamp: start, payload: { type: "user_message", message: "hi" } },
        { type: "event_msg", timestamp: end, payload: { type: "task_complete", turn_id: id } },
      ]);
    }
    for (const entrypoint of ["cli", "sdk-cli", "sdk-ts"]) {
      write(`projects/p/${entrypoint}.jsonl`, [
        { type: "user", uuid: entrypoint, entrypoint, timestamp: start, message: { content: "hi" } },
        { type: "assistant", entrypoint, timestamp: end, message: { model: "claude-opus-5-5" } },
      ]);
    }
    for (const id of ["typed", "orphan", "child"]) {
      write(`.gemini/antigravity/brain/${id}/transcript.jsonl`, [
        { type: "USER_INPUT", source: "USER_EXPLICIT", created_at: start, content: "hi" },
        { type: "PLANNER_RESPONSE", created_at: end },
      ]);
    }
    const db = new DatabaseSync(join(home, ".gemini/antigravity/conversation_summaries.db"));
    db.exec(`CREATE TABLE conversation_summaries(conversation_id TEXT, parent_conversation_id TEXT, agent_name TEXT);
      INSERT INTO conversation_summaries VALUES ('typed','',''),('orphan','','self'),('child','typed','self')`);
    db.close();
    const builder = new HistoryBuilder();
    const warnings: string[] = [];
    assert.equal(collectCodex(builder).prompts, 1);
    assert.equal(collectClaude(builder).prompts, 2);
    assert.equal((await collectAntigravity(builder, warnings, home)).prompts, 1);
    const { history } = builder.build();
    assert.deepEqual(warnings, []);
    assert.equal(history.turns.length, 4);
    assert.equal(history.tasks.length, 1);
  } finally {
    for (const [i, key] of ["CODEX_HOME", "CLAUDE_CONFIG_DIR"].entries()) {
      if (old[i] === undefined) delete process.env[key];
      else process.env[key] = old[i];
    }
    rmSync(home, { recursive: true, force: true });
  }
});
