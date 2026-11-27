import { cp, link, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sources from "../third-party/git/sources.json" with { type: "json" };
import assets from "../runtime/assets.json" with { type: "json" };
import { verifiedDownload } from "./prepare-git.mjs";

const target = process.argv[2] ?? `${process.platform}-${process.arch}`;
if (!["linux-x64", "win32-x64"].includes(target)) throw new Error(`Unsupported source target: ${target}`);
const platform = target === "win32-x64" ? "windows" : "linux";
const root = fileURLToPath(new URL("../", import.meta.url));
const cache = join(root, ".cache/dugite/sources");
const release = join(root, "release");
await mkdir(release, { recursive: true });
const temp = await mkdtemp(join(release, ".sources-"));
const files = sources.filter(s => s.targets === platform || s.targets === "both");
try {
  // Each input is already compressed. Four concurrent downloads keep build
  // memory and outbound connections bounded on native runners.
  const pending = [...files];
  async function download() {
    while (pending.length) {
      const source = pending.shift();
      await verifiedDownload(source.url, source.sha256, cache, source.name);
    }
  }
  const results = await Promise.allSettled(Array.from({ length: 4 }, download));
  const failed = results.find(result => result.status === "rejected");
  if (failed) throw failed.reason;
  const manifest = "sources.json";
  await cp(join(root, "third-party/git", manifest), join(temp, manifest));
  for (const file of files) {
    try { await link(join(cache, file.name), join(temp, file.name)); }
    catch (error) {
      if (error.code !== "EXDEV" && error.code !== "EPERM") throw error;
      await cp(join(cache, file.name), join(temp, file.name));
    }
  }
  const python = process.platform === "win32" ? "python.exe" : "python3";
  const archive = `git-sources-${assets.version}-${target}.tar`;
  const result = spawnSync(python, [join(root, "scripts/write-package-archive.py"),
    join(temp, archive), temp, manifest, ...files.map(file => file.name)], { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Packing ${archive} failed (${result.status})`);
  await rename(join(temp, archive), join(release, archive));
  console.log(`${archive} contains ${files.length} verified source inputs.`);
} finally { await rm(temp, { recursive: true, force: true }); }
