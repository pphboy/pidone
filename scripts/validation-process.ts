// Shared by repository fixtures and live acceptance scripts. Use the same
// executables and child environment as a Task, including Windows CLI shims.
import { spawnCommand } from "../src/server/command-process.js";
import { executeGit, gitDiagnostic } from "../src/server/git-executor.js";

export async function exec(file: "git" | "openspec", args: string[], options: { cwd?: string } = {}) {
  const cwd = options.cwd ?? process.cwd();
  if (file === "git") {
    const result = await executeGit(args, { cwd });
    if (result.exitCode) throw new Error(gitDiagnostic(result.stderr.toString()) || `Git exited ${result.exitCode}`);
    return { stdout: result.stdout.toString(), stderr: result.stderr.toString() };
  }
  const child = spawnCommand(file, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
  const stdout: Buffer[] = [], stderr: Buffer[] = [];
  child.stdout!.on("data", (chunk: Buffer) => stdout.push(chunk));
  child.stderr!.on("data", (chunk: Buffer) => stderr.push(chunk));
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", code => code === 0 ? resolve() : reject(new Error(Buffer.concat(stderr).toString() || `OpenSpec exited ${code}`)));
  });
  return { stdout: Buffer.concat(stdout).toString(), stderr: Buffer.concat(stderr).toString() };
}
