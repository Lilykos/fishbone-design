// One place that turns a worker or host error into a sentence a person can act on. The worker
// gives each failure a host error code (which Orca passes through) and starts its message with a
// short tag in brackets, such as "[no_agent] …". The tag picks the wording here and is never shown;
// without a known tag the message is shown as the worker wrote it, which reads on its own.
import { t } from "./i18n";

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

/** The friendly sentence for a thrown value, whatever its shape. */
export function describeFailure(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  return friendlyError(typeof code === "string" ? code : undefined, message);
}
