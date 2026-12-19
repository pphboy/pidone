import { expect, it } from "vitest";
import { mkdir, readFile, writeFile, symlink, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { serviceConfig, projectConfig } from "../src/server/config.js";
import { acquireServiceOwnership, prepareServiceRoot, ProjectRegistry } from "../src/server/project-registry.js";
import { inspectProjectDirectory, listProjectDirectories } from "../src/server/project-directories.js";
import { exec, tempDir, gitProject } from "./helpers.js";

async function setup() {
  const parent = await tempDir();
  const config = prepareServiceRoot(serviceConfig(4310, join(parent, "app"), join(parent, "pi")));
  return { parent, config, registry: new ProjectRegistry(config) };
}

it("assigns independent project paths and retains bindings through restart and removal", async () => {
  const {parent, config, registry} = await setup();
  const a = registry.register({root: join(parent,"a","same"), commonDir: join(parent,"a","same",".git")});
  const b = registry.register({root: join(parent,"b","same"), commonDir: join(parent,"b","same",".git")});
  const ca = projectConfig(config,a), cb = projectConfig(config,b);
  expect(ca.dataDir).toBe(join(config.root,"projects",a.id));
  expect(cb.dataDir).not.toBe(ca.dataDir);
  expect(ca.globalMemoryFile).toBe(cb.globalMemoryFile);
  expect(ca.globalModelSettingsFile).toBe(cb.globalModelSettingsFile);
  expect(ca.globalSkillsDir).toBe(cb.globalSkillsDir);
  await expect(stat(ca.dataDir)).rejects.toMatchObject({code:"ENOENT"});
  await mkdir(ca.dataDir,{recursive:true});
  await writeFile(join(ca.dataDir,"marker"),"original project");
  expect(() => registry.register(a)).toThrow("已经登记");
  expect(() => registry.register({root: join(parent,"alias"),commonDir:a.commonDir})).toThrow("另一个项目");
  registry.remove(a.id);
  expect(registry.list()).toEqual([b]);
  registry.close();
  const reloaded = new ProjectRegistry(config);
  try {
    expect(() => reloaded.get(a.id)).toThrow("移除");
    expect(reloaded.register(a).id).toBe(a.id);
    expect(await readFile(join(ca.dataDir,"marker"),"utf8")).toBe("original project");
  } finally { reloaded.close(); }
});

it("allows only a single owner of the application root and releases ownership", async () => {
  const {config, registry} = await setup();
  try {
    const release = acquireServiceOwnership(config);
    try { expect(() => acquireServiceOwnership({...config,port:4311})).toThrow("已有 PiDone"); }
    finally { release(); }
    acquireServiceOwnership(config)();
    const child = spawn(process.execPath, ["--import","tsx","--input-type=module","-e", `
      import {acquireServiceOwnership} from './src/server/project-registry.ts';
      acquireServiceOwnership(${JSON.stringify(config)});
      console.log('locked');setInterval(()=>{},1000);
    `], {stdio:["ignore","pipe","pipe"]});
    const exit = once(child,"exit");
    try {
      const ready = await Promise.race([once(child.stdout!,"data").then(([chunk])=>String(chunk)), exit.then(()=> "exited")]);
      expect(ready).toContain("locked");
      expect(() => acquireServiceOwnership(config)).toThrow("已有 PiDone");
    } finally { child.kill("SIGKILL"); await exit; }
    acquireServiceOwnership(config)();
  } finally { registry.close(); }
});

it("validates actual Git roots, preserves readiness and rejects duplicate metadata and owned worktrees", async () => {
  const {parent, config, registry} = await setup();
  const a = await gitProject(), b = await gitProject();
  const ad = join(parent,"a"), bd = join(parent,"b");
  await mkdir(ad); await mkdir(bd);
  const sameA = join(ad,"same"), sameB = join(bd,"same");
  await rename(a,sameA); await rename(b,sameB);
  try {
    const aa = await inspectProjectDirectory(config,sameA), bb = await inspectProjectDirectory(config,sameB);
    expect(aa.preparation).toEqual([]);
    expect(registry.register(aa).id).not.toBe(registry.register(bb).id);
    const alias = join(parent,"alias");
    await symlink(sameA,alias,process.platform==="win32"?"junction":"dir");
    expect(() => registry.register({...aa,root:aa.root})).toThrow("已经登记");
    expect((await inspectProjectDirectory(config,alias)).root).toBe(aa.root);
    const linked = join(parent,"linked");
    await exec("git",["worktree","add","-b","other",linked],{cwd:sameA});
    const linkedIdentity = await inspectProjectDirectory(config,linked);
    expect(() => registry.register(linkedIdentity)).toThrow("另一个项目");
    const task = join(sameA,".pidone","worktrees","T-123");
    await mkdir(join(sameA,".pidone","worktrees"),{recursive:true});
    await exec("git",["worktree","add","-b","pidone/t-123",task],{cwd:sameA});
    await expect(inspectProjectDirectory(config,task)).rejects.toMatchObject({code:"DIRECTORY_PROTECTED"});
    const semantic = join(sameA, ".pidone", "worktrees", "T-fix-chat-focus-ce581404");
    await exec("git", ["worktree", "add", "-b", "pidone/t-fix-chat-focus-ce581404", semantic], {cwd:sameA});
    await expect(inspectProjectDirectory(config,semantic)).rejects.toMatchObject({code:"DIRECTORY_PROTECTED"});
    const legacyOutside = join(parent, "legacy-outside");
    await exec("git", ["worktree", "add", "-b", "pidone/t-ab123", legacyOutside], {cwd:sameA});
    await expect(inspectProjectDirectory(config,legacyOutside)).rejects.toMatchObject({code:"PROJECT_ROOT"});
    const semanticOutside = join(parent, "semantic-outside");
    await exec("git", ["worktree", "add", "-b", "pidone/t-add-chat-focus-ce581404", semanticOutside], {cwd:sameA});
    await expect(inspectProjectDirectory(config,semanticOutside)).rejects.toMatchObject({code:"PROJECT_ROOT"});
    const semanticNameOnly = join(parent, "T-add-panel-state-1234abcd");
    await exec("git", ["worktree", "add", "-b", "ordinary-name-only", semanticNameOnly], {cwd:sameA});
    await expect(inspectProjectDirectory(config,semanticNameOnly)).rejects.toMatchObject({code:"PROJECT_ROOT"});
    const ordinary = join(parent, "T-ordinary-project");
    await exec("git", ["worktree", "add", "-b", "ordinary", ordinary], {cwd:sameA});
    expect((await inspectProjectDirectory(config,ordinary)).root).toBe(ordinary);
    await expect(inspectProjectDirectory(config,join(sameA,"openspec"))).rejects.toMatchObject({code:"PROJECT_ROOT"});
    const empty = join(parent,"empty");
    await mkdir(empty); await exec("git",["init","--initial-branch=main"],{cwd:empty});
    expect((await inspectProjectDirectory(config,empty)).preparation).toEqual(["commit","openspec"]);
    const bare = join(parent,"bare");
    await exec("git",["init","--bare",bare]);
    await expect(inspectProjectDirectory(config,bare)).rejects.toMatchObject({code:"PROJECT_ROOT"});
    await expect(inspectProjectDirectory(config,parent)).rejects.toMatchObject({code:"PROJECT_ROOT"});
    await expect(inspectProjectDirectory(config,join(parent,"missing"))).rejects.toMatchObject({code:"DIRECTORY_UNAVAILABLE"});
    expect((await listProjectDirectories(config,parent)).entries.map(x=>x.name)).not.toContain("app");
    await expect(listProjectDirectories(config,config.root)).rejects.toMatchObject({code:"DIRECTORY_PROTECTED"});
    // Stale Git configuration remains unchanged after the shared binding proof.
    await exec("git",["config","--local","core.worktree",join(sameB,"missing")],{cwd:sameB});
    const before=await readFile(join(sameB,".git","config"),"utf8");
    expect((await inspectProjectDirectory(config,sameB)).root).toBe(sameB);
    expect(await readFile(join(sameB,".git","config"),"utf8")).toBe(before);
  } finally { registry.close(); }
});
