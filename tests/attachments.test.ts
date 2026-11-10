import { it, expect } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  attachmentLimits,
  messageInput,
  type AttachmentInput,
} from "../src/shared/contracts.js";
import {
  prepareAttachments,
  saveAttachmentFiles,
  attachmentPath,
} from "../src/server/attachments.js";
import { Store } from "../src/server/store.js";
import { tempDir, taskFixture } from "./helpers.js";

export const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const text = (value: string, name = "需求.md"): AttachmentInput => ({
  name,
  mimeType: "text/plain",
  data: Buffer.from(value).toString("base64"),
});

it("accepts old text and attachment-only contracts, validates contents and exact limits", async () => {
  expect(messageInput.parse({ content: "  hello  " })).toEqual({
    content: "hello",
    attachments: [],
  });
  expect(messageInput.safeParse({ content: " \n " }).success).toBe(false);
  expect(
    messageInput.safeParse({ attachments: Array(6).fill(text("x")) }).success,
  ).toBe(false);
  const input = messageInput.parse({
    attachments: [text("中文\nconst value = 1;")],
  });
  const valid = await prepareAttachments(input.attachments);
  expect(valid[0]?.bytes.toString()).toBe("中文\nconst value = 1;");
  const image = await prepareAttachments([
    { name: "screen.png", mimeType: "image/png", data: png },
  ]);
  expect(image[0]?.mimeType).toBe("image/png");
  await expect(
    prepareAttachments([{ ...text("x"), data: "@@==" }]),
  ).rejects.toThrow("编码无效");
  await expect(
    prepareAttachments([
      { ...text("x"), data: Buffer.from([255]).toString("base64") },
    ]),
  ).rejects.toThrow("UTF-8");
  await expect(prepareAttachments([text("x\0y")])).rejects.toThrow("二进制");
  await expect(prepareAttachments([text("%PDF", "file.pdf")])).rejects.toThrow(
    "仅支持",
  );
  await expect(
    prepareAttachments([
      { name: "fake.png", mimeType: "image/png", data: text("hello").data },
    ]),
  ).rejects.toThrow("实际格式");
  await expect(
    prepareAttachments([
      { name: "bad.jpg", mimeType: "image/jpeg", data: png },
    ]),
  ).rejects.toThrow("实际格式");
  expect(
    (
      await prepareAttachments([text("a".repeat(attachmentLimits.textBytes))])
    )[0]?.size,
  ).toBe(attachmentLimits.textBytes);
  await expect(
    prepareAttachments([text("a".repeat(attachmentLimits.textBytes + 1))]),
  ).rejects.toThrow("1 MiB");
  await expect(
    prepareAttachments([
      {
        name: "large.png",
        mimeType: "image/png",
        data: Buffer.alloc(attachmentLimits.imageBytes + 1).toString("base64"),
      },
    ]),
  ).rejects.toThrow("5 MiB");
  const padded = Buffer.concat([
    Buffer.from(png, "base64"),
    Buffer.alloc(4 * 1024 * 1024),
  ]).toString("base64");
  await expect(
    prepareAttachments(
      Array.from({ length: 3 }, (_, index) => ({
        name: `total-${index}.png`,
        mimeType: "image/png",
        data: padded,
      })),
    ),
  ).rejects.toThrow("10 MiB");
});

it("persists original files and committed ownership, rolls metadata back and preserves existing files on collision", async () => {
  const root = await tempDir(),
    path = join(root, "state.sqlite"),
    store = new Store(path);
  const session = store.createSession("A");
  const files = await prepareAttachments([text("原始文本", "../../source.ts")]);
  await saveAttachmentFiles(root, files);
  const message = store.message(session.id, "user", "", { attachments: files });
  expect(message.attachments[0]?.name).toBe("source.ts");
  expect(JSON.stringify(message)).not.toContain("bytes");
  expect(store.sessionAttachments(session.id)).toEqual(message.attachments);
  const task = store.insertTask(
    taskFixture(store, { attachmentIds: [files[0]!.id] }),
  );
  await expect(saveAttachmentFiles(root, files)).rejects.toThrow();
  expect(await readFile(attachmentPath(root, files[0]!.id), "utf8")).toBe(
    "原始文本",
  );
  const before = store.messages(session.id).length;
  expect(() =>
    store.message(session.id, "user", "should roll back", {
      attachments: files,
    }),
  ).toThrow();
  expect(store.messages(session.id)).toHaveLength(before);
  store.close();
  const restored = new Store(path);
  expect(restored.messages(session.id)[0]?.attachments).toEqual(
    message.attachments,
  );
  expect(restored.task(task.id).attachmentIds).toEqual([files[0]!.id]);
  expect(await readdir(join(root, "attachments"))).toEqual([files[0]!.id]);
  restored.close();
});

it("opens a pre-attachment database without losing task or message history", async () => {
  const path = join(await tempDir(), "legacy.sqlite"),
    store = new Store(path);
  const session = store.createSession("Legacy"),
    task = store.insertTask(taskFixture(store));
  store.message(session.id, "assistant", "old text");
  store.raw.exec(
    "DROP TABLE attachments; ALTER TABLE tasks DROP COLUMN attachmentIds",
  );
  store.close();
  const restored = new Store(path);
  expect(restored.task(task.id).attachmentIds).toEqual([]);
  expect(restored.messages(session.id)[0]).toMatchObject({
    content: "old text",
    attachments: [],
  });
  restored.close();
});
