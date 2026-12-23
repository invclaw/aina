import { PROMPT_ATTACHMENT_MAX_BYTES } from "@bb/domain";
import { escapeHtmlText } from "@bb/text-utils";
import { z } from "zod";

const MAX_MESSAGE_CLIPBOARD_IMAGES = 50;

const messageClipboardSchema = z
  .object({
    version: z.literal(1),
    text: z.string().max(100000),
    imageUrl: z.url().max(4096),
    imageUrls: z
      .array(z.url().max(4096))
      .min(1)
      .max(MAX_MESSAGE_CLIPBOARD_IMAGES)
      .optional(),
  })
  .strict();

export function isSafeMessageClipboardImageUrl(rawUrl: string | URL): boolean {
  try {
    const image = rawUrl instanceof URL ? rawUrl : new URL(rawUrl);
    return (
      image.origin === window.location.origin &&
      ["http:", "https:"].includes(image.protocol) &&
      !image.username &&
      !image.password
    );
  } catch {
    return false;
  }
}

function decodePathnameSafely(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

export function buildMessageClipboardHtml(
  text: string,
  imageUrlOrUrls: string | readonly string[],
): string {
  const imageUrls =
    typeof imageUrlOrUrls === "string"
      ? [imageUrlOrUrls]
      : imageUrlOrUrls.slice(0, MAX_MESSAGE_CLIPBOARD_IMAGES);
  const firstImageUrl = imageUrls[0];
  if (firstImageUrl === undefined) {
    return "";
  }
  const payload = JSON.stringify({
    version: 1,
    text,
    imageUrl: firstImageUrl,
    imageUrls,
  });
  const textHtml = text.length > 0 ? `<pre>${escapeHtmlText(text)}</pre>` : "";
  const imagesHtml = imageUrls
    .map((url) => `<img src="${escapeHtmlText(url)}">`)
    .join("");
  return `<div data-bb-message="${escapeHtmlText(payload)}">${textHtml}${imagesHtml}</div>`;
}

export function readMessageClipboardHtml(html: string) {
  if (html.length > 1000000) return null;
  const document = new DOMParser().parseFromString(html, "text/html");
  const raw =
    document
      .querySelector("[data-bb-message]")
      ?.getAttribute("data-bb-message") ??
    document.querySelector('meta[name="bb-message"]')?.getAttribute("content");
  if (!raw) return null;
  try {
    const parsed = messageClipboardSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    const imageUrls = parsed.data.imageUrls ?? [parsed.data.imageUrl];
    if (imageUrls[0] !== parsed.data.imageUrl) return null;
    if (!imageUrls.every(isSafeMessageClipboardImageUrl)) return null;
    return {
      version: parsed.data.version,
      text: parsed.data.text,
      imageUrl: parsed.data.imageUrl,
      imageUrls,
    };
  } catch {
    return null;
  }
}

export async function readMessageClipboardImage(
  imageUrl: string,
  signal: AbortSignal,
): Promise<File> {
  const response = await fetch(imageUrl, {
    signal,
    credentials: "same-origin",
    redirect: "error",
  });
  const type = response.headers.get("content-type")?.split(";", 1)[0]?.trim();
  if (!response.ok || !type?.startsWith("image/") || !response.body)
    throw new Error("Copied image unavailable");
  if (
    Number(response.headers.get("content-length")) > PROMPT_ATTACHMENT_MAX_BYTES
  )
    throw new Error("Copied image exceeds 35 MB");
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > PROMPT_ATTACHMENT_MAX_BYTES)
        throw new Error("Copied image exceeds 35 MB");
      chunks.push(Uint8Array.from(value));
    }
  } finally {
    await reader.cancel();
  }
  if (size === 0) throw new Error("Copied image is empty");
  const url = new URL(imageUrl);
  const path =
    url.searchParams.get("path") ?? decodePathnameSafely(url.pathname);
  const name = path.split("/").at(-1) || "copied-image";
  return new File(chunks, name, { type });
}
