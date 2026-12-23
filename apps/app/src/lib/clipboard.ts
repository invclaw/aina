import { useCallback } from "react";
import { z } from "zod";
import { useCopiedFeedback } from "@bb/shared-ui/copy-button";
import { appToast } from "@/components/ui/app-toast";
import { getBbDesktopInfo } from "@/lib/bb-desktop";
import { getNativeShell } from "@/lib/native-shell/native-shell";
import { buildMessageClipboardHtml } from "./message-clipboard";

interface CopyToClipboardOptions {
  successMessage?: string | null;
  errorMessage?: string | null;
  imageUrl?: string;
  imageUrls?: readonly string[];
}

async function convertImageBlobToPng(blob: Blob): Promise<Blob> {
  if (blob.type.toLowerCase() === "image/png") {
    return blob;
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = document.createElement("img");
    image.src = objectUrl;
    await image.decode();

    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("The browser cannot convert the clipboard image");
    }
    context.drawImage(image, 0, 0);

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((pngBlob) => {
        if (pngBlob) {
          resolve(pngBlob);
          return;
        }
        reject(new Error("The browser cannot encode the clipboard image"));
      }, "image/png");
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function fetchClipboardImage(imageUrl: string): Promise<Blob> {
  const response = await fetch(imageUrl);
  if (!response.ok) {
    throw new Error(
      `The clipboard image request failed with ${response.status}`,
    );
  }
  return convertImageBlobToPng(await response.blob());
}

export interface ClipboardContent {
  text: string;
  html?: string;
  imageUrl?: string;
  imageUrls?: readonly string[];
}

function resolveClipboardImageUrls(content: {
  imageUrl?: string;
  imageUrls?: readonly string[];
}): string[] {
  if (content.imageUrls && content.imageUrls.length > 0) {
    return [...content.imageUrls];
  }
  if (content.imageUrl !== undefined) {
    return [content.imageUrl];
  }
  return [];
}

function isSameOriginHttpImageUrl(image: URL): boolean {
  return (
    image.origin === window.location.origin &&
    ["http:", "https:"].includes(image.protocol) &&
    !image.username &&
    !image.password
  );
}

async function writeWithDesktopClipboard(
  content: ClipboardContent,
): Promise<boolean> {
  const desktop = getBbDesktopInfo();
  if (desktop?.writeClipboard === undefined) return false;
  try {
    await desktop.writeClipboard(content);
    return true;
  } catch {
    return false;
  }
}

async function writeWithClipboardApi({
  text,
  html,
}: ClipboardContent): Promise<boolean> {
  if (typeof navigator === "undefined") return false;
  try {
    if (html === undefined) {
      if (typeof navigator.clipboard?.writeText !== "function") return false;
      await navigator.clipboard.writeText(text);
      return true;
    }
    if (
      typeof navigator.clipboard?.write !== "function" ||
      typeof ClipboardItem === "undefined"
    ) {
      return false;
    }
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": new Blob([text], { type: "text/plain" }),
        "text/html": new Blob([html], { type: "text/html" }),
      }),
    ]);
    return true;
  } catch {
    return false;
  }
}

function writeWithCopyCommand({ text, html }: ClipboardContent): boolean {
  if (
    typeof window === "undefined" ||
    typeof document === "undefined" ||
    typeof document.execCommand !== "function"
  ) {
    return false;
  }

  let written = false;
  const writeCopiedContent = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.clipboardData.setData("text/plain", text);
    if (html !== undefined) event.clipboardData.setData("text/html", html);
    event.preventDefault();
    event.stopImmediatePropagation();
    written = true;
  };
  window.addEventListener("copy", writeCopiedContent, true);
  try {
    return document.execCommand("copy") && written;
  } catch {
    return false;
  } finally {
    window.removeEventListener("copy", writeCopiedContent, true);
  }
}

export async function copyToClipboard(
  content: ClipboardContent,
): Promise<boolean> {
  const imageUrls = resolveClipboardImageUrls(content);
  if (imageUrls.length > 0) {
    return copyTextAndImagesToClipboard(content.text, imageUrls);
  }
  return (
    (await writeWithDesktopClipboard(content)) ||
    (await writeWithClipboardApi(content)) ||
    writeWithCopyCommand(content)
  );
}

