import {
  resolveTimelineText,
  type TimelineTextKey,
  type TimelineTextTranslate,
} from "./timeline-text.js";

const EXACT_STEP_KEYS: Readonly<Record<string, TimelineTextKey>> = {
  "Provisioned thread": "provisioning.completed",
  "Provisioning thread": "provisioning.pending",
  "Provisioning thread failed": "provisioning.error",
  "Provisioning thread interrupted": "provisioning.interrupted",
  "Preparing environment": "provisioning.step.preparingEnvironment",
  "Creating environment": "provisioning.step.creatingEnvironment",
  "Retrying environment setup": "provisioning.step.retryingSetup",
  "Setting up project on machine":
    "provisioning.step.settingUpProjectOnMachine",
  "Provisioning stopped by user request": "provisioning.step.stoppedByUser",
  "Creating worktree": "provisioning.step.creatingWorktree",
  "Created worktree": "provisioning.step.createdWorktree",
  "Worktree setup failed": "provisioning.step.worktreeSetupFailed",
  "Removing the worktree an earlier attempt left behind":
    "provisioning.step.removingAbandonedWorktree",
  "Removed the worktree an earlier attempt left behind":
    "provisioning.step.removedAbandonedWorktree",
};

const PROVIDER_NAME_KEYS: Readonly<Record<string, TimelineTextKey>> = {
  "project checkout": "provisioning.provider.projectCheckout",
  worktree: "provisioning.provider.worktree",
  "git worktree": "provisioning.provider.worktree",
  "personal folder": "provisioning.provider.personalFolder",
  "personal workspace": "provisioning.provider.personalFolder",
};

const TRAILING_DURATION_RE =
  /^(.+?) \((?:(\d+)h )?(?:(\d+)m )?(?:(\d+(?:\.\d+)?)s|(\d+)ms)\)$/u;
const PREFIXED_LINE_RE = /^([^:\n]+): (.+)$/u;

function translateProviderName(
  rawName: string,
  text: TimelineTextTranslate,
): string {
  const key = PROVIDER_NAME_KEYS[rawName.trim().toLowerCase()];
  return key ? text(key) : rawName;
}

function formatDurationTokens(
  match: RegExpExecArray,
  text: TimelineTextTranslate,
): string {
  const [, , hours, minutes, seconds, milliseconds] = match;
  if (milliseconds !== undefined) {
    return text("duration.millisecond", { count: milliseconds });
  }
  const parts: string[] = [];
  if (hours !== undefined) {
    parts.push(text("duration.hour", { count: hours }));
  }
  if (minutes !== undefined) {
    parts.push(text("duration.minute", { count: minutes }));
  }
  if (seconds !== undefined) {
    parts.push(text("duration.second", { count: seconds }));
  }
  return parts.join(" ");
}

