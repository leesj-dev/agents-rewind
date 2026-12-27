import { modelKey } from "./types.ts";
import type {
  WrappedFamily,
  WrappedHistory,
  WrappedMachinePayload,
  WrappedMachines,
  WrappedModel,
} from "./types.ts";
import {
  EVERYONE,
  type EveryoneStat,
  COMPARED_FROM_MS,
  COMPARED_UNTIL_MS,
  inComparison,
  WRAPPED_YEAR,
} from "./wrappedEveryone.ts";
import { wrappedMachines } from "./wrappedMachines.ts";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const DRIVER_FAMILY: Readonly<Record<string, WrappedFamily>> = {
  claude: "claude",
  claudeAgent: "claude",
  codex: "codex",
  antigravity: "gemini",
  "antigravity-cli": "gemini",
  gemini: "gemini",
  cursor: "cursor",
  grok: "cursor",
  opencode: "opencode",
  kiro: "kiro",
  muse: "muse",
  pi: "pi",
  fx: "fx",
};

export function wrappedFamilyOf(driver: string | null, model: string): WrappedFamily {
  if (/claude/i.test(model)) return "claude";
  if (/gemini/i.test(model)) return "gemini";
  if (/gpt|codex|^o[134](?:-|$)/i.test(model)) return "codex";
  if (/grok/i.test(model)) return "cursor";
  if (/muse/i.test(model)) return "muse";
  return (driver !== null && DRIVER_FAMILY[driver]) || "other";
}

/**
 * Normalizes display model names for Wrapped slides and launch-date matching.
 */
export const wrappedModelName = (name: string) =>
  name
    .replace(/^Claude /u, "")
    .replace(/ \((?:Minimal|Low|Medium|High|Extra|XHigh|Max)\)$/u, "")
    .replace(/^Gemini Neon$/u, "Gemini 4 Neon")
    .replace(
      /^(GPT-[\d.]+)((?:-[A-Z][a-z]+)+)$/u,
      (_, version: string, rest: string) => version + rest.replaceAll("-", " "),
    );

/** With fewer prompts than this, a year has nothing to tell. */
export const WRAPPED_MIN_PROMPTS = 20;

/** How much time one bar covers. Short histories use weeks or days. */
export type WrappedUnit = "month" | "week" | "day";

export interface WrappedTrend {
  readonly bars: ReadonlyArray<{ readonly start: string; readonly value: number | null }>;
  readonly peak: number;
  readonly latest: number;
  readonly changedFrom: number | null;
}

export interface WrappedComparison {
  readonly value: number;
  readonly day?: string;
  readonly typical: number;
  readonly topPercent: number;
}

export type WrappedRanking =
  | "agentsAtOnce"
  | "tasksHandedOff"
  | "agentMinutesPerPrompt"
  | "busiestDay"
  | "nightPrompts"
  | "earlyPrompts"
  | "weekendPrompts";

export type WrappedTitle =
  | "airTrafficController"
  | "middleManager"
  | "absenteeBoss"
  | "speedrunner"
  | "nightShift"
  | "openingShift"
  | "weekendWarrior"
  | "freeAgent"
  | "regular";

const RANKING_TITLE: Readonly<Record<WrappedRanking, WrappedTitle>> = {
  agentsAtOnce: "airTrafficController",
  tasksHandedOff: "middleManager",
  agentMinutesPerPrompt: "absenteeBoss",
  busiestDay: "speedrunner",
  nightPrompts: "nightShift",
  earlyPrompts: "openingShift",
  weekendPrompts: "weekendWarrior",
};

const LONG_THREAD_PROMPTS = 40;
const BREAK_HOURS = { least: 3, most: 16 };
const LONGEST_WORKING_RUN_HOURS = 3;
const QUICK_TRY_HOURS = 72;

