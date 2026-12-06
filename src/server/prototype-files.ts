import {
  closeSync,
  constants,
  cpSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { basename, dirname, extname, join, resolve } from "node:path";
import { zipSync } from "fflate";
import { attachmentLimits } from "../shared/chat.js";
import {
  isPrototypeAsset,
  prototypeFileSegment,
  prototypePath,
  prototypeSlug,
  type PrototypeReference,
} from "../shared/prototype.js";
import { AppError, hasRegisteredSecret } from "./store.js";

export const prototypeTypes: Record<string, string> = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".gif": "image/gif",
  ".woff2": "font/woff2",
};
const unavailable = () =>
  new AppError(404, "PROTOTYPE_UNAVAILABLE", "原型目录或文件不可用");
const invalid = (text: string) => new AppError(400, "INVALID_PROTOTYPE", text);
export const prototypeConflict = () =>
  new AppError(
    409,
    "PROTOTYPE_CHANGED",
    "原型已进入评审或内容已变化，请核对版本",
  );
export type PrototypeFile = { name: string; bytes: Buffer; mtime: number };

export function fingerprint(files: PrototypeFile[]) {
  const h = createHash("sha256");
  for (const file of files)
    h.update(JSON.stringify([file.name, file.bytes.length])).update(file.bytes);
  return h.digest("hex");
}

// Only the header describes ownership; never rewrite matching text in the body.
function contractHeader(content: string, directory: string, owner: string) {
  const header = /^(\s*(?:<!doctype[^>]*>\s*)?)<!--([\s\S]*?)-->/i.exec(
    content,
  );
  if (
    !header ||
    header[0].slice(header[1]!.length).split(/\r?\n/).length > 15 ||
    !/(?:^|\n)\s*Prototype:[^\r\n]+/i.test(header[2]!) ||
    !/(?:^|\n)\s*Task:[^\r\n]+/i.test(header[2]!) ||
    !/(?:^|\n)\s*Changes:[^\r\n]+/i.test(header[2]!) ||
    !/(?:^|\n)\s*Scope(?:\s*\/\s*Non-goals)?:[^\r\n]+/i.test(header[2]!)
  )
    throw invalid(
      "index.html 顶部须有不超过 15 行的 Prototype、Task、Changes 和 Scope 注释",
    );
  const body = header[2]!
    .replace(
      /(^|\n)([ \t]*Prototype:[ \t]*)[^\r\n]*/i,
      (_m, n, k) => n + k + directory,
    )
    .replace(/(^|\n)([ \t]*Task:[ \t]*)[^\r\n]*/i, (_m, n, k) => n + k + owner);
  return header[1] + "<!--" + body + "-->" + content.slice(header[0].length);
}

// A transaction also spans the move on the same filesystem. Keep renames synchronous
// so another proposal cannot observe intermediate locations while SQLite commits.
export class FileMoves {
  private undo: (() => void)[] = [];
  private backups: string[] = [];
  move(from: string, to: string) {
    if (existsSync(to)) throw prototypeConflict();
    renameSync(from, to);
    this.undo.push(() => renameSync(to, from));
  }
  replace(from: string, to: string) {
    if (existsSync(to)) {
      const backup = join(dirname(to), ".previous-" + randomUUID());
      this.move(to, backup);
      this.backups.push(backup);
    }
    this.move(from, to);
  }
  rememberIndex(path: string, bytes: Buffer) {
    writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
    this.undo.push(() => rmSync(path, { force: true }));
    this.backups.push(path);
  }
  updateText(file: string, old: string, value: string) {
    this.undo.push(() => writeFileSync(file, old));
    writeFileSync(file, value);
  }
  rollback() {
    for (const undo of this.undo.reverse()) undo();
  }
  finish() {
    for (const dir of this.backups)
      rmSync(dir, { recursive: true, force: true });
  }
}

export class PrototypeFiles {
  constructor(private readonly dataDir: string) {}

  private root() {
    return realpathSync(this.dataDir);
  }

