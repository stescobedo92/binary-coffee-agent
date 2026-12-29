# Binary Coffee Agent

**Binary Coffee Agent (`bncf`) is a coding assistant for the terminal.** Ask a question, review a proposed patch, and follow the agent's work across files without leaving your project.

![A saved Grok 4.7 conversation showing two confirmed edits, side-by-side diffs and the Changes panel](docs/screenshots/overview/review.png)

*In this session, Grok 4.7 added a drink to a café menu and updated its price in a second file. The user asked in Spanish and selected English for the interface and replies.*

| Review an edit before it runs | Work with a repository |
| --- | --- |
| [![A proposed price change with Allow once and Reject controls](docs/screenshots/overview/approval.png)](docs/screenshots/overview/approval.png) | [![Repository picker with GitHub, pull requests, fetch, push, pull and branch controls](docs/screenshots/overview/repositories.png)](docs/screenshots/overview/repositories.png) |
| Check the affected lines and approve a single operation. | Open GitHub or choose a Git action from `/repos`. |

<details>
<summary>See the offline demo and the expanded Sessions panel</summary>

![Offline sample project with two open tabs, a TypeScript patch and a task list](docs/screenshots/overview/workspace.png)

![Session search with open and closed tabs in the offline demo](docs/screenshots/overview/sessions.png)

</details>

