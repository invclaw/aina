import * as os from "node:os";
import * as path from "node:path";

const HOME = os.homedir();

export const CONVERSATION_DIR =
  process.env.AGY_CONVERSATIONS_DIR ||
  path.join(HOME, ".gemini", "antigravity-cli", "conversations");

export const STATE_DIR =
  process.env.AGY_ACP_STATE_DIR || path.join(HOME, ".agy-acp");

export const SESSIONS_FILE = path.join(STATE_DIR, "sessions.json");

export const MODELS_CACHE_FILE = path.join(STATE_DIR, "models.json");

export const POLL_INTERVAL_MS = 200;

export const MAX_SESSIONS = 64;

export const MAX_REPLAY_CACHE = 32;

export const MODEL_CONFIG_ID = "model";
export const THOUGHT_LEVEL_CONFIG_ID = "thought_level";
export const MODE_CONFIG_ID = "mode";
export const DEFAULT_MODE_ID = "default";
export const PLAN_MODE_ID = "plan";
export const SANDBOX_CONFIG_ID = "sandbox";

export const AUTH_METHOD_ID = "agy-agent";

export const AVAILABLE_COMMANDS = [
  { name: "goal", description: "Run a long-running task thoroughly" },
  {
    name: "compact",
    description:
      "Compact the conversation now (summarize history to free up the context window).",
  },
  {
    name: "schedule",
    description: "Run an instruction on a recurring schedule or set a timer",
  },
  {
    name: "grill-me",
    description: "Align on a plan through an interactive interview",
  },
  {
    name: "teamwork-preview",
    description: "Preview a team of autonomous agents working together",
  },
  { name: "learn", description: "Persist a behavior for future tasks" },
  { name: "usage", description: "Display raw token usage and quota metrics" },
];
