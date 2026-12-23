/** Windows names that cannot be a file's name, with or without an extension. */
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/**
 * A title as a file name that every platform accepts: no path separators or characters Windows refuses, no control
 * characters, no trailing dot or space, not a reserved Windows name, and short. `fallback` is used when nothing is left.
 */
export function safeFileName(title: string, fallback: string, max = 80): string {
  let name = title
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f-\u009f<>:"/\\|?*]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/-{2,}/g, "-")
    .trim();
  name = Array.from(name).slice(0, max).join("");
  name = name.replace(/^[-.\s]+|[-.\s]+$/g, "");
  if (!name || RESERVED.test(name.split(".")[0] ?? "")) return fallback;
  return name;
}
