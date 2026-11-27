import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, chmod, mkdir, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import * as tar from "tar";
import assets from "../runtime/assets.json" with { type: "json" };
import { verifyInventory } from "../runtime/verify-inventory.mjs";

const project = fileURLToPath(new URL("../", import.meta.url));
const present = path => access(path).then(() => true, error => {
  if (error.code === "ENOENT") return false;
  throw error;
});

export async function verifiedDownload(url, expectedHash, cache, filename = basename(new URL(url).pathname)) {
  await mkdir(cache, { recursive: true });
  const file = join(cache, filename);
  const fresh = !await present(file);
  const temp = fresh ? `${file}.${randomUUID()}.part` : file;
  try {
    if (fresh) {
      const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
      if (!response.ok || !response.body) throw new Error(`Download failed (${response.status}): ${url}`);
      await pipeline(response.body, createWriteStream(temp, { flags: "wx" }));
    }
    const hash = createHash("sha256");
    for await (const bytes of createReadStream(temp)) hash.update(bytes);
    if (hash.digest("hex") !== expectedHash) throw new Error(`SHA-256 mismatch for ${file}`);
    if (fresh) await rename(temp, file);
  } finally {
    if (fresh) await rm(temp, { force: true });
  }
  return file;
}

export async function prepareGit(target, { archiveOnly = false } = {}) {
  if (!["linux-x64", "win32-x64"].includes(target)) throw new Error(`Unsupported bundled Git target: ${target}`);
  const { url, sha256 } = assets[target];
  const archive = await verifiedDownload(url, sha256, join(project, ".cache/dugite"));
  // NTFS cannot represent Linux POSIX modes. Its verified upstream tarball
  // is the portable form for a Linux packaging worker.
  if (archiveOnly || (process.platform === "win32" && target === "linux-x64")) return archive;
  const inventory = JSON.parse(await readFile(join(project, "runtime/manifests", `${target}.json`), "utf8"));
  const destination = join(project, "runtime/git", target);
  if (!await present(destination)) {
    await mkdir(dirname(destination), { recursive: true });
    const staging = await mkdtemp(join(dirname(destination), ".prepare-"));
    try {
      // The signed-off digest identifies the precise archive. Keep node-tar's
      // path/link traversal protections enabled and reject all extraction warnings.
      await tar.x({ file: archive, cwd: staging, strict: true, chmod: true, umask: 0, preserveOwner: false });
      // Files created under a restrictive build umask must retain their original modes.
      if (process.platform !== "win32") {
        for (const [path, type, , mode] of inventory)
          if (type !== "l") await chmod(join(staging, path), mode);
      }
      verifyInventory(staging, inventory, target, true);
      try { await rename(staging, destination); }
      catch (error) { if (!await present(destination)) throw error; } // a concurrent preparer won
    } finally { await rm(staging, { recursive: true, force: true }); }
  }
  verifyInventory(destination, inventory, target, true);
  return destination;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const targets = args.filter(value => value !== "--archive-only");
  if (targets.length > 1) throw new Error("Usage: pnpm git:prepare [target] [--archive-only]");
  const target = targets[0] ?? `${process.platform}-${process.arch}`;
  console.log(await prepareGit(target, { archiveOnly: args.includes("--archive-only") }));
}
