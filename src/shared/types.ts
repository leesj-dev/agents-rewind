/** Who made a model, or for other labs' models the provider that ran it. */
export type WrappedFamily =
  | "claude"
  | "codex"
  | "gemini"
  | "cursor"
  | "opencode"
  | "kiro"
  | "muse"
  | "pi"
  | "fx"
  | "other";

export interface WrappedModel {
  /** Older exports only have a display name. */
  readonly id?: string;
  readonly name: string;
  readonly family: WrappedFamily;
}

export function modelKey(model: WrappedModel): string {
  return model.id ?? model.name;
}

export type EnvironmentMachineKind =
  | "laptop"
  | "desktop"
  | "mac-mini"
  | "mac-studio"
  | "server"
  | "cloud"
  | "linux";

export interface WrappedPromptEvent {
  readonly key?: string;
  readonly t: number;
  readonly at: number;
  readonly f: WrappedFamily;
  readonly m?: number | undefined;
  /** Set for answers to agents and slash commands, which only count in comparisons. */
  readonly untyped?: 1 | undefined;
}

export interface WrappedTaskEvent {
  /** Stable child identity for deduplication, absent on older exports. */
  readonly child?: string;
  readonly t: number;
  readonly at: number;
  readonly from?: number | undefined;
  readonly to?: number | undefined;
}

export interface WrappedSpendItem {
  readonly t: number;
  readonly m?: number | undefined;
  readonly d?: string | undefined;
  readonly tokens?: number;
  readonly unpriced?: number;
  readonly comparedUsd?: number;
  readonly usd: number;
}

export interface WrappedSpend {
  readonly since: number;
  readonly items: ReadonlyArray<WrappedSpendItem>;
  /** Thread index, local calendar date encoded at UTC midnight, and USD. */
  readonly byDay?: ReadonlyArray<readonly [number, number, number]> | undefined;
}

/**
 * When things happened on one machine in the Wrapped year. Peaks, medians and shares cannot be
 * combined from finished numbers, so machines send times and the client counts once.
 */
export interface WrappedHistory {
  readonly timeZone?: string;
  readonly threads: ReadonlyArray<string>;
  readonly models: ReadonlyArray<WrappedModel>;
  /** Everything the user sent, oldest first. */
  readonly prompts: ReadonlyArray<WrappedPromptEvent>;
  /** Thread index, start and end of every agent turn. */
  readonly turns: ReadonlyArray<readonly [number, number, number]>;
  /** Tasks agents handed to other agents. */
  readonly tasks: ReadonlyArray<WrappedTaskEvent>;
  readonly spend?: WrappedSpend | undefined;
  readonly fromThreads?: 1 | undefined;
  readonly namesRetired?: 1 | undefined;
}

/** One machine's collected payload (local or fetched via SSH). */
export interface WrappedMachinePayload {
  readonly id: string;
  readonly label: string;
  readonly kind: EnvironmentMachineKind;
  readonly history: WrappedHistory;
  readonly threadTitles?: Readonly<Record<string, string>> | undefined;
  readonly stats?: {
    readonly providers: Readonly<Record<string, { readonly sessions: number; readonly prompts: number }>>;
    readonly durationMs: number;
    readonly clientNames?: Readonly<Record<string, string>>;
    readonly warnings?: readonly string[];
  } | undefined;
}

export interface WrappedMachine {
  readonly id: string;
  readonly label: string;
  readonly kind: EnvironmentMachineKind;
  /** API-price USD of all local agents on this machine. */
  readonly usd: number;
}

export interface WrappedMachines {
  /** Most first. */
  readonly list: ReadonlyArray<WrappedMachine>;
  readonly usd: number;
}
