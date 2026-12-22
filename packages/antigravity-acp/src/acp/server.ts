import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { agent, methods, ndJsonStream } from "@agentclientprotocol/sdk";
import pkg from "../../package.json";
import { resolveAgyBinary } from "../agy/binary";
import {
  buildAgyExecutionEnv,
  parseAgyAppDataDirArg,
  resolveAgyAccountPaths,
} from "../agy/cli";
import { AgyAcpAgent } from "./agent";
import { AcpClient } from "./client";

function stdoutWritable(): WritableStream<Uint8Array> {
  return new WritableStream<Uint8Array>({
    write(chunk) {
      return new Promise<void>((resolve, reject) => {
        process.stdout.write(chunk, (error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    },
  });
}

const raw = <T>() => ({ parse: (p: unknown) => p as T });

type SetSessionModelParams = { sessionId?: string; modelId?: string };

function resolveHookBundleDir(): string {
  let directory = import.meta.dirname;
  for (let depth = 0; depth < 4; depth += 1) {
    for (const candidate of [
      join(directory, "dist", "plugin"),
      join(directory, "plugin"),
    ]) {
      if (existsSync(join(candidate, "hooks.json"))) return candidate;
    }
    directory = dirname(directory);
  }
  return join(import.meta.dirname, "plugin");
}

export function runAcp() {
  const skipNarration = process.argv.includes("--skip-narration");
  const appDataDir = parseAgyAppDataDirArg(process.argv.slice(2));
  const binary = resolveAgyBinary();
  const env = buildAgyExecutionEnv(process.env, binary);
  const { conversationsDir, stateDir } = resolveAgyAccountPaths(env, {
    appDataDir,
  });

  const agentImpl = new AgyAcpAgent({
    binary,
    appDataDir,
    conversationsDir,
    workingDir: process.cwd(),
    skipNarration,
    version: pkg.version ?? "0.0.0",
    stateDir,
    hookBundleDir: resolveHookBundleDir(),
    env,
  });

  const stream = ndJsonStream(
    stdoutWritable(),
    Readable.toWeb(process.stdin) as unknown as ReadableStream<Uint8Array>,
  );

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
