# macOS build brief (for a cloud agent)

Repo: github.com/rudrakshagrwal-maker/hermes-desk (private). Start from branch `mac`. Work on your own branch (`mac-bond` or `mac-duet`, as named in your message), push it, and open a pull request into `mac`. Never push to `main`, never merge.

What the app is: Hermes Desk, a Tauri 2 desktop client (TypeScript UI in src/, Rust in src-tauri/) for the Hermes agent engine. Today it builds on Windows only. Your job: make the same app build and run on macOS (Apple Silicon Mac mini) without breaking Windows.

Design rules that must not change on Mac: very simple, just bot chats (sidebar with search, a + menu, bots grouped Lappy / Hetzner Box / Mac mini with name, title and state; one rounded glass chat block, chat glass rgb(18 18 18 / 68%) over a blurred painting; composer with attach, model, effort, mic). No new screens.

## Do this
1. CI: add a macOS job to the existing workflow (do not create a second workflow file). Runner `macos-15` (arm64). Same steps as Windows: npm ci, npm run build, cargo test, then `npm run tauri -- build --bundles dmg --target aarch64-apple-darwin`, upload the .dmg as artifact `hermes-desk-macos`. The macOS job runs only on `workflow_dispatch` and on pushes whose commit message contains `[mac]`, because Mac minutes cost 10x on this private repo. Windows keeps running on every push to main.
2. No code signing or notarization (no Apple account). Make sure an unsigned arm64 build still works when RA right-clicks > Open once. Put that one line in README under "macOS".
3. Platform paths in Rust and TS, behind cfg / platform checks, never duplicated logic:
   - Orca paintings: Windows `%APPDATA%\Orca-RA\backgrounds\blurred\`; macOS `~/Library/Application Support/Orca-RA/backgrounds/blurred/`. Same read-only, no `..`, gradient fallback.
   - SSH: use the system `ssh` on both; key folder `~/.ssh` on both.
   - Hermes local gateway discovery: check how the Windows path finds `hermes` (CLI path, HERMES_HOME). On macOS HERMES_HOME is `~/.hermes`; find the CLI on PATH, then `~/.local/bin/hermes`, then `/opt/homebrew/bin/hermes`.
4. The local machine section: "Lappy" on the laptop, "Mac mini" on the Mac. Name it from the OS: Windows = "Lappy", macOS = "Mac mini". Each section stays the same three names everywhere (Lappy, Hetzner Box, Mac mini); the local one is simply the one with no SSH.
5. Window on macOS: frameless like Windows, but keep the native red/yellow/green buttons as macOS shows them (titleBarStyle "Overlay", hiddenTitle), and leave room for them so the sidebar search does not sit under them (about 72 px left padding on the top row on macOS only). Drag regions stay the same.
6. Fonts and keys: Cmd instead of Ctrl for any shortcut on macOS (Cmd+K if a palette exists, Cmd+Enter where Ctrl+Enter is used). Use the system font stack so it looks native on both.

## Hard rules
- Keep the Windows build and every existing offline test passing. `npm run build` and `node tests/*.mjs` must pass.
- No new npm or Rust dependency unless the macOS build truly needs one; name it in the report.
- No release, no signing, no secrets. Do not connect to any real Hermes gateway, server or bot.
- If you can run a macOS build in your environment or in CI on your branch, do it and paste the result. Otherwise mark every Mac-only path "untested on macOS".

## Report
A short plain list: each item done or skipped (with reason), files changed, build and test results, what must be checked on the Mac mini. Put this report in the pull request description.