[Quick start](#quick-start) · [First task](#your-first-task) · [Permissions](#choose-how-the-agent-works) · [Git](#git-and-github) · [Shortcuts](#shortcuts) · [Development](#development)

[Browse the screenshot library](docs/README.md) for the session shortcuts, project tools, review controls and terminal.

## Why use Binary Coffee?

- **Know what changed.** The Changes panel lists confirmed edits as the agent works. Select a file to jump to its diff. Activity groups show the tool calls behind each result.
- **Keep working during a long task.** Type a follow-up while a tool runs, queue it with Enter, or switch to a different session. Each tab keeps its own conversation and draft.
- **Control access to your project.** Start in Chat for a conversation, use Agent to review each tool request, or let Auto handle routine project work.
- **Choose a model for the job.** The OpenCode adapter exposes the models, sign-in methods and reasoning levels available to your account. You can switch providers between tasks.
- **Bring in context.** Paste screenshots, reference tracked files with `@`, or connect tools through the Model Context Protocol (MCP).

## Quick start

Install Git and Node.js with npm. Node.js 24 is a tested starting point. The project pins Bun and installs it with the other dependencies. The graphical terminal view also uses a local installation of Microsoft Edge or Google Chrome.

```sh
git clone https://github.com/stescobedo92/binary-coffee-agent.git
cd binary-coffee-agent
npm ci
npm start -- --demo
```

The demo opens a sample project with an example diff. You can explore it without signing in. To work on a real project, exit the demo and run the launcher with a project path.

```powershell
.\bncf.cmd --cwd C:\Projects\my-app
```

On macOS or Linux, use `node bin/bncf.mjs --cwd ~/projects/my-app`. To run `bncf` from any folder, run `npm link` once in the Binary Coffee checkout. Then open a terminal in your project and run `bncf`.

### Pick a view

| Command | What opens |
| --- | --- |
| `bncf` or `bncf --terminal` | The terminal interface. On Windows Terminal the launcher can open a dedicated Binary Coffee tab in the same window. |
| `bncf --inline` | The current terminal tab and profile. |
| `bncf --native` | A text interface for terminals without graphics support. F2 switches from the graphical terminal view to text. |
| `bncf --fullscreen` | A separate full-screen window. |
| `bncf --web` | A private local URL to open in a browser. Keep the URL private because it grants control of the session. |
| `bncf --lang es` | Spanish menus and future replies. English is the default. |
| `bncf --no-motion` | The interface with animations disabled. |
| `bncf --help` | Launch options, account commands and keyboard shortcuts. |

The graphical terminal view needs Sixel or Kitty graphics support and a terminal that reports pixel dimensions. If the graphics do not appear, try `--native` or `--web`. On Windows, `npm run setup:windows` installs the pinned Bun and PTY packages for Binary Coffee under your user profile if the bundled runtime has trouble writing files.

## Your first task

A [new session](docs/screenshots/studio/13-shortcuts.png) puts five shortcuts beside **Binary Coffee**. Hover over a shortcut or focus it with the keyboard to see its name and command. From left to right, they open Models, Connections, Agents, Skills and Model Context Protocol. The same commands work after you start chatting.

1. **Choose a folder.** Binary Coffee asks about trust on every launch. Select **Trust and open** only after reviewing the project's settings and MCP servers. **Skip project settings** opens the conversation without loading that configuration. The `--trust-project` flag preselects the trust option.
2. **Connect an account.** Open `/connect`. Pick a provider and choose a subscription or API key where offered. For ChatGPT, select **OpenAI** and **Sign in with ChatGPT**. Complete the sign-in in your browser. You can also run `bncf login chatgpt` from the terminal.
3. **Select a model.** Use `/models`, then `/effort` to see its supported reasoning levels. You can launch with `bncf --model provider/model` using an ID from the catalog.
4. **Give the agent a concrete goal.** Use `/agent` and describe the scope, expected behavior and verification you want.

> Find the search handler. Make an empty or whitespace-only search return an empty list without contacting the API. Keep the existing filters, add a regression test and run the relevant tests.

5. **Review the work.** Expand an Activity group to see which tools ran. Check the patch or command before granting permission. Open a file in **Changes** to compare the old and new lines.
6. **Follow up.** Ask the agent to explain the test result or paste a screenshot of an unexpected result. The next reply appears below the previous turn.

### Choose how the agent works

| Mode | Command | Behavior |
| --- | --- | --- |
| Agent | `/agent` | The default. Requests approval for reads, edits, commands and MCP calls unless a saved rule matches. |
| Chat | `/chat` | Answers from the conversation without running tools. |
| Auto | `/auto` | Allows task updates, eligible project reads and routine local edits with a preview. Commands and MCP calls require approval unless a saved rule matches. External paths still prompt. |

When a permission request appears, the green action receives focus. Press **Enter** to approve that request once, or **Esc** to reject it. If you return to the editor, Enter queues your message. **Ctrl+Enter** approves the pending request from the editor.

In trusted projects, select **Remember permission** on an eligible request and choose this session or this project. Open `/rules` to inspect or revoke grants. Folder rules apply to direct files for the indicated operation and tool. Shell, test and MCP rules match specific invocations in this checkout. An unchanged command can execute changed code. Session rules expire when the app exits. Project rules persist locally. Scheduled tasks do not inherit these grants.

Use `/permissions` to inspect your settings. Starting with `--dangerously-skip-permissions` allows tools, shell commands and MCP calls without per-operation approval for that run. This can change files or send data to external services. Folder trust still applies, and the process retains the operating system permissions of the launching user.

### Chat, images and follow-ups

- Paste a screenshot with **Ctrl+V** or **Alt+V**, or use the image button. In the graphical view you can also drop images, preview them and remove them before sending. Choose a model with image support.
- Type `@` to insert a tracked file path. The agent still needs permission to read the file in Agent mode.
- Click or Ctrl+click an HTTP or HTTPS link to open it in the browser. Native text links depend on your terminal's hyperlink support.
- Use the controls on a code block to copy its contents or inspect its Markdown. Expand a folded activity to review tool calls and timings.
- While work is in progress, **Enter** queues a follow-up. The agent processes queued messages in order after the current turn. The stop button cancels the current run. Press **Ctrl+Enter** to resume a paused queue when idle.
- To change the current task, type a correction and press **Alt+S** or click **Steer now**. You can also promote a queued text message with the same button. OpenCode delivers the instruction at the next step boundary. A command already in progress may still finish. The transcript marks delivery separately from the agent's response. Messages with images or skills stay in the queue.

### Sessions and tabs

Open `/sessions` to search by title, summary, model or pull request. Sessions are grouped by status so you can find work that needs attention. Ordinary tabs share the project's files. Use `/worktree` to isolate changes.

**Ctrl+W** closes a tab and keeps its session available. Clicking **×** on a tab or in Sessions opens a deletion confirmation. Confirming removes the conversation and draft. Files on disk stay in place. Stop a running task before deleting its session.

## Working on changes in parallel

Open the gear beside the language switch or type `/settings` to access the project tools. Worktrees, teams and verification require a trusted folder.

| Command | What you can do |
| --- | --- |
| `/worktree` | Start a tab in a sibling Git worktree on a new `bncf/…` branch based on the original checkout's HEAD. The tab shows its own path and branch. Uncommitted changes, ignored files and installed dependencies stay in the original checkout. |
| `/checkpoints` | Select an edit and confirm to restore the previous file or remove a file the agent created. Restore the newest edit first. Binary Coffee checks the file contents before restoring and stops if they changed. |
| `/team <goal>` | Run implementation and test-writing agents in separate worktrees. After both finish successfully, a third session reviews their summaries and patches in Chat mode. Open `/team` to switch between their tabs. |
| `/verify` | Run tests or request a review of files in **Changes**. You can also enable checks after turns that edit files. |
| `/timings` | Inspect time to first activity and time spent in the engine, tools and approvals. Engine time includes the provider and network. Parallel tool calls share elapsed time. |

For example, enter `/team Add an isHttps helper in src/core/links.mjs and cover invalid URLs and HTTP in test/links.test.mjs`. Each worker starts from the same committed code, so the test writer cannot see the other worker's pending edits. Review both diffs, combine the changes in Git, then test the combined code. Binary Coffee leaves merging and publishing to you. Deleting a session keeps its worktree and branch. Use `git worktree list` to find them.

Checkpoints cover verified built-in file edits with a reproducible preview for local UTF-8 text up to 1 MiB. Shell changes, binary files and unsupported paths can appear in **Changes** without a checkpoint. Inverse patches are stored with local session data. Keep a Git commit for work you want to retain after deleting the session.

### Running checks after edits

In Agent or Auto mode, choose **Related tests**, **Code review**, **Tests and review**, or **Tests with one automatic fix** in `/verify`. The setting applies to this session and resets on restart. The **Run now** actions check the current Changes list without changing your preference.

Binary Coffee looks for matching test filenames beside the source or in common test folders. It uses Node for `node:test`, Bun for other supported JavaScript and TypeScript tests, and Python's `unittest` for Python tests. It can fall back to the package's test script. The transcript shows the exit code and available test counts. With automatic repair enabled, a nonzero exit gives the agent one attempt to fix the problem. Binary Coffee then proposes the original test command again, even when the fix touches another module. Approve the second run to verify the result. A queued follow-up takes priority. A declined command never starts a repair.

To investigate a specific failure, enter `/debug src/price.mjs` in Agent or Auto. Use `/debug` to choose from Changes. The app runs the matching test, shares short error excerpts with the selected model and repeats the same command after each fix. It stops on success, a repeated failure, a changed test target or three repair attempts. For a package script the monitored target is `package.json`. Keep sensitive data out of test output.

Reviews use a separate Chat session and the selected model. The reviewer receives the goal, bounded patch excerpts and available check results. Team members and reviewers consume model usage. Tests run project code on your machine.

### Finding and reviewing code

Use `/index Session` to find declarations, dependencies and possible references. Selecting a result inserts a file and line into your draft. The first search builds a local, in-memory index. Subsequent searches reuse unchanged files. While the index is active, the agent can receive up to ten matching locations with a request. References are lexical matches, so verify them before renaming a symbol. Use **Refresh index** after external changes. Scans are limited to 4,000 source files, 384 KiB per file and 20 MiB total.

Search for a route with `/index /api/menu`. The index can locate common HTTP route declarations that use a literal path. Dynamically constructed routes may be missing.

After the agent finishes editing, open **Changes → Review changes** or `/changes`. Choose a checkpointed file and keep or reject the whole patch, a hunk or individual lines. Uncheck a deletion to restore the original line. In the graphical view, choose **Preview hunks** to inspect the result before saving. The ⋯ marker separates excerpts. Confirm the selection to apply it. Binary Coffee refuses to overwrite a later manual edit. You can still use `/checkpoints` to undo accepted edits.

### Keeping long sessions on track

- **Progress guard** detects repeated tool calls with identical results, short repeating sequences and recurring errors. It asks the agent to change strategy, then stops a persistent loop. Two minutes without progress trigger a single intervention when steering is available. Waiting for an approval or answer pauses this check.
- **`/resume`** shows the last interrupted task. Confirm to continue with a summary of the objective, files and recent steps. Pending approvals expire and queued follow-ups remain paused.
- **`/compact`** starts the next model request with a local summary of goals, decisions, tasks and files. The full transcript stays available locally. Enable automatic compaction at 75% of the model's context window if desired.
- **`/fallback`** lets you authorize a second provider for this session. On quota errors or temporary outages, Binary Coffee can retry once with a compatible model within your routing price ceiling. The alternate provider may receive conversation content, attachments and project notes, and may charge for the request. There is no automatic retry while approval is pending or a tool is running.

## Compare models and review evidence

Start in a trusted Git repository. Pick two connected models in `/compare`, give them the same task and confirm **Send to both**. Each gets a separate [Git worktree](https://git-scm.com/docs/git-worktree) at the same commit of the main checkout. Uncommitted edits stay in their original checkout. Both models can incur charges. Worktrees separate file edits but share the host and Git repository.

[![Two responses to the same request in Binary Coffee](docs/screenshots/lab/19-comparison.png)](docs/README.md#agent-tools)

Open each tab for approvals and diffs. The comparison shows each first response, file totals, recorded local checks, elapsed time, output tokens and cost when available. A missing price means the provider did not report a positive amount. A task without a recorded check has no test verdict. Review the worktrees before deciding what to integrate.

Use `/kanban` to assign a task to an agent. Confirm the location before starting. A Git task uses a new checkout of the main repository's HEAD. In a folder without Git the agent uses that folder directly. In both the board and comparison, workers use Auto only when launched from Auto. Otherwise they ask for approval.

A finished run moves to **In review**. Open its session and type `/evaluate`. Match each requirement to a recorded check, a patch or a response. Inspect the preview, add missing requirements and confirm the evaluation to move the card to **Done**. Failed local checks block approval until the same check succeeds. A later turn invalidates the review. This is a human sign-off on recorded evidence. It does not certify the current state of files edited outside Binary Coffee.

## Project tools

Open a trusted folder and select the gear next to the language switch. The graphical terminal, full-screen window and web view share [24 tool tabs](docs/README.md#agent-tools). Scroll horizontally with the mouse wheel, or focus a tab, move with the arrow keys, Home or End and press Enter. You can also type a command directly. In native text mode, use the command menu for notes, workflows, schedules, model routing and command history.

| Command | How to use it |
| --- | --- |
| `/compare` | [Compare two models](#compare-models-and-review-evidence) on the same task. Review usage, changes and check results side by side. |
| `/kanban` | Assign a task, block or resume a pending card and open its agent session to answer a question or review the work. Removing a card leaves its session intact. |
| `/evaluate` | Review evidence for the latest request or a board assignment. Put one requirement on each line for best results. Select **Ask for verification** to prepare a follow-up. |
| `/replay` | Inspect prompts, interventions, tools, errors and turn diffs in order. Step through manually or select **Play**. Reduced motion keeps manual navigation. Replay never runs a command. Only recent in-memory logs include command arguments. |
| `/architect` | Inspect dependency cycles, high-connectivity modules and repeated code. **Prepare draft** lets you check the report before sharing it. **Ask specialist** opens a new Chat with the report after confirmation. |
| `/maintenance` | Review possible unused symbols, synchronous operations and TODO markers. Watch for changes every five minutes while the session tab stays open. Use **npm versions** to check dependencies separately. |
| `/sandbox` | [Run a command in Docker](#run-a-disposable-container) using a disposable copy of the checkout. |
| `/mobile` | [Pair one device](#pair-a-mobile-device) with the active session to check progress, answer questions and handle one-time approvals. |
| `/memory` | Save project notes such as `/memory conventions Use bun test for the web package`. Repeated preference lines in distinct turns can appear as suggestions. **Review** copies a suggestion to the editor. Only **Save** adds it to future project prompts. Keep secrets out of notes. |
| `/explorer` | Browse directories and open a UTF-8 file. Select a range or use the whole file and choose **Add to chat**. Review the draft before sending it to the model. |
| `/editor` | Edit text files up to 256 KiB with line numbers. Smaller files have syntax highlighting. Press Ctrl+S to save. If the disk version changed, your draft stays available in the current window. |
| `/terminal` | Open an interactive terminal beneath the conversation. Run a command, watch its output and use Ctrl+C to interrupt it. This shell runs as your OS user, independently of agent approvals. The tab also shows the agent's command and test history. |
| `/workspace` | Start Binary Coffee in the common parent directory of your repositories. Select the repositories to coordinate on upcoming turns. This choice supplies context for the session and leaves permissions unchanged. |
| `/issues` | Find an open GitHub issue, Jira Cloud issue or Azure Boards work item. **Prepare in chat** adds the requirements to a draft and prefills the pull request form in `/github`. Review both before sending or publishing. |
| `/impact` | Pick a source file to trace direct and transitive imports, possible symbol references, services, API routes and related tests. Treat results as a static estimate. |
| `/visual` | Set a baseline for a local page, change the app and compare the same URL. Adjust the RGB threshold and inspect the highlighted differences and changed pixel count. The baseline stays in memory for the session. |
| `/docs` | Preview and select updates to the project map in README, API routes, a Mermaid dependency diagram and the session change list. Confirm to write the selected sections. Text outside the managed markers is preserved. |
| `/usage` | Compare input, cached and output tokens, elapsed time and estimated USD by model, session and project. Totals cover retained sessions. A dash marks unavailable data and an asterisk marks a partial price estimate. |
| `/notifications` | Enable desktop alerts for completed tasks, failed checks, permission requests and new maintenance findings. Choices apply to this window until exit. Use the test button to check OS delivery. |
| `/router` | Pick a fast model and a model for complex tasks. Check a sample prompt locally, then enable routing. Balanced weighs prompt length, task wording and attachments. Speed favors the fast model. Budget prefers the lower published rate when both rates are known. |
| `/preview` | Start your local web app and enter an HTTP address such as `http://localhost:5173`. Click an element on the snapshot or choose it from the list. **Add to chat** inserts the page path, CSS selector and visible text in your draft. Add instructions and review before sending. |
| `/workflows` | Save a reusable prompt such as `/workflows review Review $args for regressions and missing tests.` Run it with `/review src/core`. Workflows use the current chat mode and permissions. |
| `/schedule` | Save an interval in minutes and a prompt, then select **Start** or **Run now**. For example, `/schedule 1440 Review dependency changes and summarize risks.` A scheduled job opens a separate Agent tab in the main checkout and can request approval. |
| `/github` | Read pull request discussions, inspect recent Actions runs, publish a pull request from a pushed branch or resolve a local Git conflict. |

**Model limits.** The optional ceiling uses USD per million tokens and compares the highest published input or output tier. Models without pricing are excluded when you set a ceiling. This filters eligible models. Total cost still depends on usage and your account terms. If neither model fits, adjust the ceiling or switch to manual selection. A chat can switch providers when you select models from different accounts.

**Local previews.** Use Edge or Chrome and a server on `localhost` or `127.0.0.1` with an explicit port of 1024 or higher. Each capture opens a fresh browser profile. The preview restricts requests to the selected origin and blocks WebSockets. Apps that need authentication, external resources or another API origin may look different. Capture again to refresh.

**Scheduling.** Keep Binary Coffee running. Intervals start when you enable the job. Jobs skip busy intervals, pause on restart and never inherit Auto or Bypass. Pausing prevents future starts. Use the Stop button in the job's tab to interrupt a turn already in progress. Each run can consume model usage.

### Branch a conversation

In `/replay`, select a message from an idle session. **Branch and edit** loads a request into a new draft. **Branch from here** continues from the selected reply. The original session stays intact. The new tab shows the text through the selected point and passes a compact summary to the model on the next turn. It uses the main checkout and does not rewind files, transfer attachments or copy tool permissions.

### Interpret project findings

Architecture and maintenance use the local source index. The limits are 4,000 files, 20 MiB in total and 384 KiB per file. Dynamic imports, generated code and reflection can affect the results. Verify each candidate before refactoring. Specialist reports include file and symbol names. Enable maintenance notifications in `/notifications` to receive an alert when the local finding count increases.

The optional npm check sends up to 40 unscoped dependency names from the root `package.json` to the public npm registry. It compares simple exact, caret and tilde declarations with the latest release. An arrow marks a version outside the declared range. It does not inspect the lockfile or install packages.

### Run a disposable container

Use a local Docker engine with Linux containers and a cached image that includes `/bin/sh` and `tar`. For example, select `alpine:3` in `/sandbox`, enter `id && ls` and confirm **Run offline**. Choose an image that includes your runtime to install packages or run tests.

Binary Coffee streams tracked files and non-ignored untracked files from the Git checkout. It skips hidden paths, links, known credential names and common build outputs. The snapshot is limited to 5,000 files and 64 MiB. Review your project for other sensitive files, especially before enabling network access. A networked command can send copied data elsewhere.

The [Docker run](https://docs.docker.com/reference/cli/docker/container/run/) uses a non-root user, a read-only root filesystem and writable temporary storage. [Resource limits](https://docs.docker.com/engine/containers/resource_constraints/) include one CPU, 768 MiB of memory and 128 processes. The run stops after three minutes. Stopping or finishing discards container changes. This applies to commands started in `/sandbox` only.

### Pair a mobile device

Mobile access is off by default. Open `/mobile` in the target session, choose **Pair device** and confirm. Use one of these connection methods.

- **SSH tunnel**. Forward the port shown in Binary Coffee from the phone to the same port on the computer at `127.0.0.1`. Keep the tunnel open while using the pairing link.
- **Private network with HTTPS**. Before launching Binary Coffee, set `BNCF_MOBILE_HOST` to the computer's private IPv4 address. Set `BNCF_MOBILE_CERT` and `BNCF_MOBILE_KEY` to absolute paths to the [TLS certificate and key](https://bun.sh/docs/runtime/http/tls). Use a certificate trusted by the phone and valid for that IP. Keep the private key outside the checkout.

Reveal the single-use link and open it privately on the phone within three minutes. Whoever redeems it can see task progress, review requests, answer questions and approve individual operations. Redacted or incomplete requests require desktop review. The mobile page has no shell or prompt input. The session expires after 30 minutes, on a session switch or when you choose **Revoke access**. Pair again after refreshing the mobile page.

### Connect an issue tracker

GitHub Issues uses the GitHub CLI account and the repository's GitHub `origin`. For the other trackers, set the relevant environment variables before starting Binary Coffee. Use read-only credentials where available. Keep secrets out of the repository and use these integrations only in a trusted workspace.

| Source | Configuration |
| --- | --- |
| Jira Cloud | `JIRA_SITE` (for example `https://example.atlassian.net`), `JIRA_PROJECT` (project key), `JIRA_EMAIL`, `JIRA_API_TOKEN` |
| Azure DevOps | `AZURE_DEVOPS_ORG` (organization name), `AZURE_DEVOPS_PROJECT`, `AZURE_DEVOPS_PAT` |

The issue list searches up to 40 recent open items from the selected source. Sending an issue draft shares its contents with the selected model.

## Git and GitHub

For the integrated `/github` panel, install GitHub CLI, sign in with `gh auth login` and configure a GitHub `origin`. Select a repository to view up to 25 open pull requests and 12 recent Actions runs. Open a PR's discussion to see comments and reviews. Push the source branch first, enter a destination branch, title and description, then confirm publication.

For local merge conflicts, edit the proposed resolution, remove the conflict markers and confirm **Save and stage**. Binary Coffee checks the file again before replacing it. The editor supports regular UTF-8 files up to 128 KiB. You can also insert a request for the agent to help resolve a file. Review the staged changes and finish the merge yourself.

The header shows the current repository and branch. The footer shows the full project path. Click the header or type `/repos` to list the main checkout and repositories directly inside the open folder. Selecting a row copies its path.

In the graphical view, each row includes six controls.

| Control | Action |
| --- | --- |
| GitHub | Open the repository identified by the GitHub `origin` remote. |
| Pull requests | Open the repository's pull request list. |
| Fetch | Refresh remote references from `origin`. |
| Push | Publish the current branch to the same branch name on `origin` without forcing. |
| Pull | Update the current branch from `origin` with a fast-forward only. |
| Switch branch | Choose an existing local branch and confirm the switch. |

Git operations require a trusted project and a confirmation. **Git actions affect the real repository even in demo mode.** Commit or stash local changes before pulling or switching branches. Unavailable actions are dimmed. With an authenticated GitHub CLI, Binary Coffee can show check status for pull requests referenced in conversations.

## Extend the agent

Use `/agents` to select a primary agent, `/skills` to insert a skill and `/mcp` to connect or disconnect MCP servers. Tabs share the server connections for the current process.

- Put primary agent definitions in `.opencode/agents/<name>.md` and skills in `.opencode/skills/<name>/SKILL.md`.
- Personal MCP definitions can live in `~/.bncf/mcp.json` or `mcp.jsonc`. Binary Coffee also reads the personal OpenCode configuration by default. A trusted project can provide `.mcp.json`.
- For the remote Context7 server, use `bncf login context7` to start OAuth sign-in.

For a local MCP server, replace the sample path with the path to your server. This entry stays disabled until you connect it from `/mcp`.

```json
{
  "mcpServers": {
    "coffee": {
      "command": "node",
      "args": ["C:/tools/coffee/server.mjs"],
      "disabled": true
    }
  }
}
```

### Local data and privacy

Binary Coffee restores conversations, drafts, tabs and model selections from SQLite. The default directory is `~/.bncf`. Set `BNCF_HOME` to an absolute path to use a different directory. If the home directory is unavailable, the launcher can fall back to `.bncf-local` inside the installation.

Keep these directories private. History can include project text and tool results. A connected model receives the prompts and context needed for your requests. Use the connection form for credentials. Review local MCP commands before enabling them because they can start processes on your machine.

## Shortcuts

| Shortcut | Action |
| --- | --- |
| Ctrl+P or `/` | Open commands |
| Ctrl+N or `/new` | Start a session |
| Tab | Switch to the next tab from the editor |
| Shift+Tab | Cycle modes |
| Ctrl+W or `/close` | Close a tab and keep the session |
| Ctrl+B | Toggle the sidebar |
| Ctrl+L | Switch between English and Spanish |
| Shift+Enter | Start a new line |
| Alt+S | Send a text correction to the running agent at the next step |
| Esc | Reject a request, dismiss a dialog or stop the running task |
| Ctrl+C | Exit when idle |

In a browser, use Alt+N for a new session and `/close` if the browser reserves Ctrl+W.

## Development

The Node.js launcher starts Bun. TypeScript modules in `src/core` manage sessions and the engine contract. `src/engines` contains the OpenCode adapter and offline demo. `src/ui` provides shared presentation logic and the native OpenTUI interface. `src/web` serves the graphical interface, and `src/storage` handles persistence and Git integration.

| Command | Purpose |
| --- | --- |
| `npm run check` | Type-check the project |
| `npm test` | Run unit tests, including Git operations against a disposable local remote |
| `npm run test:integration` | Exercise the OpenCode SDK, streaming, tool approvals and MCP with a local test provider |
| `npm run test:ui` | Check the graphical interface in Edge or Chrome |
| `npm run test:window` | Exercise the Windows launcher and window integration |
| `npm run preview` | Build the standalone offline demo at `dist/bncf.html` |

Provider icons come from [LobeHub](https://github.com/lobehub/lobe-icons). See the [icon license](assets/LICENSE.icons.txt).