export interface WrappedReport {
  readonly year: number;
  readonly comparedFrom: string;
  readonly comparedTo: string;
  readonly unit: WrappedUnit;
  readonly since: string | null;
  readonly prompts: number;
  readonly promptModels: ReadonlyArray<{ id?: string; name: string; count: number }>;
  readonly promptsByAgent: ReadonlyArray<{ agent: string; count: number }>;
  readonly conversations: number;
  readonly delegations: number;
  readonly delegationsByAgent: ReadonlyArray<{ agent: string; count: number }>;
  readonly daily: ReadonlyArray<{ readonly day: string; readonly prompts: number }>;
  readonly families?: ReadonlyArray<{
    readonly start: string;
    readonly shares: Readonly<Partial<Record<WrappedFamily, number>>> | null;
  }>;
  readonly mainModel?: {
    readonly days: ReadonlyArray<{ readonly day: string; readonly model: string }>;
    readonly ranking: ReadonlyArray<{ readonly model: WrappedModel; readonly days: number }>;
  };
  readonly handoffs?: ReadonlyArray<{
    readonly from: WrappedModel;
    readonly to: WrappedModel;
    readonly tasks: number;
  }>;
  readonly promptsPerDay?: WrappedTrend;
  readonly hours?: {
    readonly prompts: ReadonlyArray<number>;
    readonly busiest: number;
    readonly quiet?: { readonly from: number; readonly length: number };
  };
  readonly peakAgents: number;
  readonly peak?: { readonly at: number; readonly spans: ReadonlyArray<Span> };
  readonly rankings: ReadonlyArray<WrappedComparison & { readonly stat: WrappedRanking }>;
  readonly longestThread?: {
    readonly threadId: string;
    readonly prompts: number;
    readonly days: ReadonlyArray<{ readonly day: string; readonly prompts: number }>;
  };
  readonly away?: Span & {
    readonly agentHours: number;
    readonly spans: ReadonlyArray<Span & { readonly threadId: string }>;
  };
  readonly workday?: {
    readonly day: string;
    readonly agentHours: number;
    readonly threads: ReadonlyArray<{ readonly threadId: string; readonly hours: number }>;
  };
  readonly launches?: ReadonlyArray<{
    readonly model: WrappedModel;
    readonly launchedAt: number;
    readonly triedAt: number;
  }>;
  readonly spend?: {
    readonly since: string;
    readonly until: string;
    readonly totalUsd: number;
    readonly models: ReadonlyArray<{ readonly model: WrappedModel; readonly usd: number }>;
    readonly restUsd: number;
    readonly recentUsd: number;
    readonly topPercent?: number;
    readonly peakDay?: { readonly day: string; readonly usd: number };
    readonly contrast?: {
      readonly promptFamily: WrappedFamily;
      readonly spendFamily: WrappedFamily;
      readonly spendShare: number;
    };
  };
  readonly machines?: WrappedMachines;
  readonly title: WrappedTitle;
}

interface Span {
  readonly startedAt: number;
  readonly endedAt: number;
}

interface Turn extends Span {
  readonly threadId: string;
  readonly mayHidePrompts: boolean;
}

interface Sent {
  readonly threadId: string;
  readonly sentAt: number;
  readonly typed: boolean;
  readonly family: WrappedFamily;
  readonly model: WrappedModel | undefined;
}

interface Prompt extends Sent {
  readonly day: string;
  readonly hour: number;
}

interface Task {
  readonly threadId: string;
  readonly endedAt: number;
  readonly from: WrappedModel | undefined;
  readonly to: WrappedModel | undefined;
}

interface SpendItem {
  readonly comparedUsd: number | undefined;
  readonly threadId: string;
  readonly model: WrappedModel | undefined;
  readonly usd: number;
}

interface Period {
  readonly start: string;
  readonly prompts: ReadonlyArray<Prompt>;
  readonly days: ReadonlyMap<string, ReadonlyArray<Prompt>>;
  readonly enough: boolean;
}

const PERIOD_LIMITS = {
  month: { prompts: 20, activeDays: 10 },
  week: { prompts: 8, activeDays: 3 },
  day: { prompts: 3, activeDays: 1 },
} as const satisfies Record<WrappedUnit, { prompts: number; activeDays: number }>;

const formatIsoDateUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (day: string, days: number) => formatIsoDateUtc(Date.parse(day) + days * DAY_MS);
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
/** 0 is Monday. */
const weekday = (day: string) => (new Date(Date.parse(day)).getUTCDay() + 6) % 7;

function formatUsageDay(formatter: Intl.DateTimeFormat, at: number): string {
  const parts = formatter.formatToParts(at);
  const year = parts.find((part) => part.type === "year")!.value;
  const month = parts.find((part) => part.type === "month")!.value;
  const day = parts.find((part) => part.type === "day")!.value;
  return `${year}-${month}-${day}`;
}

const cutoffPercent = (index: number, count: number) => 50 * (0.1 / 50) ** (index / (count - 1));

function topPercent(
  value: number,
  cutoffs: ReadonlyArray<number>,
  scale: "log" | "linear" = "log",
): number | null {
  const index = cutoffs.findLastIndex((cutoff) => value >= cutoff);
  if (index < 0) return null;
  const from = cutoffs[index]!;
  const to = cutoffs[index + 1];
  const percent = cutoffPercent(index, cutoffs.length);
  if (to === undefined) return percent;
  const next = cutoffPercent(index + 1, cutoffs.length);
  return scale === "linear"
    ? percent + ((next - percent) * (value - from)) / (to - from)
    : percent * (next / percent) ** (Math.log(value / from) / Math.log(to / from));
}

