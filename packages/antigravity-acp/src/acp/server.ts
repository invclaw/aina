import * as os from "node:os";
import * as path from "node:path";
import { agent, methods, ndJsonStream } from "@agentclientprotocol/sdk";
import pkg from "../../package.json";
import { resolveAgyBinary } from "../agy/binary";
import { buildAgyExecutionEnv } from "../agy/cli";
import { AgyAcpAgent } from "./agent";
import { AcpClient } from "./client";

function stdoutWritable(): WritableStream<Uint8Array> {
  const sink = Bun.stdout.writer();
  return new WritableStream<Uint8Array>({
    async write(chunk) {
      await sink.write(chunk);
      await sink.flush();
    },
    async close() {
      await sink.end();
    },
  });
}

const raw = <T>() => ({ parse: (p: unknown) => p as T });

type SetSessionModelParams = { sessionId?: string; modelId?: string };

export function runAcp() {
  const skipNarration = process.argv.includes("--skip-narration");
  const binary = resolveAgyBinary();
  const env = buildAgyExecutionEnv(process.env, binary);
  const accountHome = env.HOME || env.USERPROFILE || os.homedir();
  const conversationsDir =
    env.AGY_CONVERSATIONS_DIR ||
    path.join(accountHome, ".gemini", "antigravity-cli", "conversations");
  const stateDir = env.AGY_ACP_STATE_DIR || path.join(accountHome, ".agy-acp");

  const agentImpl = new AgyAcpAgent({
    binary,
    conversationsDir,
    workingDir: process.cwd(),
    skipNarration,
    version: pkg.version ?? "0.0.0",
    stateDir,
    env,
  });

  const stream = ndJsonStream(stdoutWritable(), Bun.stdin.stream());

  const connection = agent({ name: "agy-acp" })
    .onRequest(methods.agent.initialize, () => agentImpl.initialize())
    .onRequest(methods.agent.authenticate, (ctx) =>
      agentImpl.authenticate(ctx.params as { methodId?: string }),
    )
    .onRequest(methods.agent.logout, () => agentImpl.logout())
    .onRequest(methods.agent.session.new, (ctx) =>
      agentImpl.newSession(
        ctx.params as { cwd?: string; additionalDirectories?: string[] },
        new AcpClient(ctx.client),
      ),
    )
    .onRequest(methods.agent.session.fork, (ctx) =>
      agentImpl.forkSession(ctx.params, new AcpClient(ctx.client)),
    )
    .onRequest(methods.agent.session.load, (ctx) =>
      agentImpl.loadSession(
        ctx.params as {
          sessionId?: string;
          cwd?: string;
          additionalDirectories?: string[];
        },
        new AcpClient(ctx.client),
      ),
    )
    .onRequest(methods.agent.session.resume, (ctx) =>
      agentImpl.resumeSession(
        ctx.params as {
          sessionId?: string;
          cwd?: string;
          additionalDirectories?: string[];
        },
        new AcpClient(ctx.client),
      ),
    )
    .onRequest(methods.agent.session.list, (ctx) =>
      agentImpl.listSessions(ctx.params as { cwd?: string }),
    )
    .onRequest(methods.agent.session.delete, (ctx) =>
      agentImpl.deleteSession(ctx.params as { sessionId?: string }),
    )
    .onRequest(methods.agent.session.close, (ctx) =>
      agentImpl.closeSession(ctx.params as { sessionId?: string }),
    )
    .onRequest(methods.agent.session.prompt, (ctx) =>
      agentImpl.prompt(ctx.params, new AcpClient(ctx.client)),
    )
    .onRequest(methods.agent.session.setConfigOption, (ctx) =>
      agentImpl.setConfigOption(ctx.params),
    )
    .onRequest(methods.agent.session.setMode, async (ctx) => {
      await agentImpl.setConfigOption({
        sessionId: ctx.params.sessionId,
        configId: "mode",
        value: ctx.params.modeId,
      });
      return {};
    })
    .onRequest(
      "session/set_model",
      raw<SetSessionModelParams>(),
      async (ctx) => {
        await agentImpl.setConfigOption({
          sessionId: ctx.params.sessionId,
          configId: "model",
          value: ctx.params.modelId,
        });
        return {};
      },
    )
    .onRequest("models/list", raw<unknown>(), () => agentImpl.listModels())
    .onRequest("resources/list", raw<unknown>(), () =>
      agentImpl.listResources(),
    )
    .onRequest("prompts/list", raw<unknown>(), () => agentImpl.listPrompts())
    .onRequest("tools/list", raw<unknown>(), () => agentImpl.listTools())
    .onNotification(methods.agent.session.cancel, (ctx) =>
      agentImpl.cancel(ctx.params),
    )
    .connect(stream);

  return { connection, agent: agentImpl };
}
