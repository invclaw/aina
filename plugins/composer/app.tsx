import {
  definePluginApp,
  experimental_useComposerRenderer as useComposerRenderer,
} from "@get-bb/plugin-sdk/app";
import { PromptBoxInternal } from "./src/PromptBoxInternal";
import "./src/composer.css";

function Composer() {
  const { input } = useComposerRenderer();
  return <PromptBoxInternal {...input} />;
}

export default definePluginApp((app) => {
  app.composer.customize({
    id: "draft-tools",
    scopes: ["thread", "new-thread"],
    plusMenu: [
      {
        id: "clear-all",
        label: "Clear all",
        icon: "Trash2",
        description:
          "Remove text, quotes, mentions and uploaded attachments from this draft.",
        disabled: (composer) => composer.isEmpty || composer.isSubmitting,
        run: ({ composer }) => {
          composer.replace({ text: "", mentions: [], attachments: [] });
        },
      },
    ],
  });
  app.slots.experimental_composer({
    id: "composer",
    title: "Composer",
    description:
      "aina's composer: rich text, @-mentions, slash commands, voice and attachments.",
    component: Composer,
  });
});