async function copyTextAndImagesToClipboard(
  text: string,
  imageUrls: readonly string[],
): Promise<boolean> {
  const firstImageUrl = imageUrls[0];
  if (firstImageUrl === undefined) {
    return false;
  }
  const shell = getNativeShell();
  let parsedImages: URL[];
  try {
    parsedImages = imageUrls.map((url) => new URL(url, window.location.href));
  } catch {
    return false;
  }
  const absoluteImageUrls = parsedImages.map((image) => image.href);
  const firstAbsoluteImageUrl = absoluteImageUrls[0]!;
  const shouldWriteHtml = text.length > 0 || absoluteImageUrls.length > 1;
  const html = shouldWriteHtml
    ? buildMessageClipboardHtml(text, absoluteImageUrls)
    : "";
  if (html && shell?.copyRichText) {
    if (!parsedImages.every(isSameOriginHttpImageUrl)) return false;
    try {
      const result = await shell.copyRichText(text, html);
      return z.object({ copied: z.literal(true) }).safeParse(result).success;
    } catch {
      return false;
    }
  }
  if (shell?.copyTextAndImage) {
    try {
      const result = await shell.copyTextAndImage(text, firstAbsoluteImageUrl);
      return z.object({ copied: z.literal(true) }).safeParse(result).success;
    } catch {
      return false;
    }
  }
  if (
    typeof navigator === "undefined" ||
    typeof navigator.clipboard?.write !== "function" ||
    typeof ClipboardItem === "undefined"
  ) {
    return false;
  }

  try {
    const imageBlob = fetchClipboardImage(firstImageUrl);
    void imageBlob.catch(() => undefined);
    const clipboardData: Record<string, Blob | Promise<Blob>> = {
      "image/png": imageBlob,
    };
    if (text.length > 0) {
      clipboardData["text/plain"] = new Blob([text], { type: "text/plain" });
    }
    const sameOriginImageUrls = parsedImages
      .filter(isSameOriginHttpImageUrl)
      .map((image) => image.href);
    const webHtmlUrls =
      sameOriginImageUrls.length > 0 ? sameOriginImageUrls : absoluteImageUrls;
    const webHtml = shouldWriteHtml
      ? buildMessageClipboardHtml(text, webHtmlUrls)
      : "";
    if (webHtml.length > 0) {
      clipboardData["text/html"] = new Blob([webHtml], { type: "text/html" });
    }
    await navigator.clipboard.write([new ClipboardItem(clipboardData)]);
    return true;
  } catch {
    return false;
  }
}

export async function copyToClipboardWithToast(
  text: string,
  {
    successMessage = "Copied",
    errorMessage = "Failed to copy",
    imageUrl,
    imageUrls,
  }: CopyToClipboardOptions = {},
): Promise<boolean> {
  const resolvedImageUrls = resolveClipboardImageUrls({ imageUrl, imageUrls });
  const copied = await copyToClipboard(
    resolvedImageUrls.length === 0
      ? { text }
      : resolvedImageUrls.length === 1
        ? { text, imageUrl: resolvedImageUrls[0] }
        : { text, imageUrls: resolvedImageUrls },
  );
  if (copied) {
    if (successMessage) appToast.success(successMessage);
    return true;
  }
  if (
    resolvedImageUrls.length > 0 &&
    text &&
    (await copyToClipboard({ text }))
  ) {
    appToast.success("Copied text; image could not be copied");
    return true;
  }
  if (errorMessage) appToast.error(errorMessage);
  return false;
}

export interface ClipboardCopyOptions extends CopyToClipboardOptions {
  text: string;
}

export function useClipboardCopy({
  text,
  successMessage = null,
  errorMessage = "Failed to copy",
  imageUrl,
  imageUrls,
}: ClipboardCopyOptions) {
  const { copied, markCopied } = useCopiedFeedback();

  const copy = useCallback(async () => {
    const hasImages =
      resolveClipboardImageUrls({ imageUrl, imageUrls }).length > 0;
    if ((!text && !hasImages) || copied) return;
    const success = await copyToClipboardWithToast(text, {
      successMessage,
      errorMessage,
      imageUrl,
      imageUrls,
    });
    if (success) markCopied();
  }, [
    text,
    imageUrl,
    imageUrls,
    copied,
    successMessage,
    errorMessage,
    markCopied,
  ]);

  return { copied, copy };
}