  private parent(ref: PrototypeReference, create: boolean) {
    prototypePath.parse(ref.path);
    let root = this.root();
    for (const step of ref.path.split("/").slice(0, 3)) {
      root = join(root, step);
      if (create && !existsSync(root)) mkdirSync(root, { mode: 0o700 });
      if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory())
        throw unavailable();
    }
    return root;
  }
  absolute(ref: PrototypeReference) {
    prototypePath.parse(ref.path);
    return resolve(this.dataDir, ref.path);
  }
  private directory(ref: PrototypeReference, edit = false) {
    const parent = this.parent(ref, false);
    return join(parent, (edit ? ".edit-" : "") + basename(ref.path));
  }

  // Validate and read the same bounded ordinary files for publication, serving and export.
  read(ref: PrototypeReference, edit = false): PrototypeFile[] {
    const root = this.directory(ref, edit);
    if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory())
      throw unavailable();
    const files: PrototypeFile[] = [];
    let size = 0;
    const visit = (dir: string, prefix: string) => {
      const entries = readdirSync(dir, { withFileTypes: true });
      // A renamed entry may still be in the directory. Report the missing
      // required file before validating the remaining filenames.
      if (!prefix && ["index.html", "style.css"].some(required => !entries.some(entry => entry.name === required)))
        throw unavailable();
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, "en"))) {
        const name = prefix + entry.name;
        if (
          name.length > 240 ||
          !prototypeFileSegment.test(entry.name)
        )
          throw invalid("原型包含不支持的文件名");
        const full = join(dir, entry.name);
        if (
          entry.isDirectory() &&
          (name === "assets" || name.startsWith("assets/"))
        ) {
          visit(full, name + "/");
          continue;
        }
        const ext = extname(name).toLowerCase();
        const asset = isPrototypeAsset(name);
        if (
          !entry.isFile() ||
          (!asset && !["index.html", "style.css", "app.js"].includes(name))
        )
          throw invalid("目录仅支持原型入口、样式、脚本和本地资源");
        const fd = openSync(
          full,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        try {
          const st = fstatSync(fd);
          if (name === "index.html" && st.size === 0) throw unavailable();
          const isText = !asset || ext === ".svg";
          size += st.size;
          if (
            !st.isFile() ||
            st.nlink !== 1 ||
            st.size >
              (isText
                ? attachmentLimits.textBytes
                : attachmentLimits.imageBytes) ||
            size > attachmentLimits.totalBytes ||
            files.length >= 512
          )
            throw invalid("原型文件或总大小无效");
          const bytes = readFileSync(fd);
          if (
            bytes.length !== st.size ||
            hasRegisteredSecret(bytes.toString("latin1")) ||
            hasRegisteredSecret(name)
          )
            throw invalid("原型文件已变更或包含受保护的数据");
          if (isText) {
            let text: string;
            try {
              text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
            } catch {
              throw invalid("原型文本需要 UTF-8 编码");
            }
            if (text.includes("\0") || hasRegisteredSecret(text))
              throw invalid("原型文本无效");
          }
          files.push({ name, bytes, mtime: st.mtimeMs });
        } finally {
          closeSync(fd);
        }
      }
    };
    visit(root, "");
    return files;
  }

  prepare(
    session: string,
    slug: string,
    title: string,
    refs: PrototypeReference[],
    frozen: Set<string>,
    next: boolean,
    legacyHtml?: string,
  ) {
    prototypeSlug.parse(slug);
    if (hasRegisteredSecret(slug) || hasRegisteredSecret(title))
      throw invalid("原型名称含受保护的数据");
    const versions = refs
      .filter((ref) => basename(ref.path).replace(/-v\d+$/, "") === slug)
      .sort(
        (a, b) =>
          Number(basename(b.path).split("-v").pop()) -
          Number(basename(a.path).split("-v").pop()),
      );
    const previous = versions[0];
    if (legacyHtml && previous) throw invalid("旧预览需要独立的草稿名称");
    let version = previous
      ? Number(basename(previous.path).split("-v").pop())
      : 1;
    if (
      previous &&
      (next || frozen.has(previous.path) || previous.path.startsWith("tasks/"))
    )
      version++;
    const ref: PrototypeReference = {
      type: "prototype",
      title,
      path: `sessions/${session}/attachments/${slug}-v${version}/`,
    };
    this.parent(ref, true);
    if (
      existsSync(this.directory(ref)) &&
      !refs.some((r) => r.path === ref.path)
    )
      throw prototypeConflict();
    const work = this.directory(ref, true);
    if (legacyHtml && (hasRegisteredSecret(legacyHtml) || existsSync(work)))
      throw invalid("请使用新的草稿目录并核对旧原型内容");
    if (!existsSync(work)) {
      if (previous) {
        this.read(previous);
        cpSync(this.directory(previous), work, {
          recursive: true,
          errorOnExist: true,
          force: false,
        });
      } else {
        mkdirSync(work, { mode: 0o700 });
        if (legacyHtml) writeFileSync(join(work,"index.html"),legacyHtml,{flag:"wx",mode:0o600});
      }
    }
    if (!lstatSync(work).isDirectory()) throw unavailable();
    return { prototype: ref, writeDirectory: work };
  }

  publish(
    ref: PrototypeReference,
    session: string,
    frozen: Set<string>,
    moves: FileMoves,
  ) {
    if (!ref.path.startsWith(`sessions/${session}/attachments/`))
      throw invalid("原型不属于当前会话");
    const edit = this.directory(ref, true);
    const staged = existsSync(edit);
    if (staged && frozen.has(ref.path)) throw prototypeConflict();
    const files = this.read(ref, staged);
    if (staged) {
      const index = files.find((f) => f.name === "index.html")!;
      const text = index.bytes.toString("utf8");
      const normalized = contractHeader(text, basename(ref.path), "待关联");
      if (normalized !== text) {
        moves.updateText(join(edit, "index.html"), text, normalized);
        index.bytes = Buffer.from(normalized);
      }
    }
    const digest = fingerprint(files);
    if (staged) moves.replace(edit, this.directory(ref));
    return digest;
  }

  readAttachment(ref: PrototypeReference) {
    try {
      return this.read(ref);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (["PROTOTYPE_UNAVAILABLE", "ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(code ?? ""))
        throw new AppError(404, "ATTACHMENT_UNAVAILABLE", ref.title + " · " + ref.path);
      if (error instanceof AppError && error.code === "INVALID_PROTOTYPE")
        throw new AppError(400, "INVALID_MATERIAL", ref.title + " · " + error.message);
      throw error;
    }
  }

  attach(
    ref: PrototypeReference,
    taskId: string,
    digest: string | undefined,
    moves: FileMoves,
    requireReviewedVersion = false,
  ) {
    const files = this.readAttachment(ref);
    const currentDigest = fingerprint(files);
    if (requireReviewedVersion && currentDigest !== digest)
      throw new AppError(409, "PROPOSAL_CHANGED", `原型工件已变化：${ref.title}，请重新发布提案`);
    if (ref.path.startsWith("tasks/")) return { target: ref, sourceDigest: currentDigest };
    const target = {
      ...ref,
      path: `tasks/${taskId}/attachments/${basename(ref.path)}/`,
    };
    this.parent(target, true);
    if (existsSync(this.directory(target))) throw prototypeConflict();
    const original = files.find((f) => f.name === "index.html")!;
    // The proposal digest identifies the existing recovery marker. Its contents
    // describe the files at handoff, including edits to the same attachment.
    moves.rememberIndex(this.recoveryPath(ref, taskId, digest ?? currentDigest),
      Buffer.concat([Buffer.from(currentDigest + "\n"), original.bytes]));
    moves.move(this.directory(ref), this.directory(target));
    // Replace the contract's Task line only; preserve the rest of the author's file.
    const index = join(this.directory(target), "index.html");
    const content = original.bytes.toString("utf8");
    const updated = contractHeader(content, basename(ref.path), taskId);
    if (updated !== content) moves.updateText(index, content, updated);
    return { target, sourceDigest: currentDigest };
  }

  private recoveryPath(
    ref: PrototypeReference,
    taskId: string,
    digest: string,
  ) {
    return join(
      dirname(this.absolute(ref)),
      ".handoff-" + basename(ref.path) + "-" + taskId + "-" + digest,
    );
  }

  // SQLite owns the final reference. A transient copy of the original index
  // is only necessary across the rename/commit window (the Task line changes).
  recover(
    ref: PrototypeReference,
    taskId: string,
    digest: string,
    committed: boolean,
  ) {
    if (!ref.path.startsWith("sessions/") || !/^[a-f0-9]{64}$/.test(digest))
      return;
    const marker = this.recoveryPath(ref, taskId, digest);
    if (!existsSync(marker)) return;
    this.parent(ref, false);
    const markerStat = lstatSync(marker);
    if (
      !markerStat.isFile() ||
      markerStat.nlink !== 1 ||
      markerStat.size > attachmentLimits.textBytes + 65
    )
      throw prototypeConflict();
    if (!committed) {
      const from = this.directory(ref);
      const target = {
        ...ref,
        path: `tasks/${taskId}/attachments/${basename(ref.path)}/`,
      };
      const to = this.directory(target);
      const backup = readFileSync(marker);
      // Earlier markers contained only the original index.html.
      const checksum = backup.subarray(0, 65).toString("ascii");
      const tagged = /^[a-f0-9]{64}\n$/.test(checksum);
      const expected = tagged ? checksum.trim() : digest;
      if (existsSync(to)) {
        if (existsSync(from)) throw prototypeConflict();
        const bytes = tagged ? backup.subarray(65) : backup;
        const files = this.read(target);
        const index = files.find((f) => f.name === "index.html")!;
        index.bytes = bytes;
        if (fingerprint(files) !== expected) throw prototypeConflict();
        writeFileSync(join(to, "index.html"), bytes);
        renameSync(to, from);
      } else if (fingerprint(this.read(ref)) !== expected)
        throw prototypeConflict();
    }
    rmSync(marker);
  }

  archive(ref: PrototypeReference, files = this.read(ref)) {
    const entries: Record<string, Uint8Array> = Object.create(null);
    for (const file of files)
      entries[basename(ref.path) + "/" + file.name] = file.bytes;
    return Buffer.from(zipSync(entries, { level: 0 }));
  }
}
