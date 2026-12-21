import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultAppSettings } from "@bb/domain";
import { systemConfigResponseSchema } from "@bb/server-contract";
import {
  createTestAppHarness,
  type TestAppHarness,
} from "../helpers/test-app.js";

const BASE = "http://127.0.0.1:3334";

describe("system settings locale protocol compatibility", () => {
  let harness: TestAppHarness;

  beforeEach(async () => {
    harness = await createTestAppHarness();
  });

  afterEach(async () => {
    await harness.cleanup();
  });

  it("defaults legacy DB rows without a stored locale to system", async () => {
    const response = await harness.app.request(`${BASE}/api/v1/system/config`);
    expect(response.status).toBe(200);
    const body = systemConfigResponseSchema.parse(await response.json());
    expect(body.generalSettings.locale).toBe("system");
  });

  it("preserves stored locale when an older client PUTs general settings omitting locale", async () => {
    const firstPut = await harness.app.request(
      `${BASE}/api/v1/settings/general`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...defaultAppSettings,
          locale: "zh-TW",
        }),
      },
    );
    expect(firstPut.status).toBe(200);

    const { locale: _omitted, ...legacyClientPayload } = {
      ...defaultAppSettings,
      showKeyboardHints: false,
    };

    const legacyPut = await harness.app.request(
      `${BASE}/api/v1/settings/general`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(legacyClientPayload),
      },
    );
    expect(legacyPut.status).toBe(200);

    const configResponse = await harness.app.request(
      `${BASE}/api/v1/system/config`,
    );
    expect(configResponse.status).toBe(200);
    const config = systemConfigResponseSchema.parse(
      await configResponse.json(),
    );
    expect(config.generalSettings.showKeyboardHints).toBe(false);
    expect(config.generalSettings.locale).toBe("zh-TW");
  });

  it("lets a new client parse an older server /api/v1/system/config response missing generalSettings.locale", async () => {
    const response = await harness.app.request(`${BASE}/api/v1/system/config`);
    expect(response.status).toBe(200);
    const raw = (await response.json()) as {
      generalSettings: Record<string, unknown>;
    };
    const { locale: _omitted, ...legacyGeneralSettings } = raw.generalSettings;
    const parsed = systemConfigResponseSchema.parse({
      ...raw,
      generalSettings: legacyGeneralSettings,
    });
    expect(parsed.generalSettings.locale).toBe("system");
  });
});
