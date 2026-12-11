import { expect, it, vi } from "vitest";
import { join } from "node:path";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { buildServer } from "../src/server/app.js";
import { serviceConfig } from "../src/server/config.js";
import { ProjectRegistry, prepareServiceRoot } from "../src/server/project-registry.js";
import { ProjectRuntimeManager } from "../src/server/project-runtime.js";
import { Runtime } from "../src/server/runtime.js";
import { controlledFactory, waitFor } from "./fakes.js";
import { gitProject, tempDir, taskFixture } from "./helpers.js";

async function port() {
  const server=createServer();
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const result=(server.address() as {port:number}).port;
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  return result;
}
async function setup() {
  const root=await tempDir(), config=prepareServiceRoot(serviceConfig(await port(),join(root,"app"),join(root,"pi")));
  const registry=new ProjectRegistry(config), projects=new ProjectRuntimeManager(config,registry,
    (cfg,store)=>new Runtime(cfg,store,controlledFactory(cfg,store,async()=>cfg.project).factory));
  const app=await buildServer(config,projects,{logger:false,onClose:async()=>registry.close()});
  const base=await app.listen({host:"127.0.0.1",port:config.port});
  return {config,registry,projects,app,base,close:()=>app.close()};
}

it("rejects new operations on a known unavailable repository while retaining its runtime and history", async () => {
  const f = await setup();
  try {
    const [a, b] = await Promise.all([gitProject().then(path => f.projects.add(path)), gitProject().then(path => f.projects.add(path))]);
    const ar = await f.projects.start(a.id);
    await f.projects.start(b.id);
    const session = ar.store.sessions()[0]!;
    ar.store.message(session.id, "user", "retained history");
    const apiA = "/api/projects/" + a.id, apiB = "/api/projects/" + b.id;
    const headers = { host: `127.0.0.1:${f.config.port}` };
    const req = (url: string, method: "GET" | "POST" = "GET", payload?: object) =>
      f.app.inject({ url, method, headers, payload });
    const runtimeId = (await req(apiA)).json().runtimeId;
    const moved = join(await tempDir(), "repository");
    await rename(a.path, moved);
    try {
      expect((await req(apiA)).json()).toMatchObject({ status: "running", runtimeId, errorCode: "DIRECTORY_UNAVAILABLE" });
      expect((await req(apiA + "/snapshot")).statusCode).toBe(409);
      expect((await req(apiA + "/sessions/" + session.id + "/messages", "POST", { content: "not accepted" })).statusCode).toBe(409);
      expect((await req(apiA + "/start", "POST", {})).statusCode).toBe(400);
      expect((await req(apiB + "/snapshot")).statusCode).toBe(200);
    } finally {
      await rename(moved, a.path);
    }
    // Restoring the directory alone doesn't silently clear a confirmed invalid binding.
    expect((await req(apiA + "/snapshot")).statusCode).toBe(409);
    expect((await req(apiA + "/start", "POST", {})).json()).toMatchObject({ status: "running", runtimeId, error: null });
    expect((await req(apiA + "/sessions/" + session.id + "/messages")).json().map((message: { content: string }) => message.content))
      .toEqual(["retained history"]);

    // Explicit revalidation can also find an unavailable Git repository while
    // its directory still exists. The unavailable runtime remains stoppable.
    const gitDir = join(a.path, ".git"), gitBackup = join(await tempDir(), "git");
    await rename(gitDir, gitBackup);
    try {
      expect((await req(apiA + "/start", "POST", {})).statusCode).toBe(400);
      expect((await req(apiA + "/snapshot")).statusCode).toBe(409);
      expect((await req(apiA + "/stop", "POST", { confirmed: true })).json().status).toBe("stopped");
      expect(ar.store.raw.open).toBe(false);
      expect((await req(apiB + "/snapshot")).statusCode).toBe(200);
    } finally {
      await rename(gitBackup, gitDir);
    }
  } finally {
    await f.close();
  }
});
it("reports committed shared resources even if local and peer notifications fail", async () => {
  const f = await setup();
  try {
    const add = () => gitProject().then(path => f.projects.add(path));
    const [a, b, c] = await Promise.all([add(), add(), add()] as const);
    const [ar, br, cr] = await Promise.all([f.projects.start(a.id), f.projects.start(b.id), f.projects.start(c.id)] as const);
    const headers = { host: `127.0.0.1:${f.config.port}` };
    const req = (id: string, url: string, method: "GET" | "POST" = "GET", payload?: object) =>
      f.app.inject({ url: "/api/projects/" + id + url, method, headers, payload });
    const localFailure = vi.spyOn(ar.store, "event").mockImplementation(() => { throw new Error("fixture local notification failure"); });
    const peerFailure = vi.spyOn(br.store, "event").mockImplementation(() => { throw new Error("fixture peer notification failure"); });
    const diagnostics = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const model = await req(a.id, "/models", "POST", {
        expectedRevision: 0, assignTo: "default", protocol: "openai",
        baseUrl: "http://127.0.0.1:9", modelId: "fixture", apiKey: "test-key",
      });
      expect(model.statusCode).toBe(200);
      expect(model.json().revision).toBe(1);
      for (const project of [a, b, c]) {
        expect((await req(project.id, "/model-settings")).json()).toMatchObject({
          revision: 1, defaultModelId: model.json().defaultModelId,
        });
      }
      expect(cr.store.eventList().some(event => event.data.modelSettings === true)).toBe(true);

      const skill = await req(a.id, "/agent-resources/skills", "POST", {
        name: "shared-fixture", description: "A shared test skill.",
      });
      expect(skill.statusCode).toBe(200);
      expect((await req(b.id, "/agent-resources/skills/" + skill.json().id)).json()).toMatchObject({ name: "shared-fixture" });
      expect(cr.store.eventList().some(event => event.data.agentResources === true)).toBe(true);
      expect(diagnostics).toHaveBeenCalled();
    } finally {
      localFailure.mockRestore();
      peerFailure.mockRestore();
      diagnostics.mockRestore();
    }
  } finally {
    await f.close();
  }
});

