# Binary Coffee screenshot library

[Back to the project](../README.md)

## Agent tools

These screenshots show Binary Coffee in Spanish, running against a temporary Git clone. The comparison used two connected providers on a read-only request. The mobile capture used a second browser page at phone size.

| Compare two models | Review a board task |
| --- | --- |
| [![Grok and GPT answering the same request](screenshots/lab/19-comparison.png)](screenshots/lab/19-comparison.png) | [![Board with pending, blocked and completed tasks](screenshots/lab/27-done.png)](screenshots/lab/27-done.png) |

| Tool | What to look for |
| --- | --- |
| [Model comparison](screenshots/lab/19-setup.png) | Select two connected models. Compare their [answers and reported usage](screenshots/lab/19-comparison.png) in separate worktrees. |
| [Architecture](screenshots/lab/20-architecture.png) | Dependency cycles, similar blocks and incoming and outgoing connections per module. |
| [Replay](screenshots/lab/21-replay.png) | Move through the original request, a file read and the response. |
| [Project memory](screenshots/lab/22-preferences.png) | Review a preference that appeared twice before saving it. |
| [Mobile access](screenshots/lab/23-mobile-control.png) | Check the expiry or revoke access on the desktop. The [mobile view](screenshots/lab/23-phone.png) shows the paired session. |
| [Disposable container](screenshots/lab/24-container.png) | A real offline Alpine run shows the unprivileged user, copied files and exit code. |
| [Maintenance](screenshots/lab/25-maintenance.png) | Local monitoring and a separate check against the public npm registry. |
| [Conversation branch](screenshots/lab/26-branch.png) | Continue after an answer or [edit an earlier prompt](screenshots/lab/26-edit-branch.png) in a separate tab. |
| [Agent board](screenshots/lab/27-board.png) | Compare a task in review with the [same task after approval](screenshots/lab/27-done.png). |
| [Solution evaluation](screenshots/lab/28-evaluation.png) | A requirement linked to a reviewed answer. |

## New sessions and project tools

These captures come from Binary Coffee running in a temporary workspace with two local Git repositories. The interface is in Spanish. Select any image to view it at full resolution.

| New session | Project tools |
| --- | --- |
| [![The five shortcut icons next to Binary Coffee](screenshots/studio/01-new-session.png)](screenshots/studio/01-new-session.png) | [![Project tools with Schedule selected in a single tab bar](screenshots/studio/02-tabs.png)](screenshots/studio/02-tabs.png) |

| View | What the screenshot shows |
| --- | --- |
| [Session shortcuts](screenshots/studio/13-shortcuts.png) | The Model Context Protocol shortcut on focus and the [Connections tooltip in the graphical terminal](screenshots/studio/16-terminal-shortcuts.png). |
| [Files](screenshots/studio/03-explorer.png) | The project tree, source preview and Add to chat action. |
| [Editor](screenshots/studio/14-editor-tab.png) | A TypeScript file with line numbers, syntax highlighting and [a saved edit](screenshots/studio/04-editor.png). |
| [Impact](screenshots/studio/15-impact-tab.png) | The same file selected in Impact, linked to a service, a consumer, a route and a test. See also the [earlier layout](screenshots/studio/05-impact.png). |
| [Repositories](screenshots/studio/06-workspace.png) | Two repositories selected for the same conversation. |
| [Documentation](screenshots/studio/07-docs.png) | A generated README section and the document selection controls. |
| [Notifications](screenshots/studio/08-notifications.png) | Separate controls for completion, test failure and pending permission alerts. |
| [Issues](screenshots/studio/09-issues.png) | The GitHub repository with no open issues and the other tracker choices. |
| [Usage](screenshots/studio/10-usage.png) | A Grok 4.7 request, token counts, elapsed time and estimated cost. |
| [Terminal](screenshots/studio/11-terminal.png) | An interactive shell below the conversation. |
| [Visual tests](screenshots/studio/12-regression.png) | A changed button position on a local page, with before and after captures. |

## Project overview

- [Reviewing two file edits](screenshots/overview/review.png)
- [Approving a change](screenshots/overview/approval.png)
- [Repository and branch controls](screenshots/overview/repositories.png)
- [Offline demo workspace](screenshots/overview/workspace.png)
- [Offline demo session list](screenshots/overview/sessions.png)

## Earlier captures

The [archive](screenshots/archive/) retains the original filenames. It includes earlier interface versions, live sessions, offline examples and automated UI checks. Labels and layouts can differ from the current release.

| Collection | Coverage |
| --- | --- |
| [Project tools](screenshots/archive/real-5/desk/) | GitHub, preview, memory, workflows, routing, schedules and command history |
| [Parallel work](screenshots/archive/real-5/) | Worktrees, checkpoints, agent teams, verification and live steering |
| [Recovery and review](screenshots/archive/priority-8/) | Indexing, debugging, review and context management |
| [Grok edit session](screenshots/archive/bncf-grok-4cf72d8a/) and [permission requests](screenshots/archive/bncf-grok-ce5ecd61/) | Agent interaction and file changes |
| [Interface checks](screenshots/archive/ui-check/), [links](screenshots/archive/ui-links/) and [review](screenshots/archive/ui-review/) | Test captures across releases |
