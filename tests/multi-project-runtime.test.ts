import { expect, it, vi } from "vitest";
import { join } from "node:path";
import { mkdir, writeFile, rename } from "node:fs/promises";
import { serviceConfig, projectConfig } from "../src/server/config.js";
import { prepareServiceRoot, ProjectRegistry } from "../src/server/project-registry.js";
import { ProjectRuntimeManager } from "../src/server/project-runtime.js";
import { Runtime } from "../src/server/runtime.js";
import { controlledFactory, invoke, waitFor } from "./fakes.js";
import { gitProject, tempDir, writeFixturePlan, reviewedProposalFixture } from "./helpers.js";

async function fixture() {
  const root = await tempDir();
  const config = prepareServiceRoot(serviceConfig(4310, join(root,"app"), join(root,"pi")));
  const registry = new ProjectRegistry(config);
  const runs = new Map<string, ReturnType<typeof controlledFactory>>();
  const manager = new ProjectRuntimeManager(config, registry, (cfg, store) => {
    const fixture = controlledFactory(cfg,store,async(input,_text,signal)=>{
      if (input.role === "main") return cfg.project;
      if (input.role === "taskLead") {
        await writeFixturePlan(store.task(input.taskId!).changeRoot!);
        await invoke(input,"delegate_worker",{name:"Worker",assignment:"Wait",thinkingLevel:"low"},signal);
        return "done";
      }
      await new Promise<void>(resolve=>signal.addEventListener("abort",()=>resolve(),{once:true}));
      return "stopped";
    });
    runs.set(cfg.projectId!,fixture);
    return new Runtime(cfg,store,fixture.factory);
  });
  return { manager, registry,config,runs,close:async()=>{try{await manager.close()}finally{registry.close()}} };
}

it("runs separate real project worktrees and controlled teams concurrently; stops only the selected project", async () => {
  const f = await fixture();
  try {
    const [a,b] = await Promise.all([gitProject().then(p=>f.manager.add(p)),gitProject().then(p=>f.manager.add(p))] as const);
    expect((await f.manager.list()).map(p=>p.status)).toEqual(["unloaded","unloaded"]);
    const [ar, again, br] = await Promise.all([f.manager.start(a.id),f.manager.start(a.id),f.manager.start(b.id)]);
    expect(ar).toBe(again); expect(ar).not.toBe(br);
    const [as,bs] = [ar.store.sessions()[0]!,br.store.sessions()[0]!];
    expect((await ar.setMainThinkingLevel("medium")).thinkingLevel).toBe("medium");
    expect((await ar.setTaskLeadThinkingLevel("low")).thinkingLevel).toBe("low");
    expect((await br.factory.mainSettings()).thinkingLevel).toBe("low");
    expect((await br.factory.taskLeadSettings()).thinkingLevel).toBe("high");
    await Promise.all([ar.send(as.id,"A"),br.send(bs.id,"B")]);
    await waitFor(()=>ar.store.messages(as.id).some(m=>m.content===a.path)&&br.store.messages(bs.id).some(m=>m.content===b.path));
    expect(ar.store.messages(as.id).some(m=>m.content===b.path)).toBe(false);
    expect(f.runs.get(a.id)!.runs.find(run => run.input.role === "main")?.thinkingLevel).toBe("medium");
    expect(f.runs.get(b.id)!.runs.find(run => run.input.role === "main")?.thinkingLevel).toBe("low");
    await reviewedProposalFixture(ar,as.id,{title:"A goal",goal:"A",criteria:["A"]});
    await reviewedProposalFixture(br,bs.id,{title:"B goal",goal:"B",criteria:["B"]});
    await Promise.all([ar.confirm(as.id,ar.store.session(as.id).pendingProposal!.id),br.confirm(bs.id,br.store.session(bs.id).pendingProposal!.id)]);
    const at=ar.store.listTasks()[0]!,bt=br.store.listTasks()[0]!;
    await waitFor(()=>ar.scope(at.id).workers.size===1&&br.scope(bt.id).workers.size===1,20000);
    expect(at.worktree).toBe(join(a.path,".pidone","worktrees",at.id));
    expect(bt.worktree).toBe(join(b.path,".pidone","worktrees",bt.id));
    expect(f.runs.get(a.id)!.inputs.find(i=>i.role==="worker")!.cwd).toBe(at.worktree);
    expect(f.runs.get(b.id)!.inputs.find(i=>i.role==="worker")!.cwd).toBe(bt.worktree);
    expect(()=>f.manager.stop(a.id,false)).toThrow("需要确认");
    expect(ar.store.task(at.id).status).toBe("running");
    const lease=f.manager.acquire(a.id,false);
    let stopped=false;
    lease.onStop(()=>{stopped=true;lease.release()});
    await f.manager.stop(a.id,true);
    expect(stopped).toBe(true);
    expect(ar.store.raw.open).toBe(false);
    expect((await f.manager.get(a.id)).status).toBe("stopped");
    expect(()=>f.manager.acquire(a.id,false)).toThrow("未启动");
    expect(br.store.task(bt.id).status).toBe("running");
    const restored=await f.manager.start(a.id);
    expect(restored).not.toBe(ar);
    expect(restored.store.task(at.id).status).toBe("paused");
    expect(restored.store.messages(as.id).some(m=>m.content===a.path)).toBe(true);
    expect(restored.scope(at.id).workers.size).toBe(0);
    expect((await restored.factory.mainSettings()).thinkingLevel).toBe("medium");
    expect((await restored.factory.taskLeadSettings()).thinkingLevel).toBe("low");
    expect((await br.factory.mainSettings()).thinkingLevel).toBe("low");
    expect((await br.factory.taskLeadSettings()).thinkingLevel).toBe("high");
    await restored.send(as.id, "A after reopen");
    await waitFor(() => f.runs.get(a.id)!.runs.length > 0 && !restored.snapshot().busySessionIds.includes(as.id));
    expect(f.runs.get(a.id)!.runs.find(run => run.input.role === "main")?.thinkingLevel).toBe("medium");
    await f.manager.stop(a.id,false);
    f.manager.remove(a.id);
    expect(()=>f.manager.get(a.id)).toThrow("移除");
    const readded=await f.manager.add(a.path);
    expect(readded.id).toBe(a.id);
    expect((await f.manager.start(a.id)).store.task(at.id).status).toBe("paused");
  } finally { await f.close(); }
},60000);