it("keeps HTTP operations, stored materials and private settings scoped even with colliding IDs",async()=>{
  const f=await setup();
  try {
    const headers={host:`127.0.0.1:${f.config.port}`};
    const req=(url:string,method:"GET"|"POST"="GET",payload?:unknown)=>f.app.inject({url,method,headers,...(payload!==undefined?{payload:payload as object}:{})});
    expect((await req("/api/projects")).json()).toEqual([]);
    expect((await req("/api/snapshot")).statusCode).toBe(404);
    const add=async(path:string)=>(await req("/api/projects","POST",{path})).json() as {id:string};
    const [a,b]=await Promise.all([gitProject().then(add),gitProject().then(add)] as const);
    const apiA="/api/projects/"+a.id,apiB="/api/projects/"+b.id;
    expect((await req(apiA+"/snapshot")).statusCode).toBe(409);
    expect((await req(apiA+"/start","POST",{})).statusCode).toBe(200);
    expect((await req(apiB+"/start","POST",{})).statusCode).toBe(200);
    const ar=await f.projects.start(a.id),br=await f.projects.start(b.id);
    const session="S-shared",taskId="T-aaaaaaaaaaaa",attachmentId="A-aaaaaaaaaaaa";
    for(const [runtime,label] of [[ar,"A"],[br,"B"]] as const){
      runtime.store.raw.prepare("UPDATE sessions SET id=? WHERE id=?").run(session,runtime.store.sessions()[0]!.id);
      runtime.store.message(session,"user",label+" private",{attachments:[{id:attachmentId,name:"same.txt",mimeType:"text/plain",size:1}]});
      await mkdir(join(runtime.config.dataDir,"attachments"),{recursive:true});
      await writeFile(join(runtime.config.dataDir,"attachments",attachmentId),label);
      await writeFile(join(runtime.config.project,"same.txt"),label);
      runtime.store.insertTask(taskFixture(runtime.store,{id:taskId,title:label+" task",status:"paused",originMainSessionId:session}));
      runtime.memory.create({role:"main",scope:"project",type:"fact",title:label,content:label});
    }
    const privateB=br.store.createSession("B only");
    expect((await req(apiA+"/sessions/"+privateB.id+"/messages")).statusCode).toBe(404);
    for(const [api,label] of [[apiA,"A"],[apiB,"B"]]){
      expect((await req(api+"/sessions/"+session+"/messages")).json()[0].content).toBe(label+" private");
      expect((await req(api+"/sessions/"+session+"/attachments/"+attachmentId)).body).toBe(label);
      expect((await req(api+"/tasks/"+taskId)).json().title).toBe(label+" task");
      expect((await req(api+"/project/file?path=same.txt")).json().text).toBe(label);
      expect((await req(api+"/memory?role=main&scope=project&q=")).json().map((item:{title:string})=>item.title)).toEqual([label]);
    }
    const model=await req(apiA+"/models","POST",{expectedRevision:0,assignTo:"default",protocol:"openai",baseUrl:"http://127.0.0.1:9",modelId:"fixture",apiKey:"test-key"});
    expect(model.statusCode).toBe(200);
    expect((await req(apiB+"/model-settings")).json().defaultModelId).toBe(model.json().defaultModelId);
    expect(br.store.eventList().some(e=>e.data.modelSettings===true)).toBe(true);
    const shared=await req(apiA+"/memory","POST",{role:"main",scope:"global",type:"fact",title:"shared",content:"shared"});
    expect(shared.statusCode).toBe(201);
    expect((await req(apiB+"/memory?role=main&scope=global&q=")).json().map((item:{title:string})=>item.title)).toEqual(["shared"]);
    expect((await req(apiA+"/tasks/"+taskId+"/delete","POST",{})).statusCode).toBe(200);
    expect(br.store.task(taskId).deletedAt).toBeNull();
    expect((await req(apiA+"/stop","POST",{confirmed:true})).statusCode).toBe(200);
    expect(ar.store.raw.open).toBe(false);
    expect((await req(apiA+"/snapshot")).statusCode).toBe(409);
    expect((await req(apiB+"/snapshot")).statusCode).toBe(200);
    expect((await req(apiB + "/model-settings")).json()).toMatchObject({
      revision: model.json().revision, defaultModelId: model.json().defaultModelId,
    });
    expect((await req(apiB + "/sessions/" + session + "/messages", "POST", { content: "B continues after A stops" })).statusCode).toBe(202);
    await waitFor(() => br.store.messages(session).some(message => message.role === "assistant" && message.content === br.config.project));
    expect((await req(apiA+"/remove","POST",{confirmed:true})).statusCode).toBe(204);
    expect((await req(apiA+"/snapshot")).statusCode).toBe(404);
    expect((await req("/api/projects/P-ffffffffffff/snapshot")).statusCode).toBe(404);
    expect((await f.app.inject({url:apiB+"/snapshot",headers:{...headers,origin:"null"}})).statusCode).toBe(403);
  } finally{await f.close()}
});

