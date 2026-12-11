import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { delimiter, dirname, join, resolve } from "node:path";
import { gitEnvironment } from "./git-environment.js";
import { bundledOpenSpecCommandDirectory } from "./openspec-runtime.js";

/**
 * Configure the dedicated PiDone process before creating SDK objects. Pi's
 * package manager, extension pi.exec(), and user Bash sessions inherit the
 * Node process environment and expose no per-session environment option.
 */
export function initializeAgentProcessEnvironment() {
  const sdkBin = join(getAgentDir(), "bin");
  const openSpecBin = bundledOpenSpecCommandDirectory();
  const path = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  const canonical = (value: string) => {
    const absolute = resolve(value.replace(/^"(.+)"$/, "$1"));
    return process.platform === "win32" ? absolute.toLowerCase() : absolute;
  };
  const hostPath = path.filter(directory =>
    ![sdkBin, openSpecBin].some(added => canonical(added) === canonical(directory)));
  // Include the SDK bin directory at the end so Pi does not prepend it.
  // OpenSpec retains its packaged command entry; host tools keep their order.
  const env = gitEnvironment({
    PATH: [...new Set([openSpecBin, ...hostPath, dirname(process.execPath), sdkBin])].join(delimiter),
    // A noninteractive Bash sources BASH_ENV before reading the Agent command.
    // An exported git() function also takes precedence over executable search.
    BASH_ENV: undefined,
    "BASH_FUNC_git%%": undefined,
    "BASH_FUNC_openspec%%": undefined,
  });
  for (const key of Object.keys(process.env)) {
    const name = process.platform === "win32" ? key.toUpperCase() : key;
    if (!Object.hasOwn(env, name) && !Object.hasOwn(env, key)) delete process.env[key];
  }
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && process.env[key] !== value) process.env[key] = value;
  }
  return hostPath.join(delimiter);
}
