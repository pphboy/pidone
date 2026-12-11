import { expect, test, type Page } from "@playwright/test";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ProjectSummary } from "../../src/shared/projects.js";
import { exec } from "../../scripts/validation-process.js";

const api=(id:string)=>"/api/projects/"+id;
const idOf=(page:Page)=>new URL(page.url()).pathname.split("/")[2]!;
const row=(page:Page,id:string)=>page.locator(`[data-project-id="${id}"]`);
const panel=(page:Page)=>page.getByRole("dialog",{name:"项目控制面板",exact:true});
const openManager=async(page:Page)=>{
  await page.getByRole("button",{name:/打开项目控制面板/}).click();
  await expect(panel(page)).toBeVisible();
};
const chat=async(page:Page)=>{
  await page.getByRole("navigation",{name:"工作区导航"}).getByRole("button",{name:"Chat",exact:true}).click();
  const input=page.getByRole("textbox",{name:"输入消息"});
  await expect(input).toBeVisible();return input;
};
async function addViaUI(page:Page,path:string){
  await page.getByRole("button",{name:"添加项目",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"添加本地项目"});
  await dialog.getByRole("textbox",{name:"仓库目录"}).fill(path);
  await dialog.getByRole("button",{name:"添加并打开"}).click();
  await expect(page).toHaveURL(/\/projects\/P-[a-f0-9]{12}$/);
  await expect(page.getByRole("navigation",{name:"工作区导航"})).toBeVisible();
}

