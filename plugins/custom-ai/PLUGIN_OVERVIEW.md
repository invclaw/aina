Thread titles and commit messages from any OpenAI-compatible, Anthropic, or Gemini HTTP API.

## What you get

- A `Custom AI` (`custom`) AI service for thread titles (branch names follow the title) and commit messages.
- Supports four HTTP protocols out of the box: OpenAI Chat Completions (`openai-chat`), OpenAI Responses (`openai-responses`), Anthropic Messages (`anthropic`), and Google Gemini (`gemini`).
- Works with hosted APIs, self-hosted gateways, and local loopback servers such as Ollama or vLLM (API key is optional for loopback URLs).
- Server-only secret storage for API keys (`<dataDir>/plugins/bb--custom-ai/secrets/`), never sent to the frontend or persisted in SQLite.

## How it works

Enable the plugin in Settings → Plugins (or with `bb plugin enable bb--custom-ai`), choose a protocol and fast low-cost model, and provide an API key when calling a non-loopback endpoint. Once ready, `Automatic` in Settings → AI services picks it up automatically whenever higher-ranked services are unavailable, or you can bind it explicitly with `bb settings ai-services set thread-title custom`.

## For agents

- `bb custom-ai status [--json]` shows the configured protocol, endpoint, model, and readiness without printing the API key.
- `bb custom-ai configure --protocol <protocol> --base-url <url> --model <id> --api-key-stdin` updates settings cleanly.
- `bb custom-ai test [--json]` verifies connectivity and output latency.
- `bb custom-ai reset [--json]` clears settings and removes the stored API key.

## Requirements

An HTTP API endpoint and model (plus an API key for non-loopback endpoints).
