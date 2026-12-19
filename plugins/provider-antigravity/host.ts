import { dirname, join } from "node:path";
import { experimental_defineProviderBridge } from "@get-bb/plugin-sdk/provider-bridge";
import { experimental_steeringAcpProviderBridge } from "@get-bb/plugin-sdk/provider-bridge/acp";
import { withEnhancedMaintenance } from "bb-plugin-provider-acp/enhanced-maintenance";
import { z } from "zod";

const bin = dirname(process.execPath);
const bridge = withEnhancedMaintenance(
  experimental_steeringAcpProviderBridge,
  bin,
);
const options = z.looseObject({
  providerId: z.literal("acp-agy").optional(),
  providerOptions: z
    .looseObject({
      acpLaunchSpec: z.looseObject({ command: z.string() }),
    })
    .optional(),
});
const request = z.looseObject({
  params: options.extend({ options: options.optional() }),
});

export const experimental_providerBridge = experimental_defineProviderBridge({
  ...bridge,
  handleLine(line) {
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      return bridge.handleLine(line);
    }
    const result = request.safeParse(raw);
    if (!result.success) return bridge.handleLine(line);
    const { params } = result.data;
    const spec = (params.options?.providerOptions ?? params.providerOptions)
      ?.acpLaunchSpec;
    if (spec?.command !== "bb-agy") return bridge.handleLine(line);
    spec.command = join(bin, "bb-agy");
    return bridge.handleLine(JSON.stringify(result.data));
  },
});
