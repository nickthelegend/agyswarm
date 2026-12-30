## Choose models and see what each worker gets

- **Models** use the CLI list from each account. The refreshed demo shows Gemini Neon, Helium, Carbon and Hydrogen. The picker explains supported effort levels and shows the [documented context ceiling](https://antigravity.google/docs/models/) for Neon and Helium. Use **Refresh** in worker details after changing accounts or plans.
- **Chat → Context** lets you inspect each recipient’s recent messages before sending. Choose **Fresh context** to skip prior conversation history for one send while keeping project instructions, explicit attachments and ongoing file edits.
- **Antigravity CLI 1.6.6** is the new verified download. Existing app-local 1.6.4 installations still work.
- **Usage** breaks down reported tokens by worker and model. Filter by project, compare 24 hours, 7 days or all time, and export the selected summary to CSV.
- **Swarm settings** lets you save instructions for a project and set how many workers can run across projects. Lowering the limit lets current turns finish. Instructions go to every new turn, even with shared chat context off. Keep secrets out.
- **CLI setup** shows download progress and speed. You can cancel a transfer and start again without leaving a partial installation.

Thanks to [@shinothelegend](https://github.com/shinothelegend) for [#1](https://github.com/nickthelegend/agyswarm/pull/1). A slow CLI download can keep going while data arrives, and workers clear stale errors on restart.

## Downloads

| System and edition | Intel / AMD x64 | ARM64 |
| --- | --- | --- |
| Windows Standalone | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-win-x64-standalone-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-win-x64-standalone.zip) | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-win-arm64-standalone-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-win-arm64-standalone.zip) |
| Windows WSL | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-win-x64-wsl-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-win-x64-wsl.zip) | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-win-arm64-wsl-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-win-arm64-wsl.zip) |
| Windows Docker | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-win-x64-docker-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-win-x64-docker.zip) | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-win-arm64-docker-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-win-arm64-docker.zip) |
| macOS 13.5+ | [DMG](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-darwin-x64.dmg) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-darwin-x64.zip) | [DMG](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-darwin-arm64.dmg) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-darwin-arm64.zip) |
| Linux (glibc) | [DEB](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-linux-x64.deb) · [RPM](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-linux-x64.rpm) · [tar.gz](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-linux-x64.tar.gz) | [DEB](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-linux-arm64.deb) · [RPM](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-linux-arm64.rpm) · [tar.gz](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-linux-arm64.tar.gz) |

[SHA256SUMS](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/SHA256SUMS) · [Source ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/AgySwarm-0.6.0-source.zip) · [npm tarball](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.0/agyswarm-0.6.0.tgz)

Desktop packages include Node.js. Verify the SHA-256 digest against **SHA256SUMS**. Windows binaries are unsigned. The Mac app is ad-hoc signed without Apple notarization. Your OS may warn or block launch. Source and npm builds need Node.js 22.18+.

- **Windows** — Run Setup and open AgySwarm from Start, or extract the whole ZIP and open `AgySwarm.exe`. Use `Launch.cmd` for CLI commands.
- **Mac** — Drag the app from the DMG to Applications, or extract the ZIP and run `Launch.command`. Choose ARM64 for Apple silicon.
- **Linux** — Install the DEB on Debian or Ubuntu, or the RPM on Fedora. For the tarball, extract it and run `./agyswarm`. Add `--demo` to any command-line launcher for an offline preview.

