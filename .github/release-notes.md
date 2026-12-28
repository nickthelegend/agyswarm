AgySwarm v0.4.1 lets you set up **one native Google sign-in per Windows user** directly from the app. Choose **Windows Standalone → This computer** for a single account. You can work without a VM, Docker, WSL or Lima.

## Sign in on Windows

1. Open a trusted Git repository with an initial commit. Choose **This computer**, name your worker and select **Add worker account**.
2. AgySwarm reuses your installed `agy` if it supports browser sign-in and streaming chat. If needed, choose **Install Antigravity CLI** to approve a CLI-only download from Google (about **335 MB on x64** or **311 MB on ARM64**). AgySwarm verifies the download and keeps it in its data folder.
3. Choose **Sign in with Google** if prompted. The official CLI opens your default browser. Choose your account on Google's page and return to the dashboard.

AgySwarm shares the native Antigravity sign-in for that Windows user. On startup it clears the old ready status and silently rechecks a previously connected native account through the CLI. This check leaves queued work paused and never opens a sign-in page.

## Choose a Windows edition

Install **one** edition. They share the same board and worker types. The edition sets the initial choices. **Show other options** lets you mix workers.

- **Standalone** starts with **This computer**. For a separate account, choose **Standalone VM** to run a worker in an optional app-managed Ubuntu VM. Read the [requirements and limits](https://github.com/nickthelegend/agyswarm/blob/v0.4.1/README.md#windows-standalone) before setup.
- **WSL** uses an existing WSL 2 distribution named `Ubuntu`. Open it once to create a regular user. Confirmed setup can install missing Linux packages there.
- **Docker** needs Docker Desktop in Linux container mode. Choose **Get Google sign-in link**, unlock the keyring in the terminal, sign in on Google's page and paste the code only into the official CLI terminal. **Stop container** locks that worker's keyring.

## Downloads

| System and edition | Intel / AMD x64 | ARM64 |
| --- | --- | --- |
| Windows Standalone | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-win-x64-standalone-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-win-x64-standalone.zip) | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-win-arm64-standalone-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-win-arm64-standalone.zip) |
| Windows WSL | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-win-x64-wsl-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-win-x64-wsl.zip) | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-win-arm64-wsl-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-win-arm64-wsl.zip) |
| Windows Docker | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-win-x64-docker-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-win-x64-docker.zip) | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-win-arm64-docker-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-win-arm64-docker.zip) |
| macOS 13.5+ | [DMG](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-darwin-x64.dmg) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-darwin-x64.zip) | [DMG](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-darwin-arm64.dmg) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-darwin-arm64.zip) |
| Linux (glibc) | [DEB](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-linux-x64.deb) · [RPM](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-linux-x64.rpm) · [tar.gz](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-linux-x64.tar.gz) | [DEB](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-linux-arm64.deb) · [RPM](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-linux-arm64.rpm) · [tar.gz](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-linux-arm64.tar.gz) |

[SHA256SUMS](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/SHA256SUMS) · [Source ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/AgySwarm-0.4.1-source.zip) · [npm tarball](https://github.com/nickthelegend/agyswarm/releases/download/v0.4.1/agyswarm-0.4.1.tgz)

Desktop packages include Node.js. Verify the SHA-256 digest against **SHA256SUMS**. Windows binaries are unsigned. The Mac app is ad-hoc signed without Apple notarization. Your OS may warn or block launch. Source and npm builds need Node.js 22.18+.

- **Windows** — Run Setup and open AgySwarm from Start, or extract the whole ZIP and open `AgySwarm.exe`. Use `Launch.cmd` for CLI commands.
- **Mac** — Drag the app from the DMG to Applications, or extract the ZIP and run `Launch.command`. Choose ARM64 for Apple silicon.
- **Linux** — Install the DEB on Debian or Ubuntu, or the RPM on Fedora. For the tarball, extract it and run `./agyswarm`. Add `--demo` to any command-line launcher for an offline preview.

## Add a separate worker

1. Use **System check** to verify Git 2.38+. Select **Add account**, choose an environment, name the worker and select **Add worker account**.
2. For a separate worker without Docker, choose **Set up** if prompted. On Mac this needs Lima 2+ and mounts the profiles folder read/write. Linux needs D-Bus and GNOME Keyring.
3. Choose **Sign in with Google** and **Open Google sign-in** for a private worker. Select the correct Google account in a browser on this computer. The CLI receives the callback. Keep sign-in links private. Use only accounts you are authorized to use. No subscription is included.

**Keep me signed in** is optional and initially checked for Windows Standalone VM and WSL workers. Windows DPAPI protects the worker's keyring unlock value for the current Windows user and profile folder. The CLI keeps the sign-in in a separate Linux keyring. AgySwarm tries to reconnect saved workers on startup. Choose **Sign out** on a connected worker to end its saved sign-in. Uncheck the option for a temporary session that ends on disconnect or quit.

## Optional Standalone VM requirements

The **Standalone VM** worker needs Windows OpenSSH Client, `tar.exe` and Git. First setup downloads about **580 MB plus Ubuntu packages**, including QEMU, Ubuntu, 7-Zip tools and the Linux CLI. Allow several GB on disk. Standalone VM workers share one VM with 2 virtual CPUs, 2 GiB RAM and a growing 16 GiB disk. Software emulation can be slow. The ARM64 worker is experimental and needs Windows 11 with x64 emulation.

Each turn copies Git-visible files from the task checkout into a temporary Git repository in the VM. The app mounts no host folders. The transfer supports up to 40,000 regular files, 128 MiB for the checkout and archive, and 32 MiB for the return patch. Links, submodules and conflicting paths can prevent transfer. Review the resulting changes before applying them.

Separate keyrings and checkouts do not isolate untrusted code. Workers sharing a Linux user can access one another's files. WSL can expose Windows drives. Protect your data folder, which includes task history and the Standalone VM. [Setup, privacy and limits](https://github.com/nickthelegend/agyswarm/blob/v0.4.1/README.md#private-workers-without-docker)

## Upgrading

Finish active work and choose **System check → Quit AgySwarm**. Closing the browser tab leaves the server running. Run the new Setup in the same location or extract the new portable ZIP to a fresh folder. All Windows editions use a single installation and data folder. Existing workers keep their original environment and history. Add a new worker to change environments.

[Full guide](https://github.com/nickthelegend/agyswarm/blob/v0.4.1/README.md) · [Report an issue](https://github.com/nickthelegend/agyswarm/issues)
