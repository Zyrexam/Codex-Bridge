# codex-bridge

Use external models alongside your ChatGPT subscription in Codex CLI.

codex-bridge is a local proxy and CLI. It registers itself as a Codex model provider, merges your external models into Codex's model picker, and translates between Codex's Responses API traffic and either a native Responses endpoint or an OpenAI-compatible Chat Completions endpoint. You switch models with `/model` like any built-in model.

## Features

- Any OpenAI-compatible endpoint: `api: chat` or `api: responses`
- External and subscription models in the same picker and conversation
- Streaming text, reasoning summaries, parallel tool calls, custom tools, images, inline files, structured output, and usage accounting
- Tool-name namespacing that keeps provider tool names stable and valid
- Local-only listener with a random token, browser-origin rejection, and strict credential separation
- Managed Codex config blocks that preserve unrelated settings and comments

## Requirements

- Node.js 22 or newer
- Codex CLI installed and on `PATH` (the bundled model catalog command requires Codex 0.164.0 or newer)
- A ChatGPT login for subscription models; external-only use works without one

## Install

```sh
pnpm install
pnpm build
npm install -g .
```

Or run from the checkout with `pnpm dev -- <command>`.

## Quick start

```sh
codex-bridge edit       # create and edit the config
codex-bridge start      # start the proxy in the background
codex-bridge sync       # write the Codex provider and model catalog
codex-bridge status     # check proxy and Codex sync state
codex                   # pick a model with /model
```

After a sync, reopen Codex with `codex --no-daemon` or run `codex-bridge sync --force` to restart the shared Codex server.

## Configuration

The default config path is the platform config directory, for example `%APPDATA%\codex-bridge\config.yaml` on Windows or `~/.config/codex-bridge/config.yaml` on Linux. Use `--config FILE` to override it.

```yaml
listen: 127.0.0.1:8787

models:
  - name: my-model                    # name shown in Codex's picker
    model: provider-model-id          # defaults to name
    base_url: https://provider.example/v1
    api: chat                         # chat or responses
    unknown_endpoints: auto           # auto, native, or openai
    api_key_env: PROVIDER_API_KEY      # or api_key: "literal key"
    context_window: 131072            # defaults to 32768
    vision: false
    reasoning_efforts: [low, high]
    drop_params: [reasoning_effort]
    params:
      temperature: 0.2
```

- `params` is recursively merged into the upstream body after translation.
- `drop_params` removes top-level fields before `params` is merged.
- `model`, `messages`, `input`, `stream`, and `tools` are controlled by the bridge.
- `unknown_endpoints` decides where non-Responses endpoints go: the provider (`native`), OpenAI (`openai`), or provider first with an OpenAI fallback on non-200 (`auto`).
- YAML and TOML configs are supported; the extension decides the parser.

## Commands

| Command | Effect |
| --- | --- |
| `init` | Create the example config without overwriting an existing file |
| `edit` | Create the config if missing, then open `$VISUAL`, `$EDITOR`, or a detected editor |
| `sync` | Validate the config, write the Codex provider block and model catalog |
| `sync --force` | Sync, then restart the shared Codex server; active work may be interrupted |
| `unsync` | Restore the provider settings from the backup while keeping unrelated changes |
| `start` | Start one background proxy; repeated starts reuse it |
| `stop` | Gracefully stop the proxy, allowing in-flight work to finish |
| `restart` | Stop the proxy, then start it with the current config |
| `update` | Install the latest npm release, then restart the proxy |
| `status` | Show proxy health, model count, and Codex sync state |
| `serve` | Run in the foreground until Ctrl-C |

`--version` prints the build version. `--force` is only valid with `sync`.

## How it works

`sync` writes two managed blocks into `$CODEX_HOME/config.toml` (normally `~/.codex/config.toml`) plus `codex-bridge-models.json`:

1. A root block selects `model_provider = "codex-bridge"` and the catalog file.
2. A provider block points Codex at `http://<listen>/v1` with `wire_api = "responses"` and the local token header.

The proxy accepts only loopback connections, requires the local token, and rejects requests with a browser `Origin`. Subscription models are forwarded to OpenAI with Codex's own authentication. External models receive only their configured provider key. Non-Responses endpoints are forwarded according to `unknown_endpoints`.

## Translation limits

This is a Codex-focused adapter, not a complete Responses API implementation:

- Hosted web search has no Chat Completions equivalent; the tool is removed and the model is told it is unavailable.
- `previous_response_id`, uploaded file IDs/URLs, audio, video, computer-use tools, and background jobs are not emulated for Chat Completions.
- Encrypted OpenAI reasoning cannot be converted to another provider's format; summaries and visible history are preserved.
- Tool arguments are buffered and validated before Codex executes them. Truncated or malformed calls fail instead of running partially.
- A configured `context_window` does not enlarge the provider's real limit.
- Rate limits and subscription capabilities still come from the upstream provider.

## Security

- Listener addresses must be loopback IPs with a nonzero port.
- A 32-byte random token is stored beside the config and required on every request.
- Codex credentials, cookies, and the bridge token are never forwarded to third-party providers.
- Redirects from third-party providers are not followed.
- Logs contain model, status, and timing, not prompts or keys.

## Development

```sh
pnpm typecheck
pnpm build
pnpm dev -- status
```

See [AGENTS.md](AGENTS.md) for repository conventions and module boundaries.

## License

MIT
