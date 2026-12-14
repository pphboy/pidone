import { spawnSync } from "node:child_process";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";

let directory: string;
const args = ["serve", "--port", "4311"];

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "pidone-npm-cli-"));
  await Promise.all([
    copyFile(new URL("../scripts/npm-cli.mjs", import.meta.url), join(directory, "npm-cli.mjs")),
    copyFile(new URL("../scripts/npm-platforms.mjs", import.meta.url), join(directory, "npm-platforms.mjs")),
    writeFile(join(directory, "cli.js"), "console.log(JSON.stringify({ pid: process.pid, args: process.argv.slice(2) }));\n"),
  ]);
});

afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

function launch(platform: string, arch: string) {
  const entry = pathToFileURL(join(directory, "npm-cli.mjs")).href;
  const script = `
    Object.defineProperties(process, {
      platform: { value: ${JSON.stringify(platform)} },
      arch: { value: ${JSON.stringify(arch)} }
    });
    process.argv = [process.execPath, ${JSON.stringify(entry)}, ...${JSON.stringify(args)}];
    await import(${JSON.stringify(entry)});
  `;
  const child = spawnSync(process.execPath, ["--input-type=module", "--eval", script], {
    encoding: "utf8",
    timeout: 10000,
  });
  if (child.error) throw child.error;
  return child;
}

it.each([
  ["linux", "x64"],
  ["win32", "x64"],
  ["darwin", "x64"],
  ["darwin", "arm64"],
])("loads the service CLI for %s %s in the same process with the original arguments", (platform, arch) => {
  const child = launch(platform, arch);
  expect(child.status, child.stderr).toBe(0);
  expect(JSON.parse(child.stdout)).toEqual({ pid: child.pid, args });
});

it.each([
  ["linux", "arm64"],
  ["win32", "arm64"],
])("reports %s %s before loading the service CLI", (platform, arch) => {
  const child = launch(platform, arch);
  expect(child.status).toBe(1);
  expect(child.stdout).toBe("");
  expect(child.stderr).toContain(`Unsupported platform ${platform}-${arch}`);
  expect(child.stderr).toContain("linux-x64, win32-x64, darwin-x64, darwin-arm64");
});
