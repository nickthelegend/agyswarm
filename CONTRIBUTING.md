# Contributing to AgySwarm

Use a recent Node.js version with Git 2.38+. Run `npm ci`, `npm test` and `npm run ui-test` before sending a pull request. The UI test uses Playwright Chromium or installed Chrome. Run `npx playwright install chromium` if needed.

Keep Google sign-in inside the official Antigravity CLI. Do not read credential files or add account failover. Include a regression test for scheduler changes and both Windows and macOS considerations for subprocess changes. Use disposable Git fixtures. Screenshots and bug reports should use the demo where possible. Never paste private launch URLs, user prompts, personal paths, CLI logs or credential material into a public issue.

## Source guide

- `src/engine.ts` owns dispatch, dependency gating, broadcast turns and review actions.
- `src/model.ts` defines the shared data structures and validates a proposed plan.
- `src/agy.ts` adapts the CLI stream. `src/docker.ts` and `docker/` isolate additional profiles.
- `src/signin.ts` and `src/links.ts` handle temporary Google sign-in links. `src/runtime.ts` manages optional installation.
- `src/context.ts` reads file attachments. `src/extensions.ts` discovers skills and controls MCP servers.
- `src/worktrees.ts` creates checkouts and reviews and merges selected changes.
- `src/cli.ts`, `src/server.ts` and `src/platform.ts` handle local launch, HTTP and OS integration.
- `web/` contains the browser UI. Build with `npm run build` after making changes.
