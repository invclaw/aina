import type { AcpAgentDefinition } from "./agents.js";
import type { AcpAgentProbe } from "@get-bb/plugin-sdk/provider-bridge/acp";

export interface AcpProbeApplication {
  agent: AcpAgentDefinition;
  reason: string;
}

export function applyAcpAgentProbe(
  agent: AcpAgentDefinition,
  probe: AcpAgentProbe,
): AcpProbeApplication | null {
  if (!probe.reachable) {
    return null;
  }
  if (agent.fork === undefined && probe.fork)
    return {
      agent: { ...agent, fork: probe.checkpointFork ? "checkpoint" : "tip" },
      reason: "discovered session/fork",
    };
  const declaredFork = agent.fork ?? "none";
  if (declaredFork === "checkpoint" && probe.fork && !probe.checkpointFork) {
    return {
      agent: { ...agent, fork: "tip" },
      reason: "only tip forks are supported",
    };
  }
  if (declaredFork === "none" || probe.fork) {
    return null;
  }
  return {
    agent: { ...agent, fork: "none" },
    reason: `the agent does not advertise session/fork, but aina declared fork "${declaredFork}"`,
  };
}