it("closes only the stopped project's event stream and replays only its own cursor",async()=>{
  const f=await setup(), controllers=[new AbortController(),new AbortController()];
  try {
    const [a,b]=await Promise.all([gitProject().then(p=>f.projects.add(p)),gitProject().then(p=>f.projects.add(p))] as const);
    const ar=await f.projects.start(a.id),br=await f.projects.start(b.id);
    const originalRuntimeId = (await f.projects.get(a.id)).runtimeId!;
    const arEvent=ar.store.event({kind:"system",summary:"A-only"}),brEvent=br.store.event({kind:"system",summary:"B-only"});
    expect(arEvent.seq).toBe(brEvent.seq);
    const responses=await Promise.all([a,b].map((p,i)=>fetch(f.base+"/api/projects/"+p.id+"/events?after=0",{signal:controllers[i]!.signal})));
    const [readerA,readerB]=responses.map(r=>r.body!.getReader()) as [ReadableStreamDefaultReader<Uint8Array>,ReadableStreamDefaultReader<Uint8Array>];
    const decoder=new TextDecoder();
    const until=async(reader:ReadableStreamDefaultReader<Uint8Array>,needle:string)=>{
      let text="";while(!text.includes(needle)){const item=await reader.read();if(item.done)throw new Error("Stream closed");text+=decoder.decode(item.value)}return text;
    };
    expect(await until(readerA,"A-only")).not.toContain("B-only");
    expect(await until(readerB,"B-only")).not.toContain("A-only");
    const stopping=fetch(f.base+"/api/projects/"+a.id+"/stop",{method:"POST",headers:{"content-type":"application/json"},body:"{}"});
    expect((await stopping).status).toBe(200);
    expect((await readerA.read()).done).toBe(true);
    br.store.event({kind:"system",summary:"B continues"});
    expect(await until(readerB,"B continues")).not.toContain("A-only");
    const restarted = await f.projects.start(a.id);
    expect(restarted).not.toBe(ar);
    expect((await readerA.read()).done).toBe(true);
    const eventsUrl = f.base + "/api/projects/" + a.id + "/events?after=" + restarted.snapshot().lastSeq;
    expect((await fetch(eventsUrl + "&runtimeId=" + originalRuntimeId)).status).toBe(409);
    const currentRuntimeId = (await f.projects.get(a.id)).runtimeId!;
    const current = await fetch(eventsUrl + "&runtimeId=" + currentRuntimeId,
      { signal: controllers[0]!.signal });
    expect(current.ok).toBe(true);
    restarted.store.event({ kind: "system", summary: "A restarted" });
    expect(await until(current.body!.getReader(), "A restarted")).not.toContain("B continues");
  }finally{controllers.forEach(c=>c.abort());await f.close()}
});

