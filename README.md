# AgySwarm

A local development board and shared conversation for Google Antigravity CLI. Choose a session and model for a single task, or have one account draft a plan for several. Review changes before they reach your project.

AgySwarm is an independent MIT-licensed derivative of [Loom](https://github.com/nickthelegend/loom). Its only agent runtime is the official `agy` CLI.

## Download AgySwarm v0.3.0

| System | Intel / AMD x64 | ARM64 |
| --- | --- | --- |
| Windows | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-win-x64-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-win-x64.zip) | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-win-arm64-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-win-arm64.zip) |
| macOS 13.5+ | [Intel DMG](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-darwin-x64.dmg) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-darwin-x64.zip) | [Apple silicon DMG](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-darwin-arm64.dmg) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-darwin-arm64.zip) |
| Linux (glibc) | [DEB](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-linux-x64.deb) · [RPM](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-linux-x64.rpm) · [tar.gz](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-linux-x64.tar.gz) | [DEB](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-linux-arm64.deb) · [RPM](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-linux-arm64.rpm) · [tar.gz](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-linux-arm64.tar.gz) |

[All releases](https://github.com/nickthelegend/agyswarm/releases) · [SHA256SUMS](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/SHA256SUMS) · [Source](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-source.zip) · [npm tarball](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/agyswarm-0.3.0.tgz)

The desktop packages include Node.js. The Windows binaries are unsigned and the Mac application is ad-hoc signed without Apple notarization. Your OS may warn or block opening them. Compare the SHA-256 digest with SHA256SUMS using `Get-FileHash .\filename` in PowerShell, `shasum -a 256 filename` on macOS or `sha256sum filename` on Linux.

![AgySwarm board with four simulated sessions](docs/board.png)

## First run

- **Windows** — Run Setup for your account and open AgySwarm from Start. For a portable installation, extract the entire ZIP and open `Launch.cmd`.
- **Mac** — Open the DMG, drag AgySwarm into Applications and open the app. In an extracted portable ZIP, open `Launch.command`.
- **Linux** — Install the downloaded package with `sudo apt install ./AgySwarm-0.3.0-linux-x64.deb` or `sudo dnf install ./AgySwarm-0.3.0-linux-x64.rpm`, substituting the actual filename. Run `agyswarm` or use the desktop entry. For the tarball, extract the folder and run `./agyswarm`. Use a desktop keyring for native sign-in. You can paste a project path if Zenity is unavailable.

**Desktop launch** opens the dashboard in your browser without a terminal. Closing the tab keeps the app running. Open AgySwarm again to return to the same dashboard. Use **System check → Quit AgySwarm** before updating or uninstalling. Quitting stops active work and ends private sign-ins.

**Portable and CLI launchers** run in a terminal. Keep that window open. To preview without signing in, run `./Launch.command --demo` on Mac, `.\Launch.cmd --demo` in Windows PowerShell or `./agyswarm --demo` in the Linux portable folder. Use the same launcher with `doctor` to check Git, Antigravity and Docker.

To use a separate copy of the official Antigravity CLI just for this app, run `.\Launch.cmd install-cli` or `./Launch.command install-cli` once. This optional command downloads version 1.6.4 from Google, checks its SHA-512 digest and places it in the app’s local data directory. It leaves your system CLI and shell settings alone. Use it if your existing CLI lacks browser links. Restart AgySwarm after installation.

For a source checkout on any supported system, install Node.js 22.18 or newer, then run the following from the project root.

```sh
npm ci
npm run build
npm run demo
```

The offline demo uses simulated sessions, diffs and counters. It never opens a real login, checks out a repository or spends tokens. Close it with Ctrl+C. For real work, run `npm start` or `npm start -- "/absolute/path/to/repository"`. Run `npm link` after building if you'd like the `agyswarm` command on your PATH.

## Check this computer

Choose **System check** on the welcome screen or in the sidebar to test Git, Antigravity CLI and Docker. The checks run locally when you open the dialog or click **Check again**. A demo check shows simulated results. If the native CLI is missing or only supports terminal sign-in, **Install for AgySwarm only** asks for confirmation before downloading. The in-app installer activates this copy immediately unless you have an explicit CLI override. Docker is optional, including for multiple accounts.

## Connect accounts

1. Install [Git](https://git-scm.com/downloads) 2.38 or newer and configure your commit name and email. Open a trusted Git repository with an initial commit on a named branch.
2. Choose **This computer** for the sign-in shared with your installed Antigravity tools, or **Separate Google account** for a private worker. Give it a name and choose **Add worker account**.
3. On a private worker, choose **Set up** once if prompted. Review the changes listed for your system below. Click **Sign in with Google**, then **Open Google sign-in**. To choose a different browser or profile, use **Copy Google link** on the same computer. Select the intended account on Google's own page. The official CLI receives the browser callback directly. Return to the board and wait for the model list.
4. Choose **Start chatting** or **Open board**. To connect another account, use **+** beside the workers, select **Separate Google account** and repeat. You can also choose **Add an account without Docker** from an old Docker worker. This creates a fresh worker and keeps existing tasks and sign-ins separate.
5. Pick a preferred model in account details or select one per task. Refresh to fetch the model list and current quota report. Each worker runs one turn at a time. Send to multiple workers in Chat to run them in parallel.

### Private workers without Docker

| Host | What the app needs |
| --- | --- |
| Windows | An existing [WSL 2](https://learn.microsoft.com/windows/wsl/install) distribution named `Ubuntu`, initialized with a regular user. AgySwarm runs the Linux tools in the background. Checking a worker can wake Ubuntu. |
| macOS | [Lima 2 or later](https://lima-vm.io/docs/installation/). Setup creates or starts a dedicated Ubuntu 24.04 VM called `agyswarm` under `~/.agyswarm-lima`. It mounts the AgySwarm profiles folder read/write. Allow space for the Linux disk. |
| Linux | A non-root user with Bash, D-Bus, GNOME Keyring, Git, util-linux, coreutils, curl, tar, gzip and CA certificates installed. The worker reports missing packages. |

The first setup may take several minutes. On Windows and Mac, confirmed setup can install missing Ubuntu packages with administrator privileges inside the guest. Linux hosts need their own system packages. The installer verifies both the Google archive and the Antigravity CLI 1.6.4 executable against pinned SHA-512 digests. Workers run as a regular Linux user. Install any project-specific tools in that Linux environment.

Each private worker has a separate Linux home and CLI history, a private D-Bus session and a temporary encrypted GNOME Keyring. **Disconnect** or **Quit AgySwarm** ends the private sign-in. You’ll need to sign in again. Profile data, chats, task clones and any guest installation remain. The Linux environment may stay running. Use the same Google account when returning to a worker. Create a new worker for a different account.

**Protect your accounts.** This separates CLI sign-ins and workspaces. It is not a security sandbox. Workers under one Linux user share that user's file permissions and can run tools on shared files. WSL may expose Windows drives and host programs. Use trusted projects and review full-access requests carefully. Never share a Google link. The app keeps it in memory only while waiting, for up to ten minutes. Copying puts it on the system clipboard. If sign-in stalls, cancel and retry in a browser on this computer with localhost forwarding enabled. [WSL networking](https://learn.microsoft.com/windows/wsl/networking) · [Lima forwarding](https://lima-vm.io/docs/config/port/)

### Other sign-in choices

**This computer** opens the default browser through Antigravity CLI. **System check → Install for AgySwarm only** installs the supported release if necessary. The older native **Use another browser** and optional **Show Docker option → Docker** flows use the terminal for manual code entry. [Docker setup and limits](docker/README.md)

The native CLI can reuse the OS sign-in shared with Antigravity and IDE extensions. Changing only a home directory cannot guarantee independent accounts. Use one profile per authorized account. AgySwarm enforces one simultaneous worker per profile. It cannot verify that you chose different Google identities in two browser sign-ins. It never switches accounts to retry a limit. [Authentication](https://antigravity.google/docs/install/?tab=cli) · [Google’s rules for wrappers and accounts](https://antigravity.google/docs/faq/#can-i-use-antigravity-cli-headless-mode-from-another-harness-or-share-accounts)

## Work with the agents

| Action | What happens |
| --- | --- |
| Code | One agent works in a new checkout in `accept-edits` mode. |
| Research | One agent reads the checkout in `plan` mode. |
| Swarm | Choose at least two accounts. The first one proposes a task graph. Inspect the instructions, assignments and dependencies before approving. Independent tasks run in parallel. A dependent task waits until you apply its prerequisites. |
| Chat | Create named chats. Address one worker, a group or everyone. Pick the model, effort and access per message. Watch replies and tool activity, stop an active turn or retry a failed one. |
| Pause queue | Running turns continue. Resume to dispatch new tasks. Stop an individual task to interrupt it. |
| Follow up | Continue in the task’s checkout using its CLI conversation ID when available. |
| Apply | Preview the diff, confirm, and AgySwarm commits all nonignored task changes and merges into the original branch. A dirty source, changed branch or conflicting merge needs your attention. Closing without merging leaves the checkout on disk. |

Tasks start from committed HEAD. Uncommitted and ignored project files, local dependencies and untracked configuration stay in the original folder. Native tasks use Git worktrees. Private and Docker tasks use shallow standalone clones with no remote. Plan replies can reuse a checkout for the same worker and chat while HEAD stays the same. Edit follow-ups build on that worker’s pending changes. Review the latest turn before merging. The Docker image includes Node and Git. Add any other required toolchains yourself. The CLI may deny tools requiring approval in headless mode.

Inspect binary files and large patches in the checkout. The inline preview is capped at 64,000 bytes. Applying a task can include more than the displayed excerpt. Native cleanup removes only clean worktrees and retains branches. Private and Docker clones remain for manual review and cleanup. Stop a container when finished to lock its keyring. Closing the browser or server alone leaves it running.

## Manage the queue

- Open the worker’s details and select **Pause**. A running turn finishes. Later work waits while other workers continue. Select **Resume** to dispatch waiting work. A paused global queue still takes precedence.
- Select a fresh queued Code or Research task and choose **Edit task** to change the worker, model, effort or instructions. Pause first if you want to guarantee time to edit. Tasks that have started or rely on prerequisites keep their original assignment.
- **Run next** moves a task ahead of other pending work on the same worker. It preserves dependencies, pause settings and the order of earlier chat turns.
- A stopped worker or a failed sign-in check holds queued work until the account is ready again.

## Chat controls

![AgySwarm shared thread in the offline demo](docs/thread.png)

- Use **Find in chat** to search the entire active thread, including messages outside the current view. Use **Chat actions** to rename a named chat or download the current thread as Markdown. An export includes all messages in that chat even when a search is active. It can include private code and prompts. Review it before sharing.
- **Access** defaults to Plan. Edit works in the worker’s own checkout and puts the change on the board. Full access requires confirmation on every send or retry and passes [`--dangerously-skip-permissions`](https://antigravity.google/docs/cli/reference/). A native worker can execute commands as your OS user. A Docker worker can reach its profile files, mounted checkouts and the network. Review protects the normal merge path only.
- **Share context** in the recipient menu includes up to 16 earlier messages in this project and chat, with up to 1,600 characters per message. Turn it off to send each worker only its own replies and messages addressed to it. Turning it back on can share earlier messages. A resumed CLI conversation may retain more history. Use a new chat for a separate topic. Concurrent replies are independent. Send a follow-up to have the workers compare their answers.
- **Tools → Files** attaches up to five committed text files, each up to 16 KiB. An edit follow-up uses the pending checkout’s base revision. File filters are a convenience. Check the selected content before sending it.
- **Tools → Skills** discovers [Antigravity skills](https://antigravity.google/docs/skills/) in standard project and profile folders, including `.agents/skills`. Select up to five names. Workers are instructed to read their local copies and report unavailable skills. Put shared skills in the repository and commit them first.
- **Tools → MCP** manages [MCP servers](https://antigravity.google/docs/mcp/) through the selected account’s CLI. Add an HTTPS endpoint or a local command, toggle a server or remove it. Replacing a disabled server with the same name can enable it again. Only use trusted servers and commands. Set up secrets and any external authentication separately in the respective environment.
- Press **N** for a new task, **P** to open a project and **/** to search the board. In chat, Enter sends and Shift+Enter adds a new line.

## Usage and privacy

- Token totals come from [CLI streaming results](https://antigravity.google/docs/cli/headless/). Interim step counts are replaced by the final result. Cached and thinking tokens are breakdowns. Missing counters are unavailable. Only turns launched here contribute to the totals.
- **Quota** shows the last provider report from `agy usage` or the older `agy --print /usage`. The optional plan name is your label. [Quota availability](https://antigravity.google/docs/cli/commands/usage/) depends on the account and version. Limits can be per model group and time window. There is no conversion from tokens to subscription balance.
- The server binds to 127.0.0.1. Keep the private dashboard URL to yourself. AgySwarm stores prompts, responses, usage, checkout paths and profile settings in plain local files under `~/.agyswarm`. Treat that folder, Linux worker homes under `~/.local/share/agyswarm/private` in the guest or Linux host, and Docker volumes as private. Changes and prompts can be sent to Google by the CLI. There is no application analytics service.
- Worktrees separate edits. They provide no OS sandbox. Native tools run as your OS user. Container tools can access the account's other task folders and the network. Use only trusted repositories, instructions and accounts you control.
- On restart, interrupted turns require manual retry. Previously queued tasks are paused to avoid unexpected usage.

## CLI

```text
agyswarm [folder] [--port 0] [--no-open]
agyswarm --demo
agyswarm doctor
agyswarm install-cli
agyswarm login <session-id> [--manual]
agyswarm --home <data-folder>
```

For portable builds replace `agyswarm` with `.\Launch.cmd` or `./Launch.command`. For a local source build use `node dist/src/cli.js`. If you use a custom data directory, supply the same `--home` on manual login. Use `DOCKER_CONTEXT` to select an existing local Docker context before launch. Set `AGYSWARM_HOME` to change the default directory or `AGYSWARM_AGY_BIN` to point to an absolute native CLI executable path.

## Development

```sh
npm test
npx playwright install chromium
npm run ui-test
npm pack
```

Run `bash docker/smoke.sh` on a Docker-enabled Linux or macOS machine to exercise disposable workers. Run `npm run portable` on a Mac or Linux host with curl, tar, unzip and zip to create all six portable ZIPs in `release/`. The build verifies the pinned Node.js downloads against their checksums. To build a single target, use `npm run portable -- --target win-x64` or substitute another OS and architecture. The [Desktop installers workflow](.github/workflows/release.yml) builds and tests the desktop files for each target, assembles checksums and optionally creates a draft release from main. The packaging scripts are `bash scripts/windows.sh` (Ubuntu with NSIS), `bash scripts/macos.sh` (Mac with Xcode command-line tools) and `bash scripts/linux.sh` (Ubuntu with the tools listed in that file). Each accepts an optional architecture, `x64` or `arm64`. The test suite uses temporary repositories and controlled CLI fixtures. No Google subscription is needed for tests.

Additional checks after building are available for local integrations.

| Command | Coverage |
| --- | --- |
| `npm run verify:cli -- /absolute/path/to/agy` | Exercises the installed CLI’s MCP add, list, update, enable, disable and remove operations in disposable profiles. |
| `npm run verify:workers` | Starts two offline Docker workers using the local `agyswarm-worker:1` image. Tests link delivery and cancellation with separate keyrings and no Google connection. Build the image from `docker/` first. |
| `npm run verify:portable` | Extracts the current platform ZIP to a temporary path containing spaces, tests the launcher, checks demo and empty live workspaces, and closes both test processes. |

[Contributing](CONTRIBUTING.md) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
