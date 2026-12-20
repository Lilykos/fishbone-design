# Security

## Reporting a vulnerability

Please don't open a public issue for a security problem. Report it privately with GitHub's private vulnerability reporting: on [the repository](https://github.com/Lilykos/fishbone-design), open **Security → Report a vulnerability** (or go to `/security/advisories/new`). Include the Orca version, the steps to reproduce, and what you expected to happen.

## Scope

- **What fishbone Design can do:** it runs as a trusted worker inside Orca, with your user's access. It reads and writes only under each workspace's `fishbone-design/` folder, launches and resumes agents, types one line into an agent's terminal to point it at a request, and shows desktop notifications.
- **In scope:** ways for the content of a design, a request, an agent or another process to escape `fishbone-design/` or the sandboxed artboard frames, to run commands or reach the network, or to make the panel or the worker do something you did not ask for; path traversal and symlink tricks in the worker's file access; and HTML in a design that runs outside its artboard's sandbox.
- **Known limits:** the README's Security section lists what is not guaranteed yet, such as a design's own script navigating its frame and a link swapped in between a check and a write. Those are known. A way to reach beyond the workspace or the sandbox through one of them is in scope.
- **Out of scope:** problems in Orca itself (report those to the Orca project) and in the agents you run.