const periodStart = (day: string, unit: WrappedUnit) =>
  unit === "month" ? `${day.slice(0, 7)}-01` : unit === "week" ? addDays(day, -weekday(day)) : day;

const nextPeriod = (start: string, unit: WrappedUnit) =>
  unit === "month"
    ? periodStart(addDays(start, 31), unit)
    : addDays(start, unit === "week" ? 7 : 1);

function periodStarts(first: string, last: string, unit: WrappedUnit): ReadonlyArray<string> {
  const starts: string[] = [];
  const end = periodStart(last, unit);
  for (let start = periodStart(first, unit); start <= end; start = nextPeriod(start, unit)) {
    starts.push(start);
  }
  return starts;
}

function groupBy<T, K>(items: ReadonlyArray<T>, keyFn: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const item of items) {
    const key = keyFn(item);
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  }
  return map;
}

function splitPeriods(prompts: ReadonlyArray<Prompt>, unit: WrappedUnit): ReadonlyArray<Period> {
  const first = prompts[0];
  const last = prompts.at(-1);
  if (!first || !last) return [];
  const byStart = groupBy(prompts, (prompt) => periodStart(prompt.day, unit));
  const periods = periodStarts(first.day, last.day, unit).map((start): Period => {
    const list = byStart.get(start) ?? [];
    return {
      start,
      prompts: list,
      days: groupBy(list, (prompt) => prompt.day),
      enough: list.length >= PERIOD_LIMITS[unit].prompts,
    };
  });
  const firstEnough = periods.findIndex((period) => period.enough);
  if (firstEnough < 0) return [];
  return periods.slice(firstEnough, periods.findLastIndex((period) => period.enough) + 1);
}

function trend(periods: ReadonlyArray<Period>, unit: WrappedUnit): WrappedTrend | undefined {
  const round = Math.round;
  const bars = periods.map((period) => {
    const value = period.enough ? period.prompts.length / period.days.size : null;
    return {
      start: period.start,
      value,
      named: value !== null && period.days.size >= PERIOD_LIMITS[unit].activeDays,
    };
  });
  const candidates = bars.filter((bar) => bar.named);
  if (candidates.length < 3) return undefined;
  const peak = candidates.reduce((top, bar) => (bar.value! > top.value! ? bar : top));
  const shown = bars.map((bar) =>
    bar.value !== null && bar.value > peak.value! ? { ...bar, value: null } : bar,
  );
  const firstVal = shown.findIndex((bar) => bar.value !== null);
  if (firstVal < 0) return undefined;
  const drawn = shown.slice(firstVal, shown.findLastIndex((bar) => bar.value !== null) + 1);
  const oldest = drawn.findIndex((bar) => bar.named);
  const latest = drawn.findLastIndex((bar) => bar.named);
  if (oldest < 0 || latest < 0) return undefined;
  const from = drawn[oldest]!.value!;
  const to = drawn[latest]!.value!;
  if (from === 0) return undefined;
  const changed =
    unit !== "day" && round(from) !== round(to) && (to / from >= 1.5 || to / from <= 0.67);
  const tied = drawn.filter((bar) => bar.value !== null && round(bar.value) === round(peak.value!));
  if (!changed && tied.length > 1) return undefined;
  return {
    bars: drawn.map(({ start, value }) => ({ start, value })),
    peak: drawn.findIndex((bar) => bar.start === peak.start),
    latest,
    changedFrom: changed ? oldest : null,
  };
}

function busiestMoment(spans: ReadonlyArray<Span>): WrappedReport["peak"] {
  const events = spans
    .flatMap((span) => [
      { at: span.startedAt, change: 1 },
      { at: span.endedAt, change: -1 },
    ])
    .sort((a, b) => a.at - b.at || a.change - b.change);
  let open = 0;
  let most = 0;
  let peakAt = 0;
  for (const { at, change } of events) {
    open += change;
    if (open > most) {
      most = open;
      peakAt = at;
    }
  }
  if (most === 0) return undefined;
  return {
    at: peakAt,
    spans: spans
      .filter((span) => span.startedAt <= peakAt && span.endedAt > peakAt)
      .map(({ startedAt, endedAt }) => ({ startedAt, endedAt }))
      .sort((a, b) => a.startedAt - b.startedAt),
  };
}

