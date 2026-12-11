// Real, read-only Main calls in two disposable Git projects. No user data
// writes and no synthetic SDK output. Use the saved Main/default connection.
import Database from "better-sqlite3";
import { homedir } from "node:os";
import { mkdir, unlink, writeFile, mkdtemp } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { serviceConfig } from "../src/server/config.js";
import { ProjectRegistry, prepareServiceRoot, acquireServiceOwnership } from "../src/server/project-registry.js";
import { ProjectRuntimeManager } from "../src/server/project-runtime.js";
import { ModelSettingsStore, type ModelConfiguration } from "../src/server/model-settings.js";
import { buildServer } from "../src/server/app.js";
import { errorText, redactText } from "../src/server/store.js";
import { initializeAgentProcessEnvironment } from "../src/server/agent-environment.js";
import { gitProject } from "../tests/helpers.js";

initializeAgentProcessEnvironment();
const output=resolve(".pidone/multi-project-acceptance");
await mkdir(output,{recursive:true});
const evidence: Record<string,unknown>={ status:"running", kind:"real SDK/Main project attribution; no Task delivery claim" };
const isolated=await mkdtemp(join(output,"real-"));
const config=prepareServiceRoot(serviceConfig(4310,join(isolated,"app"),join(isolated,"pi")));
const release=acquireServiceOwnership(config);
const registry=new ProjectRegistry(config);
const projects=new ProjectRuntimeManager(config,registry);
const modelFile=join(config.root,"model-settings.sqlite");
let app:Awaited<ReturnType<typeof buildServer>>|undefined;
try{
  const library=new Database(join(homedir(),".pidone","model-settings.sqlite"),{readonly:true,fileMustExist:true});
  let selected:ModelConfiguration["models"][number];
  try{
    const row=library.prepare("SELECT value FROM settings WHERE id=1").get() as {value:string}|undefined;
    if(!row)throw new Error("No saved model configuration");
    const value=JSON.parse(row.value) as ModelConfiguration;
    const id=process.env.PIDONE_TEST_MODEL_ID??value.roles.main??value.defaultModelId;
    const found=value.models.find(model=>model.id===id);
    if(!found)throw new Error("No saved Main/default connection");
    selected=found;
  }finally{library.close()}
  const models=new ModelSettingsStore(modelFile);
  try{models.save({expectedRevision:0,protocol:selected.protocol,baseUrl:selected.baseUrl,modelId:selected.modelId,apiKey:selected.apiKey});}
  finally{models.close()}
  evidence.model=selected.modelId;
  app=await buildServer(config,projects,{logger:false});
  const headers={host:"127.0.0.1:4310"};
  const markers=["A","B"].map(label=>"PIDONE-SCOPE-"+label+"-"+randomUUID());
  const cases=await Promise.all(markers.map(async (marker,index)=>{
    const root=await gitProject();
    await writeFile(join(root,"project-marker.txt"),marker+"\n");
    const registered=await projects.add(root);
    const runtime=await projects.start(registered.id);
    const session=runtime.store.sessions().find(s=>s.target==="main")!;
    return {root,registered,runtime,session,marker,index};
  }));
  await Promise.all(cases.map(async c=>{
    const res=await app!.inject({method:"POST",url:"/api/projects/"+c.registered.id+"/sessions/"+c.session.id+"/messages",headers,
      payload:{content:"请用实际文件读取工具读取当前项目根目录的 project-marker.txt，并回复该文件的完整内容。不要修改任何文件，不创建 Task。"}});
    if(res.statusCode!==202)throw new Error("Main message rejected: "+res.statusCode);
  }));
  const deadline=Date.now()+120000;
  while(cases.some(c=>c.runtime.snapshot().busySessionIds.length)){
    if(Date.now()>deadline)throw new Error("Timed out waiting for real Main replies");
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  evidence.cases=cases.map(c=>{
    const messages=c.runtime.store.messages(c.session.id);
    const reply=messages.filter(m=>m.role==="assistant").map(m=>m.content).join("\n");
    const file=c.runtime.store.session(c.session.id).sdkSessionFile;
    const result={
      projectId:c.registered.id, project:c.root, sessionId:c.session.id,
      ownMarker:reply.includes(c.marker), foreignMarker:reply.includes(markers[1-c.index]!),
      sessionUnderProjectData:!!file && file.startsWith(join(c.runtime.config.dataDir,"sessions")+"/"),
      completed:c.runtime.store.executions().some(e=>e.role==="main"&&e.status==="completed"),
      taskCount:c.runtime.store.listTasks().length,
    };
    if(!result.ownMarker||result.foreignMarker||!result.sessionUnderProjectData||!result.completed||result.taskCount)
      throw new Error("Real call failed attribution checks: "+JSON.stringify(result));
    return result;
  });
  evidence.status="passed";
}catch(error){evidence.status="failed"; evidence.error=errorText(error);process.exitCode=1}
finally{
  try{if(app)await app.close();else await projects.close()}
  finally{
    registry.close();release();
    // Never retain a copied authentication key in the evidence directory.
    for(const path of [modelFile,modelFile+"-wal",modelFile+"-shm",modelFile+"-journal"])await unlink(path).catch(()=>{});
    await writeFile(join(output,"real-sdk.json"),redactText(JSON.stringify(evidence,null,2))+"\n",{mode:0o600});
    console.log(redactText(JSON.stringify(evidence,null,2)));
  }
}
