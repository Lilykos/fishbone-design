/**
 * A workspace's name as the fishbone Design panel shows it: its project first, when the project has a name of
 * its own ("orca · Design Playground"), else the name alone. The panel and the editor's New design card use it.
 */
export const workspaceLabel = (project: string | null | undefined, name: string): string => (project && project !== name ? `${project} · ${name}` : name);
