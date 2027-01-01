# AgySwarm

A local development board and shared conversation for Google Antigravity CLI. Choose a session and model for a single task, or have one account draft a plan for several. Review changes before they reach your project.

AgySwarm is an independent MIT-licensed derivative of [Loom](https://github.com/nickthelegend/loom). Its only agent runtime is the official `agy` CLI.

**[What’s new in v0.6.2](https://github.com/nickthelegend/agyswarm/releases/tag/v0.6.2)** · [Recover Windows profiles](#how-windows-profiles-work) · [Check parallel replies](docs/windows-standalone-check.md) · [Upgrade an existing installation](#upgrading)

[Models](#choose-a-model) · [Chat and context](#chat-controls) · [Usage reports](#usage-and-privacy) · [Swarm settings](#swarm-settings)

## Download AgySwarm v0.6.2

**Multiple Google accounts on Windows?** Install **Windows Standalone**. Choose **Windows profile** for each worker. Each one runs under its own standard local user without a VM, Docker, WSL or Lima. [Sign in from the app](#sign-in-on-windows).

Pick one Windows edition for your processor. All three include the same board and let you mix worker types. The edition chooses which options you see first. Use **Show other options** when adding a worker to see the rest.

- **Standalone** starts with **This computer**. Choose **Windows profile** for additional Google accounts. The optional **Standalone VM** downloads an app-managed Linux environment (about 580 MB plus Ubuntu packages). [Check download size and limits](#windows-standalone).
- **WSL** starts with a separate account in your existing WSL 2 Ubuntu distribution.
- **Docker** starts with a separate container. Use it if you already run Docker Desktop with Linux containers.

| System and edition | Intel / AMD x64 | ARM64 |
| --- | --- | --- |
| Windows Standalone | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-x64-standalone-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-x64-standalone.zip) | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-arm64-standalone-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-arm64-standalone.zip) |
| Windows WSL | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-x64-wsl-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-x64-wsl.zip) | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-arm64-wsl-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-arm64-wsl.zip) |
| Windows Docker | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-x64-docker-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-x64-docker.zip) | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-arm64-docker-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-arm64-docker.zip) |
| macOS 13.5+ | [DMG](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-darwin-x64.dmg) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-darwin-x64.zip) | [DMG](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-darwin-arm64.dmg) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-darwin-arm64.zip) |
| Linux (glibc) | [DEB](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-linux-x64.deb) · [RPM](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-linux-x64.rpm) · [tar.gz](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-linux-x64.tar.gz) | [DEB](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-linux-arm64.deb) · [RPM](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-linux-arm64.rpm) · [tar.gz](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-linux-arm64.tar.gz) |

[SHA256SUMS](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/SHA256SUMS) · [Source ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-source.zip) · [npm tarball](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/agyswarm-0.6.2.tgz)

