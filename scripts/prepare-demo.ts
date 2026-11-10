import { mkdir, writeFile, readdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { exists } from "../src/server/engineering.js";
const exec = promisify(execFile);
export async function prepareDemo(path = ".demo/project") {
  const root = resolve(path);
  if (await exists(join(root, ".git"))) return root;
  await mkdir(root, { recursive: true });
  if ((await readdir(root)).length)
    throw new Error("验证目录不为空，请选择独立的空目录");
  await exec("git", ["init", "--initial-branch=main", root]);
  await writeFile(
    join(root, "README.md"),
    "# Independent validation project\n\nThis repository has no application implementation. PiDone Agents will create the requested application.\n",
  );
  await writeFile(
    join(root, ".gitignore"),
    "node_modules/\ndist/\n.pidone/\n*.sqlite*\n",
  );
  await writeFile(
    join(root, "package.json"),
    JSON.stringify(
      {
        name: "pidone-validation-project",
        version: "0.0.0",
        private: true,
        type: "module",
        scripts: { test: "node --test tests/*.test.js" },
      },
      null,
      2,
    ) + "\n",
  );
  await exec("openspec", ["init", "--tools", "none", "--no-animation"], {
    cwd: root,
  });
  await exec("git", ["add", "."], { cwd: root });
  await exec(
    "git",
    [
      "-c",
      "user.name=PiDone Validation",
      "-c",
      "user.email=validation@localhost",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-m",
      "Prepare empty validation environment",
    ],
    { cwd: root },
  );
  return root;
}
if (import.meta.url === new URL(process.argv[1]!, "file:").href)
  console.log(await prepareDemo(process.argv[2]));
