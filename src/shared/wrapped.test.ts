import * as assert from "node:assert/strict";
import { describe, test } from "node:test";

import { HistoryBuilder } from "../collector/builder.ts";
import { canonicalModelSlug, normalizeModel } from "../collector/modelNames.ts";
import type { WrappedHistory, WrappedMachinePayload } from "./types.ts";
import { wrappedMachines } from "./wrappedMachines.ts";
import { buildWrappedReport } from "./wrappedReport.ts";

describe("modelNames", () => {
  test("normalizes Claude, Codex, and Antigravity model IDs", () => {
    assert.equal(canonicalModelSlug("claude-opus-5-5-20260922"), "claude-opus-5.5-20260922");
    assert.deepEqual(normalizeModel("claude-opus-5-5-20260922", "claude"), {
      id: "claude-opus-5.5-20260922",
      name: "Opus 5.5.20260922",
      family: "claude",
    });
    assert.deepEqual(normalizeModel("gpt-6.2-sol", "codex"), {
      id: "gpt-6.2-sol",
      name: "GPT-6.2 Sol",
      family: "codex",
    });
    assert.deepEqual(normalizeModel("gemini-4-neon-high", "antigravity"), {
      id: "gemini-4-neon",
      name: "Gemini 4 Neon",
      family: "gemini",
    });
    assert.deepEqual(normalizeModel("gemini-4-hydrogen-tiered-medium", "antigravity"), {
      id: "gemini-4-hydrogen",
      name: "Gemini 4 Hydrogen",
      family: "gemini",
    });
  });

  test("matches CrossBar aliases while keeping distinct variants", () => {
    for (const [raw, id, name] of [
      ["gemini-3.8-flash-k", "gemini-3.8-flash", "Gemini 3.8 Flash"],
      ["Gemini 3.8 Flash (medium)", "gemini-3.8-flash", "Gemini 3.8 Flash"],
      ["gemini-3.8-flash-cyber", "gemini-3.8-flash-cyber", "Gemini 3.8 Flash cyber"],
      ["gemini-3.5-flash-lite", "gemini-3.5-flash-lite", "Gemini 3.5 Flash lite"],
      ["gemini-4-argon-trial", "gemini-4-argon", "Gemini 4 Argon"],
      ["Gemini 4 Helium tiered high", "gemini-helium", "Gemini Helium"],
      ["claude-opus-4-6-thinking", "claude-opus-4.6-thinking", "Opus 4.6 thinking"],
      ["claude-3-5-haiku", "claude-haiku-3.5", "Haiku 3.5"],
      ["github.copilot-chat/gpt-5.3-codex", "gpt-5.3-codex", "GPT-5.3 codex"],
      ["deepseek-v4-pro", "deepseek-v4-pro", "DeepSeek v4 Pro"],
      ["openai/gpt-5.4", "openai/gpt-5.4", "openai/gpt-5.4"],
    ] as const) {
      const model = normalizeModel(raw, null);
      assert.equal(model?.id, id, raw);
      assert.equal(model?.name, name, raw);
    }
  });

  test("groups usage and prompts by model ID even when labels coincide", () => {
    const builder = new HistoryBuilder();
    const at = new Date(2026, 4, 1).getTime();
    const driver = "antigravity";
    for (const [i, rawModel] of ["gemini-3.8-flash-k", "gemini-3.8-flash-n", "gemini-3.8-flash",
      "muse-spark-open", "meta-models/muse-spark-open-816b-a42b"].entries()) {
      for (let j = 0; j < 5; j++) {
        builder.addPrompt({ threadId: "antigravity:s", driver, at: at + 5 * i + j, rawModel });
      }
      builder.addUsage(driver, "s", rawModel, at + i, 10, 20);
    }
    const { history } = builder.build();
    assert.equal(history.models.length, 3);
    assert.deepEqual(history.spend?.items.map(x => x.tokens), [30, 10, 10]);
    const report = buildWrappedReport([history, history], "Asia/Seoul");
    assert.deepEqual(report.promptModels.map(row => row.count), [15, 5, 5]);
    assert.equal(report.promptModels[0]?.name, "Gemini 3.8 Flash");
    assert.equal(report.spend?.totalUsd, 100);
  });
});

