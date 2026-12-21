import {
  buildAgyExecutionEnv,
  resolveAgyCli,
} from "@bb/antigravity-acp/agy-cli";
import { readAgyUsage } from "bb-plugin-provider-acp/agy-usage";

const resolved = resolveAgyCli({ env: process.env });
if (!resolved.ok) {
  const payload =
    resolved.kind === "invalid_explicit"
      ? {
          supported: true,
          usage: {
            status: "error",
            message: resolved.message,
            planLabel: null,
            accountEmail: null,
          },
        }
      : { supported: true, usage: { status: "not_installed" } };
  process.stdout.write(`${JSON.stringify(payload)}\n`);
} else {
  const execEnv = buildAgyExecutionEnv(process.env, resolved.path);
  const usage = await readAgyUsage(resolved.path, { env: execEnv });
  process.stdout.write(`${JSON.stringify(usage)}\n`);
}
