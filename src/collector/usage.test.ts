import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { usageByClient } from "../shared/wrappedMachines.ts";
import { HistoryBuilder } from "./builder.ts";
import { enginePath } from "./usage.ts";

test("keeps sub-cent costs, unpriced tokens, and arbitrary clients without prompts", () => {
  const builder = new HistoryBuilder();
  const client = "new-client";
  const at = new Date(2026, 0, 1).getTime();
  builder.addUsage(client, "s", "model", at - 1, 500, 9);
  builder.addUsage(client, "s", "model", at, 100, 0.001);
  builder.addUsage(client, "s", "model", at, 20, null);
  builder.addUsage(client, "s", "model", at, 5, 0);
  builder.addUsage(client, "s", "model", new Date(2027, 0, 1).getTime(), 500, 9);
  const { history } = builder.build();
  assert.equal(history.prompts.length, 0);
  assert.equal(history.spend?.byDay?.[0]?.[2], 0.001);
  const machine = { id: "a", label: "a", kind: "desktop" as const, history };
  assert.deepEqual(usageByClient([machine, { ...machine, id: "b" }]), [
    { client, tokens: 125, usd: 0.001, unpriced: 1 },
  ]);
});

test("default engine scan includes cached Cursor requests exactly once", () => {
  const home = mkdtempSync(join(tmpdir(), "wrapped-test-"));
  try {
    const config = join(home, ".config/tokscale");
    const cache = join(config, "cursor-cache");
    mkdirSync(cache, { recursive: true });
    const row = {
      usageEventId: "test-id", conversationId: "private-session-id",
      timestamp: "1792841120156", model: "gpt-5", chargedCents: 100,
      tokenUsage: { inputTokens: 100, outputTokens: 15, totalCents: 100 },
    };
    writeFileSync(join(cache, "usage.json"), JSON.stringify({ usageEventsDisplay: [row, row] }));
    const raw = execFileSync(enginePath(), ["--home", home, "--offline"], {
      encoding: "utf8", env: { HOME: home, TOKSCALE_CONFIG_DIR: config },
    });
    assert.ok(!raw.includes(row.conversationId));
    const [names, ...events] = raw.trim().split("\n").map(line => JSON.parse(line));
    assert.equal(names.cursor, "Cursor IDE");
    assert.equal(events.length, 1);
    assert.equal(events[0][0], "cursor");
    assert.deepEqual(events[0].slice(3), [1792841120156, 115, 1]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
