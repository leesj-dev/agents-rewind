import type { WrappedMachine, WrappedMachinePayload, WrappedMachines, WrappedSpendItem } from "./types.ts";

/** A mirrored thread/model belongs to the machine with the most recorded spend. */
function usageClaims(sources: ReadonlyArray<WrappedMachinePayload>) {
  const claims = new Map<string, WrappedSpendItem & { machineId: string }>();
  for (const source of sources) {
    const { threads, models, spend } = source.history;
    for (const item of spend?.items ?? []) {
      const { t, m, d = "", usd } = item;
      const key = `${threads[t]}\n${m === undefined ? "" : models[m]?.id ?? models[m]?.name}\n${d}`;
      const existing = claims.get(key);
      if (!existing || usd > existing.usd || (usd === existing.usd && (item.tokens ?? 0) > (existing.tokens ?? 0))) {
        claims.set(key, { machineId: source.id, ...item });
      }
    }
  }

  return claims;
}

export function usageByClient(sources: ReadonlyArray<WrappedMachinePayload>) {
  const rows = new Map<string, { client: string; tokens: number | null; usd: number; unpriced: number }>();
  for (const item of usageClaims(sources).values()) {
    const client = item.d ?? "unknown";
    const row = rows.get(client) ?? { client, tokens: 0, usd: 0, unpriced: 0 };
    row.usd += item.usd;
    row.tokens = row.tokens === null || item.tokens === undefined ? null : row.tokens + item.tokens;
    row.unpriced += item.unpriced ?? 0;
    rows.set(client, row);
  }
  return [...rows.values()].sort((a, b) => b.usd - a.usd || a.client.localeCompare(b.client));
}

export function wrappedMachines(
  sources: ReadonlyArray<WrappedMachinePayload>,
): WrappedMachines | undefined {
  const claims = usageClaims(sources);
  const byMachine = new Map<string, number>();
  for (const { machineId, usd } of claims.values()) {
    byMachine.set(machineId, (byMachine.get(machineId) ?? 0) + usd);
  }

  const list: WrappedMachine[] = [...new Map(sources.map(s => [s.id, s])).values()]
    .map((source) => ({
      id: source.id,
      label: source.label,
      kind: source.kind,
      usd: Math.round((byMachine.get(source.id) ?? 0) * 100) / 100,
    }))
    .filter((machine) => machine.usd > 0)
    .sort((a, b) => b.usd - a.usd || a.label.localeCompare(b.label));

  const usd = Math.round(list.reduce((total, machine) => total + machine.usd, 0) * 100) / 100;
  if (list.length === 0 || usd < 20) return undefined;

  return { list, usd };
}
