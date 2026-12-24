import { describe, expect, it, vi } from "vitest";
import {
  buildCompletionRequest,
  buildCompletionUrl,
  completeWithCustomAi,
  extractCompletionText,
  type FetchLike,
} from "./client.js";
import {
  DEFAULT_BASE_URLS,
  DEFAULT_MAX_TOKENS,
  evaluateCustomAiConfig,
  isLoopbackBaseUrl,
  isLoopbackHostname,
  validateOptionalBaseUrl,
  type CustomAiSettings,
  type ResolvedCustomAiConfig,
} from "./config.js";

function makeConfig(
  overrides: Partial<ResolvedCustomAiConfig> = {},
): ResolvedCustomAiConfig {
  return {
    protocol: "openai-chat",
    baseUrl: DEFAULT_BASE_URLS["openai-chat"],
    apiKey: "sk-test-secret",
    model: "gpt-4o-mini",
    maxTokens: DEFAULT_MAX_TOKENS,
    loopback: false,
    ...overrides,
  };
}

function makeSettings(
  overrides: Partial<CustomAiSettings> = {},
): CustomAiSettings {
  return {
    protocol: "openai-chat",
    baseUrl: "",
    apiKey: "",
    model: "",
    maxTokens: DEFAULT_MAX_TOKENS,
    ...overrides,
  };
}

describe("config validation and readiness", () => {
  it("recognizes loopback hostnames and URLs", () => {
    expect(isLoopbackHostname("localhost")).toBe(true);
    expect(isLoopbackHostname("LOCALHOST")).toBe(true);
    expect(isLoopbackHostname("127.0.0.1")).toBe(true);
    expect(isLoopbackHostname("127.10.20.30")).toBe(true);
    expect(isLoopbackHostname("::1")).toBe(true);
    expect(isLoopbackHostname("[::1]")).toBe(true);
    expect(isLoopbackHostname("127.0.0.256")).toBe(false);
    expect(isLoopbackHostname("api.openai.com")).toBe(false);
    expect(isLoopbackBaseUrl("http://127.0.0.1:11434/v1")).toBe(true);
    expect(isLoopbackBaseUrl("http://localhost:8000/v1")).toBe(true);
    expect(isLoopbackBaseUrl("http://[::1]:11434/v1")).toBe(true);
    expect(isLoopbackBaseUrl("https://api.openai.com/v1")).toBe(false);
  });

  it("rejects non-HTTP schemes, malformed URLs, and embedded credentials", () => {
    expect(validateOptionalBaseUrl("")).toBeNull();
    expect(validateOptionalBaseUrl("https://api.example.com/v1")).toBeNull();
    expect(validateOptionalBaseUrl("http://127.0.0.1:11434/v1")).toBeNull();
    expect(validateOptionalBaseUrl("not a url")).toMatch(/valid http/u);
    expect(validateOptionalBaseUrl("file:///etc/passwd")).toMatch(
      /start with http/u,
    );
    expect(
      validateOptionalBaseUrl("https://user:secret@api.example.com/v1"),
    ).toMatch(/embed credentials/u);
  });

  it("evaluates readiness for remote and loopback endpoints", () => {
    expect(evaluateCustomAiConfig(makeSettings())).toMatchObject({
      ready: false,
      status: { ready: false, message: expect.stringContaining("Set a model") },
    });

    expect(
      evaluateCustomAiConfig(makeSettings({ model: "gpt-4o-mini" })),
    ).toMatchObject({
      ready: false,
      status: {
        ready: false,
        message: expect.stringContaining("Add an API key"),
      },
    });

    expect(
      evaluateCustomAiConfig(
        makeSettings({
          baseUrl: "http://127.0.0.1:11434/v1",
          model: "qwen2.5:7b",
        }),
      ),
    ).toEqual({
      ready: true,
      status: { ready: true },
      resolved: {
        protocol: "openai-chat",
        baseUrl: "http://127.0.0.1:11434/v1",
        apiKey: null,
        model: "qwen2.5:7b",
        maxTokens: DEFAULT_MAX_TOKENS,
        loopback: true,
      },
    });

    expect(
      evaluateCustomAiConfig(
        makeSettings({
          protocol: "anthropic",
          apiKey: "  sk-ant-123  ",
          model: "  claude-haiku-4-5  ",
        }),
      ),
    ).toEqual({
      ready: true,
      status: { ready: true },
      resolved: {
        protocol: "anthropic",
        baseUrl: DEFAULT_BASE_URLS.anthropic,
        apiKey: "sk-ant-123",
        model: "claude-haiku-4-5",
        maxTokens: DEFAULT_MAX_TOKENS,
        loopback: false,
      },
    });
  });
});

