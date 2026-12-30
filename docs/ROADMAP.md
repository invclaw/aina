# invclaw/aina roadmap

We identify our builds as **aina**, keep the `bb` command and plugin APIs, set our own release cadence and aim to preserve existing plugins as the product evolves. See our [vision](VISION.md) and [development principles](DEVELOPMENT.md) for workspace scope, mainline development and upstream compatibility.

## In progress

Reduce delays and stuttering in everyday interactions.

## Cursor and Grok Build

Our long-term goal is to make the official Grok Build CLI the primary path for Cursor users through bb’s existing `acp-grok` provider and shared ACP bridge ([#94](https://github.com/invclaw/bb/issues/94)). The switch is on hold. We’ll keep `acp-cursor-sdk` available for existing workflows and limit changes to fixes and compatibility. We won’t build a separate adapter for the legacy Cursor CLI while enterprise sign-in remains unresolved.

- **Resume evaluation** when users can sign in to Grok Build through their organization’s SSO and use their existing enterprise models and quota without a separate API key. [Enterprise accounts do not migrate automatically](https://docs.grok.com/x-subscription/enterprise).
- **Before switching**, verify that mid-turn messages reach the agent without cancelling running tools, that sessions resume with their context, and that tool approvals work in bb. Track [upstream Grok Build support](https://github.com/get-bb/bb/issues/7636).
- **Before retiring the SDK**, settle how users will continue existing SDK threads and retain historical forks and Side Chat. Revisit the plan sooner if the SDK stops working for existing users.

## Ideas under consideration

These ideas are unscheduled and listed in no particular order.

- Internationalization so developers can use bb in their preferred language.
- Conversation migration so developers can resume work with their existing context.
- Doubao support as another agent choice.
- Amp support is on hold until bb can reliably tell whether Amp received the first message after a disconnect and recover without losing or duplicating it.

## Get involved

For these roadmap ideas, look for an existing [issue](https://github.com/invclaw/aina/issues) before proposing or taking on work. Describe the use case, current problem and desired outcome. Link the tracking issue here when work starts.
