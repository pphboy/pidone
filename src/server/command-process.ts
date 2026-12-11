import crossSpawn from "cross-spawn";
import type { SpawnOptions } from "node:child_process";
import { gitEnvironment } from "./git-environment.js";

/** Run an external tool, including npm/pnpm command shims on Windows. */
export function spawnCommand(file: string, args: string[], options: SpawnOptions) {
  return crossSpawn(file, args, { ...options, env: gitEnvironment(options.env) });
}
