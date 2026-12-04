// How the plugin names an agent in words: by its kind ("Claude", "Codex"), never by its terminal's title,
// which is long and changes ("Fishbone-design new request…").
import { agentDisplayName } from "./inbox";

export const agentKindName = (kind: string): string => agentDisplayName(kind);