test("B project panel adds, switches and controls two independent runtimes and drafts",async({page,context,request},testInfo)=>{
  test.setTimeout(120000);
  const repos=await(await request.post("/__test/multi-project/repositories")).json() as {paths:string[]};
  const [aPath,bPath]=repos.paths as [string,string];
  await context.addInitScript(()=>{
    localStorage.setItem("pidone-alerts",'{"state":{"enabled":true},"version":0}');
    const notes: {title:string;tag:string}[]=[];
    Object.defineProperty(window,"__projectNotes",{value:notes});
    class FakeNotification {
      static permission="granted";
      onclick?:()=>void;
      constructor(title:string,options:{tag:string}){notes.push({title,tag:options.tag})}
      close(){}
    }
    Object.defineProperty(window,"Notification",{value:FakeNotification});
    Object.defineProperty(window,"AudioContext",{value:undefined});
  });
  await page.goto("/");
  await expect(page.getByRole("heading",{name:"项目控制面板"})).toBeVisible();
  await expect(page.getByRole("navigation",{name:"工作区导航"})).toHaveCount(0);
  await addViaUI(page,aPath);
  const a=idOf(page),b=(await(await request.post("/api/projects",{data:{path:bPath}})).json() as ProjectSummary).id;
  expect((await(await request.get(api(b))).json()).status).toBe("unloaded");
  const sharedSession="S-aaaaaaaaaaaa";
  await request.post("/__test/multi-project/session",{data:{projectId:a,sessionId:sharedSession}});
  await page.reload();
  const aDraft=await chat(page);await aDraft.fill("draft only in A");
  await page.getByRole("button",{name:"与任务看板并排"}).click();
  await page.getByLabel("选择附件",{exact:true}).setInputFiles({name:"A-only.txt",mimeType:"text/plain",buffer:Buffer.from("A")});
  await openManager(page);
  await expect(row(page,a)).toContainText("当前 Tab");
  await expect(row(page,b)).toContainText("未启动");
  await expect(row(page,a)).toContainText(aPath);
  await expect(row(page,b)).toContainText(bPath);
  await page.getByRole("searchbox",{name:"搜索项目或路径"}).fill(bPath);
  await expect(row(page,a)).toHaveCount(0);
  await expect(row(page,b)).toBeVisible();
  await page.getByRole("searchbox",{name:"搜索项目或路径"}).fill("");
  await page.screenshot({path:testInfo.outputPath("project-control-panel-B.png")});
  await page.setViewportSize({width:360,height:780});
  await expect(row(page,b).getByRole("link",{name:"在新标签页打开"})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:testInfo.outputPath("project-control-panel-B-360.png")});
  await page.setViewportSize({width:1440,height:900});
  page.once("dialog",dialog=>dialog.dismiss());
  await row(page,b).getByRole("link",{name:"打开",exact:true}).click();
  expect(idOf(page)).toBe(a);
  const popupPromise=context.waitForEvent("page");
  await row(page,b).getByRole("link",{name:"在新标签页打开"}).click();
  const other=await popupPromise;
  await expect(other).toHaveURL(new RegExp("/projects/"+b+"$"));
  await expect(other.getByRole("navigation",{name:"工作区导航"})).toBeVisible();
  await expect(other.locator(".workbench-split")).toHaveCount(0);
  expect(idOf(page)).toBe(a);
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(aDraft).toHaveText("draft only in A");
  await expect(page.getByRole("button",{name:"移除附件 A-only.txt"})).toBeVisible();
  await page.getByRole("button",{name:"移除附件 A-only.txt"}).click();
  await request.post("/__test/multi-project/session",{data:{projectId:b,sessionId:sharedSession}});
  await other.reload();const bDraft=await chat(other);
  await expect(bDraft).toHaveText("");await bDraft.fill("draft only in B");
  await page.reload();
  await expect(page.locator(".workbench-split")).toBeVisible();
  await expect(page.getByRole("textbox",{name:"输入消息"})).toHaveText("draft only in A");
  await other.reload();await expect(await chat(other)).toHaveText("draft only in B");
  // Leave A with an in-flight history read. Its document and query state
  // cannot be reused by B, even with the identical session ID.
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>release=resolve);
  await page.route("**"+api(a)+"/sessions/"+sharedSession+"/messages",async route=>{await gate;await route.continue().catch(()=>{})});
  const reading=page.waitForRequest(r=>r.url().endsWith(api(a)+"/sessions/"+sharedSession+"/messages"));
  await page.reload({waitUntil:"domcontentloaded"});await reading;
  await openManager(page);
  await row(page,b).getByRole("link",{name:"打开",exact:true}).click();
  await expect(page).toHaveURL(new RegExp("/projects/"+b+"$"));
  release();
  await expect(await chat(page)).toHaveText("draft only in B");
  await openManager(page);
  await row(page,a).getByRole("link",{name:"打开",exact:true}).click();
  await expect(page).toHaveURL(new RegExp("/projects/"+a+"$"));
  await expect(page.locator(".workbench-split")).toBeVisible();
  await expect(page.getByRole("textbox",{name:"输入消息"})).toHaveText("draft only in A");
  await request.post("/__test/multi-project/notify",{data:{projectId:a,sessionId:sharedSession,content:"A needs attention"}});
  await expect.poll(()=>page.evaluate(()=>(window as any).__projectNotes?.length)).toBe(1);
  expect(await page.evaluate(()=>(window as any).__projectNotes[0].tag)).toContain(a);
  expect(await other.evaluate(()=>(window as any).__projectNotes.length)).toBe(0);
  const [at,bt]=await Promise.all([a,b].map(async(id,i)=>{
    const response=await request.post("/__test/multi-project/task",{data:{projectId:id,title:"Parallel "+i}});
    expect(response.ok()).toBe(true);return (await response.json()).task.id as string;
  })) as [string,string];
  await expect.poll(async()=> (await(await request.get(api(a)+"/tasks/"+at)).json()).status).toBe("running");
  await expect.poll(async()=> (await(await request.get(api(b)+"/tasks/"+bt)).json()).status).toBe("running");
  await openManager(page);
  await expect(row(page,a)).toContainText("个执行中");
  await row(page,a).getByRole("button",{name:"停止 Runtime"}).click();
  const confirm=page.getByRole("dialog",{name:"停止项目 Runtime"});
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button",{name:"取消"}).click();
  expect((await(await request.get(api(a))).json()).status).toBe("running");
  await row(page,a).getByRole("button",{name:"停止 Runtime"}).click();
  await confirm.getByRole("button",{name:"停止 Runtime"}).click();
  await expect(page.getByRole("heading",{name:"已停止",exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading",{name:"已停止",exact:true})).toBeVisible();
  expect((await(await request.get(api(b)+"/tasks/"+bt)).json()).status).toBe("running");
  await other.close();
  expect((await(await request.get(api(b))).json()).status).toBe("running");
  await page.getByRole("button",{name:"启动 Runtime",exact:true}).click();
  await expect(page.getByRole("navigation",{name:"工作区导航"})).toBeVisible();
  expect((await(await request.get(api(a)+"/tasks/"+at)).json()).status).toBe("paused");
  await request.post(api(a)+"/stop",{data:{confirmed:true}});
  await expect(page.getByRole("heading",{name:"已停止",exact:true})).toBeVisible();
  await openManager(page);await row(page,a).getByRole("button",{name:"更多项目操作"}).click();
  await page.getByRole("menuitem",{name:"移除登记"}).click();
  await page.getByRole("dialog",{name:"移除项目登记"}).getByRole("button",{name:"移除登记"}).click();
  await expect.poll(async()=> (await request.get(api(a))).status()).toBe(404);
  const restored=await(await request.post("/api/projects",{data:{path:aPath}})).json() as ProjectSummary;
  expect(restored.id).toBe(a);
  await request.post(api(b)+"/stop",{data:{confirmed:true}});
});

test("a rapid explicit restart replaces the project snapshot and realtime connection", async ({ page, request }) => {
  const repos = await (await request.post("/__test/multi-project/repositories")).json() as { paths: string[] };
  const project = await (await request.post("/api/projects", { data: { path: repos.paths[0] } })).json() as ProjectSummary;
  const root = api(project.id);
  const started = await (await request.post(root + "/start", { data: {} })).json() as ProjectSummary;
  const fixture = await request.post("/__test/multi-project/task", { data: { projectId: project.id, title: "Restart scope" } });
  expect(fixture.ok()).toBe(true);
  const { task, session } = await fixture.json();
  await expect.poll(async () => (await (await request.get(root + "/tasks/" + task.id)).json()).status).toBe("running");

  const cursors: number[] = [];
  page.on("response", response => {
    const url = new URL(response.url());
    if (url.pathname === root + "/events" && response.ok()) cursors.push(Number(url.searchParams.get("after")));
  });
  await page.goto("/projects/" + project.id);
  await expect.poll(() => cursors.length).toBeGreaterThan(0);
  const originalCursor = cursors[0]!;
  const input = await chat(page);
  await input.fill("draft across restart");
  await page.getByRole("button", { name: "与任务看板并排" }).click();
  const card = page.locator(`[data-task-id="${task.id}"]`);
  await expect(card.locator(".badge.running")).toBeVisible();

  // Hold the status refresh until the explicit restart has completed, so
  // this document observes the next runtime directly, not a stopped page.
  let releaseStatus!: () => void;
  const statusGate = new Promise<void>(resolve => { releaseStatus = resolve; });
  await page.route("**" + root, async route => { await statusGate; await route.continue(); });
  const readingStatus = page.waitForRequest(request => new URL(request.url()).pathname === root && request.method() === "GET");
  let restarted: ProjectSummary;
  try {
    expect((await request.post(root + "/stop", { data: { confirmed: true } })).ok()).toBe(true);
    restarted = await (await request.post(root + "/start", { data: {} })).json() as ProjectSummary;
    await readingStatus;
    // A slow status read must not let the old EventSource subscribe to the
    // next runtime with its previous snapshot. A closed or rejected retry is OK.
    const oldRetry = await page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === root + "/events" && Number(url.searchParams.get("after")) === originalCursor;
    }, { timeout: 6500 }).catch(error => {
      if (error instanceof Error && error.name === "TimeoutError") return null;
      throw error;
    });
    expect(oldRetry?.ok() ?? false, "old subscription must not enter the restarted runtime before its status is known").toBe(false);
  } finally {
    releaseStatus();
  }
  expect(restarted.runtimeId).not.toBe(started.runtimeId);
  expect(restarted.status).toBe("running");
  await expect.poll(() => cursors.some(cursor => cursor > originalCursor)).toBe(true);
  await expect(card.locator(".badge.paused")).toBeVisible();
  await expect(input).toHaveText("draft across restart");
  expect((await (await request.get(root + "/tasks/" + task.id)).json()).status).toBe("paused");

  expect((await request.post("/__test/multi-project/notify", {
    data: { projectId: project.id, sessionId: session.id, content: "After restart" },
  })).ok()).toBe(true);
  await expect(page.locator(".messages").getByText("After restart", { exact: true })).toBeVisible();
  expect((await (await request.get(root)).json()).runtimeId).toBe(restarted.runtimeId);
  await request.post(root + "/stop", { data: { confirmed: true } });
});