const workingRuns = (turns: ReadonlyArray<Turn>) =>
  turns.filter(
    ({ startedAt, endedAt }) =>
      endedAt > startedAt && endedAt - startedAt <= LONGEST_WORKING_RUN_HOURS * HOUR_MS,
  );

function busiestBreak(
  prompts: ReadonlyArray<Sent>,
  turns: ReadonlyArray<Turn>,
): WrappedReport["away"] {
  let best: WrappedReport["away"];
  for (let index = 1; index < prompts.length; index += 1) {
    const startedAt = prompts[index - 1]!.sentAt;
    const endedAt = prompts[index]!.sentAt;
    const length = (endedAt - startedAt) / HOUR_MS;
    if (length < BREAK_HOURS.least || length > BREAK_HOURS.most) continue;
    const during = turns.filter((turn) => turn.endedAt > startedAt && turn.startedAt < endedAt);
    if (during.some((run) => run.mayHidePrompts)) continue;
    const spans = workingRuns(during)
      .map((run) => ({
        startedAt: Math.max(run.startedAt, startedAt),
        endedAt: Math.min(run.endedAt, endedAt),
        threadId: run.threadId,
      }))
      .sort((a, b) => a.startedAt - b.startedAt);
    const agentHours =
      spans.reduce((total, span) => total + span.endedAt - span.startedAt, 0) / HOUR_MS;
    if (agentHours > length && agentHours > (best?.agentHours ?? 0)) {
      best = { startedAt, endedAt, agentHours, spans };
    }
  }
  return best;
}

function daysOf(from: number, to: number, dayOf: (at: number) => string) {
  const quarterMs = HOUR_MS / 4;
  const days: Array<{ readonly day: string; readonly endsAt: number }> = [];
  for (let at = from; at < to; at = days.at(-1)!.endsAt) {
    const day = dayOf(at);
    let same = Math.floor(at / quarterMs);
    let next = same + 101;
    while (next - same > 1) {
      const middle = Math.floor((same + next) / 2);
      if (dayOf(middle * quarterMs) === day) same = middle;
      else next = middle;
    }
    days.push({ day, endsAt: next * quarterMs });
  }
  return days;
}

function busiestWorkday(
  runs: ReadonlyArray<Turn>,
  dayOf: (at: number) => string,
): WrappedReport["workday"] {
  if (runs.length === 0) return undefined;
  const first = runs.reduce((least, { startedAt }) => Math.min(least, startedAt), Infinity);
  const last = runs.reduce((most, { endedAt }) => Math.max(most, endedAt), 0);
  if (!Number.isFinite(first) || last <= first) return undefined;
  const days = daysOf(first, last, dayOf).map((day) => ({
    ...day,
    agentHours: 0,
    threads: new Map<string, number>(),
  }));
  for (const { threadId, startedAt, endedAt } of runs) {
    let from = startedAt;
    for (const entry of days) {
      if (from >= endedAt) break;
      if (from >= entry.endsAt) continue;
      const to = Math.min(endedAt, entry.endsAt);
      const hours = (to - from) / HOUR_MS;
      entry.agentHours += hours;
      entry.threads.set(threadId, (entry.threads.get(threadId) ?? 0) + hours);
      from = to;
    }
  }
  const best = days.reduce<(typeof days)[number] | undefined>(
    (top, entry) => (entry.agentHours > (top?.agentHours ?? 0) ? entry : top),
    undefined,
  );
  if (!best || Math.round(best.agentHours) <= 24) return undefined;
  return {
    day: best.day,
    agentHours: best.agentHours,
    threads: Array.from(best.threads, ([threadId, hours]) => ({ threadId, hours })).sort(
      (a, b) => b.hours - a.hours,
    ),
  };
}

const launchId = ({ name, family }: WrappedModel) => {
  const id = name.toLowerCase().replaceAll(" ", "-");
  return family === "claude" ? `claude-${id.replaceAll(".", "-")}` : id;
};

function launches(prompts: ReadonlyArray<Sent>): WrappedReport["launches"] {
  const tried = new Map<string, { readonly model: WrappedModel; readonly triedAt: number }>();
  let knownFrom = Infinity;
  for (const { model, sentAt } of prompts) {
    if (model === undefined) continue;
    knownFrom = Math.min(knownFrom, sentAt);
    const id = launchId(model);
    if (!tried.has(id)) tried.set(id, { model, triedAt: sentAt });
  }
  const list = Object.entries(EVERYONE.launched)
    .flatMap(([id, hour]) => {
      const first = tried.get(id);
      const launchedAt = Date.parse(`${hour}:00:00.000Z`);
      return first && launchedAt >= knownFrom && first.triedAt >= launchedAt
        ? [{ ...first, launchedAt }]
        : [];
    })
    .sort((a, b) => a.triedAt - a.launchedAt - (b.triedAt - b.launchedAt));
  const quickest = list[0];
  return list.length >= 2 && quickest!.triedAt - quickest!.launchedAt <= QUICK_TRY_HOURS * HOUR_MS
    ? list
    : undefined;
}

