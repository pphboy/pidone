import { SaxesParser } from "saxes";
import { attachmentLimits } from "../shared/chat.js";
import {
  publishPreviewSchema,
  type PreviewInput,
} from "../shared/visual-preview.js";
import { prepareAttachments } from "./attachments.js";
import { AppError } from "./store.js";

function validateSvg(source: string) {
  const parser = new SaxesParser({ xmlns: true });
  let rootSeen = false;
  parser.on("opentag", (tag) => {
    if (rootSeen) return;
    if (tag.local !== "svg" || tag.uri !== "http://www.w3.org/2000/svg")
      throw new Error("Invalid SVG root");
    rootSeen = true;
  });
  parser.on("doctype", () => {
    throw new Error("External declarations are not needed in a drawing");
  });
  try {
    parser.write(source).close();
  } catch {
    throw new AppError(
      400,
      "INVALID_PREVIEW",
      "需要完整、自包含且带 SVG 命名空间的图像",
    );
  }
}

export async function prepareVisualPreview(input: PreviewInput) {
  const parsed = publishPreviewSchema.parse(input);
  let total = 0;
  for (const { format, content, prototype } of parsed.variants) {
    if (prototype) {
      if (format !== "html" || content) throw new AppError(400, "INVALID_PREVIEW", "目录原型仅传引用");
      continue;
    }
    if (format === "html" || format === "svg") {
      const bytes = Buffer.byteLength(content);
      if (bytes > attachmentLimits.textBytes || content.includes("\0"))
        throw new AppError(
          400,
          "INVALID_PREVIEW",
          "预览文本无效或超过大小限制",
        );
      if (format === "svg") validateSvg(content);
      else if (!/<[a-z][\w:-]*(?:\s|\/?>)/i.test(content))
        throw new AppError(400, "INVALID_PREVIEW", "请直接提供 HTML 内容");
      total += bytes;
    } else {
      // Use the attachment decoder without persisting a user attachment.
      const [file] = await prepareAttachments([
        {
          name: "preview." + format,
          mimeType: "image/" + format,
          data: content,
        },
      ]);
      total += file!.size;
    }
    if (total > attachmentLimits.totalBytes)
      throw new AppError(400, "INVALID_PREVIEW", "预览内容合计超过大小限制");
  }
  return parsed;
}