test("directory dialog retains failures and accepts unprepared Git projects without a data path",async({page,request})=>{
  const repos=await(await request.post("/__test/multi-project/repositories")).json() as {invalid:string;unprepared:string};
  await page.goto("/");
  await page.getByRole("button",{name:"添加项目",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"添加本地项目"});
  const path=dialog.getByRole("textbox",{name:"仓库目录"});
  await expect(dialog.getByRole("textbox")).toHaveCount(1);
  await path.fill(repos.invalid);
  await dialog.getByRole("button",{name:"添加并打开"}).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(path).toHaveValue(repos.invalid);
  await path.fill(repos.unprepared);
  await dialog.getByRole("button",{name:"添加并打开"}).click();
  await expect(page.getByRole("navigation",{name:"工作区导航"})).toBeVisible();
  await expect(page.locator(".project-prepare-notice")).toContainText("缺少 Git 初始提交");
  await openManager(page);
  await expect(row(page,idOf(page))).toContainText("待准备");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button",{name:/打开项目控制面板/})).toBeFocused();

  const id = idOf(page);
  const initial = await (await request.get(api(id))).json() as ProjectSummary;
  await mkdir(join(repos.unprepared, "openspec"));
  await writeFile(join(repos.unprepared, "openspec", "config.yaml"), "schema: spec-driven\n");
  await exec("git", ["add", "openspec/config.yaml"], { cwd: repos.unprepared });
  await exec("git", ["-c", "user.name=PiDone Test", "-c", "user.email=test@localhost", "-c", "commit.gpgsign=false", "commit", "-m", "Prepare project"], { cwd: repos.unprepared });
  await openManager(page);
  await row(page, id).getByRole("button", { name: "打开", exact: true }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator(".project-prepare-notice")).toHaveCount(0);
  expect(await (await request.get(api(id))).json()).toMatchObject({ runtimeId: initial.runtimeId, preparation: [] });

  const moved = repos.unprepared + "-moved";
  await rename(repos.unprepared, moved);
  try {
    await page.reload();
    await expect(page.getByRole("heading", { name: "项目不可用", exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "工作区导航" })).toHaveCount(0);
    await expect(page.getByRole("alert")).toContainText("目录不可用");
    expect(await (await request.get(api(id))).json()).toMatchObject({ status: "running", runtimeId: initial.runtimeId });
  } finally {
    await rename(moved, repos.unprepared);
  }
  await page.getByRole("button", { name: "重试", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "工作区导航" })).toBeVisible();
  expect(await (await request.get(api(id))).json()).toMatchObject({ runtimeId: initial.runtimeId, error: null, preparation: [] });
});

test("English narrow directory browsing and duplicate feedback remain accessible",async({page,request})=>{
  const repos=await(await request.post("/__test/multi-project/repositories")).json() as {paths:string[]};
  const target=repos.paths[0]!;
  await request.post("/api/projects",{data:{path:target}});
  await page.addInitScript(()=>localStorage.setItem("pidone.language","en"));
  await page.setViewportSize({width:360,height:780});
  await page.goto("/");
  await expect(page.getByRole("heading",{name:"Project control panel"})).toBeVisible();
  await page.getByRole("button",{name:"Add project"}).click();
  const dialog=page.getByRole("dialog",{name:"Add local project"});
  const path=dialog.getByRole("textbox",{name:"Repository directory"});
  await path.fill(target.slice(0,target.lastIndexOf("/")));
  await dialog.getByRole("button",{name:"Browse",exact:true}).click();
  await dialog.getByRole("button",{name:"same",exact:true}).click();
  await expect(path).toHaveValue(target);
  await dialog.getByRole("button",{name:"Add and open"}).click();
  await expect(dialog.getByRole("alert")).toContainText("already registered");
  await expect(path).toHaveValue(target);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await dialog.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(page.getByRole("button",{name:"Add project"})).toBeFocused();
});