function familyShares(
  periods: ReadonlyArray<Period>,
  unit: WrappedUnit,
): WrappedReport["families"] {
  if (periods.filter((period) => period.enough).length < (unit === "month" ? 2 : 3)) {
    return undefined;
  }
  return periods.map(({ start, prompts, enough }) => ({
    start,
    shares: enough
      ? Object.fromEntries(
          Array.from(
            groupBy(prompts, (prompt) => prompt.family),
            ([family, list]) => [family, list.length / prompts.length],
          ),
        )
      : null,
  }));
}

type ModelPrompt = Prompt & { readonly model: WrappedModel };

function mainModel(prompts: ReadonlyArray<ModelPrompt>): WrappedReport["mainModel"] {
  const days = Array.from(
    groupBy(prompts, (prompt) => prompt.day),
    ([day, list]) => {
      const [top] = Array.from(groupBy(list, (prompt) => modelKey(prompt.model)).values()).sort(
        (a, b) => b.length - a.length,
      );
      return { day, model: top![0]!.model };
    },
  );
  const ranking = Array.from(groupBy(days, (entry) => modelKey(entry.model)).values(), (list) => ({
    model: list[0]!.model,
    days: list.length,
  })).sort((a, b) => b.days - a.days);
  if (days.length < 5 || ranking.length < 2) return undefined;
  return { days: days.map(({ day, model }) => ({ day, model: modelKey(model) })), ranking };
}

function handoffs(
  tasks: ReadonlyArray<Task>,
): WrappedReport["handoffs"] {
  const between = tasks.flatMap(({ from, to }) =>
    from && to && modelKey(from) !== modelKey(to) ? [{ from, to }] : [],
  );
  if (between.length < 50) return undefined;
  return Array.from(
    groupBy(between, ({ from, to }) => `${modelKey(from)}\n${modelKey(to)}`).values(),
    (list) => ({
      from: list[0]!.from,
      to: list[0]!.to,
      tasks: list.length,
    }),
  )
    .sort((a, b) => b.tasks - a.tasks)
    .filter((pair) => pair.tasks >= between.length * 0.02)
    .slice(0, 10);
}

function hoursOfDay(prompts: ReadonlyArray<Prompt>): WrappedReport["hours"] {
  const hours = Array.from({ length: 24 }, () => 0);
  for (const prompt of prompts) hours[prompt.hour]! += 1;
  const at = (hour: number) => hours[hour % 24]!;
  const quietBelow = prompts.length / 24 / 4;
  let quiet = { from: 0, length: 0 };
  for (let from = 0; from < 24; from += 1) {
    let length = 0;
    while (length < 24 && at(from + length) < quietBelow) length += 1;
    if (length > quiet.length) quiet = { from, length };
  }
  if (prompts.length < 100) return undefined;
  return {
    prompts: hours,
    busiest: hours.indexOf(Math.max(...hours)),
    ...(quiet.length < 3 ? {} : { quiet }),
  };
}