describe("URL and request building", () => {
  it("appends protocol paths without duplicating already-suffixed endpoints", () => {
    expect(
      buildCompletionUrl("openai-chat", "https://api.openai.com/v1", "m"),
    ).toBe("https://api.openai.com/v1/chat/completions");
    expect(
      buildCompletionUrl(
        "openai-chat",
        "https://proxy.example.com/v1/chat/completions/",
        "m",
      ),
    ).toBe("https://proxy.example.com/v1/chat/completions/");

    expect(
      buildCompletionUrl("openai-responses", "https://api.openai.com/v1", "m"),
    ).toBe("https://api.openai.com/v1/responses");
    expect(
      buildCompletionUrl(
        "openai-responses",
        "https://proxy.example.com/v1/responses",
        "m",
      ),
    ).toBe("https://proxy.example.com/v1/responses");

    expect(
      buildCompletionUrl("anthropic", "https://api.anthropic.com/v1", "m"),
    ).toBe("https://api.anthropic.com/v1/messages");
    expect(
      buildCompletionUrl(
        "anthropic",
        "https://proxy.example.com/v1/messages",
        "m",
      ),
    ).toBe("https://proxy.example.com/v1/messages");

    expect(
      buildCompletionUrl(
        "gemini",
        "https://generativelanguage.googleapis.com/v1beta",
        "models/gemini-2.5-flash",
      ),
    ).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
    );
    expect(
      buildCompletionUrl(
        "gemini",
        "https://proxy.example.com/v1beta/models/custom:generateContent",
        "ignored",
      ),
    ).toBe("https://proxy.example.com/v1beta/models/custom:generateContent");
  });

  it("builds wire payloads and auth headers per protocol and omits auth when key is null", () => {
    const chat = buildCompletionRequest(
      makeConfig({ protocol: "openai-chat", apiKey: "sk-chat" }),
      "Title please",
    );
    expect(chat.headers.authorization).toBe("Bearer sk-chat");
    expect(chat.body).toMatchObject({
      model: "gpt-4o-mini",
      max_tokens: DEFAULT_MAX_TOKENS,
      messages: [{ role: "system" }, { role: "user", content: "Title please" }],
    });

    const localChat = buildCompletionRequest(
      makeConfig({
        protocol: "openai-chat",
        baseUrl: "http://127.0.0.1:11434/v1",
        apiKey: null,
        loopback: true,
      }),
      "Title please",
    );
    expect(localChat.headers.authorization).toBeUndefined();

    const responses = buildCompletionRequest(
      makeConfig({ protocol: "openai-responses", apiKey: "sk-resp" }),
      "Title please",
    );
    expect(responses.headers.authorization).toBe("Bearer sk-resp");
    expect(responses.body).toMatchObject({
      model: "gpt-4o-mini",
      input: "Title please",
      max_output_tokens: DEFAULT_MAX_TOKENS,
      store: false,
    });

    const anthropic = buildCompletionRequest(
      makeConfig({
        protocol: "anthropic",
        baseUrl: DEFAULT_BASE_URLS.anthropic,
        apiKey: "sk-ant",
        model: "claude-haiku-4-5",
      }),
      "Title please",
    );
    expect(anthropic.headers["x-api-key"]).toBe("sk-ant");
    expect(anthropic.headers["anthropic-version"]).toBe("2023-06-01");
    expect(anthropic.body).toMatchObject({
      model: "claude-haiku-4-5",
      max_tokens: DEFAULT_MAX_TOKENS,
      messages: [{ role: "user", content: "Title please" }],
    });

    const gemini = buildCompletionRequest(
      makeConfig({
        protocol: "gemini",
        baseUrl: DEFAULT_BASE_URLS.gemini,
        apiKey: "AIza-test",
        model: "gemini-2.5-flash",
      }),
      "Title please",
    );
    expect(gemini.headers["x-goog-api-key"]).toBe("AIza-test");
    expect(gemini.body).toMatchObject({
      contents: [{ role: "user", parts: [{ text: "Title please" }] }],
      generationConfig: { maxOutputTokens: DEFAULT_MAX_TOKENS },
    });
  });
});

