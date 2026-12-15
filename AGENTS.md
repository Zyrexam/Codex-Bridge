# AGENTS.md

## Project

codex-bridge is a TypeScript/Node.js CLI and local HTTP proxy that lets Codex CLI use external OpenAI-compatible models alongside ChatGPT subscription models.

- Runtime: Node.js 22+ with ESM
- Package manager: pnpm
- Language: strict TypeScript compiled by tsc to `dist/`
- Entry point: `src/main.ts`

## Commands

| Command | Purpose |
| --- | --- |
| `pnpm install` | Install dependencies |
| `pnpm typecheck` | Type-check source and tests without emitting |
| `pnpm test` | Run the `node:test` suite through tsx |
| `pnpm build` | Compile `src/` to `dist/` |
| `pnpm dev -- <command>` | Run the CLI from source with tsx |
| `node dist/main.js <command>` | Run the compiled CLI |
| `pnpm desktop` | Build and launch the desktop app |
| `pnpm desktop:smoke` | Launch the desktop app hidden and exit after load |
| `pnpm desktop:dist` | Build platform installers with electron-builder |

## Layout

```
src/
  main.ts                 CLI executable entry point
  desktop/
    main.ts               Electron entry, window, tray, and bridge ownership
  cli.ts                  argument parsing and command dispatch
  settings.ts             bridge config schema, loading, validation, paths
  providers.ts            typed provider presets and their request configuration
  credentials.ts          ~/.codex-bridge/auth.json provider key store
  discovery.ts            provider /models discovery
  json.ts                 helpers for unknown JSON values
  fsx.ts                  atomic writes, lock files, local token
  errors.ts               error message extraction
  runtime.ts              runtime arguments for spawning the CLI
  version.ts              package version
  gateway/
    server.ts             authenticated HTTP server and request routing
    responses.ts          /v1/responses handling
    passthrough.ts        unknown endpoints and OpenAI/native forwarding
    translator.ts         Responses request -> Chat Completions request
    responder.ts          Chat Completions stream -> Responses events
    sse.ts                incremental SSE reader
    http.ts               shared HTTP helpers
    ui.ts                 local web UI API and static assets
  codex/
    paths.ts              Codex home and file locations
    catalog.ts            bundled catalog, subscription models, model entries
    configuration.ts      sync/unsync of Codex config.toml
    runtime.ts            running Codex server verification
  service/
    control.ts            local health/stop client
    lifecycle.ts          serve/start/stop/restart
    status.ts             status output
    editor.ts             edit command
    browser.ts            opens the local UI
    update.ts             update command
ui/
  index.html              local web interface
  styles.css              interface styling
  app.js                  interface behavior
assets/
  icon.png                desktop and tray icon
test/                     node:test suites for settings, translation, gateway, credentials
```

## Architecture

- `desktop` is the Electron shell. It owns the app lifecycle, tray, and the in-process bridge, and talks to `gateway` and `settings` directly.
- `gateway` owns HTTP, authentication, translation, and forwarding. It must never import from `service`.
- `codex` owns every read and write of Codex's own files and process APIs.
- `service` orchestrates the local proxy process and user-facing commands.
- `ui/` is the browser interface. It talks only to `/ui/api/*` and never receives provider keys back.
- `settings.ts` is the only source of bridge configuration types and validation.
- `credentials.ts` is the only reader and writer of provider keys.
- Shared primitives live in `json.ts`, `fsx.ts`, and `errors.ts`; do not re-implement them locally.

## Conventions

- Never use `any`. Model unknown JSON as `unknown` and narrow with the helpers in `json.ts`.
- Write no comments that restate what code does. Keep only compiler directives and non-obvious why constraints.
- Prefer small functions with explicit failure contracts. Throw `Error` with lowercase, actionable messages.
- Enforce trust boundaries: reject non-loopback listeners, require the local token, never forward Codex credentials to third-party providers, never return provider keys to the browser, and never log prompts or keys.
- Replace config files only through `atomicWrite`, and serialize mutations with `withLock`.
- Keep request handling streaming; do not buffer upstream responses that can be relayed.
- Treat `base/` as read-only reference material. It is ignored by git and must not be copied into the app.

## Verification

- Before finishing any change: `pnpm typecheck`, `pnpm test`, and `pnpm build`.
- For runtime behavior, run the bridge against a disposable config and a local mock upstream, then exercise the CLI command directly.
- Add a regression test for every fixed bug.
- Never bypass a failing check; fix the cause.

## Git

- Commits are atomic and limited to one logical change.
- Commit messages are one line of 8 to 12 words describing the concrete change.