it("starts the normal CLI outside Git, rejects old flags and a second owner, and can restart",async()=>{
  const home=await tempDir(), cwd=await tempDir();
  const cli=fileURLToPath(new URL("../src/server/cli.ts",import.meta.url)),loader=import.meta.resolve("tsx");
  const env={...process.env,HOME:home,USERPROFILE:home,XDG_CACHE_HOME:join(home,".cache")};
  const start=(port:number,extra:string[]=[])=>{
    const child=spawn(process.execPath,["--import",loader,cli,"serve","--port",String(port),...extra],{cwd,env,stdio:["ignore","pipe","pipe"]});
    let output="";child.stdout.on("data",v=>output+=v.toString());child.stderr.on("data",v=>output+=v.toString());
    return {child,exit:once(child,"exit"),output:()=>output};
  };
  const p=await port(), other=await port(),base="http://127.0.0.1:"+p;
  const healthy=async(child:ReturnType<typeof start>)=>{
    for(let i=0;i<150;i++){
      if(child.child.exitCode!==null)throw new Error(child.output());
      if(await fetch(base+"/api/health").then(r=>r.ok,()=>false))return;
      await new Promise(r=>setTimeout(r,50));
    }throw new Error(child.output());
  };
  const first=start(p);
  try {
    await healthy(first);
    expect(await (await fetch(base+"/api/projects")).json()).toEqual([]);
    const second=start(other);expect((await second.exit)[0]).not.toBe(0);expect(second.output()).toContain("已有 PiDone");
    const old=start(other,["--project",cwd]);expect((await old.exit)[0]).not.toBe(0);
    expect((await fetch(base+"/api/health")).ok).toBe(true);
  } finally{first.child.kill("SIGTERM");await first.exit}
  const restarted=start(p);
  try{await healthy(restarted);expect(await(await fetch(base+"/api/projects")).json()).toEqual([])}
  finally{restarted.child.kill("SIGTERM");await restarted.exit}
},30000);