[All releases](https://github.com/nickthelegend/agyswarm/releases) · [Setup instructions](#first-run) · [Upgrade or change editions](#upgrading)

The desktop packages include Node.js. The Windows binaries are unsigned and the Mac application is ad-hoc signed without Apple notarization. Your OS may warn or block opening them. Compare the SHA-256 digest with SHA256SUMS using `Get-FileHash .\filename` in PowerShell, `shasum -a 256 filename` on macOS or `sha256sum filename` on Linux.

![AgySwarm board with four simulated sessions](docs/board.png)

## First run

- **Windows** — Run Setup for your Windows account and open AgySwarm from Start. For the portable app, extract the entire ZIP and double-click `AgySwarm.exe`. Keep `Launch.cmd` for command-line use.
- **Mac** — Open the DMG, drag AgySwarm into Applications and open the app. Choose ARM64 for Apple silicon. For the portable ZIP, extract it and run `Launch.command`.
- **Linux** — Install the downloaded package with `sudo apt install ./filename.deb` or `sudo dnf install ./filename.rpm` using its actual filename. Run `agyswarm` or use the desktop entry. For the tarball, extract the folder and run `./agyswarm`. Use a desktop keyring for native sign-in. You can paste a project path if Zenity is unavailable.

**Desktop launch** opens the dashboard in your browser without a terminal. Closing the tab keeps the app running. Open AgySwarm again to return to that dashboard. Choose **System check → Quit AgySwarm** to stop active work and close the server.

**Command-line launchers** run in a terminal. Keep that window open. To preview without signing in, run `./Launch.command --demo` on Mac, `.\Launch.cmd --demo` in Windows PowerShell or `./agyswarm --demo` in the Linux portable folder. Use the same launcher with `doctor` to check Git, Antigravity and Docker.

### Sign in on Windows

1. Install **Windows Standalone** for your processor. Open a trusted Git repository with an initial commit. Workers need [Git for Windows](https://git-scm.com/downloads) 2.38+ installed for all users in its default Program Files location.
2. Choose **Windows profile**, name your worker and select **Add worker account**. Use **This computer** only if you want to share your existing Windows sign-in with one worker.
3. If prompted, choose **Install Antigravity CLI**. The app can reuse a compatible CLI or download Google's verified executable once (about 336 MB on x64 or 312 MB on ARM64). Windows profiles use no Linux image.
4. Choose **Create Windows user** and approve the Windows administrator prompt. This creates a persistent standard local user named `Agy-` followed by 16 random characters. Confirm the executable path before approving. The Windows builds are unsigned.
5. Choose **Sign in with Google**. Open the sign-in link on this PC and choose the right Google account in your browser. **Copy Google link** lets you use a different browser profile. Keep the link private. Google sends the result directly to the official CLI. Wait for models to appear.
6. Select **Add another account** during setup or **Add account** from the board and repeat for a second worker. Use a different Google account in the browser. Each worker can run one turn at a time.

**Check both accounts** in **System check → Windows profiles**. Choose **Test parallel replies** to send two Plan requests using account quota. The check requires both first replies to say exactly `READY` and their CLI sessions to overlap. [Check before and after a Windows restart](docs/windows-standalone-check.md).

### How Windows profiles work

If setup stops before Windows confirms account creation, choose **Create Windows user** again. AgySwarm checks whether it can reuse that worker. If Windows rolled back the account, AgySwarm preserves the encrypted record and can restart setup.

The Windows account is real and may appear on the Windows sign-in screen. You do not need to switch users. The app requests elevation only for creating or removing the account. Local policy must permit new local users and Windows Secondary Logon. Use a private, fixed local NTFS data folder. Keep the same computer, Windows login and app data path. Switching Windows editions keeps your existing workers. Existing VM, WSL and Docker workers keep their original runtime.

AgySwarm generates a random non-expiring local password for the worker. It stores the local sign-in under the worker folder, protected by [Windows DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata) for your desktop login. The [official CLI](https://antigravity.google/docs/install/?tab=cli) manages Google authorization in each worker's Windows profile. Anyone able to run programs as your desktop user may be able to use these workers. Keep the app and user data private.

When the CLI identifies a signed-in address, the app saves a per-worker hash for local comparison. It checks for changed and duplicate addresses on reconnect and before **Test parallel replies**. The sign-in status output and raw address are excluded from this comparison record. When the CLI omits addresses, the test records your manual confirmation separately. AgySwarm leaves Google session storage and renewal to Antigravity.

When you reopen AgySwarm, it rechecks each saved sign-in independently and retries temporary network failures. Reconnection requires no new administrator approval. Queued work stays paused after a restart. An expired or revoked Google sign-in needs another browser sign-in. **Sign out** disconnects Google for just that worker. To retire it, sign out and choose **Remove Windows user** in the worker settings. Confirm the displayed username and Windows prompt. This deletes the generated local user and saved local sign-in. Windows profile files and board history remain on disk. Remove unwanted users before uninstalling AgySwarm. Uninstalling alone leaves accounts and app data in place.

Workers use read-only copies of Node and the CLI, roughly 400 MB on disk per worker plus Windows profile files and project data. Each task transfers a snapshot to the worker's profile and returns a patch to the review checkout. It supports up to 40,000 regular files, 128 MiB per checkout and archive, and a 32 MiB patch. Symlinks and submodules are unsupported. Install any build tools all workers need for all users. Each worker can access the network and any machine files its Windows account can read. Use trusted code only.

### Upgrading

New app-managed CLI downloads use version 1.6.6. AgySwarm reuses an existing app-local 1.6.4 installation if 1.6.6 is absent. Explicit CLI overrides keep priority. Updating the desktop app does not silently download another CLI.

Wait for active work to finish and quit AgySwarm before installing an update or opening another edition. Windows Setup uses the same per-user installation folder, Start menu shortcut and uninstall entry across editions. Run the new installer in the same location, or extract a new portable ZIP into a fresh folder. The desktop app reopens an existing instance if you leave it running.

Your board and workers stay in the same data folder, normally `%USERPROFILE%\.agyswarm` on Windows. Existing workers keep their original environment. Switching editions does not move Google sign-ins or convert a Docker worker into a Standalone VM worker. Use **Add account** to create a different worker. Keep your original data folder in place for saved sign-ins and the VM. Uninstalling the Windows app leaves this data on disk.

### Native CLI and source builds

If you prefer to install the app-local CLI from a terminal, run `.\Launch.cmd install-cli` or `./Launch.command install-cli` once. This optional command downloads version 1.6.6 from Google, checks its SHA-512 digest and places it in the app’s local data directory. It leaves your system CLI and shell settings alone. Use it if your existing CLI lacks browser links. Restart AgySwarm after installation.

For a source checkout on any supported system, install Node.js 22.18 or newer, then run the following from the project root.

```sh
npm ci
npm run build
npm run demo
```

The offline demo uses simulated sessions, diffs and counters. It never opens a real login, checks out a repository or spends tokens. Close it with Ctrl+C. For real work, run `npm start` or `npm start -- "/absolute/path/to/repository"`. Run `npm link` after building if you'd like the `agyswarm` command on your PATH.

## Check this computer

Choose **System check** on the welcome screen or in the sidebar to test Git, Antigravity CLI and Docker. The checks run locally when you open the dialog or click **Check again**. A demo check shows simulated results. If the native CLI is missing or only supports terminal sign-in, **Install for AgySwarm only** asks for confirmation before downloading. The in-app installer activates this copy immediately unless you have an explicit CLI override. Docker is optional, including for multiple accounts.

The CLI download shows bytes received, speed and a percentage when Google supplies the size. You can close the dialog while the download continues. **Cancel download** removes the partial file. Retry starts from the beginning. Once verification or installation starts, let it finish. Slow connections can take as long as needed while data is arriving. After 60 seconds without data the installer reports a stall.

## Connect accounts

1. Install [Git](https://git-scm.com/downloads) 2.38 or newer and configure your commit name and email. Open a trusted Git repository with an initial commit on a named branch.
2. Choose **This computer** for one native sign-in, or choose a separate environment. Windows downloads offer **Windows profile**, **Standalone VM**, **WSL** and **Docker**. Mac and Linux offer **Separate Google account** and **Show Docker option**. Name the worker and choose **Add worker account**.
3. For **Windows profile**, follow the [Windows setup steps](#sign-in-on-windows). For a Linux-based worker, choose **Set up** if prompted. For WSL and Standalone VM choose whether to leave **Keep me signed in** checked. Choose **Sign in with Google**, then **Open Google sign-in**. Use **Copy Google link** for another browser profile on the same computer. Check the account on Google's page. The CLI receives the browser callback directly. [Native and Docker sign-in](#other-sign-in-choices)
4. Return to the board and wait for the model list. Choose **Start chatting** or **Open board**. To add another worker, select **Add account** beside the workers. If a Docker worker is waiting for setup, **Add an account without Docker** lets you create another worker.
5. Choose a preferred model in account details or select one per task. **Refresh** fetches the available models and quota report. Each worker runs one turn at a time. Select multiple workers in Chat to run them in parallel.

Use one authorized Google account per worker. AgySwarm cannot verify whether two browser sign-ins used different accounts. It never rotates accounts to retry a limit. Follow [Google’s account and headless CLI rules](https://antigravity.google/docs/faq/#can-i-use-antigravity-cli-headless-mode-from-another-harness-or-share-accounts). No subscription is included.

### Private workers without Docker

Each private worker gets a separate Linux home, CLI history, D-Bus session and GNOME Keyring. Confirmed setup downloads Google's Antigravity CLI 1.6.6 and verifies the archive and Linux executable against pinned SHA-512 digests. Use trusted projects. Workers in the same Linux environment share a system user, file permissions and network access. They can reach other workers' files. Separate sign-ins do not provide a security sandbox.

#### Windows Standalone

Only the optional **Standalone VM** worker uses this environment. It runs without Docker, WSL or Lima. To set it up, enable **OpenSSH Client** in Windows Optional Features if missing. AgySwarm uses Windows `ssh.exe`, `ssh-keygen.exe` and `tar.exe` plus Git. You can leave OpenSSH Server disabled on Windows. [Windows OpenSSH setup](https://learn.microsoft.com/windows-server/administration/openssh/openssh_install_firstuse)

- **First setup** downloads about **580 MB plus Ubuntu packages**. That includes about 446 MB for QEMU, Ubuntu 24.04 Minimal and 7-Zip tools, then 133 MB for the Linux CLI. The app verifies these downloads and extracts the required tools locally. Allow several GB of free space. Keep AgySwarm open while the machine boots and installs packages.
- **One VM per data folder** serves all Standalone VM workers. It runs up to two tasks at once and queues additional turns. It uses 2 virtual CPUs, 2 GiB of RAM and a growing 16 GiB virtual disk under `~/.agyswarm/standalone`. OpenSSH connects over loopback and forwards the browser callback. Quitting AgySwarm stops the VM and retains its disk. QEMU software emulation can make setup, builds and tests slow. On ARM64, this worker is **experimental** and needs [Windows 11 with x64 emulation](https://learn.microsoft.com/windows/arm/apps-on-arm-x86-emulation).
- **Each turn** starts with a copy of the task checkout. The VM has no host folder mount. AgySwarm transfers tracked and nonignored untracked files, including pending edits, and creates a temporary Git repository there. The guest sees a fresh baseline without the original Git history. It returns the file changes as a patch to the task checkout for review. Ignored build output and ignored dependency folders stay behind. Guest commits return as edits.
- **Follow-ups** reuse the task’s files and include up to eight previous request and reply pairs, capped at 1,600 characters per message. Each turn uses a fresh guest path. Chat follows the thread’s sharing settings. AgySwarm does not ask the CLI to resume a conversation from a removed directory.
- **Transfer limits** are 40,000 files and 128 MiB of Git-visible content before and after the turn. The outgoing tar archive must also fit within 128 MiB including overhead, and the return patch within 32 MiB. Use regular files with portable filenames. Links, submodules and conflicting paths can block the transfer. Avoid editing the task checkout while a turn runs. Choose another worker type for larger repositories or projects that rely on links.

#### WSL, macOS and Linux

| Host | What the app needs |
| --- | --- |
| Windows WSL | An existing [WSL 2](https://learn.microsoft.com/windows/wsl/install) distribution named `Ubuntu`. Open Ubuntu once and create a regular user. Check the name and version with `wsl --list --verbose`. A worker check can wake Ubuntu. WSL may expose Windows drives and host programs. |
| macOS | [Lima 2 or later](https://lima-vm.io/docs/installation/). Setup creates or starts an Ubuntu 24.04 VM called `agyswarm` under `~/.agyswarm-lima`. It mounts the AgySwarm profiles folder read/write. Allow space for the Linux disk. |
| Linux | A regular user with Bash, D-Bus, GNOME Keyring, Git, util-linux, coreutils, curl, tar, gzip and CA certificates installed. The worker reports missing packages. |

On WSL and Mac, confirmed setup can install missing Ubuntu packages as root inside the guest. Linux hosts need their own system packages. Install project tools in the environment where the worker runs. WSL and Lima can keep running after you quit.

Keep Google links private. Copying puts a link on your system clipboard. Sign-in times out after ten minutes. If a browser sign-in stalls, cancel and retry on the same computer with localhost forwarding enabled. [WSL networking](https://learn.microsoft.com/windows/wsl/networking) · [Lima forwarding](https://lima-vm.io/docs/config/port/)

#### Keep me signed in

For **Standalone VM and WSL workers on Windows**, this optional checkbox starts selected. The official CLI stores its sign-in in the worker's Linux keyring. AgySwarm uses [Windows DPAPI](https://learn.microsoft.com/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata) to protect a random keyring unlock value for your Windows user and profile folder. Protect the whole data folder and your OS account. Processes running as you may be able to unlock saved sessions. DPAPI does not encrypt your chats, task files or VM disk.

AgySwarm tries to reconnect saved workers at startup, which can start the VM or Ubuntu. If the saved sign-in has expired, open the account and sign in again. To end a saved sign-in, reconnect the worker and choose **Sign out**. This runs the official CLI's logout for that worker. Your chats and task files remain.

Clear **Keep me signed in** before connecting for a temporary session. Temporary sessions, including private workers on Mac and Linux, end on **Disconnect** or when AgySwarm quits.

### Other sign-in choices

- **This computer** uses the native CLI and can reuse your [operating system’s Antigravity sign-in](https://antigravity.google/docs/install/?tab=cli). AgySwarm allows one native worker. Follow the [Windows steps](#sign-in-on-windows) or use **System check → Install for AgySwarm only** if needed. Choose **Sign in with Google** to use the default browser. **Use another browser** opens a terminal for manual code entry.
- **Docker** needs a running local Docker Linux engine. Start Docker Desktop in Linux container mode. Choose **Get Google sign-in link**, then create or unlock this worker's keyring in the terminal. Choose **Open Google sign-in** and paste Google's code only into the official CLI terminal. Keep the passphrase for future unlocks. **Stop container** locks the keyring and keeps the worker's volume. [Docker setup and limits](docker/README.md)

## Choose a model

**Refresh** in worker details reads that account’s model list from `agy models`. Select a worker’s preferred model, override it for a turn, or use **CLI default**. Each recipient can use a different model. If a saved selection disappears, refresh and choose one the account currently lists. Custom identifiers pass through to the CLI.

The offline demo uses **Gemini Neon**, **Gemini Helium**, **Gemini Carbon** and **Gemini Hydrogen**. Google’s [model guide](https://antigravity.google/docs/models/) lists Neon and Helium with context windows of up to 512K tokens. The figure is a ceiling. The app reports token usage separately and does not estimate remaining context from cumulative spend.

Neon, Helium and Hydrogen support Extra High (`xhigh`). Carbon offers Low, Medium and High. Where an [exact CLI model identifier](https://antigravity.google/docs/cli/headless/) already sets the effort, choose another available identifier to change it. Orchestrator uses its configured planner and executor settings. These selections depend on the worker’s account and CLI.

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

Tasks start from committed HEAD. Uncommitted and ignored project files, local dependencies and untracked configuration stay in the original folder. Native tasks use Git worktrees. Private and Docker tasks use shallow local clones with no remote. Plan replies can reuse a checkout for the same worker and chat while HEAD stays the same. Edit follow-ups build on that worker’s pending changes. Review the latest turn before merging. The Docker image includes Node and Git. Add any other required toolchains yourself. The CLI may deny tools requiring approval in headless mode.

Inspect binary files and large patches in the checkout. The inline preview is capped at 64,000 bytes. Applying a task can include more than the displayed excerpt. Native cleanup removes only clean worktrees and retains branches. Private and Docker clones remain for manual review and cleanup. Stop a container when finished to lock its keyring. Closing the browser or server alone leaves it running.

## Swarm settings

Open **Swarm settings** in the top bar. These settings are stored locally and take effect when a worker starts its next turn.

- **Project instructions** apply to every worker in the selected project. For example, enter “Use pnpm and run pnpm test before handing off changes.” The app sends up to 4,000 characters to the CLI for tasks, planning and chat, even when **Share context** is off. Keep secrets out of this field. Changing or clearing the instructions starts fresh CLI conversations for subsequent turns and preserves the visible history and checkouts.
- **Parallel workers** limits how many turns can run at once across **all projects**. Choose 1 to work sequentially, 2–32 for a cap, or **Automatic** to keep the default scheduling rules. Reducing the limit lets in-progress turns finish. Each account still runs one turn at a time, and the optional Standalone VM still runs at most two.

## Manage the queue

- Open the worker’s details and select **Pause**. A running turn finishes. Later work waits while other workers continue. Select **Resume** to dispatch waiting work. A paused global queue still takes precedence.
- Select a fresh queued Code or Research task and choose **Edit task** to change the worker, model, effort or instructions. Pause first if you want to guarantee time to edit. Tasks that have started or rely on prerequisites keep their original assignment.
- **Run next** moves a task ahead of other pending work on the same worker. It preserves dependencies, pause settings and the order of earlier chat turns.
- A stopped worker or a failed sign-in check holds queued work until the account is ready again.

## Chat controls

![AgySwarm shared thread in the offline demo](docs/thread.png)

- Use **Find in chat** to search the entire active thread, including messages outside the current view. Use **Chat actions** to rename a named chat or download the current thread as Markdown. An export includes all messages in that chat even when a search is active. It can include private code and prompts. Review it before sharing.
- **Access** defaults to Plan. Edit works in the worker’s own checkout and puts the change on the board. Full access requires confirmation on every send or retry and passes [`--dangerously-skip-permissions`](https://antigravity.google/docs/cli/reference/). A native worker can execute commands as your OS user. A Docker worker can reach its profile files, mounted checkouts and the network. Review protects the normal merge path only.
- Open **Context** before sending to preview the recent messages AgySwarm will include for each recipient. Expand a worker to inspect the excerpts. The preview is recalculated when work starts, so pending replies may change it. Project instructions and explicit file and skill selections still apply.

![Context preview per worker in the offline demo](docs/context.png)

- **Fresh context** skips prior chat excerpts and the previous CLI conversation for one send. Existing files, including pending edits, stay in the checkout. It resets after a successful send. Later messages can include earlier history again. Start a new chat for a lasting separation.
- **Share context** in the recipient menu includes up to 16 earlier messages in this project and chat, with up to 1,600 characters per message. Turn it off to send each worker only its own replies and messages addressed to it. Turning it back on can share earlier messages. A resumed CLI conversation may retain more history. Use a new chat for a separate topic. Concurrent replies are independent. Send a follow-up to have the workers compare their answers.
- **Tools → Files** attaches up to five committed text files, each up to 16 KiB. An edit follow-up uses the pending checkout’s base revision. File filters are a convenience. Check the selected content before sending it.
- **Tools → Skills** discovers [Antigravity skills](https://antigravity.google/docs/skills/) in standard project and profile folders, including `.agents/skills`. Select up to five names. Workers are instructed to read their local copies and report unavailable skills. Put shared skills in the repository and commit them first.
- **Tools → MCP** manages [MCP servers](https://antigravity.google/docs/mcp/) through the selected account’s CLI. Add an HTTPS endpoint or a local command, toggle a server or remove it. Replacing a disabled server with the same name can enable it again. Only use trusted servers and commands. Set up secrets and any external authentication separately in the respective environment.
- Press **N** for a new task, **P** to open a project and **/** to search the board. In chat, Enter sends and Shift+Enter adds a new line.

## Usage and privacy

Open **Usage** to compare workers and models for the current project or all projects. The 24-hour and 7-day windows use each turn’s start time. All-time totals cover saved history. Running, failed and retried turns can all contribute. Queued turns that never started are excluded.

![Usage by worker and model for a simulated project](docs/usage.png)

**Export CSV** saves the selected range with a row per project, worker and model. It includes names and token counters. It omits file paths, prompts, responses, instructions and sign-in data. Check the names before sharing. **Reported** counts turns with a total or both input and output counts. A blank counter means unavailable. A zero is a reported value.

- Token totals come from [CLI streaming results](https://antigravity.google/docs/cli/headless/). Interim step counts are replaced by the final result. Cached and thinking tokens are breakdowns. Missing counters are unavailable. Only turns launched here contribute to the totals.
- **Quota** shows the last provider report from `agy usage` or the older `agy --print /usage`. The optional plan name is your label. [Quota availability](https://antigravity.google/docs/cli/commands/usage/) depends on the account and version. Limits can be per model group and time window. There is no conversion from tokens to subscription balance.
- The server binds to 127.0.0.1. Keep the private dashboard URL to yourself. AgySwarm stores prompts, responses, usage, checkout paths and profile settings in plain local files under `~/.agyswarm`. Protect that folder, including the Standalone VM disk and SSH identity. Also protect Docker volumes and the Linux worker homes and keyrings under `~/.local/share/agyswarm` in the guest or Linux host. Changes and prompts can be sent to Google by the CLI. There is no application analytics service.
- Worktrees separate edits. They provide no OS sandbox. Native tools run as your OS user. Container tools can access the account's other task folders and the network. Use only trusted repositories, instructions and accounts you control.
- On restart, interrupted turns require manual retry. Previously queued tasks are paused to avoid unexpected usage.

## CLI

```text
agyswarm [folder] [--port 0] [--no-open]
agyswarm --demo
agyswarm --desktop
agyswarm doctor
agyswarm install-cli
agyswarm login <session-id> [--manual]
agyswarm --home <data-folder>
```

For portable builds use `.\Launch.cmd` on Windows, `./Launch.command` on Mac or `./agyswarm` on Linux. The `login` command handles native and Docker workers. Sign in to private workers through the dashboard. Windows profile management requires a desktop ZIP or installer with the Windows helper and bundled Node runtime. For a local source build use `node dist/src/cli.js`. If you use a custom data directory, supply the same `--home` on manual login. Use `DOCKER_CONTEXT` to select an existing local Docker context before launch. Set `AGYSWARM_HOME` to change the default directory or `AGYSWARM_AGY_BIN` to point to an absolute native CLI executable path.

## Development

```sh
npm test
npx playwright install chromium
npm run ui-test
npm pack
```

Run `bash docker/smoke.sh` on a Docker-enabled Linux or macOS machine to exercise disposable workers.

Run `npm run portable` on a Mac or Linux host with curl, tar, unzip, zip, Go 1.26.2+ and NSIS 3.08+ (`makensis`) to create ten ZIPs in `release/`. Windows needs NSIS for the desktop launcher. Each Windows architecture produces three ZIPs. The two Linux ZIPs are intermediate files for the Linux packaging script. The build verifies the pinned Node.js downloads against their checksums. To build a single target, use `npm run portable -- --target win-x64` or substitute another OS and architecture.

The [Desktop installers workflow](.github/workflows/release.yml) builds and tests the packages. When creating a draft release from main, it checks all 24 filenames and adds `SHA256SUMS`. The packaging scripts are `bash scripts/windows.sh` (Ubuntu with NSIS), `bash scripts/macos.sh` (Mac with Xcode command-line tools) and `bash scripts/linux.sh` (Ubuntu with the tools listed in that file). Each accepts an optional architecture, `x64` or `arm64`. The test suite uses temporary repositories and controlled CLI fixtures. No Google subscription is needed for tests.

Additional checks after building are available for local integrations.

| Command | Coverage |
| --- | --- |
| `npm run verify:cli -- /absolute/path/to/agy` | Exercises the installed CLI’s MCP add, list, update, enable, disable and remove operations in disposable profiles. |
| `npm run verify:workers` | Starts two offline Docker workers using the local `agyswarm-worker:1` image. Tests link delivery and cancellation with separate keyrings and no Google connection. Build the image from `docker/` first. |
| `npm run verify:portable` | Tests the current platform’s portable archives in a path with spaces, including demo and empty live workspaces. On Windows it checks the edition and desktop quit action in all three ZIPs. |

[Contributing](CONTRIBUTING.md) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
