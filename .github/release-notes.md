AgySwarm is a local development board and shared coding chat for Google Antigravity CLI. Give each account its own worker, send a task to one or more workers, and review changes before applying them to your project.

## Windows Docker fix

If Docker Desktop’s Linux engine is offline, AgySwarm now catches it before opening PowerShell. Choose **Start Docker Desktop** and wait for the engine check to pass, then choose **Get Google sign-in link**. **Use this computer** lets you set up or select your one local worker while the separate account stays isolated.

## Sign in and start chatting

- **This computer** opens Google in your browser using Antigravity CLI 1.6.4. Use **System check** to install the app-local CLI if your version only supports terminal sign-in. Docker workers and **Use another browser** still use a terminal for the private keyring or code.
- After sign-in, choose **Start chatting** or **Open board**. The **Chat** tab opens your conversations. **Running** counts active workers.
- New tasks open directly to their replies. A verified clean checkout can finish without a merge. Changes and work required by another queued task still need your approval.
- Upgrading from v0.2.0? Close AgySwarm first. Install the new build, then open your project. AgySwarm rechecks older zero-file reviews against their checkout. You can keep your existing data folder.

## Pick your download

| System | Intel / AMD x64 | ARM64 |
| --- | --- | --- |
| Windows | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/AgySwarm-0.2.1-win-x64-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/AgySwarm-0.2.1-win-x64.zip) | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/AgySwarm-0.2.1-win-arm64-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/AgySwarm-0.2.1-win-arm64.zip) |
| macOS 13.5+ | [Intel DMG](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/AgySwarm-0.2.1-darwin-x64.dmg) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/AgySwarm-0.2.1-darwin-x64.zip) | [Apple silicon DMG](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/AgySwarm-0.2.1-darwin-arm64.dmg) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/AgySwarm-0.2.1-darwin-arm64.zip) |
| Linux (glibc) | [DEB](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/AgySwarm-0.2.1-linux-x64.deb) · [RPM](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/AgySwarm-0.2.1-linux-x64.rpm) · [tar.gz](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/AgySwarm-0.2.1-linux-x64.tar.gz) | [DEB](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/AgySwarm-0.2.1-linux-arm64.deb) · [RPM](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/AgySwarm-0.2.1-linux-arm64.rpm) · [tar.gz](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/AgySwarm-0.2.1-linux-arm64.tar.gz) |

[SHA256SUMS](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/SHA256SUMS) · [Source](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/AgySwarm-0.2.1-source.zip) · [npm tarball](https://github.com/nickthelegend/agyswarm/releases/download/v0.2.1/agyswarm-0.2.1.tgz)

On Windows run Setup and open AgySwarm from Start. On macOS drag AgySwarm into Applications. On Linux use the DEB for Debian or Ubuntu, or the RPM for Fedora.

Portable builds include Node.js too. Extract the Windows or Mac ZIP and run **Launch.cmd** or **Launch.command**. On Linux extract the **tar.gz** and run `./agyswarm`. Add `--demo` to try the board offline.

**Before you install** — The Windows installers are unsigned and the Mac apps are ad-hoc signed without Apple notarization. Your OS may warn or block launch. Use the included SHA256SUMS to check downloads. The source and npm tarball are available for users with Node.js 22.18+.

**First run** — Leave the terminal open. In your browser, choose **System check** to verify Git 2.38+ and install the official CLI if needed. Use **This computer** for one account. Additional accounts need Docker running Linux containers. Sign in with your own authorized accounts. The application does not include an Antigravity subscription.

[Setup and usage](https://github.com/nickthelegend/agyswarm#first-run) · [Report an issue](https://github.com/nickthelegend/agyswarm/issues)
