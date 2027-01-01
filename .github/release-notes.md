## Windows profiles and parallel replies

AgySwarm v0.6.2 is available for Windows, macOS and Linux. For multiple Google accounts on Windows, install **Standalone** and choose **Windows profile** for each worker. This setup needs no Docker, WSL, VM or terminal.

- **Interrupted setup** can resume when you choose **Create Windows user** again. AgySwarm checks the existing user before reuse and preserves the encrypted record if Windows rolled back creation.
- **Saved sign-ins** reconnect independently when you open the app. Temporary network failures get several retries. A revoked or expired Google session may require another browser sign-in.
- **Account checks** detect duplicate or changed addresses when the CLI reports them. If either address is unavailable, the parallel check asks for your confirmation and records it separately.
- **Test parallel replies** in **System check → Windows profiles** sends two Plan requests using account quota. Both first replies must say exactly `READY` and their CLI streams must overlap. [Check two accounts after a restart](https://github.com/nickthelegend/agyswarm/blob/v0.6.2/docs/windows-standalone-check.md).

## Downloads

| System and edition | Intel / AMD x64 | ARM64 |
| --- | --- | --- |
| Windows Standalone | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-x64-standalone-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-x64-standalone.zip) | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-arm64-standalone-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-arm64-standalone.zip) |
| Windows WSL | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-x64-wsl-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-x64-wsl.zip) | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-arm64-wsl-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-arm64-wsl.zip) |
| Windows Docker | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-x64-docker-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-x64-docker.zip) | [Setup EXE](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-arm64-docker-Setup.exe) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-win-arm64-docker.zip) |
| macOS 13.5+ | [DMG](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-darwin-x64.dmg) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-darwin-x64.zip) | [DMG](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-darwin-arm64.dmg) · [ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-darwin-arm64.zip) |
| Linux (glibc) | [DEB](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-linux-x64.deb) · [RPM](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-linux-x64.rpm) · [tar.gz](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-linux-x64.tar.gz) | [DEB](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-linux-arm64.deb) · [RPM](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-linux-arm64.rpm) · [tar.gz](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-linux-arm64.tar.gz) |

[SHA256SUMS](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/SHA256SUMS) · [Source ZIP](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/AgySwarm-0.6.2-source.zip) · [npm tarball](https://github.com/nickthelegend/agyswarm/releases/download/v0.6.2/agyswarm-0.6.2.tgz)

Windows installers are unsigned. The macOS app is ad-hoc signed without Apple notarization. Compare the downloaded file with **SHA256SUMS**. Desktop packages include Node.js. Source and npm builds require Node.js 22.18 or newer.

## Install or upgrade

- **Windows** — Finish any active work and choose **System check → Quit AgySwarm**. Run Setup in the existing location under the same Windows login. For a portable install, extract the ZIP to a new folder and open `AgySwarm.exe`. Keep the existing app data folder. Creating a Windows profile requires administrator approval and Git for Windows 2.38+ installed for all users.
- **macOS** — Choose ARM64 for Apple silicon or x64 for Intel. Drag AgySwarm from the DMG into Applications.
- **Linux** — Install the DEB on Debian or Ubuntu, the RPM on Fedora, or extract the tarball and run `./agyswarm`.

**Verification scope** — This release was reviewed in source and compiled for each platform. The app, live Google sign-ins and physical Windows reboot were not tested for this release.

[Setup guide](https://github.com/nickthelegend/agyswarm/blob/v0.6.2/README.md#first-run) · [Windows profiles](https://github.com/nickthelegend/agyswarm/blob/v0.6.2/README.md#how-windows-profiles-work) · [Upgrade guide](https://github.com/nickthelegend/agyswarm/blob/v0.6.2/README.md#upgrading) · [Report an issue](https://github.com/nickthelegend/agyswarm/issues)
