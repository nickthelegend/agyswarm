# Check two Windows accounts after a restart

Use the **Windows Standalone 0.6.1 preview** on a physical Windows PC. The check runs from AgySwarm. It needs no terminal, Docker, WSL or VM. The installers are unsigned. Use a PC where you have permission to create two standard Windows users.

## Before restarting

1. Open AgySwarm from Start. Use a small, trusted Git repository with an initial commit. Install Git for Windows 2.38 or later for all users under Program Files. A personal copy of Git can work on the desktop while the workers cannot reach it.
2. [Create a Windows profile](../README.md#sign-in-on-windows) for each worker. Give the workers different names. Approve each Windows user creation. Skip **This computer** and **Standalone VM**.
3. Sign in through Google for each worker. For the second one, use **Copy Google link** and open it in another browser profile on the same PC. Check the selected Google identity on each consent screen. Keep those links private. The [CLI status check](https://antigravity.google/docs/cli/reference/) reports whether a session is signed in. Two Windows usernames alone cannot establish that you selected different Google accounts.
4. Wait for both model lists. Open the board and select **System check → Windows profiles**. Select two available workers if you have more than two. Leave two worker slots free and resume the queue.
5. Choose **Test parallel replies** once. This spends quota on two fresh Plan turns. Each worker receives a project checkout and its instructions. The prompt asks for a short reply without tools or edits. Wait for both replies and note the time, worker names and overlap.

## After restarting

1. Save open work and use **Start → Power → Restart**. Sign back into the same Windows desktop account and open AgySwarm from Start. Keep the same app data folder.
2. Wait for the automatic account checks. Do not sign into Google again. Both workers should regain their model lists. Open **System check → Windows profiles**. The **Restored after restart** label uses Windows uptime and a previous successful check to estimate when the PC restarted. A recent check very close to boot, a clock adjustment or another app relaunch can affect the label.
3. Run **Test parallel replies** again. Check that the timestamp advances and both replies appear. The previous result is kept until you run a new test. AgySwarm never starts this test automatically.
4. Count a pass only if you confirmed different accounts, neither required another Google sign-in, and the new result shows overlapping CLI sessions. Overlap measures the time from the first CLI event to its result for each worker. It cannot measure Google's internal scheduling. If the CLI only returns final answers, overlap is unconfirmed.

## If something fails

- If networking was unavailable at startup, reconnect and use the worker's **Check sign-in** control. Record that a manual retry was needed.
- A Windows launch error calls for checking **Secondary Logon**, local account policy and the original desktop user. Keep the existing worker and its data while investigating.
- Google may expire or revoke a session. A new sign-in can restore access, but that run did not pass the restart test.
- If reporting a problem, include the app version, Windows version, architecture, step and sanitized error. Keep sign-in links, tokens, account names, project files and the app data folder private.
