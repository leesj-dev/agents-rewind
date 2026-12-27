import type { WrappedModel } from "../shared/types.ts";
import { wrappedFamilyOf } from "../shared/wrappedReport.ts";

// Keep these keys aligned with CrossBarUsage.ModelIdentity.id. Dated and
// thinking variants remain distinct unless the family has an explicit alias.
export function canonicalModelSlug(raw: string): string {
  return raw.trim()
    .replace(/^copilot\//, "")
    .replace(/^github\.copilot-chat\//, "")
    .toLowerCase()
    .replace(/^claude-(\d+)(?:[.-](\d+))?-haiku(?=$|-)/,
      (_, major, minor) => "claude-haiku-" + major + (minor ? "." + minor : ""))
    .replace(/(claude-(?:opus|sonnet|haiku|fable|mythos)-\d+)-(\d{1,2})(?=$|-)/, "$1.$2")
    .replace(/^gemini[- ](3\.[5-8])[- ]flash(?=$|[- ](?!lite\b|cyber\b)).*/, "gemini-$1-flash")
    .replace(/^gemini[- ]4[- ](hydrogen|argon|neon|carbon)(?=$|[- ](?!lite\b|cyber\b)).*/, "gemini-4-$1")
    .replace(/^gemini[- ](?:4[- ])?helium(?=$|[- ](?!lite\b|cyber\b)).*/, "gemini-helium");
}

const capitalize = (word: string) => word[0]!.toUpperCase() + word.slice(1);

function displayName(id: string, raw: string): string {
  const n = id.replace(/^claude-/, "");
  if (n.startsWith("gpt-")) return "GPT-" + n.slice(4).replaceAll("-", " ")
    .replace(/\b(astra|sol|terra|luna)\b/g, capitalize);
  if (/^gemini[- ]/.test(n)) return "Gemini " + n.slice(7).replaceAll("-", " ")
    .replace(/\b(flash|pro|argon|carbon|helium|hydrogen|neon)\b/g, capitalize);
  if (/^grok[- ]/.test(n)) return capitalize(n).replaceAll("-", " ");
  if (/^kimi[- ]/.test(n)) return n.replace(/^kimi-k/, "Kimi K").replaceAll("-", " ").replace(/\bcode\b/, "Code");
  if (n.startsWith("glm-")) return n.toUpperCase().replace(/-FLASHX?/, s => s === "-FLASHX" ? " FlashX" : " Flash");
  if (n.startsWith("deepseek-")) return "DeepSeek " + n.slice(9).replaceAll("-", " ")
    .replace(/\b(flash|pro)\b/g, capitalize);
  if (n === "muse-spark-open" || n === "meta-models/muse-spark-open-816b-a42b") return "Muse Spark Open";
  if (n === "meta-llama/llama-3.3-70b-instruct-turbo") return "Llama 3.3 70B Turbo";
  if (/^(opus|sonnet|haiku|fable|mythos)-/.test(n)) {
    return capitalize(n).replace("-", " ").replace(/(\d+)-(\d+)(?=$|-)/, "$1.$2").replaceAll("-", " ");
  }
  return raw;
}

export function normalizeModel(rawModel: string | null | undefined, driver: string | null): (WrappedModel & { id: string }) | null {
  if (!rawModel) return null;
  const id = canonicalModelSlug(rawModel);
  if (!id || id === "<synthetic>" || id === "unknown") return null;
  return { id, name: displayName(id, rawModel.trim()), family: wrappedFamilyOf(driver, id) };
}
