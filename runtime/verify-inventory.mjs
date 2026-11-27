import { createHash } from "node:crypto";
import { accessSync, constants, lstatSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import { join } from "node:path";

/** Verify the pinned tree and return a cheap check for changes since verification. */
export function verifyInventory(root, manifest, target, exactModes = false) {
  const expected = new Map(manifest.map(row => [row[0], row]));
  const fail = path => { throw new Error(`Bundled Git integrity check failed at ${join(root, path)}`); };
  const rootStat = lstatSync(root, { bigint: true });
  if (!rootStat.isDirectory()) fail(".");
  const snapshot = new Map([[root, rootStat]]);
  function visit(directory) {
    for (const name of readdirSync(join(root, directory))) {
      const path = directory ? `${directory}/${name}` : name;
      const entry = expected.get(path);
      if (!entry) fail(path);
      expected.delete(path);
      const [, type, value, mode] = entry;
      const file = join(root, path);
      const stat = lstatSync(file, { bigint: true });
      snapshot.set(file, stat);
      // End-user extractors may apply a more restrictive group/other umask.
      if (target === "linux-x64" && process.platform !== "win32") {
        const mask = exactModes ? 0o7777 : 0o7100;
        if ((Number(stat.mode) & mask) !== (mode & mask)) fail(path);
        if (!exactModes && type === "f" && (mode & 0o111)) accessSync(file, constants.X_OK);
      }
      if (type === "d" && stat.isDirectory()) visit(path);
      else if (type === "l" && stat.isSymbolicLink() && readlinkSync(file).replaceAll("\\", "/") === value) continue;
      else if (type === "f" && stat.isFile() && createHash("sha256").update(readFileSync(file)).digest("hex") === value) continue;
      else fail(path);
    }
  }
  visit("");
  if (expected.size) fail(expected.keys().next().value);
  return () => {
    // Directory timestamps cover added entries. Check files and symlinks too:
    // rewriting a helper in place does not change its parent directory.
    for (const [path, before] of snapshot) {
      const now = lstatSync(path, { bigint: true, throwIfNoEntry: false });
      if (!now || before.dev !== now.dev || before.ino !== now.ino || before.mode !== now.mode ||
          before.size !== now.size || before.mtimeNs !== now.mtimeNs || before.ctimeNs !== now.ctimeNs) return false;
    }
    return true;
  };
}
