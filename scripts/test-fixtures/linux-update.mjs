import { createReadStream, existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";

const { archive, metadata, candidate, failure } = JSON.parse(
  process.env.FORK_SMOKE_RELEASE,
);

if (
  process.execPath === join(candidate, "bin/node") &&
  process.argv[1] === join(candidate, "node_modules/bb-app/dist/bb-app.js") &&
  existsSync(failure)
) {
  unlinkSync(failure);
  process.exit(7);
}

const api = "https://api.github.com/repos/invclaw/aina/releases";
const tag = metadata.tag_name;
const download =
  "https://github.com/invclaw/aina/releases/download/" +
  tag +
  "/" +
  metadata.assets[0].name;
const fetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin + url.pathname === api) return Response.json([metadata]);
  if (url.href === api + "/tags/" + tag) return Response.json(metadata);
  if (url.href === download)
    return new Response(Readable.toWeb(createReadStream(archive)));
  if (
    url.href.startsWith(api) ||
    url.href.startsWith("https://github.com/invclaw/aina/releases/")
  )
    throw new Error("Unexpected release URL " + url.href);
  return fetch(input, init);
};
