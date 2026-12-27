import { createHash } from "node:crypto";
import type {
  WrappedFamily,
  WrappedHistory,
  WrappedModel,
  WrappedPromptEvent,
  WrappedTaskEvent,
} from "../shared/types.ts";
import { WRAPPED_YEAR, inComparison } from "../shared/wrappedEveryone.ts";
import { wrappedFamilyOf } from "../shared/wrappedReport.ts";
import { normalizeModel } from "./modelNames.ts";
export const WRAPPED_FROM_MS = new Date(WRAPPED_YEAR, 0, 1).getTime();
export const WRAPPED_UNTIL_MS = new Date(WRAPPED_YEAR + 1, 0, 1).getTime();

export function inWrappedYear(ms: number): boolean {
  return Number.isFinite(ms) && ms >= WRAPPED_FROM_MS && ms < WRAPPED_UNTIL_MS;
}

export function isAutoReview(model?: string | null): boolean {
  return model?.trim().toLowerCase().split("/").pop() === "codex-auto-review";
}

export class HistoryBuilder {
  private readonly threads = new Map<string, number>();
  private readonly models: WrappedModel[] = [];
  private readonly modelIndexes = new Map<string, number>();
  private readonly prompts: WrappedPromptEvent[] = [];
  private readonly turns: Array<readonly [number, number, number]> = [];
  private readonly tasks = new Map<string, WrappedTaskEvent>();
  private readonly spendTotals = new Map<
    string,
    { t: number; m: number | undefined; d: string; usd: number; comparedUsd: number; tokens: number; unpriced: number }
  >();
  private readonly dayTotals = new Map<string, { t: number; dayMs: number; usd: number }>();
  private readonly threadTitles = new Map<string, string>();
  private earliestSpendAt = Infinity;
  private readonly promptIndexes = new Map<string, number>();
  private readonly plannerUsage = new Map<string, Array<{ at: number; model: string }>>();

  plannerModel(session: string, start: number, end: number) {
    const models = new Set(this.plannerUsage.get(session)
      ?.filter(row => row.at >= start && row.at < end).map(row => row.model));
    return models.size === 1 ? [...models][0] : undefined;
  }

  threadIndex(threadId: string): number {
    const existing = this.threads.get(threadId);
    if (existing !== undefined) return existing;
    const index = this.threads.size;
    this.threads.set(threadId, index);
    return index;
  }

  modelIndex(rawModel: string | null | undefined, driver: string | null): number | undefined {
    const named = normalizeModel(rawModel, driver);
    if (!named) return undefined;
    const existing = this.modelIndexes.get(named.id);
    if (existing !== undefined) return existing;
    const index = this.models.length;
    this.modelIndexes.set(named.id, index);
    this.models.push(named);
    return index;
  }

  setThreadTitle(threadId: string, title: string | undefined): void {
    if (!title || this.threadTitles.has(threadId)) return;
    this.threadTitles.set(threadId, title);
  }

  addPrompt(input: {
    readonly threadId: string;
    readonly at: number;
    readonly driver: string;
    readonly sourceId?: string | undefined;
    readonly text?: string;
    readonly rawModel?: string | null | undefined;
    readonly untyped?: boolean | undefined;
  }): boolean {
    if (isAutoReview(input.rawModel) || !inWrappedYear(input.at)) return false;
    const identity = input.sourceId ? [input.driver, input.sourceId] : [input.threadId, input.at, input.text];
    const key = createHash("sha256").update(JSON.stringify(identity)).digest("hex").slice(0, 32);
    const index = this.promptIndexes.get(key);
    const t = this.threadIndex(input.threadId);
    const m = this.modelIndex(input.rawModel, input.driver);
    const f: WrappedFamily =
      m !== undefined ? this.models[m]!.family : wrappedFamilyOf(input.driver, input.rawModel ?? "");
    if (index !== undefined) {
      const prior = this.prompts[index]!;
      if (prior.m === undefined && m !== undefined) this.prompts[index] = { ...prior, m, f };
      return false;
    }
    this.promptIndexes.set(key, this.prompts.length);
    this.prompts.push({
      key,
      t,
      at: Math.round(input.at),
      f,
      ...(m === undefined ? {} : { m }),
      ...(input.untyped ? { untyped: 1 as const } : {}),
    });
    return true;
  }