function translateKnownStepCore(
  line: string,
  text: TimelineTextTranslate,
): string | null {
  const exactKey = EXACT_STEP_KEYS[line];
  if (exactKey) {
    return text(exactKey);
  }

  let match: RegExpExecArray | null;

  match = /^Using folder: (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.usingFolder", { path: match[1]! });
  }

  match = /^Using branch: (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.usingBranch", { branch: match[1]! });
  }

  match = /^Preparing (.+?)(?:…|\.\.\.)$/u.exec(line);
  if (match) {
    return text("provisioning.step.preparingProvider", {
      name: translateProviderName(match[1]!, text),
    });
  }

  match = /^Restoring (.+?)(?:…|\.\.\.)$/u.exec(line);
  if (match) {
    return text("provisioning.step.restoringProvider", {
      name: translateProviderName(match[1]!, text),
    });
  }

  match = /^Creating (.+?)(?:…|\.\.\.)$/u.exec(line);
  if (match) {
    return text("provisioning.step.creatingProvider", {
      name: translateProviderName(match[1]!, text),
    });
  }

  match = /^Worktree at (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.worktreeAt", { path: match[1]! });
  }

  match = /^Fetching (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.fetchingBranch", { branch: match[1]! });
  }

  match = /^Fetched (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.fetchedBranch", { branch: match[1]! });
  }

  match = /^Failed to fetch (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.failedToFetch", { branch: match[1]! });
  }

  match =
    /^Using the last fetched (.+?) \(([^)]+)\); it may be out of date$/u.exec(
      line,
    );
  if (match) {
    return text("provisioning.step.usingLastFetched", {
      branch: match[1]!,
      commit: match[2]!,
    });
  }

  match = /^Copied (\d+) file\(s\) from (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.copiedWorktreeInclude", {
      count: match[1]!,
      file: match[2]!,
    });
  }

  match = /^Already on branch (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.alreadyOnBranch", { branch: match[1]! });
  }

  match = /^Waiting to create branch (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.waitingToCreateBranch", {
      branch: match[1]!,
    });
  }

  match = /^Ready to create branch (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.readyToCreateBranch", { branch: match[1]! });
  }

  match = /^Creating branch (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.creatingBranch", { branch: match[1]! });
  }

  match = /^Created branch (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.createdBranch", { branch: match[1]! });
  }

  match = /^Failed to create branch (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.failedToCreateBranch", {
      branch: match[1]!,
    });
  }

  match = /^Failed waiting to create branch (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.failedWaitingCreateBranch", {
      branch: match[1]!,
    });
  }

  match = /^Waiting to switch to branch (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.waitingToSwitchBranch", {
      branch: match[1]!,
    });
  }

  match = /^Ready to switch to branch (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.readyToSwitchBranch", { branch: match[1]! });
  }

  match = /^Switching to branch (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.switchingToBranch", { branch: match[1]! });
  }

  match = /^Switched to branch (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.switchedToBranch", { branch: match[1]! });
  }

  match = /^Failed to switch to branch (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.failedToSwitchBranch", {
      branch: match[1]!,
    });
  }

  match = /^Failed waiting to switch to branch (.+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.failedWaitingSwitchBranch", {
      branch: match[1]!,
    });
  }

  match = /^Running (\.bb-env-[^\s]+)$/u.exec(line);
  if (match) {
    return text("provisioning.step.runningScript", { script: match[1]! });
  }

  match = /^(\.bb-env-[^\s]+) finished$/u.exec(line);
  if (match) {
    return text("provisioning.step.scriptFinished", { script: match[1]! });
  }

  match = /^(\.bb-env-[^\s]+) failed$/u.exec(line);
  if (match) {
    return text("provisioning.step.scriptFailed", { script: match[1]! });
  }

  match = /^(\.bb-env-[^\s]+) cancelled$/u.exec(line);
  if (match) {
    return text("provisioning.step.scriptCancelled", { script: match[1]! });
  }

  return null;
}

function translateKnownStepWithOptionalDuration(
  line: string,
  text: TimelineTextTranslate,
): string | null {
  if (
    !line.startsWith("Using folder: ") &&
    !line.startsWith("Using branch: ") &&
    !line.startsWith("Worktree at ")
  ) {
    const durationMatch = TRAILING_DURATION_RE.exec(line);
    if (durationMatch !== null) {
      const translatedBase = translateKnownStepCore(durationMatch[1]!, text);
      if (translatedBase !== null) {
        return text("provisioning.withDuration", {
          text: translatedBase,
          duration: formatDurationTokens(durationMatch, text),
        });
      }
    }
  }

  return translateKnownStepCore(line, text);
}

function formatProvisioningDetailLine(
  line: string,
  text: TimelineTextTranslate,
): string {
  const translated = translateKnownStepWithOptionalDuration(line, text);
  if (translated !== null) {
    return translated;
  }

  const prefixed = PREFIXED_LINE_RE.exec(line);
  if (prefixed !== null) {
    const translatedRemainder = translateKnownStepWithOptionalDuration(
      prefixed[2]!,
      text,
    );
    if (translatedRemainder !== null) {
      return `${prefixed[1]!}: ${translatedRemainder}`;
    }
  }

  return line;
}

export function formatTimelineProvisioningDetail(
  detail: string,
  translate?: TimelineTextTranslate,
): string {
  const text = resolveTimelineText(translate);
  return detail
    .split("\n")
    .map((line) => formatProvisioningDetailLine(line, text))
    .join("\n");
}
