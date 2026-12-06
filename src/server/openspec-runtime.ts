import { accessSync, constants, readFileSync } from "node:fs";
import { findPackageJSON } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageName = "@fission-ai/openspec";
const commandDirectory = fileURLToPath(new URL("../../node_modules/.bin", import.meta.url));
const bashShim = join(commandDirectory, "openspec");
const windowsShim = join(commandDirectory, "openspec.cmd");
const missingShim = `PiDone 内置 OpenSpec CLI 命令入口不可用（${commandDirectory}）。`;

export function bundledOpenSpecEntry() {
  try {
    const manifest = findPackageJSON(packageName, import.meta.url);
    if (!manifest) throw new Error(`找不到 ${packageName}`);
    const { bin } = JSON.parse(readFileSync(manifest, "utf8")) as {
      bin?: { openspec?: string };
    };
    if (!bin?.openspec) throw new Error(`${manifest} 未声明 openspec 命令`);
    const entry = join(dirname(manifest), bin.openspec);
    accessSync(entry, constants.R_OK);
    return entry;
  } catch (cause) {
    throw new Error(`PiDone 内置 OpenSpec CLI 无法执行。请核对应用依赖或完整发行包。 ${String(cause)}`, { cause });
  }
}

export function bundledOpenSpecCommandDirectory() {
  bundledOpenSpecEntry();
  try {
    // MinGit's shell uses the extensionless shim on Windows.
    accessSync(bashShim, constants.X_OK);
    if (process.platform === "win32") accessSync(windowsShim, constants.R_OK);
    return commandDirectory;
  } catch (cause) {
    throw new Error(`${missingShim} ${String(cause)}`, { cause });
  }
}

export function bundledOpenSpecBashPrefix() {
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  const shim = quote(process.platform === "win32" ? bashShim.replaceAll("\\", "/") : bashShim);
  return [
    "openspec() {",
    `  if [ ! -x ${shim} ]; then`,
    `    printf '%s\\n' ${quote(missingShim)} >&2`,
    "    return 127",
    "  fi",
    `  ${shim} "$@"`,
    "}",
  ].join("\n");
}

export function bundledOpenSpecPowerShellPrefix() {
  const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
  const shim = quote(windowsShim);
  return [
    "function openspec {",
    `  if (-not (Test-Path -LiteralPath ${shim} -PathType Leaf)) { throw ${quote(missingShim)} }`,
    `  & ${shim} @args`,
    "}",
  ].join("\n");
}
