import { fileURLToPath } from "node:url";
import { expect } from "vitest";

export async function installWorkBuddy(serverUrl: string, source?: string) {
  const root = fileURLToPath(
    new URL("../../../plugins/provider-workbuddy", import.meta.url),
  );
  const response = await fetch(serverUrl + "/api/v1/plugins/install", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source: source ?? "path:" + root }),
  });
  expect(response.status, await response.clone().text()).toBe(200);
  const body = await response.text();
  expect(JSON.parse(body), body).toMatchObject({
    plugin: { status: "running" },
  });
}
