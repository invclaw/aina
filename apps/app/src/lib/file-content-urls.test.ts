import { expect, it } from "vitest";
import { buildHostFileContentUrl } from "./file-content-urls";
import { toUserAttachmentImageSrc } from "./user-attachment-images";

it.each([
  ["/Users/me/a b.png", "/api/v1/hosts/host_1/files/Users/me/a%20b.png"],
  ["C:\\Users\\me\\a.png", "/api/v1/hosts/host_1/files/C%3A/Users/me/a.png"],
  [
    "\\\\server\\share\\dir\\a b.png",
    "/api/v1/hosts/host_1/files/%5C%5Cserver/share/dir/a%20b.png",
  ],
  [
    "//server/share/dir/a.png",
    "/api/v1/hosts/host_1/files/%5C%5Cserver/share/dir/a.png",
  ],
])("keeps the root of %s in the host file URL", (path, url) => {
  expect(buildHostFileContentUrl("host_1", path)).toBe(url);
});

it("routes absolute imported localImage paths through thread host-files and keeps relative project attachments", () => {
  expect(
    toUserAttachmentImageSrc(
      "/Users/me/.gemini/antigravity/brain/conv/img.png",
      "proj_1",
      "thr_1",
    ),
  ).toBe(
    "/api/v1/threads/thr_1/host-files/Users/me/.gemini/antigravity/brain/conv/img.png",
  );
  expect(toUserAttachmentImageSrc("uploads/shot.png", "proj_1", "thr_1")).toBe(
    "/api/v1/projects/proj_1/attachments/content?path=uploads%2Fshot.png",
  );
});