describe("multi-machine wrapped report", () => {
  const makeMachine = (
    id: string,
    label: string,
    kind: WrappedMachinePayload["kind"],
    usd: number,
    baseMs: number,
  ): WrappedMachinePayload => {
    const history: WrappedHistory = {
      threads: [`${id}:t1`],
      models: [{ name: "Opus 5.5", family: "claude" }],
      prompts: Array.from({ length: 25 }, (_, i) => ({
        t: 0,
        at: baseMs + i * 60_000,
        f: "claude" as const,
        m: 0,
      })),
      turns: [[0, baseMs, baseMs + 120_000]],
      tasks: [],
      spend: {
        since: baseMs,
        items: [{ t: 0, m: 0, d: "claude", usd }],
        byDay: [[0, Math.floor(baseMs / 86_400_000) * 86_400_000, usd]],
      },
      namesRetired: 1,
    };
    return { id, label, kind, history };
  };

  test("aggregates machines sorted by spend without T3 Code split", () => {
    const m1 = makeMachine("mac1", "MacBook Pro", "laptop", 120, Date.parse("2026-12-10T10:00:00Z"));
    const m2 = makeMachine("mac2", "Mac mini", "mac-mini", 45, Date.parse("2026-12-15T10:00:00Z"));
    const machines = wrappedMachines([m1, m2]);
    assert.deepEqual(machines, {
      list: [
        { id: "mac1", label: "MacBook Pro", kind: "laptop", usd: 120 },
        { id: "mac2", label: "Mac mini", kind: "mac-mini", usd: 45 },
      ],
      usd: 165,
    });

    const report = buildWrappedReport([m1.history, m2.history], "Asia/Seoul", [m1, m2]);
    assert.equal(report.year, 2026);
    assert.equal(report.prompts, 50);
    assert.equal(report.spend?.totalUsd, 165);
    assert.equal(report.machines?.list.length, 2);
    assert.equal(report.comparedFrom, "2026-11-22");
    assert.equal(report.comparedTo, "2026-12-21");
  });
});

import { buildShareCard } from "../web/wrapped/shareCard.ts";

test("counts conversations without completion signals and shows zero peak on both cards", () => {
  const b = new HistoryBuilder();
  const at = Date.parse("2026-09-01T00:00Z");
  for (let i = 0; i < 20; i++) b.addPrompt({ threadId: "a", driver: "codex", at: at + i });
  b.addPrompt({ threadId: "b", driver: "codex", at, untyped: true });
  const report = buildWrappedReport([b.build().history], "UTC");
  assert.equal(report.conversations, 1);
  assert.equal(report.peakAgents, 0);
  for (const layout of ["port", "land"] as const) {
    const scene = buildShareCard(report, layout, "light", {
      locale: "en", mainModel: "", mainModelDays: "", prompts: "prompts", longestThread: "",
      threads: "conversation", agents: "overlap", agentsRank: null, activeDays: "days",
      wrapped: "2026", workdayHours: "", busiestHour: "",
    });
    const labels = scene.prims.flatMap(p => p.k === "text" ? [p.s] : []);
    assert.equal(labels[labels.indexOf("overlap") - 1], "0");
    assert.ok(labels.includes("conversation"));
  }
});

test("parallel children count individually, mirrored sessions once, unknown models still count", () => {
  const b = new HistoryBuilder();
  const at = Date.parse("2026-12-01T00:00Z");
  b.addPrompt({ driver: "codex", threadId: "codex:p", at, rawModel: "gpt-5" });
  b.addTurn("codex:p", at, at + 2000);
  for (const id of ["a", "b", "a"]) b.addDelegation("codex", "p", id, at + 500, "gpt-6-sol");
  b.addDelegation("codex", "p", "c", at + 3000);
  b.addDelegation("codex", "p", "p", at);
  const { history } = b.build();
  assert.equal(history.tasks.length, 3);
  assert.equal(history.tasks[0]?.from, 0);
  assert.equal(history.tasks[2]?.from, undefined);
  const report = buildWrappedReport([history, history], "UTC");
  assert.equal(report.delegations, 3);
  assert.deepEqual(report.delegationsByAgent, [{ agent: "codex", count: 3 }]);
});
