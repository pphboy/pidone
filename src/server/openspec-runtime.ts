import { accessSync, constants, readFileSync, realpathSync } from "node:fs";
import { findPackageJSON } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageName = "@fission-ai/openspec";
const localModules = fileURLToPath(new URL("../../node_modules/", import.meta.url));
const missingShim = (directory: string) => `PiDone 内置 OpenSpec CLI 命令入口不可用（${directory}）。`;
const missingCli = "PiDone 内置 OpenSpec CLI 无法执行。请核对应用依赖或完整发行包。";

// Keep the installed entry location, not its availability. Shell commands
// check the files when invoked, so a restored launcher works in an existing session.
let openSpecLocation: { entry: string; commandDirectory: string } | undefined;

function resolveOpenSpecLocation() {
  try {
    const manifest = findPackageJSON(packageName, import.meta.url);
    if (!manifest) throw new Error(`找不到 ${packageName}`);
    const { bin } = JSON.parse(readFileSync(manifest, "utf8")) as {
      bin?: { openspec?: string };
    };
    if (!bin?.openspec) throw new Error(`${manifest} 未声明 openspec 命令`);
    const packageDirectory = dirname(manifest);
    const entry = join(packageDirectory, bin.openspec);
    accessSync(entry, constants.R_OK);
    // pnpm links the dependency into the application and installs its shims there.
    // npm may instead put the dependency and shims alongside the application.
    let modules = dirname(dirname(packageDirectory));
    try {
      if (realpathSync(join(localModules, packageName)) === realpathSync(packageDirectory)) modules = localModules;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
    }
    return openSpecLocation = { entry, commandDirectory: join(modules, ".bin") };
  } catch (cause) {
    throw new Error(`${missingCli} ${String(cause)}`, { cause });
  }
}

export function bundledOpenSpecEntry() {
  return resolveOpenSpecLocation().entry;
}

export function bundledOpenSpecCommandDirectory() {
  const { commandDirectory } = resolveOpenSpecLocation();
  try {
    // Git Bash uses the extensionless shim on Windows.
    accessSync(join(commandDirectory, "openspec"), constants.X_OK);
    if (process.platform === "win32") accessSync(join(commandDirectory, "openspec.cmd"), constants.R_OK);
    return commandDirectory;
  } catch (cause) {
    throw new Error(`${missingShim(commandDirectory)} ${String(cause)}`, { cause });
  }
}

export function bundledOpenSpecBashPrefix() {
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  const shellPath = (path: string) => quote(process.platform === "win32" ? path.replaceAll("\\", "/") : path);
  const { entry: entryPath, commandDirectory } = openSpecLocation ?? resolveOpenSpecLocation();
  const shim = shellPath(join(commandDirectory, "openspec"));
  const entry = shellPath(entryPath);
  const node = shellPath(process.execPath);
  return [
    "openspec() {",
    `  if [ ! -r ${entry} ]; then`,
    `    printf '%s\\n' ${quote(missingCli)} >&2`,
    "    return 127",
    "  fi",
    `  if [ ! -x ${shim} ]; then`,
    `    printf '%s\\n' ${quote(missingShim(commandDirectory))} >&2`,
    "    return 127",
    "  fi",
    `  ${node} ${entry} "$@"`,
    "}",
  ].join("\n");
}

export function bundledOpenSpecPowerShellPrefix() {
  const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
  const { entry: entryPath, commandDirectory } = openSpecLocation ?? resolveOpenSpecLocation();
  const shim = quote(join(commandDirectory, "openspec.cmd"));
  const entry = quote(entryPath);
  const node = quote(process.execPath);
  return [
    "function openspec {",
    `  if (-not (Test-Path -LiteralPath ${entry} -PathType Leaf)) { throw ${quote(missingCli)} }`,
    `  if (-not (Test-Path -LiteralPath ${shim} -PathType Leaf)) { throw ${quote(missingShim(commandDirectory))} }`,
    `  & ${node} ${entry} @args`,
    "}",
  ].join("\n");
}
