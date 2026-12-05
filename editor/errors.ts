// One place that turns a worker or host error into a sentence a person can act on. The worker
// gives each failure a host error code (which Orca passes through) and starts its message with a
// short tag in brackets, such as "[no_agent] …". The tag picks the wording here and is never shown;
// without a known tag the message is shown as the worker wrote it, which reads on its own.
import { t } from "./i18n";
import { MAX_INLINED_BYTES, MAX_INLINED_FILES, MAX_PAGE_SOURCE, megabytes, type PageBudgetTag } from "../shared/page-budget";

const TAG = /^\[([a-z_]+)\]\s*/;

export function friendlyError(code: string | undefined, message: string): string {
  const tagged = TAG.exec(message.trim());
  const tag = tagged?.[1];
  const detail = tagged ? message.trim().slice(tagged[0].length).trim() : message.trim();
  switch (tag) {
    case "no_agent":
      return t("errNoAgent");
    case "choose_agent":
      return t("errChooseAgent");
    case "terminal_not_agent":
      return t("errTerminalNotAgent");
    case "agent_launch":
      // The worker's sentence says what failed; the editor adds what to do next.
      return t("errLaunch", { reason: detail ? `${detail} ` : "" });
    case "workspace_not_focused":
      return t("errWorkspaceNotInFront");
    case "transfer_changed":
      return t("errTransferChanged");
    case "agent_not_ready":
    case "input_not_accepted":
      // The worker's message is already a full, self-explanatory sentence.
      return detail;
  }
  // A schema limit, as zod words it: "Too big: expected string to have <=4000 characters".
  // Any other "too big" (such as an export over its limit) falls through unchanged.
  const limit = /Too big: expected .*?<=\s*(\d+)/.exec(detail);
  if (limit) return t("errTooLong", { max: limit[1]!.replace(/\B(?=(\d{3})+(?!\d))/g, " ") });
  return detail || t("errGeneric");
}

/**
 * A page's error as its board shows it. The worker tags a page over its rendering budget
 * (worker/inline.ts PageBudgetError) and names the limit; any other error reads on its own.
 */
export function describePageError(raw: string): string {
  switch (TAG.exec(raw.trim())?.[1] as PageBudgetTag | undefined) {
    case "page_source_too_big":
      return t("pageSourceTooBig", { max: megabytes(MAX_PAGE_SOURCE) });
    case "page_assets_too_big":
      return t("pageAssetsTooBig", { max: megabytes(MAX_INLINED_BYTES) });
    case "page_too_many_files":
      return t("pageTooManyFiles", { max: String(MAX_INLINED_FILES) });
  }
  return raw;
}

/** Why an export failed, in words: a page too big to list its files is named, with what to do. */
export function describeExportFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const tagged = TAG.exec(message.trim());
  if (tagged?.[1] === "page_source_too_big") return t("errExportPageTooBig", { detail: message.trim().slice(tagged[0].length).trim() });
  return describeFailure(error);
}

/** The friendly sentence for a thrown value, whatever its shape. */
export function describeFailure(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  return friendlyError(typeof code === "string" ? code : undefined, message);
}

/** What zod says about one field, in words a person can act on. */
function plainProblem(message: string): string {
  const big = /<=\s*(\d+)/.exec(message);
  if (/^Too big/.test(message) && big) return t("problemTooBig", { max: big[1]!.replace(/\B(?=(\d{3})+(?!\d))/g, " ") });
  if (/^Too small/.test(message)) return t("problemTooSmall");
  if (/received undefined/.test(message) || /^Required/i.test(message)) return t("problemRequired");
  if (/expected .*received/.test(message)) return t("problemType");
  return t("problemInvalid");
}

/**
 * The reason a design can't be read, from the worker's raw message ("<slug>/design.json is not valid
 * JSON: … (line 1 column 55)" or "<slug>/design.json: title: Too big: …"), for the empty state.
 */
export function describeDesignError(raw: string): string {
  const message = raw.trim();
  if (/ is missing$/.test(message)) return t("errManifestMissing");
  if (/is not valid JSON/.test(message)) {
    const line = /line (\d+)/.exec(message)?.[1];
    return line ? t("errSyntaxLine", { line }) : t("errSyntax");
  }
  const at = message.indexOf("design.json: ");
  if (at < 0) return message;
  const issues = message.slice(at + "design.json: ".length).split("; ").filter(Boolean);
  const first = /^([^:]+): (.*)$/.exec(issues[0] ?? "");
  if (!first) return message;
  const more = issues.length - 1;
  return t("errField", { field: first[1]!, problem: plainProblem(first[2]!) }) + (more > 0 ? t(more === 1 ? "errMore_one" : "errMore_other", { count: String(more) }) : "");
}
