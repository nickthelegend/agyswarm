AgySwarm is a local development board and shared coding chat for Google Antigravity CLI. Give each account its own worker, send a task to one or more workers, and review changes before applying them to your project.

## Connect multiple Google accounts without Docker

1. Open the installed desktop app, choose a Git project and click **Add account** on the board. If your old worker is stuck waiting for Docker, choose **Add an account without Docker**.
2. Choose **Separate Google account** and name the worker. Select **Set up** if prompted, then **Sign in with Google**.
3. Click **Open Google sign-in** or **Copy Google link** for another browser on this computer. Choose your account on Google's page. Return to AgySwarm for model selection, shared chat and parallel tasks.

**Requirements** are WSL 2 with an initialized Ubuntu distribution named `Ubuntu` on Windows, Lima 2+ on Mac, or Linux with D-Bus and GNOME Keyring. Confirmed setup can install Ubuntu packages in the guest and downloads a verified Google CLI. The Mac guest mounts AgySwarm’s profiles directory read/write. [Setup guide](https://github.com/nickthelegend/agyswarm#private-workers-without-docker)

**Session lifetime** is until you disconnect or quit. The app keeps private keyrings separate. Workers share OS user permissions, so use trusted projects. No credentials are transferred from older workers. Your native account and optional Docker workers are still available.

**Desktop launch** opens the browser without a terminal. Closing the tab keeps the server running. Open the app again to return, or choose **System check → Quit AgySwarm** to stop it. Close previous versions before upgrading.

## Pick your download

| System | Intel / AMD x64 | ARM64 |
| --- | --- | --- |
| Windows | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-win-x64-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-win-x64.zip) | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-win-arm64-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-win-arm64.zip) |
| macOS 13.5+ | [Intel DMG](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-darwin-x64.dmg) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-darwin-x64.zip) | [Apple silicon DMG](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-darwin-arm64.dmg) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-darwin-arm64.zip) |
| Linux (glibc) | [DEB](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-linux-x64.deb) · [RPM](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-linux-x64.rpm) · [tar.gz](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-linux-x64.tar.gz) | [DEB](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-linux-arm64.deb) · [RPM](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-linux-arm64.rpm) · [tar.gz](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-linux-arm64.tar.gz) |

[SHA256SUMS](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/SHA256SUMS) · [Source](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/AgySwarm-0.3.0-source.zip) · [npm tarball](https://github.com/nickthelegend/agyswarm/releases/download/v0.3.0/agyswarm-0.3.0.tgz)

On Windows run Setup and open AgySwarm from Start. On macOS drag AgySwarm into Applications. On Linux use the DEB for Debian or Ubuntu, or the RPM for Fedora.

Portable builds include Node.js too. Extract the Windows or Mac ZIP and run **Launch.cmd** or **Launch.command**. On Linux extract the **tar.gz** and run `./agyswarm`. Add `--demo` to try the board offline.

**Before you install** — The Windows installers are unsigned and the Mac apps are ad-hoc signed without Apple notarization. Your OS may warn or block launch. Use the included SHA256SUMS to check downloads. The source and npm tarball are available for users with Node.js 22.18+.

**First run** — Use **System check** to verify Git 2.38+ and install the native CLI if needed. Sign in with accounts you own and are authorized to use. No subscription is included. Portable command-line launchers still open a terminal.

[Setup and usage](https://github.com/nickthelegend/agyswarm#first-run) · [Report an issue](https://github.com/nickthelegend/agyswarm/issues)