function mergeHistories(histories: ReadonlyArray<WrappedHistory>) {
  const prompts: Sent[] = [];
  const byIdentity = new Map<string, number>();
  const children = new Set<string>();
  const turns: Turn[] = [];
  const tasks: Task[] = [];
  const spendByKey = new Map<string, SpendItem>();
  const spendByThreadDay = new Map<string, { readonly dayMs: number; readonly usd: number }>();
  let spendSince = Infinity;
  const dedupe = histories.length > 1;
  const seen = dedupe ? new Set<string>() : null;
  for (const history of histories) {
    const own = dedupe ? new Set<string>() : null;
    const isNew = (...parts: ReadonlyArray<string | number>) => {
      if (!seen || !own) return true;
      const key = parts.join(" ");
      own.add(key);
      return !seen.has(key);
    };
    const thread = (index: number) => history.threads[index] ?? "";
    const models = history.models.map(m => m.id ? m : { ...m, name: wrappedModelName(m.name) });
    const model = (index: number | undefined) => (index === undefined ? undefined : models[index]);
    for (const { key, t, at, f, m, untyped } of history.prompts) {
      if (key) {
        const index = byIdentity.get(key);
        if (index !== undefined) {
          const prior = prompts[index]!;
          if (!prior.model && model(m)) prompts[index] = { ...prior, model: model(m), family: f };
          continue;
        }
        byIdentity.set(key, prompts.length);
      } else if (!isNew("prompt", thread(t), at)) continue;
      prompts.push({
        threadId: thread(t),
        sentAt: at,
        family: f,
        model: model(m),
        typed: untyped !== 1,
      });
    }
    for (const [t, startedAt, endedAt] of history.turns) {
      if (isNew("turn", thread(t), startedAt, endedAt)) {
        const mayHidePrompts = history.fromThreads === 1;
        turns.push({ threadId: thread(t), startedAt, endedAt, mayHidePrompts });
      }
    }
    for (const { t, at, from, to, child } of history.tasks) {
      if (child) {
        if (children.has(child)) continue;
        children.add(child);
      } else if (!isNew("task", thread(t), at)) continue;
      tasks.push({ threadId: thread(t), endedAt: at, from: model(from), to: model(to) });
    }
    if (history.spend) {
      if (history.spend.since > 0 && history.spend.since < spendSince) {
        spendSince = history.spend.since;
      }
      for (const item of history.spend.items) {
        if (item.usd <= 0) continue;
        const threadId = thread(item.t);
        const named = model(item.m);
        const key = `${threadId}\n${named ? modelKey(named) : ""}\n${item.d ?? ""}`;
        const existing = spendByKey.get(key);
        if (!existing || item.usd > existing.usd) {
          spendByKey.set(key, { threadId, model: named, usd: item.usd, comparedUsd: item.comparedUsd });
        }
      }
      for (const [t, dayMs, usd] of history.spend.byDay ?? []) {
        const key = `${thread(t)}\n${dayMs}`;
        const existing = spendByThreadDay.get(key);
        if (!existing || usd > existing.usd) {
          spendByThreadDay.set(key, { dayMs, usd });
        }
      }
    }
    if (seen && own) {
      for (const key of own) seen.add(key);
    }
  }
  return {
    prompts: prompts.sort((a, b) => a.sentAt - b.sentAt),
    turns,
    tasks,
    spend: Array.from(spendByKey.values()),
    spendByDay: Array.from(spendByThreadDay.values()),
    spendSince: Number.isFinite(spendSince) ? spendSince : null,
  };
}

const MIN_SPEND_USD = 20;

function spendReport(
  items: ReadonlyArray<SpendItem>,
  byDay: ReadonlyArray<{ readonly dayMs: number; readonly usd: number }>,
  sinceAt: number | null,
  prompts: ReadonlyArray<Prompt>,
  dayOf: (at: number) => string,
): WrappedReport["spend"] {
  if (sinceAt === null || items.length === 0) return undefined;
  let totalUsd = 0;
  let unlistedUsd = 0;
  const byModel = new Map<string, { model: WrappedModel; usd: number }>();
  const byFamily = new Map<WrappedFamily, number>();
  for (const item of items) {
    totalUsd += item.usd;
    if (!item.model) {
      unlistedUsd += item.usd;
      continue;
    }
    const existing = byModel.get(modelKey(item.model));
    if (existing) existing.usd += item.usd;
    else byModel.set(modelKey(item.model), { model: item.model, usd: item.usd });
    byFamily.set(item.model.family, (byFamily.get(item.model.family) ?? 0) + item.usd);
  }
  if (totalUsd < MIN_SPEND_USD) return undefined;
  const sorted = Array.from(byModel.values()).sort((a, b) => b.usd - a.usd);
  const topModels = sorted.slice(0, 3);
  const restUsd = sorted.slice(3).reduce((sum, entry) => sum + entry.usd, unlistedUsd);

  const windowPrompts = prompts.filter((prompt) => prompt.sentAt >= sinceAt);
  const [topPromptFamily] = Array.from(
    groupBy(windowPrompts, (prompt) => prompt.family),
    ([family, list]) => ({ family, count: list.length }),
  ).sort((a, b) => b.count - a.count);
  const [topSpendFamily] = Array.from(byFamily, ([family, usd]) => ({ family, usd })).sort(
    (a, b) => b.usd - a.usd,
  );
  const spendShare = topSpendFamily ? topSpendFamily.usd / totalUsd : 0;
  const contrast =
    topPromptFamily &&
    topSpendFamily &&
    topPromptFamily.family !== topSpendFamily.family &&
    topPromptFamily.family !== "other" &&
    topSpendFamily.family !== "other" &&
    spendShare >= 0.55
      ? {
          promptFamily: topPromptFamily.family,
          spendFamily: topSpendFamily.family,
          spendShare,
        }
      : undefined;

  const dailySpend = new Map<string, number>();
  for (const { dayMs, usd } of byDay) {
    const day = formatIsoDateUtc(dayMs);
    dailySpend.set(day, (dailySpend.get(day) ?? 0) + usd);
  }
  const [peakDayEntry] = Array.from(dailySpend, ([day, usd]) => ({ day, usd })).sort(
    (a, b) => b.usd - a.usd,
  );
  const peakDay = peakDayEntry && peakDayEntry.usd >= 1 ? peakDayEntry : undefined;

  const recentUsd = items.every(item => item.comparedUsd !== undefined)
    ? items.reduce((sum, item) => sum + item.comparedUsd!, 0)
    : byDay.reduce((sum, row) => sum + (inComparison(row.dayMs) ? row.usd : 0), 0);
  const place = topPercent(recentUsd, EVERYONE.stats.spend);

  return {
    since: dayOf(sinceAt),
    until: Array.from(dailySpend.keys()).reduce((a, b) => (b > a ? b : a), dayOf(sinceAt)),
    recentUsd,
    ...(place !== null && place <= 10 ? { topPercent: place } : {}),
    totalUsd,
    models: topModels,
    restUsd,
    ...(peakDay ? { peakDay } : {}),
    ...(contrast ? { contrast } : {}),
  };
}



