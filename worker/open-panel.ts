// "Design: Open panel" in Orca's command palette. A worker can't open a panel through the host API, so it asks
// Orca's CLI, as a person would (the same way fishbone Progress does).
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

export type Run = (command: string, args: string[]) => Promise<string>;

/** Windows' orca is a .cmd file, which Node starts only through a shell (it refuses to start one directly). */
export const needsShell = (command: string): boolean => /\.(cmd|bat)$/i.test(command);

/** What cmd.exe would read as more than a plain word inside quotes: a quote, %variable%, ^, !, line ends and the joining characters. */
export const unsafeInShell = (word: string): boolean => /["%^!&|<>\r\n\0]/.test(word);

const runProgram: Run = (command, args) =>
  new Promise((resolve, reject) => {
    const shell = needsShell(command);
    // Through a shell the words are joined with spaces, so each one is quoted, and one that quoting cannot make safe (a folder
    // name with a % or a quote in it) is refused rather than run. The caller then tries the next place.
    if (shell && [command, ...args].some(unsafeInShell)) return reject(new Error("Not safe to pass through a shell."));
    const words = shell ? [`"${command}"`, ...args.map((arg) => `"${arg}"`)] : null;
    const file = words ? words[0]! : command;
    execFile(file, words ? words.slice(1) : args, { timeout: 10_000, shell }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });

/** This plugin's folder: the worker lives in worker/, one level down. */
export const pluginRoot = (): string => fileURLToPath(new URL("..", import.meta.url));

// Orca installs a plugin under plugins/<key>/<content hash>, with `current` naming the one it runs; a development
// folder loads as local.<id>.
export function pluginKey(root: string): string {
  return /[\\/]plugins[\\/]([^\\/]+)[\\/](?:[0-9a-f]{64}|current)[\\/]?$/.exec(root)?.[1] ?? "local.fishbone-design";
}

// Where Orca's CLI may be, in order. Orca names it in ORCA_CLI_COMMAND when it sets that.
function cliCandidates(platform: NodeJS.Platform, env: Record<string, string | undefined>): string[] {
  const own = env.ORCA_CLI_COMMAND ? [env.ORCA_CLI_COMMAND] : [];
  // Forward slashes: Windows takes them, and a path in a shell line is not read with its backslashes escaped.
  if (platform === "win32") return [...own, "orca", ...(env.LOCALAPPDATA ? [`${env.LOCALAPPDATA.replace(/\\/g, "/")}/Programs/Orca/resources/bin/orca.cmd`] : [])];
  return [...own, "orca", ...(platform === "darwin" ? ["/Applications/Orca.app/Contents/Resources/bin/orca"] : [])];
}

export async function openPanel(
  root: string,
  run: Run = runProgram,
  platform: NodeJS.Platform = process.platform,
  env: Record<string, string | undefined> = process.env,
): Promise<string> {
  const args = ["plugin", "open", pluginKey(root), "--panel", "home", "--json"];
  for (const command of cliCandidates(platform, env)) {
    try {
      await run(command, args);
      return "Opened fishbone Design.";
    } catch {
      // Try the next place Orca's CLI may be.
    }
  }
  return "Couldn't reach Orca's command line. Open fishbone Design from the sidebar instead.";
}
