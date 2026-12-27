import type { ReactNode } from "react";

export function T({ children }: { readonly children?: ReactNode; readonly context?: string; readonly id?: string }) {
  return <>{children}</>;
}

export function Var({ children }: { readonly children?: ReactNode }) {
  return <>{children}</>;
}

export function Num({
  children,
  options,
}: {
  readonly children: number;
  readonly options?: Intl.NumberFormatOptions;
}) {
  return <>{children.toLocaleString("en-US", options)}</>;
}

export function Plural({
  n,
  one,
  singular,
  other,
  plural: pluralNode,
  children,
}: {
  readonly n: number;
  readonly one?: ReactNode;
  readonly singular?: ReactNode;
  readonly other?: ReactNode;
  readonly plural?: ReactNode;
  readonly children?: ReactNode;
}) {
  return <>{n === 1 ? (one ?? singular ?? children) : (other ?? pluralNode ?? children)}</>;
}

function interpolateValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    const first = Object.values(value as Record<string, unknown>)[0];
    return first === null || first === undefined ? "" : String(first);
  }
  return String(value);
}

function formatTemplate(strings: TemplateStringsArray, values: ReadonlyArray<unknown>): string {
  let out = strings[0] ?? "";
  for (let i = 0; i < values.length; i += 1) {
    out += interpolateValue(values[i]) + (strings[i + 1] ?? "");
  }
  return out;
}

export function part(strings: TemplateStringsArray, ...values: ReadonlyArray<unknown>): string {
  return formatTemplate(strings, values);
}

export function plural(
  opts: { readonly count: number },
  forms: { readonly one?: string; readonly other?: string },
): string {
  return (opts.count === 1 ? forms.one : forms.other) ?? forms.other ?? forms.one ?? "";
}

type GTCallable = {
  (strings: TemplateStringsArray, ...values: ReadonlyArray<unknown>): string;
  (options: { readonly context?: string; readonly id?: string }): (
    strings: TemplateStringsArray,
    ...values: ReadonlyArray<unknown>
  ) => string;
};

const gtImpl: GTCallable = ((
  first: TemplateStringsArray | { readonly context?: string; readonly id?: string },
  ...values: ReadonlyArray<unknown>
) => {
  if (Array.isArray(first) && "raw" in first) {
    return formatTemplate(first as TemplateStringsArray, values);
  }
  return (strings: TemplateStringsArray, ...innerValues: ReadonlyArray<unknown>) =>
    formatTemplate(strings, innerValues);
}) as GTCallable;

export function useGT(): GTCallable {
  return gtImpl;
}

export function useLocale(): string {
  return "en-US";
}
