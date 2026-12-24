---
name: custom-ai
description: "Configure, inspect, test, or reset the Custom AI service (`bb--custom-ai`) that writes thread titles and commit messages using an OpenAI-compatible, Anthropic, or Gemini HTTP API."
---

# Custom AI

Custom AI registers the `custom` AI service from the `bb--custom-ai` plugin. It
handles text helper tasks (`thread-title` and `commit-message`) using a fast
HTTP LLM API directly from the bb server, without requiring bb cloud, Codex, or
a host CLI process.

The plugin is bundled and disabled by default. Enable it with
`bb plugin enable bb--custom-ai` or in **Settings → Plugins**.

## Commands

- `bb custom-ai status [--json]` shows the protocol, effective base URL, model,
  max output tokens, whether an API key is stored, and readiness. It never
  prints the API key.
- `bb custom-ai configure [--protocol <openai-chat|openai-responses|anthropic|gemini>] [--base-url <url> | --clear-base-url] [--model <id> | --clear-model] [--api-key-stdin | --clear-api-key] [--max-tokens <16-4096>] [--json]`
  updates and persists settings. Always prefer `--api-key-stdin` when passing a
  secret from a shell so the key does not appear in process arguments.
- `bb custom-ai test [--prompt <text>] [--json]` sends a live sample prompt with
  an 8-second timeout to verify the endpoint, credentials, and model.
- `bb custom-ai reset [--json]` clears all settings and removes the stored key.

## Routing and auth rules

- For remote endpoints, both `model` and `apiKey` are required before the
  service reports `ready: true`.
- For loopback URLs (`localhost`, `127.0.0.1`, `::1`), `apiKey` is optional so
  local Ollama or vLLM servers work without dummy credentials.
- Which AI service handles each task is a core setting:
  `bb settings ai-services set thread-title custom` or
  `bb settings ai-services set commit-message custom` binds this service
  explicitly; under `automatic`, bb tries bb cloud first and then other ready
  services by plugin ID and service ID.
- Test end-to-end core integration with `bb settings ai-services test thread-title`
  or `bb settings ai-services test commit-message`.
