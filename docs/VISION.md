# Vision

## Our direction

[invclaw/aina](https://github.com/invclaw/aina) is an independent fork of
[get-bb/bb](https://github.com/get-bb/bb) with its own [roadmap](ROADMAP.md).
The interface, CLI help and current docs call the product **aina**. The `bb`
command, `bb-app` package, `~/.bb` data directory, plugin APIs and upstream
services such as bb connect keep their names for compatibility. Official plugin
pages, the desktop and mobile apps, and the logo still say bb.

People should be able to keep using their bb plugins as the core evolves.
Our [development principles](DEVELOPMENT.md) explain how we protect plugin
compatibility, integrate changes on one mainline and select upstream updates.

## What bb Is

bb is a programmable workspace for coding agents. Each developer can shape
their own workspace around their tools and workflows, locally or remotely.
[Remote access](adr/0005-personal-workspace.md) assumes one developer per
workspace. Hosting the UI does not isolate developers on a shared instance.

## Principles

- **Users and agents are both first-class operators**: bb is meant to be used
  directly by users and programmatically by agents. The web app, CLI, managers,
  and future surfaces should expose the same core functionality. The CLI should
  not be treated as a sidecar or an afterthought.
- **Extensible**: bb should support custom providers, environments,
  LLM-backed services, CLI integrations, UI surfaces, and future extension
  points. The system should adapt to a user's infrastructure and workflows, not
  force them to fork bb.
- **Flexible, not rigid**: bb should provide strong defaults and built-in flows
  without forcing users into one blessed way of working. Managed and unmanaged
  flows should both feel natural, and bb should be built from reusable
  primitives instead of hard-coded special cases.
- **Works wherever you are**: bb should work well on one machine today without
  closing off remote orchestration, cloud execution, peer-backed environments,
  or mobile access later.
- **Fast and understandable**: bb should stay responsive, lightweight, and
  understandable. Performance, operational simplicity, and low cognitive
  overhead are part of the product.
- **Easy to trust and adopt**: bb should remain easy to evaluate and adopt in a
  local mode, especially for teams with security and trust constraints. Hosted
  features can extend bb later, but they should not replace the core product.
