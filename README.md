# Binary Coffee Agent

**Binary Coffee Agent (`bncf`) is a coding assistant for the terminal.** Ask a question, review a proposed patch, and follow the agent's work across files without leaving your project.

![A saved Grok 4.7 conversation showing two confirmed edits, side-by-side diffs and the Changes panel](assets/screenshots/review.png)

*In this session, Grok 4.7 added a drink to a café menu and updated its price in a second file. The user asked in Spanish and selected English for the interface and replies.*

| Review an edit before it runs | Work with a repository |
| --- | --- |
| [![A proposed price change with Allow once and Reject controls](assets/screenshots/approval.png)](assets/screenshots/approval.png) | [![Repository picker with GitHub, pull requests, fetch, push, pull and branch controls](assets/screenshots/repositories.png)](assets/screenshots/repositories.png) |
| Check the affected lines and approve a single operation. | Open GitHub or choose a Git action from `/repos`. |

<details>
<summary>See the offline demo and the expanded Sessions panel</summary>

![Offline sample project with two open tabs, a TypeScript patch and a task list](assets/screenshots/workspace.png)

![Session search with open and closed tabs in the offline demo](assets/screenshots/sessions.png)

</details>

[Quick start](#quick-start) · [First task](#your-first-task) · [Permissions](#choose-how-the-agent-works) · [Git](#git-and-github) · [Shortcuts](#shortcuts) · [Development](#development)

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
| Agent | `/agent` | The default. Requests approval for tool calls, including reads, edits, commands and MCP calls. |
| Chat | `/chat` | Answers from the conversation without running tools. |
| Auto | `/auto` | Allows task updates, eligible project reads and routine local edits with a preview. Commands, MCP calls and external paths still require approval. |

When a permission request appears, the green action receives focus. Press **Enter** to approve that request once, or **Esc** to reject it. If you return to the editor, Enter queues your message. **Ctrl+Enter** approves the pending request from the editor.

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

Binary Coffee looks for matching test filenames beside the source or in common test folders. It uses Node for `node:test`, Bun for other supported JavaScript and TypeScript tests, and Python's `unittest` for Python tests. It can fall back to the package's test script. Auto asks before running each command. The transcript shows the exit code and available test counts. The automatic fix option gives the agent one attempt after a nonzero exit and checks any edits again. A queued follow-up takes priority. A declined command never starts a repair.

Reviews use a separate Chat session and the selected model. The reviewer receives the goal, bounded patch excerpts and available check results. Team members and reviewers consume model usage. Tests run project code on your machine.

## Git and GitHub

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