it("contains initialization failure and gates in-flight writes and removal", async()=>{
  const f=await fixture();
  try {
    const a=await f.manager.add(await gitProject()), b=await f.manager.add(await gitProject());
    const dir=projectConfig(f.config,{id:a.id,root:a.path}).dataDir;
    await mkdir(dir,{recursive:true});await writeFile(join(dir,"config.json"),"{broken");
    await expect(f.manager.start(a.id)).rejects.toThrow();
    expect((await f.manager.get(a.id)).status).toBe("failed");
    const br=await f.manager.start(b.id);
    expect(()=>f.manager.remove(b.id)).toThrow("停止");
    const writing=f.manager.acquire(b.id,true);
    expect(()=>f.manager.stop(b.id,false)).toThrow("确认");
    let finished=false;
    const stop=f.manager.stop(b.id,true).then(()=>{finished=true});
    expect(()=>f.manager.start(b.id)).toThrow("停止");
    expect(()=>f.manager.acquire(b.id,false)).toThrow();
    expect(finished).toBe(false);
    writing.release();
    await stop;
    expect(br.store.raw.open).toBe(false);
    // Move the broken config outside the managed filename; an explicit retry works.
    await rename(join(dir,"config.json"),join(dir,"config.broken"));
    await f.manager.start(a.id);
    expect((await f.manager.get(a.id)).status).toBe("running");
  } finally {await f.close()}
});

it("drains the other projects even when one project cannot confirm its close", async () => {
  const f = await fixture();
  const failure = new Error("fixture project close failure");
  try {
    const a = await f.manager.add(await gitProject()), b = await f.manager.add(await gitProject());
    const ar = await f.manager.start(a.id), br = await f.manager.start(b.id);
    // Fail at the final Store close, after owned execution and resources have
    // already drained. No filesystem damage or additional recovery path.
    const closeFailure = vi.spyOn(ar.store, "close").mockImplementationOnce(() => { throw failure; });
    try {
      await expect(f.manager.close()).rejects.toThrow("部分项目未确认停止");
      expect((await f.manager.get(a.id)).status).toBe("failed");
      expect((await f.manager.get(b.id)).status).toBe("stopped");
      expect(ar.store.raw.open).toBe(true);
      expect(br.store.raw.open).toBe(false);
    } finally {
      closeFailure.mockRestore();
      if (ar.store.raw.open) ar.store.close();
    }
  } finally {
    await f.close().catch(error => {
      if (!(error instanceof AggregateError && error.errors.includes(failure))) throw error;
    });
  }
});
