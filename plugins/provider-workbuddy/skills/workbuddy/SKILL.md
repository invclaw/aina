---
name: workbuddy
description: Configure and verify the official optional WorkBuddy and CodeBuddy Code provider.
---

# WorkBuddy

Use `bb plugin source provider-workbuddy` to check the installed release. The vendor CLI owns login and credentials. Sign in on the host outside bb. Never copy tokens into plugin settings.

The default launch is `codebuddy --acp` with provider ID `acp-codebuddy`. Inspect launches with `bb plugin config provider-workbuddy`. The `customAgents` setting is a JSON array encoded as a string. Replace the whole array only after preserving other entries. An empty array disables all registrations. Do not keep the same provider in provider-acp.

For a WorkBuddy installation exposing the Node launcher, configure an additional entry with its actual absolute path.

```json
{
  "id": "workbuddy",
  "displayName": "WorkBuddy",
  "command": "node",
  "args": [
    "/absolute/path/codebuddy-lite-wb.mjs",
    "--serve",
    "--acp",
    "--acp-transport",
    "stdio"
  ],
  "permissionCli": {
    "insertAfterArgs": 1,
    "workspaceWrite": ["--permission-mode", "acceptEdits"],
    "full": ["--permission-mode", "bypassPermissions"]
  }
}
```

Check `bb provider models acp-workbuddy` for that launch or `bb provider models acp-codebuddy` for the default. Each ID is `acp-` followed by the configured slug. Select a model from that provider. Keep explicit environment, nativeSkillRoots, permissionCli and capability limits when migrating. Set supportsNativeUserQuestion and supportsManualCompaction to true only on verified launches. The defaults allow the generic question tool and hide manual compaction. Set fork to none for unsupported clients. Set steeringMode to prompt for clients without live steering.

Use `bb thread tell` for live input, `bb thread compact` for compression and `bb thread fork` for a branch. Full access still waits for user input. Skipping a single question declines the request. Multi-question requests require complete answers. The CLI owns background processes. Stop a task through the existing thread controls.

For managed Git releases use `bb plugin update provider-workbuddy`. Back up the launch array before removing a plugin. Removal deletes its settings. Reinstall the previous tagged release and restore those settings to roll back.
