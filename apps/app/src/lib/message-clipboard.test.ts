// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildMessageClipboardHtml,
  readMessageClipboardHtml,
  readMessageClipboardImage,
} from "./message-clipboard";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("message clipboard boundary", () => {
  it("reads same-origin single-image metadata written by buildMessageClipboardHtml", () => {
    const imageUrl = new URL("/photo.png", window.location.href).href;
    const html = buildMessageClipboardHtml("A photo", imageUrl);
    expect(html).toContain("data-bb-message=");
    expect(readMessageClipboardHtml(html)).toEqual({
      version: 1,
      text: "A photo",
      imageUrl,
      imageUrls: [imageUrl],
    });
  });

  it("reads same-origin multi-image metadata in display order", () => {
    const imageUrls = [
      new URL("/attachments/1.png", window.location.href).href,
      new URL("/attachments/2.jpg", window.location.href).href,
      new URL("/attachments/3.png", window.location.href).href,
      new URL("/attachments/4.webp", window.location.href).href,
    ];
    const html = buildMessageClipboardHtml("Compare these", imageUrls);
    const parsed = new DOMParser().parseFromString(html, "text/html");
    expect(
      Array.from(parsed.querySelectorAll("img"), (img) =>
        img.getAttribute("src"),
      ),
    ).toEqual(imageUrls);
    expect(readMessageClipboardHtml(html)).toEqual({
      version: 1,
      text: "Compare these",
      imageUrl: imageUrls[0],
      imageUrls,
    });
  });

  it("reads image-only multi-image metadata without a pre block", () => {
    const imageUrls = [
      new URL("/attachments/1.png", window.location.href).href,
      new URL("/attachments/2.png", window.location.href).href,
    ];
    const html = buildMessageClipboardHtml("", imageUrls);
    const parsed = new DOMParser().parseFromString(html, "text/html");
    expect(parsed.querySelector("pre")).toBeNull();
    expect(readMessageClipboardHtml(html)).toEqual({
      version: 1,
      text: "",
      imageUrl: imageUrls[0],
      imageUrls,
    });
  });

  it("keeps reading legacy meta[name=bb-message] single-image payloads", () => {
    const imageUrl = new URL("/photo.png", window.location.href).href;
    const meta = document.createElement("meta");
    meta.name = "bb-message";
    meta.content = JSON.stringify({
      version: 1,
      text: "Legacy copy",
      imageUrl,
    });
    expect(readMessageClipboardHtml(meta.outerHTML)).toEqual({
      version: 1,
      text: "Legacy copy",
      imageUrl,
      imageUrls: [imageUrl],
    });
  });

  it.each([
    '{"version":2,"text":"A photo","imageUrl":"http://localhost/photo.png"}',
    '{"version":1,"text":"A photo","imageUrl":"https://other.example/photo.png"}',
    '{"version":1,"text":"A photo","imageUrl":"file:///photo.png"}',
    '{"version":1,"text":"A photo","imageUrl":"http://user:password@localhost/photo.png"}',
    '{"version":1,"text":"A photo","imageUrl":"http://localhost/photo.png","unexpected":true}',
    '{"version":1,"text":"A photo","imageUrl":"http://localhost/photo.png","imageUrls":["http://localhost/photo.png","https://other.example/photo2.png"]}',
    '{"version":1,"text":"A photo","imageUrl":"http://localhost/photo.png","imageUrls":["http://localhost/other.png"]}',
    '{"version":1,"text":"A photo","imageUrl":"http://localhost/photo.png","imageUrls":[]}',
    "{malformed",
  ])("ignores unsupported or unsafe metadata: %s", (metadata) => {
    const localPhoto = new URL("/photo.png", window.location.href).href;
    const localOther = new URL("/other.png", window.location.href).href;
    metadata = metadata
      .replaceAll("http://localhost/photo.png", localPhoto)
      .replaceAll("http://localhost/other.png", localOther);
    const credentialUrl = new URL("/photo.png", window.location.href);
    credentialUrl.username = "user";
    credentialUrl.password = "password";
    metadata = metadata.replace(
      "http://user:password@localhost/photo.png",
      credentialUrl.href,
    );
    const metaElement = document.createElement("meta");
    metaElement.name = "bb-message";
    metaElement.content = metadata;
    expect(readMessageClipboardHtml(metaElement.outerHTML)).toBeNull();

    const divElement = document.createElement("div");
    divElement.setAttribute("data-bb-message", metadata);
    expect(readMessageClipboardHtml(divElement.outerHTML)).toBeNull();
  });

  it("extracts decoded filenames when reading host-file or attachment images", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        async () =>
          new Response(new Uint8Array([137, 80, 78, 71]), {
            status: 200,
            headers: { "content-type": "image/png" },
          }),
      ),
    );
    const attachmentUrl = new URL(
      "/api/v1/projects/proj_1/attachments/content?path=uploads%2Fshot-1.png",
      window.location.href,
    ).href;
    const attachmentFile = await readMessageClipboardImage(
      attachmentUrl,
      new AbortController().signal,
    );
    expect(attachmentFile.name).toBe("shot-1.png");

    const hostFileUrl = new URL(
      "/api/v1/threads/thr_1/host-files/Users%2Falice%2Fmedia_2.png",
      window.location.href,
    ).href;
    const hostFile = await readMessageClipboardImage(
      hostFileUrl,
      new AbortController().signal,
    );
    expect(hostFile.name).toBe("media_2.png");
  });
});
