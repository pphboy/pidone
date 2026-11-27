import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareGit } from "./prepare-git.mjs";
import assets from "../runtime/assets.json" with { type: "json" };

const root = fileURLToPath(new URL("../", import.meta.url));
const target = `${process.platform}-${process.arch}`;
const git = await prepareGit(target);
const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error("Run pnpm package to build a native distribution.");
const stage = await mkdtemp(join(tmpdir(), "pidone-package-"));
const release = join(root, "release");
const name = `pidone-${pkg.version}-${target}`;
try {
  await mkdir(release, { recursive: true });
  const app = join(stage, "pidone");
  await mkdir(app);
  for (const file of ["package.json", "pnpm-lock.yaml", "dist"]) {
    await cp(join(root, file), join(app, file), { recursive: true, verbatimSymlinks: true });
  }
  // A fresh, hoisted production install gives the archive relocatable packages
  // and native .node files for this OS without pnpm virtual-store junctions.
  const install = spawnSync(process.execPath, [pnpm, "install", "--prod", "--frozen-lockfile",
    "--config.node-linker=hoisted", "--prefer-offline"], { cwd: app, stdio: "inherit" });
  if (install.error) throw install.error;
  if (install.status !== 0) throw new Error(`Production dependency installation failed (${install.status})`);
  for (const file of ["node_modules/.modules.yaml", "node_modules/.pnpm-workspace-state-v1.json",
    "node_modules/.pnpm", "pnpm-lock.yaml"])
    await rm(join(app, file), { force: true, recursive: true });
  // Check that SQLite's native binding has the matching ABI before shipping it.
  const binding = spawnSync(process.execPath, ["-e", "require('better-sqlite3')(':memory:').close()"],
    { cwd: app, stdio: "inherit" });
  if (binding.error) throw binding.error;
  if (binding.status !== 0) throw new Error("Packaged SQLite binding failed to load.");
  // The consumer starts an already-built application and never runs a package install.
  const { version, name: packageName, type, private: isPrivate } = pkg;
  await writeFile(join(app, "package.json"), JSON.stringify({
    name: packageName, version, private: isPrivate, type, engines: { node: "24.x" },
    scripts: { start: "node dist/server/cli.js serve" },
  }, null, 2) + "\n");
  await cp(join(root, "scripts/package-readme.md"), join(app, "README.md"));
  const windows = process.platform === "win32";
  const extension = windows ? "zip" : "tar.gz";
  const base = join(stage, `base.${extension}`);
  const archive = join(release, `${name}.${extension}`);
  const python = process.platform === "win32" ? "python.exe" : "python3";
  const pack = file => {
    const result = spawnSync(python, [join(root, "scripts/write-package-archive.py"), windows ? "--zip" : "--gzip", "--runtime-target", target, file, stage, "pidone"], { stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Creating ${file} failed (${result.status})`);
  };
  pack(base);
  await mkdir(join(app, "runtime/git"), { recursive: true });
  await cp(git, join(app, "runtime/git", target), { recursive: true, verbatimSymlinks: true });
  await cp(join(root, "third-party/git"), join(app, "third-party/git"), { recursive: true });
  await cp(join(root, "docs/git-distribution.md"), join(app, "third-party/git/README.md"));
  const part = join(release, basename(stage) + ".part");
  try {
    pack(part);
    await rename(part, archive);
  } finally { await rm(part, { force: true }); }
  const size = (await stat(archive)).size;
  const usage = spawnSync(python, [join(root, "scripts/measure-git-runtime.py"), join(app, "runtime/git", target)],
    { encoding: "utf8" });
  if (usage.error) throw usage.error;
  if (usage.status !== 0) throw new Error(`Measuring extracted Git files failed: ${usage.stderr}`);
  const metrics = {
    ...JSON.parse(usage.stdout),
    target, version: pkg.version, node: process.version, git: assets.version,
    packageBytes: size, baselineBytes: (await stat(base)).size,
    gitDownloadBytes: (await stat(join(root, ".cache/dugite", basename(assets[target].url)))).size,
  };
  metrics.gitPackageIncrementBytes = size - metrics.baselineBytes;
  await writeFile(join(release, `${name}.json`), JSON.stringify(metrics, null, 2) + "\n");
  console.log(archive, metrics);
} finally { await rm(stage, { recursive: true, force: true }); }