function supportedTimeZone(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}

export function buildWrappedReport(
  histories: ReadonlyArray<WrappedHistory>,
  systemTimeZone: string,
  sources?: ReadonlyArray<WrappedMachinePayload>,
): WrappedReport {
  const history = mergeHistories(histories);
  const timeZone = supportedTimeZone(histories[0]?.timeZone ?? systemTimeZone);
  const dayFormat = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const hourFormat = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    hourCycle: "h23",
  });
  const QUARTER_HOUR_MS = 900_000;
  const bucketCache = new Map<number, { readonly day: string; readonly hour: number }>();
  const localOf = (at: number) => {
    const bucket = Math.floor(at / QUARTER_HOUR_MS);
    const hit = bucketCache.get(bucket);
    if (hit !== undefined) return hit;
    const hour = Number(hourFormat.format(at));
    const entry = { day: formatUsageDay(dayFormat, at), hour };
    bucketCache.set(bucket, entry);
    return entry;
  };
  const dayOf = (at: number) => localOf(at).day;
  const all = history.prompts.map((prompt) => {
    const { day, hour } = localOf(prompt.sentAt);
    return { ...prompt, day, hour };
  });

  const prompts = all.filter(prompt => prompt.typed);
  const first = prompts[0];
  const last = prompts.at(-1);
  const ownThreads = new Set(prompts.map((prompt) => prompt.threadId));
  const withModel = prompts.flatMap((prompt): ModelPrompt[] =>
    prompt.model === undefined ? [] : [{ ...prompt, model: prompt.model }],
  );

  const activeDays = first ? daysBetween(first.day, last!.day) + 1 : 0;
  const unit: WrappedUnit = activeDays > 84 ? "month" : activeDays > 14 ? "week" : "day";

  const comparedTurns = history.turns.filter((turn) => inComparison(turn.endedAt));
  const peak = busiestMoment(history.turns);
  const peakAgents = peak?.spans.length ?? 0;

  const base: WrappedReport = {
    year: WRAPPED_YEAR,
    comparedFrom: formatIsoDateUtc(COMPARED_FROM_MS),
    comparedTo: formatIsoDateUtc(COMPARED_UNTIL_MS - 1),
    unit,
    since: first?.day ?? null,
    prompts: prompts.length,
    promptModels: Array.from(groupBy(prompts, p => p.model ? modelKey(p.model) : ""),
      ([id, rows]) => ({ ...(id ? { id } : {}), name: rows[0]!.model?.name ?? "Unknown", count: rows.length })).sort((a, b) => b.count - a.count),
    promptsByAgent: Array.from(groupBy(prompts,
      p => p.threadId.split(":")[0]!.replace(/^antigravity-cli$/, "antigravity")),
      ([agent, items]) => ({ agent, count: items.length })).sort((a, b) => b.count - a.count),
    conversations: ownThreads.size,
    delegations: history.tasks.length,
    delegationsByAgent: Array.from(groupBy(history.tasks,
      task => task.threadId.split(":")[0]!.replace(/^antigravity-cli$/, "antigravity")),
      ([agent, events]) => ({ agent, count: events.length })).sort((a, b) => b.count - a.count),
    daily: Array.from(
      groupBy(prompts, (prompt) => prompt.day),
      ([day, list]) => ({ day, prompts: list.length }),
    ),
    peakAgents,
    rankings: [],
    title: "regular",
  };
  if (!first || prompts.length < WRAPPED_MIN_PROMPTS) return base;

  const periods = splitPeriods(prompts, unit);
  // T3's cutoffs use 06:00 activity days and coalesce rapid inputs only for busiest day.
  const compared = all.filter(p => inComparison(p.sentAt)).map(p => ({
    ...p, day: p.hour < 6 ? addDays(p.day, -1) : p.day,
  }));
  const lastSent = new Map<string, number>();
  const comparisonInputs = compared.filter(p => {
    if (!p.typed) return false;
    const gap = p.sentAt - (lastSent.get(p.threadId) ?? 0);
    lastSent.set(p.threadId, p.sentAt);
    return gap >= 2_000;
  });

  const rankings: Array<WrappedReport["rankings"][number]> = [];
  const rank = (stat: WrappedRanking, key: EveryoneStat, value: number, day?: string) => {
    const cutoffs = EVERYONE.stats[key];
    const percent = topPercent(value, cutoffs);
    if (percent === null || percent > 10) return;
    rankings.push({
      stat,
      value,
      ...(day ? { day } : {}),
      typical: cutoffs[0]!,
      topPercent: percent,
    });
  };
  rank("agentsAtOnce", "agentsAtOnce", busiestMoment(comparedTurns)?.spans.length ?? 0);
  rank(
    "tasksHandedOff",
    "handoffs",
    history.tasks.filter((task) => inComparison(task.endedAt)).length,
  );
  const [busiest, second] = Array.from(
    groupBy(
      comparisonInputs,
      (prompt) => prompt.day,
    ),
  ).sort((a, b) => b[1].length - a[1].length);
  if (busiest && busiest[1].length !== second?.[1].length) {
    rank("busiestDay", "busiestDay", busiest[1].length, busiest[0]);
  }
  if (compared.length >= 50) {
    const share = (matches: (prompt: (typeof compared)[number]) => boolean) =>
      compared.filter(matches).length / compared.length;
    const agentMinutes = comparedTurns.reduce(
      (total, turn) => total + Math.min(turn.endedAt - turn.startedAt, DAY_MS) / 60_000,
      0,
    );
    rank("agentMinutesPerPrompt", "agentMinutesPerPrompt", agentMinutes / compared.length);
    rank("nightPrompts", "night", share(({ hour }) => hour < 5));
    rank("earlyPrompts", "early", share(({ hour }) => hour >= 5 && hour < 9));
    rank("weekendPrompts", "weekend", share(({ day }) => weekday(day) >= 5));
  }

  const [longest] = Array.from(groupBy(prompts, (prompt) => prompt.threadId)).sort(
    (a, b) => b[1].length - a[1].length,
  );
  rankings.sort((a, b) => a.topPercent - b.topPercent);
  const runs = workingRuns(history.turns);
  const families = new Set(prompts.map((prompt) => prompt.family));
  const hours = hoursOfDay(prompts);
  const machines = sources ? wrappedMachines(sources) : undefined;

  const optional = {
    peak,
    longestThread:
      longest && longest[1].length >= LONG_THREAD_PROMPTS
        ? {
            threadId: longest[0],
            prompts: longest[1].length,
            days: Array.from(
              groupBy(longest[1], (prompt) => prompt.day),
              ([day, sent]) => ({ day, prompts: sent.length }),
            ),
          }
        : undefined,
    away: busiestBreak(all, history.turns),
    workday: busiestWorkday(runs, dayOf),
    launches: launches(prompts),
    spend: spendReport(
      history.spend,
      history.spendByDay,
      history.spendSince,
      prompts,
      dayOf,
    ),
    machines,
    families: familyShares(periods, unit),
    mainModel: mainModel(withModel),
    handoffs: handoffs(history.tasks),
    promptsPerDay: trend(periods, unit),
    hours,
  };
  return {
    ...base,
    rankings,
    title: rankings[0]
      ? RANKING_TITLE[rankings[0].stat]
      : families.size >= 3
        ? "freeAgent"
        : "regular",
    ...(Object.fromEntries(
      Object.entries(optional).filter(([, value]) => value !== undefined),
    ) as Partial<WrappedReport>),
  };
}
