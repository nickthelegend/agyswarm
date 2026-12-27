# Docker sessions

Docker is an optional alternative to [private workers](../README.md#private-workers-without-docker). Choose **Show Docker option** when adding an account to use this mode. The native CLI uses the operating system’s shared keyring, so changing a home directory alone cannot separate sign-ins. [Google documents how this works.](https://antigravity.google/docs/install/?tab=cli)

1. Start Docker Desktop in Linux container mode with its local context selected. The first build needs internet access to download Debian packages and Google’s official Antigravity installer.
2. Add a Docker session in AgySwarm and start sign-in. In the terminal, choose a new passphrase for this profile’s local keyring. Save it in your password manager. You’ll need it again after stopping the container or restarting Docker.
3. Follow the official `agy login --no-browser` instructions. Check which Google account is selected in the browser. Return the code directly to the CLI in the terminal.
4. Refresh the session in AgySwarm. Select one of the models reported by that account. Repeat for each profile.

## What gets shared

Each profile runs as a non-root Linux user with its own D-Bus session, GNOME keyring and private Docker home volume. The volume name looks like `agyswarm-<24 hex digits>-home`. Stopping the worker locks its keyring and keeps that volume. The keyring passphrase protects the keyring only. Other files in the volume, such as CLI history and logs, remain ordinary files.

Only the profile’s task checkout directory is mounted from the host. Each task has a separate Git clone under `/work`. The original project, your home folder and the Docker socket are outside the mount. Code running in a profile shares that profile’s unlocked environment and can reach its other checkouts and the network. Anyone with Docker administration privileges can control the container. Use trusted repositories and review proposed edits before applying them.

Closing the dashboard leaves the worker available. Use the session’s stop action when you want to lock the profile. Stopping a worker also ends any commands still running in it. AgySwarm uses the [official headless CLI](https://antigravity.google/docs/cli/headless/) and leaves sign-in to Google. Use only your own authorized accounts and respect [Google’s account and usage rules](https://antigravity.google/docs/faq/).

## Troubleshooting

- **Docker Desktop Linux engine is offline** — Open the affected worker and choose **Start Docker Desktop**, or start Docker Desktop yourself. Wait for the Linux engine, then retry sign-in. If Windows containers are active, use [Switch to Linux containers](https://docs.docker.com/desktop/setup/install/windows-install/#windows-containers) in the Docker Desktop menu first. A missing `dockerDesktopLinuxEngine` pipe means that endpoint is unreachable. Check the selected Docker context if Docker is already running. AgySwarm does not switch contexts, reset Docker or change container modes.
- **Only one account needed** — Choose **Use this computer** to select or add a native worker. Your Docker worker and its volume stay separate.

- **Mount denied or read-only checkout** — Check [Docker Desktop file sharing](https://docs.docker.com/desktop/settings-and-maintenance/settings/) for the AgySwarm data folder and confirm the local user can write to it. Use a local Docker context.
- **Missing build tool** — The Linux image includes Git, Node and npm. Add project-specific tools to the Dockerfile if necessary, then stop the profile and sign in again to rebuild.
- **Linux CI** — With Node 22.18+ and Docker Engine installed, run `bash docker/smoke.sh` from the source checkout. This builds the image, then exercises the keyring and task mount twice with networking disabled, using two disposable profiles. It requires no Google account.
