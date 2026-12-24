# Custom AI

Official headless Aina plugin (`bb--custom-ai`) that registers the `custom` AI service for helper tasks (`thread-title` and `commit-message`) over any OpenAI-compatible, Anthropic, or Gemini HTTP API.

## Usage

Enable the plugin and configure it in **Settings → Plugins → Custom AI** or via the CLI:

```sh
bb plugin enable bb--custom-ai
printf '%s\n' "$API_KEY" | bb custom-ai configure \
  --protocol openai-chat \
  --base-url https://api.openai.com/v1 \
  --model gpt-4o-mini \
  --api-key-stdin
bb custom-ai test
bb settings ai-services set thread-title custom
```

Local loopback servers (such as Ollama at `http://127.0.0.1:11434/v1`) do not require an API key.
