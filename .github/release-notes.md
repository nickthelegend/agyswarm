AgySwarm is a local development board and shared coding chat for Google Antigravity CLI. Give each account its own worker, send a task to one or more workers, and review changes before applying them to your project.

## Pick your download

| Computer | File to choose | First launch |
| --- | --- | --- |
| Most Windows PCs | `win-x64-Setup.exe` | Run Setup, then open AgySwarm from Start. |
| Windows on ARM | `win-arm64-Setup.exe` | Run Setup, then open AgySwarm from Start. |
| Apple silicon Mac | `darwin-arm64.dmg` | Drag AgySwarm into Applications and open it. |
| Intel Mac | `darwin-x64.dmg` | Drag AgySwarm into Applications and open it. |
| Debian or Ubuntu | `linux-x64.deb` or `linux-arm64.deb` | Install the package, then run `agyswarm`. |
| Fedora or compatible RPM system | `linux-x64.rpm` or `linux-arm64.rpm` | Install the package, then run `agyswarm`. |

Portable builds include Node.js too. Extract the Windows or Mac ZIP and run **Launch.cmd** or **Launch.command**. On Linux extract the **tar.gz** and run `./agyswarm`. Add `--demo` to try the board offline.

**Before you install** — The Windows installers are unsigned and the Mac apps are ad-hoc signed without Apple notarization. Your OS may warn or block launch. Use the included SHA256SUMS to check downloads. The source and npm tarball are available for users with Node.js 22.18+.

**First run** — Leave the terminal open. In your browser, choose **System check** to verify Git 2.38+ and install the official CLI if needed. Use **This computer** for one account. Additional accounts need Docker running Linux containers. Sign in with your own authorized accounts. The application does not include an Antigravity subscription.

[Setup and usage](https://github.com/nickthelegend/agyswarm#first-run) · [Report an issue](https://github.com/nickthelegend/agyswarm/issues)
