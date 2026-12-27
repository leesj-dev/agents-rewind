import { useEffect, useState } from "react";

import type { WrappedMachinePayload } from "../shared/types.ts";
import { buildWrappedReport, WRAPPED_MIN_PROMPTS, type WrappedReport } from "../shared/wrappedReport.ts";
import { Button } from "./components/Button.tsx";
import { ENDING } from "./wrapped/slides.tsx";
import { cssVars } from "./wrapped/stage.tsx";
import { WrappedStory } from "./wrapped/WrappedStory.tsx";

interface MachineStatus {
  readonly id: string;
  readonly label: string;
  readonly status: "ready" | "failed";
}

interface WrappedApiResponse {
  readonly machines: ReadonlyArray<WrappedMachinePayload>;
  readonly statuses: ReadonlyArray<MachineStatus>;
}

const START_CSS = `
.wr-mark{animation:wrMark 720ms cubic-bezier(.22,1,.36,1) both}
.wr-mirror{animation:wrMirror 720ms cubic-bezier(.22,1,.36,1) both}
@keyframes wrMark{from{transform:translate3d(0,100%,0)}to{transform:translate3d(0,0,0)}}
@keyframes wrMirror{from{transform:translate3d(0,-100%,0) scaleY(-1)}to{transform:translate3d(0,0,0) scaleY(-1)}}
@media (prefers-reduced-motion:reduce){.wr-mark,.wr-mirror{animation-duration:1ms}}
`;

function Wordmark({ className }: { readonly className: string }) {
  return (
    <div
      aria-hidden="true"
      className={`font-bold tracking-[-0.065em] leading-[0.82] select-none ${className}`}
      style={{ fontSize: "clamp(112px, min(22vw, 30vh), 340px)" }}
    >
      2026
    </div>
  );
}

export function WrappedApp() {
  const [data, setData] = useState<WrappedApiResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [playing, setPlaying] = useState<{
    readonly report: WrappedReport;
    readonly threadTitles: Readonly<Record<string, string>>;
  } | null>(null);

  const load = async (refresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/wrapped", { method: refresh ? "POST" : "GET" });
      if (!res.ok) throw new Error(`Server returned ${res.status}`);
      const json = (await res.json()) as WrappedApiResponse;
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load wrapped data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const report =
    data && data.machines.length > 0
      ? buildWrappedReport(
          data.machines.map((m) => m.history),
          Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
          data.machines,
        )
      : null;

  const threadTitles: Record<string, string> = {};
  for (const machine of data?.machines ?? []) {
    Object.assign(threadTitles, machine.threadTitles ?? {});
  }

  const canStart = report !== null && report.prompts >= WRAPPED_MIN_PROMPTS;
  const isTooFew = !loading && report !== null && report.prompts < WRAPPED_MIN_PROMPTS;

  const start = () => {
    if (!canStart || !report) return;
    setPlaying({ report, threadTitles });
  };

  useEffect(() => {
    if (playing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Enter" && canStart && !(event.target as Element).closest("button")) {
        start();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (playing) {
    return (
      <div className="fixed inset-0 z-50">
        <WrappedStory
          report={playing.report}
          threadTitles={playing.threadTitles}
          appearance="dark"
          onClose={() => setPlaying(null)}
        />
      </div>
    );
  }

  const machines = data?.statuses.map((m) => (
    <p key={m.id} className={`leading-snug font-semibold ${m.status === "failed" ? "opacity-65" : ""}`}>
      {m.label}
      {m.status === "failed" ? " · could not be read" : null}
    </p>
  ));

  return (
    <div
      className="fixed inset-0 overflow-hidden px-[clamp(24px,4.4vw,88px)] font-sans"
      style={{
        background: ENDING.bg,
        color: ENDING.ink,
        ...cssVars({
          "--contrast-foreground": ENDING.ink,
          "--contrast-accent": "rgba(28,16,54,.1)",
          "--primary": ENDING.accent,
          "--contrast-primary-foreground": "#FFFFFF",
          "--primary-foreground": "#FFFFFF",
        }),
      }}
    >
      <style>{START_CSS}</style>
      <h1 className="-ml-[0.03em] max-w-[11em] pt-[clamp(34px,7vh,80px)] text-[clamp(40px,min(8.2vw,15vh),150px)] leading-none font-bold tracking-[-0.05em] text-balance">
        {error ? "Could not read history." : isTooFew ? "Not enough prompts." : "Your year in agents."}
      </h1>
      <div className="absolute inset-x-0 bottom-[32vh] flex items-end justify-between gap-8 overflow-hidden px-[inherit]">
        <Wordmark className="wr-mark text-[#3B1A9E]" />
        <div className="hidden max-h-[36vh] overflow-y-auto pb-5 text-right sm:block">
          {machines}
          {error ? <p className="leading-snug font-semibold opacity-75">{error}</p> : null}
        </div>
      </div>
      <div className="absolute inset-x-0 top-[68vh] bottom-0 overflow-hidden border-t-[3px] border-[#3B1A9E] bg-[#C6B1FA] px-[inherit]">
        <div className="[mask-image:linear-gradient(rgb(0_0_0/0.42),transparent_44%)] sm:[mask-image:linear-gradient(rgb(0_0_0/0.42),transparent_72%)]">
          <Wordmark className="wr-mirror text-[#3B1A9E]" />
        </div>
      </div>
      <div className="absolute inset-x-0 bottom-0 flex flex-col gap-4 px-[inherit] pb-[clamp(20px,4vh,44px)]">
        <div className="max-h-[24vh] overflow-y-auto sm:hidden">
          {machines}
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
          <Button size="lg" variant="ghost" disabled={loading} onClick={() => void load(true)}>
            Refresh
          </Button>
          {isTooFew ? null : (
            <Button size="lg" disabled={!canStart || loading} onClick={start}>
              {loading ? "Reading your year…" : "Start"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
