# Check two Windows accounts after a restart

Use the [**Windows Standalone v0.6.2**](https://github.com/nickthelegend/agyswarm/releases/tag/v0.6.2) on a physical Windows PC. The check runs from AgySwarm. It needs no terminal, Docker, WSL or VM. The installers are unsigned. Use a PC where you have permission to create two standard Windows users.

## Before restarting

1. Open AgySwarm from Start. Use a small, trusted Git repository with an initial commit. Install Git for Windows 2.38 or later for all users under Program Files. A personal copy of Git can work on the desktop while the workers cannot reach it.
2. [Create a Windows profile](../README.md#sign-in-on-windows) for each worker. Give the workers different names. Approve each Windows user creation. Skip **This computer** and **Standalone VM**.
3. Sign in through Google for each worker. For the second one, use **Copy Google link** and open it in another browser profile on the same PC. Check the selected Google identity on each consent screen. Keep those links private. The [CLI status check](https://antigravity.google/docs/cli/reference/) reports whether a session is signed in. When a successful status check supplies an unambiguous email address, AgySwarm compares it with the saved worker and rejects duplicate or changed addresses. The CLI may omit the address. In that case, the test asks you to confirm you selected different accounts and records that as your confirmation. Windows usernames cannot prove Google identity.
4. Wait for both model lists. Open the board and select **System check → Windows profiles**. Select two available workers if you have more than two. Leave two worker slots free and resume the queue.
5. If prompted, select **I used two different Google accounts** only after checking both accounts in your browsers. Choose **Test parallel replies** once. AgySwarm rechecks both sign-ins before queuing any requests. This spends quota on two fresh Plan turns. Each worker receives a project checkout and its instructions. The prompt asks for exactly `READY` without tools or edits. Each first attempt must return that exact final answer after trimming whitespace. A later retry cannot turn a failed check into a pass. Wait for both replies and note the time, worker names and overlap.

## After restarting

1. Save open work and use **Start → Power → Restart**. Sign back into the same Windows desktop account and open AgySwarm from Start. Keep the same app data folder.
2. Wait for the automatic account checks. Do not sign into Google again. Both workers should regain their model lists. Open **System check → Windows profiles**. The **Restored after restart** label uses Windows uptime and a previous successful check to estimate when the PC restarted. A recent check very close to boot, a clock adjustment or another app relaunch can affect the label.
3. Run **Test parallel replies** again. Check that the timestamp advances and both replies appear. The previous result is kept until you run a new test. AgySwarm never starts this test automatically.
4. Check the new result for both account continuity and CLI overlap. A CLI address match means the worker reported the same address during an earlier check. A manual confirmation means the app could not compare both addresses. Count a complete pass only if you established the two different accounts, neither required a fresh Google sign-in, both returned `READY` and the new result shows overlapping CLI sessions. Overlap measures the time from the first CLI event to its result for each worker. It cannot measure Google's internal scheduling. If the CLI only returns final answers, overlap is unconfirmed.

## If something fails

- If account creation stopped before confirmation, select **Create Windows user** again. AgySwarm reuses the same local account when it can verify it. If Windows rolled back creation, AgySwarm archives the encrypted record and may ask for administrator approval again.
- A changed or duplicate reported account blocks that worker. Sign out on the affected worker and select the intended Google account. Signing out clears its local account comparison value.
- If networking was unavailable at startup, let the automatic retries finish. AgySwarm waits about a minute in total between checks. If the worker is still offline, reconnect and use the worker's **Check sign-in** control. Record that a manual retry was needed.
- A Windows launch error calls for checking **Secondary Logon**, local account policy and the original desktop user. Keep the existing worker and its data while investigating.
- Google may expire or revoke a session. A new sign-in can restore access, but that run did not pass the restart test.
- If reporting a problem, include the app version, Windows version, architecture, step and sanitized error. Keep sign-in links, tokens, account names, project files and the app data folder private.