describe("response extraction", () => {
  it("extracts text from OpenAI Chat string and part-array replies", () => {
    expect(
      extractCompletionText("openai-chat", {
        choices: [{ message: { content: "  Fix flaky auth test  " } }],
      }),
    ).toBe("Fix flaky auth test");

    expect(
      extractCompletionText("openai-chat", {
        choices: [
          {
            message: {
              content: [
                { type: "text", text: "Fix " },
                { type: "text", text: "login" },
              ],
            },
          },
        ],
      }),
    ).toBe("Fix login");

    expect(
      extractCompletionText("openai-chat", {
        choices: [{ message: { content: null } }],
      }),
    ).toBeNull();
  });

  it("extracts text from OpenAI Responses top-level output_text and output blocks", () => {
    expect(
      extractCompletionText("openai-responses", {
        output_text: "  Add dark mode toggle ",
      }),
    ).toBe("Add dark mode toggle");

    expect(
      extractCompletionText("openai-responses", {
        output: [
          {
            type: "message",
            content: [{ type: "output_text", text: "Refactor cache key" }],
          },
        ],
      }),
    ).toBe("Refactor cache key");
  });

  it("extracts only text blocks from Anthropic responses", () => {
    expect(
      extractCompletionText("anthropic", {
        content: [
          { type: "thinking", text: "ignored internal chain" },
          { type: "text", text: "Tighten retry budget" },
        ],
      }),
    ).toBe("Tighten retry budget");
  });

  it("extracts non-thought parts from Gemini responses", () => {
    expect(
      extractCompletionText("gemini", {
        candidates: [
          {
            content: {
              parts: [
                { thought: true, text: "thinking..." },
                { text: "Fix sidebar scroll jump" },
              ],
            },
          },
        ],
      }),
    ).toBe("Fix sidebar scroll jump");
  });
});

describe("completeWithCustomAi", () => {
  const signal = new AbortController().signal;

  it("returns extracted completion text on HTTP 200", async () => {
    const fetchFn = vi.fn<FetchLike>(async () =>
      Response.json({
        choices: [{ message: { content: "Add custom AI service" } }],
      }),
    );

    await expect(
      completeWithCustomAi({
        config: makeConfig(),
        prompt: "Write a title",
        signal,
        fetchFn,
      }),
    ).resolves.toBe("Add custom AI service");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("summarizes JSON API error messages without leaking HTML bodies", async () => {
    const jsonErrorFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({ error: { message: "Incorrect API key provided" } }),
        { status: 401, headers: { "content-type": "application/json" } },
      );

    await expect(
      completeWithCustomAi({
        config: makeConfig(),
        prompt: "Write a title",
        signal,
        fetchFn: jsonErrorFetch,
      }),
    ).rejects.toThrow(
      "Custom AI request failed with HTTP 401: Incorrect API key provided",
    );

    const htmlErrorFetch: FetchLike = async () =>
      new Response("<html><body>502 Bad Gateway</body></html>", {
        status: 502,
        headers: { "content-type": "text/html; charset=utf-8" },
      });

    await expect(
      completeWithCustomAi({
        config: makeConfig(),
        prompt: "Write a title",
        signal,
        fetchFn: htmlErrorFetch,
      }),
    ).rejects.toThrow("Custom AI request failed with HTTP 502");
  });

  it("rejects invalid JSON, empty replies, oversized responses, and pre-aborted signals", async () => {
    await expect(
      completeWithCustomAi({
        config: makeConfig(),
        prompt: "Write a title",
        signal,
        fetchFn: async () => new Response("not json", { status: 200 }),
      }),
    ).rejects.toThrow("Custom AI returned invalid JSON");

    await expect(
      completeWithCustomAi({
        config: makeConfig(),
        prompt: "Write a title",
        signal,
        fetchFn: async () => Response.json({ choices: [] }),
      }),
    ).rejects.toThrow("Custom AI returned an empty reply");

    const huge = "x".repeat(1024 * 1024 + 64);
    await expect(
      completeWithCustomAi({
        config: makeConfig(),
        prompt: "Write a title",
        signal,
        fetchFn: async () => new Response(huge, { status: 200 }),
      }),
    ).rejects.toThrow("Custom AI response exceeded the size limit");

    const aborted = new AbortController();
    aborted.abort(new Error("cancelled"));
    const fetchFn = vi.fn<FetchLike>();
    await expect(
      completeWithCustomAi({
        config: makeConfig(),
        prompt: "Write a title",
        signal: aborted.signal,
        fetchFn,
      }),
    ).rejects.toThrow("cancelled");
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
