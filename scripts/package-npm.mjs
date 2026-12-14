import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import crossSpawn from "cross-spawn";
import { parse } from "yaml";
import { npmPlatforms } from "./npm-platforms.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const lock = parse(await readFile(join(root, "pnpm-lock.yaml"), "utf8"));
const dependencies = Object.fromEntries(Object.entries(pkg.dependencies).map(([name, specifier]) => {
  const locked = lock.importers["."].dependencies[name];
  assert.equal(locked?.specifier, specifier, `Run pnpm install to update the lock for ${name}`);
  const version = locked.version.split("(", 1)[0];
  assert.match(version, /^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/, `Expected a registry version for ${name}`);
  return [name, version];
}));
// npm exec of a local tarball can resolve transitive ranges afresh. Make the
// SDK family versions explicit so the same SDK is installed by either route.
const sdk = {};
for (const key of Object.keys(lock.packages).filter(name => name.startsWith("@earendil-works/"))) {
  const separator = key.lastIndexOf("@");
  const name = key.slice(0, separator);
  const version = key.slice(separator + 1);
  assert.equal(sdk[name] ?? version, version, `Multiple versions of ${name} in the source lock`);
  sdk[name] = version;
}
const npmEntry = "npm-cli.mjs";
const npmEntryFiles = [npmEntry, "npm-platforms.mjs"];
const distribution = {
  name: "@pphboy/pidone",
  version: pkg.version,
  description: "PiDone local task workbench",
  license: pkg.license,
  type: "module",
  repository: { type: "git", url: "git+https://github.com/pphboy/pidone.git" },
  engines: { node: "24.x" },
  os: [...npmPlatforms.keys()],
  cpu: [...new Set([...npmPlatforms.values()].flat())],
  bin: { pidone: `dist/server/${npmEntry}` },
  files: ["dist/server", "dist/web", "dist/harness", "npm-shrinkwrap.json"],
  publishConfig: { access: "public", registry: "https://registry.npmjs.org/" },
  dependencies: { ...dependencies, ...sdk },
};

const release = join(root, "release");
await mkdir(release, { recursive: true });
const stage = await mkdtemp(join(release, ".npm-package-"));

function npm(args) {
  const result = crossSpawn.sync("npm", args, { cwd: stage, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`npm ${args[0]} failed (${result.status})\n${result.stdout}`);
  return result.stdout;
}

function checkPack(pack) {
  assert.equal(pack.name, distribution.name);
  assert.equal(pack.version, distribution.version);
  const paths = new Set(pack.files.map(file => file.path));
  for (const path of ["package.json", "README.md", "LICENSE", "npm-shrinkwrap.json", "dist/server/cli.js", "dist/web/index.html",
    ...npmEntryFiles.map(file => `dist/server/${file}`),
    ...["main", "task-lead", "worker"].flatMap(role => ["package.json", "instructions.md"].map(file => `dist/harness/${role}/${file}`))]) {
    assert(paths.has(path), `Missing npm package file ${path}`);
  }
  for (const path of paths) {
    assert(/^(?:dist\/(?:server|web|harness)\/|(?:package\.json|README\.md|LICENSE|npm-shrinkwrap\.json)$)/.test(path),
      `Unexpected npm package file ${path}`);
  }
}

try {
  await mkdir(join(stage, "dist"));
  for (const part of ["server", "web", "harness"]) {
    await cp(join(root, "dist", part), join(stage, "dist", part), { recursive: true });
  }
  for (const file of npmEntryFiles) {
    await cp(join(root, "scripts", file), join(stage, "dist/server", file));
  }
  assert.match(await readFile(join(stage, distribution.bin.pidone), "utf8"), /^#!\/usr\/bin\/env node\r?\n/);
  await cp(join(root, "README.md"), join(stage, "README.md"));
  await cp(join(root, "LICENSE"), join(stage, "LICENSE"));

  const manifest = join(stage, "package.json");
  const overrides = { ...lock.overrides, ...sdk };
  await writeFile(manifest, JSON.stringify({ ...distribution, overrides }, null, 2) + "\n");
  npm(["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund",
    `--registry=${distribution.publishConfig.registry}`]);
  const lockPath = join(stage, "package-lock.json");
  const shrinkwrap = JSON.parse(await readFile(lockPath, "utf8"));
  for (const [path, resolved] of Object.entries(shrinkwrap.packages)) {
    const name = path.split("node_modules/").at(-1);
    if (overrides[name]) assert.equal(resolved.version, overrides[name], `Unexpected SDK version for ${path}`);
    if (path) assert.equal(new URL(resolved.resolved).origin, "https://registry.npmjs.org", `Unexpected registry for ${path}`);
  }
  await rename(lockPath, join(stage, "npm-shrinkwrap.json"));
  await writeFile(manifest, JSON.stringify(distribution, null, 2) + "\n");

  const [dryRun] = JSON.parse(npm(["pack", "--dry-run", "--ignore-scripts", "--json"]));
  checkPack(dryRun);
  const [packed] = JSON.parse(npm(["pack", "--ignore-scripts", "--json"]));
  checkPack(packed);
  assert.deepEqual(packed.files, dryRun.files);
  const archive = join(release, packed.filename);
  const sha256 = createHash("sha256").update(await readFile(join(stage, packed.filename))).digest("hex");
  await rename(join(stage, packed.filename), archive);
  console.log(JSON.stringify({ archive, sha256, bytes: packed.size, files: packed.files.map(file => file.path) }, null, 2));
} finally {
  await rm(stage, { recursive: true, force: true });
}
