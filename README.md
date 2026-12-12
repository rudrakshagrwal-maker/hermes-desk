# Hermes Desk

Hermes Desk is a Tauri client for Windows and macOS for an existing Hermes Agent gateway. It uses its own renderer and controls. The engine, profiles, sessions, tools and schedules stay in Hermes.

## Run locally

Install Node.js 22, the Windows Tauri prerequisites and a compatible Hermes CLI. Start your Hermes gateway, then run:

```sh
npm ci
npm run tauri -- dev
```

The local app attaches to the installed gateway. For a remote computer, enter its OpenSSH `user@host` in Connections. Its host key must already be trusted by OpenSSH, and the account must be able to run `hermes gateway attach --json` and `hermes gateway tickets --serve --json`. The app uses existing SSH credentials and does not start, install or replace a gateway.

The dev-only renderer preview is available at `http://127.0.0.1:1420/?preview=1` when running `npm run dev -- --port 1420`. It uses sample data. The Windows workflow packages an unsigned installer for review.

## macOS

The same app builds for Apple Silicon Macs. The build is unsigned, so the first time you open it, right-click Hermes Desk in Applications, choose Open, then confirm Open once. On macOS the local machine shows as Mac mini, paintings come from `~/Library/Application Support/Orca-RA/backgrounds/blurred/`, and the app finds `hermes` on PATH, then in `~/.local/bin`, then in `/opt/homebrew/bin`. The macOS job in the desktop workflow runs on a manual run or on a push whose commit message contains `[mac]`, and uploads the `.dmg` as `hermes-desk-macos`.

## Voice

Hold Mic in an agent thread and release to transcribe into the draft. The default voice engine uses the selected profile's Hermes STT. Settings → Voice engine can instead call a local `http://127.0.0.1:<port>/<path>` endpoint. The endpoint accepts a JSON object with `data_url` and `mime_type` and returns `{"text":"..."}`. The app does not send the draft when transcription finishes.

Company brand marks identify the relevant company and remain subject to their owners' rights.