  addTurn(threadId: string, startedAt: number, endedAt: number): void {
    if (!inWrappedYear(endedAt) || !Number.isFinite(startedAt) || endedAt <= startedAt) return;
    const t = this.threadIndex(threadId);
    this.turns.push([t, Math.round(startedAt), Math.round(endedAt)]);
  }

  addDelegation(driver: string, parentId: string, childId: string, at: number, model?: string | null) {
    if (isAutoReview(model) || !parentId || !childId || parentId === childId || !inWrappedYear(at)) return;
    const child = driver + ":" + createHash("sha256").update(childId).digest("hex").slice(0, 20);
    const existing = this.tasks.get(child);
    const to = this.modelIndex(model, driver);
    if (existing && existing.at <= at) {
      if (existing.to === undefined && to !== undefined) this.tasks.set(child, { ...existing, to });
      return;
    }
    this.tasks.set(child, { child, t: this.threadIndex(driver + ":" + parentId), at, to: to ?? existing?.to });
  }

  // Attribute only a parent turn spanning the launch. Overlapping models are ambiguous.
  private delegations(prompts: WrappedPromptEvent[]) {
    const byThread = new Map<number, WrappedPromptEvent[]>();
    for (const p of prompts) {
      const list = byThread.get(p.t) ?? [];
      list.push(p);
      byThread.set(p.t, list);
    }
    const turns = new Map<number, Array<readonly [number, number]>>();
    for (const [t, start, end] of this.turns) {
      const list = turns.get(t) ?? [];
      list.push([start, end]);
      turns.set(t, list);
    }
    return [...this.tasks.values()].map(task => {
      const spans = turns.get(task.t)?.filter(([start, end]) => start <= task.at && task.at <= end);
      if (!spans?.length) return task;
      const models = new Set(byThread.get(task.t)?.filter(p =>
        p.at <= task.at && spans.some(([start]) => start <= p.at)).map(p => p.m));
      return models.size === 1 ? { ...task, from: [...models][0] } : task;
    });
  }

  addUsage(driver: string, session: string, rawModel: string, at: number, tokens: number, cost: number | null): void {
    if (isAutoReview(rawModel) || !inWrappedYear(at)) return;
    const threadId = driver + ":" + session;
    if (driver === "antigravity" && rawModel) {
      const rows = this.plannerUsage.get(session) ?? [];
      rows.push({ at, model: rawModel });
      this.plannerUsage.set(session, rows);
    }
    const usd = cost ?? 0;
    if (usd > 0) this.earliestSpendAt = Math.min(this.earliestSpendAt, at);
    const t = this.threadIndex(threadId);
    const m = this.modelIndex(rawModel, driver);
    const key = `${t}:${m ?? ""}:${driver}`;
    const existing = this.spendTotals.get(key);
    const item = existing ?? { t, m, d: driver, comparedUsd: 0, usd: 0, tokens: 0, unpriced: 0 };
    item.usd += usd;
    if (inComparison(at)) item.comparedUsd += usd;
    item.tokens += tokens;
    if (cost === null) item.unpriced++;
    if (!existing) this.spendTotals.set(key, item);
    if (!usd) return;

    const date = new Date(at);
    const dayMs = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    const dayKey = `${t}:${dayMs}`;
    const existingDay = this.dayTotals.get(dayKey);
    if (existingDay) existingDay.usd += usd;
    else this.dayTotals.set(dayKey, { t, dayMs, usd });
  }

  build(): {
    readonly history: WrappedHistory;
    readonly threadTitles: Readonly<Record<string, string>>;
  } {
    const prompts = [...this.prompts].sort((a, b) => a.at - b.at);
    const items = Array.from(this.spendTotals.values());
    const byDay = Array.from(this.dayTotals.values(), ({ t, dayMs, usd }) => [t, dayMs, usd] as const);

    const history: WrappedHistory = {
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      threads: Array.from(this.threads.keys()),
      models: this.models,
      prompts,
      turns: this.turns,
      tasks: this.delegations(prompts),
      ...(items.length > 0
        ? {
            spend: {
              since: Number.isFinite(this.earliestSpendAt) ? Math.round(this.earliestSpendAt) : 0,
              items,
              byDay,
            },
          }
        : {}),
      namesRetired: 1,
    };

    return {
      history,
      threadTitles: Object.fromEntries(this.threadTitles),
    };
  }
}
