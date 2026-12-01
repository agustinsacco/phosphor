# Phosphor documentation

**How Phosphor works today.** The living contracts describe current behaviour.
If one disagrees with the code, the file is wrong, and fixing it is part of the
change that broke it.

Two labelled exceptions: [known-issues.md](known-issues.md) describes current
defects; [future-features.md](future-features.md) holds decided or explored
directions that are not built. A feature moves into its surface's living doc
and leaves the future file in the same diff that builds it.

[remediation.md](remediation.md) tracks the engineering remediation in progress:
what has landed, what is left and how to continue it.

For installation and task-oriented tutorials, start with the
[Phosphor guides](https://phosphor.saccolabs.com/guides/): first task, daily work,
[multi-agent work and Swarm](https://phosphor.saccolabs.com/guides/swarm/),
subscriptions and accounts, pi extensions, and MCP connectors. These guides explain
how to use the UI; the contracts below own the technical behavior.

Start with [overview.md](overview.md) for what Phosphor is, or
[architecture.md](architecture.md) for how the processes fit together.

## The system

| File                                           | Covers                                                                  |
| ---------------------------------------------- | ----------------------------------------------------------------------- |
| [overview.md](overview.md)                     | Product definition, non-negotiables, engineering quality bar            |
| [architecture.md](architecture.md)             | Process model, the IPC prefixes, cross-cutting requirements             |
| [desktop-build.md](desktop-build.md)           | Desktop paths, native install ownership and packaging                   |
| [installations.md](installations.md)           | Dependency domains, scoped source closure and bundling                  |
| [nx-cache.md](nx-cache.md)                     | Local check cache inputs, exclusions and task resource bounds           |
| [testing.md](testing.md)                       | Test layout, frozen interfaces, coverage evidence and CI guardrails     |
| [pi-integration.md](pi-integration.md)         | pi's RPC protocol and session format                                    |
| [host.md](host.md)                             | Host CLI, machine identity, environment, checks and acceptance sessions |
| [local-service.md](local-service.md)           | This Mac’s default service runtime, migration, recovery and restore     |
| [remote-access.md](remote-access.md)           | Remote entry point, end-to-end flow and trust boundaries                |
| [control-plane.md](control-plane.md)           | Site and account API server, authentication ports and configuration     |
| [usage-analytics.md](usage-analytics.md)       | Anonymous download and usage counters, the owner-only admin summary     |
| [remote-desktop.md](remote-desktop.md)         | Desktop Host connections, machine context, routing and isolation        |
| [remote-protocol.md](remote-protocol.md)       | Host frames, receipts, streams, fences and grant verification           |
| [agent-control.md](agent-control.md)           | Agent ops: the catalog, the op channel, policy and confirmations        |
| [remote-development.md](remote-development.md) | Remote diagnostics, disposable validation and transport probes          |

Start with **[Remote access](remote-access.md)** for the three parts, setup,
a lane's end-to-end flow and trust boundaries. Local Desktop works without
sign-in; remote lanes connect directly to an enrolled Host over private Tailscale,
not through control.

The [Web client](web-client.md) contract covers the compact PWA, shared renderer, browser adapter, offline cache and deployment prerequisites.

The unreleased iOS and Android app runs the web client's compact shell in a packaged
WebView realm. Its contract is in [apps/mobile/README.md](../apps/mobile/README.md):
the realm and its broker, sign-in, Control and Host connections, native approvals,
native push (off by default), which tests use fixtures and which use real services,
and what still needs deployment.
[Control: Native push deployment](control-plane.md#native-push-deployment) covers the
server side.

## The surfaces

| File                                               | Covers                                                                |
| -------------------------------------------------- | --------------------------------------------------------------------- |
| [ui-shell.md](ui-shell.md)                         | Window chrome, top bar, sidebar, the pane system, theming             |
| [chat.md](chat.md)                                 | Transcript rendering, composer, tool cards, find, context meter       |
| [files.md](files.md)                               | File management, transfers, clipboard, search in files, the editor    |
| [terminal.md](terminal.md)                         | PTY panes, clipboard, scrollback, per-session ownership               |
| [routines.md](routines.md)                         | Local and Host schedules, run history, catch-up and unattended access |
| [lanes.md](lanes.md)                               | The lane row, PR status, naming, search, delete, reclaim              |
| [worktrees.md](worktrees.md)                       | Git worktree lifecycle and the branch control                         |
| [settings.md](settings.md)                         | The shared Settings surface, its sections and what each one writes    |
| [feedback.md](feedback.md)                         | In-app rating and feedback, filed as a labelled GitHub issue          |
| [brain.md](brain.md)                               | Opt-in knowledge graph: queued reads, Defrag, explore and recall      |
| [host-brain-api.md](host-brain-api.md)             | Selected Host routing, Brain rights, private conversation and CLI     |
| [brain-handover.md](brain-handover.md)             | Moving This Mac's Desktop Brain once to its local Phosphor service    |
| [host-brain-packaging.md](host-brain-packaging.md) | Native packages, release qualification and protected updates          |
| [voice.md](voice.md)                               | Dictation with a local speech model: download, processes, privacy     |

## What Phosphor talks to

| File                                         | Covers                                                               |
| -------------------------------------------- | -------------------------------------------------------------------- |
| [extensions.md](extensions.md)               | pi packages, the six bundled extensions, the status channel          |
| [mcp.md](mcp.md)                             | MCP servers and connectors through pi's built-in MCP                 |
| [cli-providers.md](cli-providers.md)         | Running sessions on the Claude Code CLI                              |
| [provider-symmetry.md](provider-symmetry.md) | What native and Claude sessions share, how they differ, how to check |
| [updates.md](updates.md)                     | Update detection, the three install paths, the macOS swap            |

## Visual identity

| File                             | Covers                                                           |
| -------------------------------- | ---------------------------------------------------------------- |
| [style-guide.md](style-guide.md) | Authoritative on all colour, type, voice and the mark's geometry |

## Exceptions

| File                                     | Covers                                                            |
| ---------------------------------------- | ----------------------------------------------------------------- |
| [known-issues.md](known-issues.md)       | Defects that reproduce today                                      |
| [future-features.md](future-features.md) | Decided or explored directions, dependencies, questions and risks |

## Three rules that keep this workable

1. **One fact, one home.** Each living doc owns its surface; other copies link
   here rather than competing. If a doc disagrees with code, fix the doc.
   For visual identity, [style-guide.md](style-guide.md) wins over its neighbours.
2. **A doc is part of the diff that changes its behaviour**, not a follow-up.
   Docs drifting from code is this repo's recurring failure mode.
3. **A rename is not a review.** A mechanical sweep touches the wrong lines as
   confidently as the right ones. If you edit this folder in bulk, read what
   you are changing.

## There is no history here

The living contracts are present tense. **Git is the history**: `git log -p docs/`
answers "when did this change and why", and any deleted file is one
`git show <sha>:<path>` away. When you ship something, update the doc it makes
wrong, in the same diff. If you fix a defect in
[known-issues.md](known-issues.md), delete its row in that same diff.
