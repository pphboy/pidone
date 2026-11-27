import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import { join } from "node:path";

/** Paths and hashes in the manifest come from the SHA-256-verified upstream tarball. */
export function verifyInventory(root, manifest, target, exactModes = false) {
  const expected = new Map(manifest.map(row => [row[0], row]));
  const fail = path => { throw new Error(`Bundled Git integrity check failed at ${join(root, path)}`); };
  if (!lstatSync(root).isDirectory()) fail(".");
  function visit(directory) {
    for (const name of readdirSync(join(root, directory))) {
      const path = directory ? `${directory}/${name}` : name;
      const entry = expected.get(path);
      if (!entry) fail(path);
      expected.delete(path);
      const [, type, value, mode] = entry;
      const file = join(root, path);
      const stat = lstatSync(file);
      // End-user extractors may apply a more restrictive group/other umask.
      if (target === "linux-x64" && process.platform !== "win32") {
        const mask = exactModes ? 0o7777 : 0o7100;
        if ((stat.mode & mask) !== (mode & mask)) fail(path);
      }
      if (type === "d" && stat.isDirectory()) visit(path);
      else if (type === "l" && stat.isSymbolicLink() && readlinkSync(file).replaceAll("\\", "/") === value) continue;
      else if (type === "f" && stat.isFile() && createHash("sha256").update(readFileSync(file)).digest("hex") === value) continue;
      else fail(path);
    }
  }
  visit("");
  if (expected.size) fail(expected.keys().next().value);
}
