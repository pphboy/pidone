import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { delimiter, join } from "node:path";
import { gitEnvironment } from "./git-runtime.js";

/**
 * Configure the dedicated PiDone process before creating SDK objects. Pi's
 * package manager, extension pi.exec(), and user Bash sessions inherit the
 * Node process environment and expose no per-session environment option.
 */
export function initializeAgentProcessEnvironment() {
  const sdkBin = join(getAgentDir(), "bin");
  const path = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  // Pi prepends sdkBin if it is absent. Include it here so Git stays first.
  const env = gitEnvironment({
    PATH: [sdkBin, ...path.filter(entry => entry !== sdkBin)].join(delimiter),
    // A noninteractive Bash sources BASH_ENV before reading the Agent command.
    // An exported git() function also takes precedence over executable search.
    BASH_ENV: undefined,
    "BASH_FUNC_git%%": undefined,
  });
  for (const key of Object.keys(process.env)) {
    const name = process.platform === "win32" ? key.toUpperCase() : key;
    if (!Object.hasOwn(env, name) && !Object.hasOwn(env, key)) delete process.env[key];
  }
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && process.env[key] !== value) process.env[key] = value;
  }
}
