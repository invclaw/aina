import {
  buildProjectAttachmentContentUrl,
  buildThreadHostFileContentUrl,
  isAbsoluteLocalPath,
} from "./file-content-urls";

export function toUserAttachmentImageSrc(
  pathOrUrl: string,
  projectId?: string,
  threadId?: string,
): string {
  if (/^(https?:|data:|blob:)/i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  if (threadId && isAbsoluteLocalPath({ path: pathOrUrl })) {
    return buildThreadHostFileContentUrl(threadId, pathOrUrl);
  }
  if (projectId && !isAbsoluteLocalPath({ path: pathOrUrl })) {
    return buildProjectAttachmentContentUrl(projectId, pathOrUrl);
  }

  if (/^file:/i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  const normalized = pathOrUrl.replaceAll("\\", "/");
  if (/^[a-zA-Z]:\//.test(normalized)) {
    return `file:///${encodeURI(normalized)}`;
  }
  if (normalized.startsWith("/")) {
    return `file://${encodeURI(normalized)}`;
  }
  return pathOrUrl;
}
