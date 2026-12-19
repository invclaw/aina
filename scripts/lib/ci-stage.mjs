export function resolveCiStage({ stage = "fast", full }) {
  if (!["fast", "incremental", "full"].includes(stage))
    throw new Error("Unknown CI stage");
  return full ? "full" : stage;
}
