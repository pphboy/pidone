import { accessSync, constants, lstatSync } from "node:fs";
import { mkdir, open, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { resizeImage } from "@earendil-works/pi-coding-agent";
import type { ImageContent } from "@earendil-works/pi-ai";
import {
  attachmentKind,
  attachmentLimits,
  imageMimeTypes,
  type Attachment,
  type AttachmentInput,
} from "../shared/contracts.js";
import { AppError, newId } from "./store.js";
import { attachmentPromptSeparator } from "../shared/chat.js";

export interface PreparedAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  bytes: Buffer;
}

export async function prepareAttachments(
  inputs: AttachmentInput[],
): Promise<PreparedAttachment[]> {
  if (inputs.length > attachmentLimits.count)
    throw new AppError(400, "ATTACHMENT_LIMIT", "每条消息最多添加 5 个附件");
  let total = 0;
  const prepared: PreparedAttachment[] = [];
  for (const input of inputs) {
    const fail = (message: string): never => {
      throw new AppError(
        400,
        "INVALID_ATTACHMENT",
        `${input.name}：${message}`,
      );
    };
    if (input.data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(input.data))
      fail("文件编码无效");
    const kind = attachmentKind(input.name, input.mimeType);
    if (!kind) fail("仅支持 PNG、JPEG、WebP 图片及 UTF-8 文本和代码文件");
    const bytes = Buffer.from(input.data, "base64");
    if (bytes.toString("base64") !== input.data) fail("文件编码无效");
    const limit =
      kind === "image"
        ? attachmentLimits.imageBytes
        : attachmentLimits.textBytes;
    if (bytes.length > limit)
      fail(kind === "image" ? "图片不能超过 5 MiB" : "文本文件不能超过 1 MiB");
    total += bytes.length;
    if (total > attachmentLimits.totalBytes) fail("附件总大小不能超过 10 MiB");
    let mimeType = "text/plain; charset=utf-8";
    if (kind === "image") {
      mimeType = bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        ? "image/png"
        : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
          ? "image/jpeg"
          : bytes.toString("ascii", 0, 4) === "RIFF" &&
              bytes.toString("ascii", 8, 12) === "WEBP"
            ? "image/webp"
            : "";
      if (
        !mimeType ||
        (imageMimeTypes.includes(input.mimeType) && input.mimeType !== mimeType)
      )
        fail("图片实际格式与声明不符");
      if (!(await resizeImage(bytes, mimeType))) fail("图片内容无法读取");
    } else {
      try {
        new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        fail("需要有效的 UTF-8 文本");
      }
      if (bytes.includes(0)) fail("不支持二进制文件");
    }
    prepared.push({
      id: newId("A"),
      name: input.name.split(/[\\/]/).at(-1)!,
      mimeType,
      size: bytes.length,
      bytes,
    });
  }
  return prepared;
}
export function attachmentPath(dataDir: string, id: string) {
  if (!/^A-[a-f0-9]+$/.test(id))
    throw new AppError(404, "ATTACHMENT_NOT_FOUND", "找不到该附件");
  return join(dataDir, "attachments", id);
}
// Keep the final availability check in the same synchronous turn as the Task write.
export function requireReadableAttachments(dataDir: string, files: Attachment[]) {
  for (const file of files) {
    const path = attachmentPath(dataDir, file.id);
    try {
      if (lstatSync(path).isFile()) {
        accessSync(path, constants.R_OK);
        continue;
      }
    } catch {
      // A moved or unreadable file is reported by its name on the goal card.
    }
    throw new AppError(404, "ATTACHMENT_UNAVAILABLE", file.name);
  }
}

export async function saveAttachmentFiles(
  dataDir: string,
  files: PreparedAttachment[],
) {
  if (!files.length) return;
  await mkdir(join(dataDir, "attachments"), { recursive: true });
  const written: PreparedAttachment[] = [];
  try {
    for (const file of files) {
      const handle = await open(attachmentPath(dataDir, file.id), "wx", 0o600);
      written.push(file);
      try {
        await handle.writeFile(file.bytes);
      } finally {
        await handle.close();
      }
    }
  } catch (error) {
    await removeAttachmentFiles(dataDir, written);
    throw error;
  }
}
export async function removeAttachmentFiles(
  dataDir: string,
  files: Pick<Attachment, "id">[],
) {
  await Promise.all(
    files.map((file) => rm(attachmentPath(dataDir, file.id), { force: true })),
  );
}
export function materialReferences(dataDir: string, files: Attachment[]) {
  return files.map((file) => ({
    ...file,
    path: attachmentPath(dataDir, file.id),
  }));
}
export function materialPrompt(
  dataDir: string,
  content: string,
  files: Attachment[],
) {
  return files.length
    ? `${content || "请查看所附材料。"}${attachmentPromptSeparator}${JSON.stringify(materialReferences(dataDir, files))}`
    : content;
}
export async function attachmentPrompt(
  dataDir: string,
  content: string,
  files: Attachment[],
) {
  const images: ImageContent[] = [];
  for (const file of files)
    if (imageMimeTypes.includes(file.mimeType))
      images.push({
        type: "image",
        mimeType: file.mimeType,
        data: await readFile(attachmentPath(dataDir, file.id), "base64").catch(() => {
          throw new AppError(404, "ATTACHMENT_UNAVAILABLE", file.name);
        }),
      });
  return { text: materialPrompt(dataDir, content, files), images };
}