![AgySwarm Usage with sample data](https://raw.githubusercontent.com/nickthelegend/agyswarm/v0.6.0/docs/usage.png)

**For multiple Google accounts, install Windows Standalone and choose Windows profile for each worker.** Set up and manage workers from AgySwarm without a terminal, VM, WSL, Docker or Lima. The standard Windows administrator prompt is required to create or remove a user.

## Sign in on Windows

1. Install **Windows Standalone** for your processor. Open a trusted Git repository with an initial commit. Workers need [Git for Windows](https://git-scm.com/downloads) 2.38+ installed for all users in its default Program Files location.
2. Choose **Windows profile**, name your worker and select **Add worker account**. Use **This computer** only if you want to share your existing Windows sign-in with one worker.
3. If prompted, choose **Install Antigravity CLI**. The app can reuse a compatible CLI or download Google's verified executable once (about 336 MB on x64 or 312 MB on ARM64). Windows profiles use no Linux image.
4. Choose **Create Windows user** and approve the Windows administrator prompt. This creates a persistent standard local user named `Agy-` followed by 16 random characters. Confirm the executable path before approving. The Windows builds are unsigned.
5. Choose **Sign in with Google**. Open the sign-in link on this PC and choose the right Google account in your browser. **Copy Google link** lets you use a different browser profile. Keep the link private. Google sends the result directly to the official CLI. Wait for models to appear.
6. Select **Add account** and repeat for another worker. In Chat, choose both workers to send a parallel request. Each worker can run one turn at a time.

The app checks each saved sign-in when you reopen it. Google may require you to sign in again after expiry or revocation. The official CLI holds Google credentials. Windows DPAPI protects the generated Windows password for your desktop login and worker folder. Keep that folder private. Plan on about 400 MB of local tool copies per worker plus its Windows files and checkouts.

Sign out and remove generated users from worker settings before uninstalling if you no longer need them. Removing the account leaves its Windows profile files and your board on disk. [How profiles work and what they can access](https://github.com/nickthelegend/agyswarm/blob/v0.6.0/README.md#how-windows-profiles-work)

## Choose a Windows edition

Install **one** edition. They share the same board and worker types. The edition sets the initial choices. **Show other options** lets you mix workers.

- **Standalone** starts with **This computer**. Choose **Windows profile** for separate accounts. **Standalone VM** remains available for an optional app-managed Ubuntu VM. Read the [requirements and limits](https://github.com/nickthelegend/agyswarm/blob/v0.6.0/README.md#windows-standalone) before setup.
- **WSL** uses an existing WSL 2 distribution named `Ubuntu`. Open it once to create a regular user. Confirmed setup can install missing Linux packages there.
- **Docker** needs Docker Desktop in Linux container mode. Choose **Get Google sign-in link**, unlock the keyring in the terminal, sign in on Google's page and paste the code only into the official CLI terminal. **Stop container** locks that worker's keyring.

## Add a Linux-based worker

1. Use **System check** to verify Git 2.38+. Select **Add account**, choose an environment, name the worker and select **Add worker account**.
2. For a separate worker without Docker, choose **Set up** if prompted. On Mac this needs Lima 2+ and mounts the profiles folder read/write. Linux needs D-Bus and GNOME Keyring.
3. Choose **Sign in with Google** and **Open Google sign-in** for a private worker. Select the correct Google account in a browser on this computer. The CLI receives the callback. Keep sign-in links private. Use only accounts you are authorized to use. No subscription is included.

**Keep me signed in** is optional and initially checked for Windows Standalone VM and WSL workers. Windows DPAPI protects the worker's keyring unlock value for the current Windows user and profile folder. The CLI keeps the sign-in in a separate Linux keyring. AgySwarm tries to reconnect saved workers on startup. Choose **Sign out** on a connected worker to end its saved sign-in. Uncheck the option for a temporary session that ends on disconnect or quit.

## Optional Standalone VM requirements

The **Standalone VM** worker needs Windows OpenSSH Client, `tar.exe` and Git. First setup downloads about **580 MB plus Ubuntu packages**, including QEMU, Ubuntu, 7-Zip tools and the Linux CLI. Allow several GB on disk. Standalone VM workers share one VM with 2 virtual CPUs, 2 GiB RAM and a growing 16 GiB disk. Software emulation can be slow. The ARM64 worker is experimental and needs Windows 11 with x64 emulation.

Each turn copies Git-visible files from the task checkout into a temporary Git repository in the VM. The app mounts no host folders. The transfer supports up to 40,000 regular files, 128 MiB for the checkout and archive, and 32 MiB for the return patch. Links, submodules and conflicting paths can prevent transfer. Review the resulting changes before applying them.

Separate keyrings and checkouts do not isolate untrusted code. Workers sharing a Linux user can access one another's files. WSL can expose Windows drives. Protect your data folder, which includes task history and the Standalone VM. [Setup, privacy and limits](https://github.com/nickthelegend/agyswarm/blob/v0.6.0/README.md#private-workers-without-docker)

## Upgrading

Finish active work and choose **System check → Quit AgySwarm**. Closing the browser tab leaves the server running. Run the new Setup in the same location or extract the new portable ZIP to a fresh folder. All Windows editions use a single installation and data folder. Existing workers keep their original environment and history. Add a new worker to change environments.

[Full guide](https://github.com/nickthelegend/agyswarm/blob/v0.6.0/README.md) · [Report an issue](https://github.com/nickthelegend/agyswarm/issues)
