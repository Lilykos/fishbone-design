import type { CheckFinding } from "../shared/runtime-protocol";

type Translate = (key: string, values?: Record<string, string>) => string;

/** Ratios are shown cut down to one decimal, never rounded up: 4.46 reads 4.4, so a failing text never reads as the 4.5 it needs. */
function oneDecimal(value: number): string {
  return (Math.floor(value * 10) / 10).toFixed(1);
}

/**
 * The one plain sentence for a finding, with its numbers. The page only reports facts; the words are ours, and the page's
 * own text goes into the sentence as text (it becomes a comment's body and is shown with textContent).
 */
export function checkSentence(t: Translate, finding: CheckFinding): string {
  switch (finding.kind) {
    case "contrast":
      return t("checkContrast", { text: finding.text, ratio: oneDecimal(finding.ratio), needed: String(finding.needed) });
    case "no-alt":
      if (finding.what === "input") return t("checkNoAltInput");
      if (finding.what === "role") return t("checkNoAltRole");
      return finding.name ? t("checkNoAltImageNamed", { name: finding.name }) : t("checkNoAltImage");
    case "overflow-x":
      return finding.label
        ? t("checkOverflowNamed", { label: finding.label, over: String(finding.over), page: String(finding.page), view: String(finding.view) })
        : t("checkOverflowPage", { page: String(finding.page), view: String(finding.view) });
    case "clipped":
      return t("checkClipped", { text: finding.text, cut: String(finding.cut) });
  }
}
