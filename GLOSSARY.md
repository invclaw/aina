# bb distribution

The project distinguishes ownership of a capability from how people install and use it.

## Language

**Core**: The shared behavior and state that bb needs to provide a working development workspace even when optional features are disabled.

**Official plugin**: A plugin maintained and tested by invclaw/aina as part of the product. Official status does not imply that a plugin must be enabled.

**Third-party plugin**: A plugin maintained and released independently of invclaw/aina.

**Optional plugin**: A plugin that users can choose independently of the distribution and its **agent enhancements**. It may be an **official plugin** or a **third-party plugin**.

**Enhanced distribution**: The default Linux x64 and ARM64 distribution, including bb, built-in plugins, the Cursor SDK adapter, and the AGY adapter running on BB's Node runtime. It ships no separate AGY runtime.

**Agent enhancement**: Additional capabilities for a specific agent. Users can enable AGY and Cursor enhancements independently.

**Plugin compatibility baseline**: The upstream bb version whose stable public plugin capabilities this distribution commits to supporting.

**Distribution extension**: A capability beyond the **plugin compatibility baseline**. Plugins that depend on it may require this distribution.

**Antigravity**: The official plugin through which BB users work with the Antigravity agent, also known as AGY.

**Steer**: A follow-up instruction delivered to the agent during the current turn. Delivery confirmation means the instruction entered that turn's context. It does not guarantee that the agent followed it.

**Queued input**: A message waiting for a later turn in the same conversation.

**Checkpoint fork**: A new conversation that inherits the original conversation through a selected completed turn and excludes all later turns.
