# codex-bridge

Use external models alongside your ChatGPT subscription in Codex CLI.

codex-bridge is a desktop app and command-line tool built around a local proxy. It registers itself as a Codex model provider, adds your external models to Codex's model picker, and translates API traffic between Codex and your provider. You switch models with `/model` like any built-in model.

## What it does

- Connects any OpenAI-compatible endpoint with `api: chat` or `api: responses`.
- Adds external models to Codex's picker next to your subscription models.
- Manages provider keys, models, Codex sync, and proxy settings from the desktop app.
- Keeps the proxy on loopback with a random local token.
- Preserves unrelated Codex settings when it syncs.

## Requirements

- Windows, macOS, or Linux.
- Codex CLI on `PATH`. The bundled model catalog command requires Codex 0.164.0 or newer.
- A ChatGPT login for subscription models. External models work without one.
- Node.js 22 or newer when running from source or using the CLI. The packaged desktop app includes its runtime.

## Install

Download the latest release from [Releases](https://github.com/Zyrexam/Codex-Bridge/releases):

- Windows: `codex-bridge Setup <version>.exe`
- macOS: `codex-bridge-<version>.dmg`
- Linux: `codex-bridge-<version>.AppImage`

The packaged app includes its runtime, so no Node.js or repo checkout is needed. Codex CLI must still be on `PATH`.

The builds are not code-signed yet. On Windows, choose **More info → Run anyway** in the SmartScreen prompt. On macOS, right-click the app and choose **Open** the first time.

Pushing a version tag (`v0.1.0`) runs the release workflow, which tests, packages every platform, and uploads the installers to a draft GitHub release. Publish the draft to ship it.

### From source

```sh
pnpm install
pnpm build
```

Run the desktop app:

```sh
pnpm desktop        # launch now
pnpm desktop:dist   # build an installer into release/
```

Install the CLI:

```sh
npm install -g .
```

## Quick start

Start the desktop app. It opens the bridge window and stays available in the system tray. In the window:

1. Choose a provider, or paste a base URL. Enter an API key (or leave it blank to reuse a saved one), then fetch the models that key can use.
2. Add the models you want. Each model keeps the context window the provider reports for it, and you can adjust any setting afterwards.
3. Sync to Codex.

Then run `codex`, open `/model`, and pick an external model.

Closing the window does not stop the bridge. Use **Stop bridge and quit** in the tray menu when you want to end it.

After a sync, reopen Codex with `codex --no-daemon` or use **Sync and restart Codex** in the app to load the new catalog immediately.

## The app interface

The desktop window is the main interface.

| Area | What you can do |
| --- | --- |
| Provider | Choose a built-in provider or a custom base URL, save an API key, fetch that key's model list, reuse a saved key by provider name, forget a saved key |
| Models | Add selected models, filter the list, choose the API type and fallback context window |
| Configured models | See each model's provider and key source. Edit an alias, upstream ID, base URL, API type, context window, vision support, reasoning efforts, dropped parameters, and extra request parameters. Remove a model |
| Status | Sync or unsync Codex, restart the shared Codex server |
| Proxy | Change the listen address and restart the proxy |

The provider picker covers common gateways, model providers, and local servers. Choose **Custom** to enter any other OpenAI-compatible URL.

One key is stored per provider endpoint. The app shows which saved key a fetch will use, and every model from that provider reuses it - you never paste the same key twice. When a provider reports context sizes in its model list, each added model keeps its own window; the Context window field is only the fallback.

The desktop app supplies the local token to its window. The token lives in a file next to your config, for example `%APPDATA%\codex-bridge\config.yaml.token` on Windows or `~/.config/codex-bridge/config.yaml.token` on Linux.

## Common commands

| Command | Effect |
| --- | --- |
| `init` | Create the example config without overwriting an existing file |
| `edit` | Create the config if missing, then open it in an editor |
| `sync` | Write the Codex provider block and model catalog |
| `sync --force` | Sync, then restart the shared Codex server. Active work may be interrupted |
| `unsync` | Restore the previous provider settings and keep unrelated changes |
| `start` | Start the proxy in the background |
| `stop` | Stop the proxy and let in-flight requests finish |
| `restart` | Stop the proxy, then start it with the current config |
| `update` | Install the latest npm release, then restart the proxy |
| `status` | Show proxy health, model count, and Codex sync state |
| `serve` | Run the proxy in the foreground until Ctrl-C |

Pass `--config FILE` to use a config other than the platform default. `--version` prints the version. `--force` works only with `sync`.

## Configuration

The default config path is the platform config directory:

- Windows: `%APPDATA%\codex-bridge\config.yaml`
- macOS: `~/Library/Application Support/codex-bridge/config.yaml`
- Linux: `${XDG_CONFIG_HOME:-~/.config}/codex-bridge/config.yaml`

YAML and TOML are supported. The file extension decides the parser.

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

| Field | Purpose |
| --- | --- |
| `name` | Unique alias shown in Codex. No whitespace |
| `model` | Upstream model ID. Defaults to `name` |
| `base_url` | Provider API base or a complete text endpoint |
| `api` | `chat` for Chat Completions, `responses` for the Responses API |
| `unknown_endpoints` | Where non-Responses paths go: `native`, `openai`, or `auto` |
| `api_key` | Literal provider key |
| `api_key_env` | Environment variable that holds the provider key |
| `context_window` | Context size reported to Codex. Does not enlarge the provider's real limit |
| `vision` | Set to `true` for image-capable models |
| `reasoning_efforts` | Reasoning levels the model supports |
| `drop_params` | Top-level fields to remove before sending |
| `params` | Extra request fields, merged after translation |

`model`, `messages`, `input`, `stream`, and `tools` are controlled by the bridge and cannot be set in `params` or `drop_params`.

When a model has neither `api_key` nor `api_key_env`, the bridge uses the key saved for its `base_url` at `~/.codex-bridge/auth.json`. The app writes that file with owner-only permissions.

## What sync changes

`sync` writes two things under `$CODEX_HOME`, which defaults to `~/.codex`:

- A managed block in `config.toml` that selects the `codex-bridge` provider and the generated model catalog.
- `codex-bridge-models.json`, the catalog of built-in models plus your external models.

The first sync saves `config.toml.bridge-backup`. `unsync` restores the provider settings from that backup and keeps unrelated edits. Sync requires the installed Codex model catalog, so run it again after updating Codex.

## Security and privacy

- The proxy accepts only loopback listener addresses.
- Every request needs the 32-byte local token stored beside the config.
- The app rejects cross-origin browser requests.
- Provider keys live in `~/.codex-bridge/auth.json` or your config. They are never returned to the interface.
- Codex credentials, cookies, and the bridge token are never sent to third-party providers.
- Provider redirects are not followed.
- Logs record model, status, and timing. They do not record prompts or keys.

## Limitations

codex-bridge is a Codex-focused adapter, not a complete Responses API implementation.

- Hosted web search has no Chat Completions equivalent. The bridge removes the tool and tells the model it is unavailable. Use an MCP search tool or provider-specific parameters.
- `previous_response_id`, uploaded file IDs and URLs, audio, video, computer-use tools, and background jobs are not emulated for Chat Completions. Unsupported input fails with a clear error.
- Encrypted OpenAI reasoning cannot be converted to another provider's reasoning format. Summaries and visible history are preserved.
- Tool arguments are buffered and validated before Codex runs them. Truncated or malformed calls fail instead of running partially.
- Subscription capabilities and rate limits still come from the upstream provider.
- A configured context window does not raise the destination model's real limit.
