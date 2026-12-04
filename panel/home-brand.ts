// The header's lockup (UI guide §5.1): the logo at 37px and, 10px to its right, the wordmark, "fishbone" thin and
// faded above "Design" bold. The wordmark's viewBox is in logo heights x 100 (room below 100 for descenders), so it
// is drawn at 37 x (viewBox height / 100) px with its top on the logo's top: the name's baseline meets the logo's
// bottom. Both are drawn inline: an image from a data URI never paints in Orca's panels.
import { t } from "../editor/i18n";
import { LOGO_SVG } from "./logo";
import { WORDMARK_SVG } from "./wordmark";

export const LOGO_SIZE = 37;
export const LOCKUP_GAP = 10;

const [, viewWidth, viewHeight] = WORDMARK_SVG.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/)!.map(Number) as [string, number, number];
const round = (value: number): number => Math.round(value * 100) / 100;

/** The wordmark's box for a logo `logoHeight` px tall. */
export const wordmarkSize = (logoHeight = LOGO_SIZE): { width: number; height: number } => ({ width: round((logoHeight * viewWidth) / 100), height: round((logoHeight * viewHeight) / 100) });

/** The logo: decoration beside the wordmark, which names the plugin, so it is not announced twice or given a tab stop. */
export function logoMarkup(size = LOGO_SIZE): string {
  return LOGO_SVG.replace('width="512" height="512"', `width="${size}" height="${size}" aria-hidden="true" focusable="false"`);
}

/** One image named "fishbone Design": the svg inside is hidden from assistive tech and keeps no <title> (it would show as a tooltip). */
export function wordmarkMarkup(logoHeight = LOGO_SIZE): string {
  const { width, height } = wordmarkSize(logoHeight);
  return WORDMARK_SVG.replace(/<title>[^<]*<\/title>/, "").replace(/ role="img" aria-label="[^"]*"/, ` width="${width}" height="${height}" aria-hidden="true" focusable="false"`);
}

/** The lockup's accessible name. */
export const lockupName = (): string => t("panelAppName");
