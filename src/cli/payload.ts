import type { WrappedMachinePayload } from "../shared/types.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Rejects files and SSH output that the report could not read. */
export function parsePayload(value: unknown): WrappedMachinePayload {
  const history = isRecord(value) ? value.history : undefined;
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.label !== "string" ||
    !isRecord(history) ||
    !["threads", "models", "prompts", "turns", "tasks"].every((key) => Array.isArray(history[key])) ||
    (history.spend !== undefined && !(isRecord(history.spend) && Array.isArray(history.spend.items)))
  ) {
    throw new Error("Not an Agents Rewind export");
  }
  return value as unknown as WrappedMachinePayload;
}
