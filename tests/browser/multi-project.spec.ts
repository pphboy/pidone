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
async function openHomeAfterSkippingSetup(page: Page, name = "欢迎使用 PiDone", skip = "稍后设置") {
  await page.goto("/");
  const setup = page.getByRole("dialog", { name, exact: true });
  const home = page.getByRole("heading", { name: name === "Welcome to PiDone" ? "Projects" : "项目", exact: true });
  await expect(setup.or(home)).toBeVisible();
  if (await setup.isVisible()) {
    await setup.getByRole("button", { name: skip, exact: true }).click();
    await expect(setup).toHaveCount(0);
  }
}
async function addViaUI(page:Page,path:string){
  await page.getByRole("button",{name:"添加本地项目",exact:true}).click();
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
  await openHomeAfterSkippingSetup(page);
  await expect(page.getByRole("heading",{name:"项目"})).toBeVisible();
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
  // Opening the current project refreshes it in place, without losing the working session.
  await row(page,a).getByRole("button",{name:"在当前标签页打开"}).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(aDraft).toHaveText("draft only in A");
  await expect(page.getByRole("button",{name:"移除附件 A-only.txt"})).toBeVisible();
  await openManager(page);
  await expect(row(page,a)).toContainText("当前 Tab");
  await expect(row(page,b)).toContainText("未启动");
  await expect(row(page,a)).toContainText(aPath);
  await expect(row(page,b)).toContainText(bPath);
  await page.getByRole("searchbox",{name:"搜索名称或路径"}).fill(bPath);
  await expect(row(page,a)).toHaveCount(0);
  await expect(row(page,b)).toBeVisible();
  await page.getByRole("searchbox",{name:"搜索名称或路径"}).fill("");
  await page.screenshot({path:testInfo.outputPath("project-control-panel-B.png")});
  await page.setViewportSize({width:360,height:780});
  await expect(row(page,b).getByRole("link",{name:"在新标签页打开"})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:testInfo.outputPath("project-control-panel-B-360.png")});
  await page.setViewportSize({width:1440,height:900});
  page.once("dialog",dialog=>dialog.dismiss());
  await row(page,b).getByRole("link",{name:"在当前标签页打开",exact:true}).click();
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
  const homeLink = page.getByRole("link", {name:"PiDone — 返回项目首页"});
  await page.locator(".session-trigger").click();
  await page.locator(".session-picker").getByRole("button",{name:"新建 Main 会话"}).click();
  await expect(aDraft).toHaveText("");
  await aDraft.fill("second session draft");
  const cancelDialog = page.waitForEvent("dialog");
  const cancelClick = homeLink.click();
  const cancelled = await cancelDialog;
  expect(cancelled.type()).toBe("confirm");
  expect(cancelled.message()).toContain("附件");
  await cancelled.dismiss();
  await cancelClick;
  expect(idOf(page)).toBe(a);
  await expect(aDraft).toHaveText("second session draft");
  await page.locator(".session-trigger").click();
  await page.locator(`button[data-session-id="${sharedSession}"]`).click();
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
  await row(page,b).getByRole("link",{name:"在当前标签页打开",exact:true}).click();
  await expect(page).toHaveURL(new RegExp("/projects/"+b+"$"));
  release();
  await expect(await chat(page)).toHaveText("draft only in B");
  await openManager(page);
  await row(page,a).getByRole("link",{name:"在当前标签页打开",exact:true}).click();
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
  // Text-only drafts must not trigger an attachment warning.
  const textDialogs: string[] = [];
  const textListener = (dialog: import('@playwright/test').Dialog) => { textDialogs.push(dialog.message()); void dialog.dismiss(); };
  page.on("dialog", textListener);
  await homeLink.click();
  await expect(page).toHaveURL(/\/$/);
  expect(textDialogs).toEqual([]);
  page.off("dialog", textListener);
  await page.goBack();
  await expect(aDraft).toHaveText("draft only in A");
  // Place the pending attachment in sharedSession, then leave it in the background.
  await page.getByLabel("选择附件",{exact:true}).setInputFiles({name:"pending.txt",mimeType:"text/plain",buffer:Buffer.from("pending")});
  await page.locator(".session-trigger").click();
  const sessionButtons = page.locator('.session-picker button[data-session-id]');
  const secondId = await sessionButtons.evaluateAll((buttons, shared) => buttons.map(b => b.getAttribute('data-session-id')).find(id => id !== shared), sharedSession);
  expect(secondId).toBeTruthy();
  await page.locator(`button[data-session-id="${secondId}"]`).click();
  await expect(aDraft).toHaveText("second session draft");
  const dialogs: {type:string; message:string}[] = [];
  let decision: "dismiss" | "accept" = "dismiss";
  page.on("dialog", dialog => { dialogs.push({type:dialog.type(), message:dialog.message()}); void dialog[decision](); });
  const writes: string[] = [];
  const collectWrite = (req: import('@playwright/test').Request) => { if (!["GET", "HEAD", "OPTIONS"].includes(req.method())) writes.push(req.method()+" "+new URL(req.url()).pathname); };
  page.on("request", collectWrite);
  const originalUrl = page.url();
  for (const options of [{modifiers:["ControlOrMeta"] as ("ControlOrMeta")[]}, {button:"middle" as const}]) {
    const opened=context.waitForEvent("page");
    await homeLink.click(options);
    const newPage=await opened;
    await expect(newPage).toHaveURL(/\/$/);
    await expect(aDraft).toHaveText("second session draft");
    expect(page.url()).toBe(originalUrl);
    expect(dialogs).toHaveLength(0);
    await newPage.close();
  }
  await homeLink.click();
  expect(dialogs).toHaveLength(1);
  expect(dialogs[0]).toMatchObject({type:"confirm"});
  expect(dialogs[0]!.message).toContain("附件");
  expect(page.url()).toBe(originalUrl);
  await expect(aDraft).toHaveText("second session draft");
  await expect(page.locator(".workbench-split")).toBeVisible();
  await page.locator(".session-trigger").click();
  await page.locator(`button[data-session-id="${sharedSession}"]`).click();
  await expect(aDraft).toHaveText("draft only in A");
  await expect(page.getByRole("button",{name:"移除附件 pending.txt"})).toBeVisible();
  await page.locator(".session-trigger").click();
  await page.locator(`button[data-session-id="${secondId}"]`).click();
  decision = "accept";
  await homeLink.click();
  await expect(page).toHaveURL(/\/$/);
  expect(dialogs).toHaveLength(2);
  expect(dialogs[1]!.type).toBe("confirm");
  expect(dialogs[1]!.message).toContain("附件");
  page.off("request", collectWrite);
  expect(writes.filter(w => /messages|upload|attachments|\/start|\/stop/.test(w))).toEqual([]);
  expect((await(await request.get(api(a)+"/tasks/"+at)).json()).status).toBe("running");
  expect((await(await request.get(api(a))).json()).status).toBe("running");
  await page.goBack();
  await expect(page).toHaveURL(new RegExp("/projects/"+a+"$"));
  await expect(page.getByRole("textbox",{name:"输入消息"})).toHaveText("second session draft");
  await page.locator(".session-trigger").click();
  await page.locator(`button[data-session-id="${sharedSession}"]`).click();
  await expect(page.getByRole("textbox",{name:"输入消息"})).toHaveText("draft only in A");
  await expect(page.getByRole("button",{name:"移除附件 pending.txt"})).toHaveCount(0);
  await openManager(page);
  await expect(row(page,a)).toContainText("执行中的任务");
  await row(page,a).getByRole("button",{name:"停止项目"}).click();
  const confirm=page.getByRole("dialog",{name:"停止项目 Runtime"});
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button",{name:"取消"}).click();
  expect((await(await request.get(api(a))).json()).status).toBe("running");
  await row(page,a).getByRole("button",{name:"停止项目"}).click();
  await confirm.getByRole("button",{name:"停止 Runtime"}).click();
  await expect(page.getByRole("heading",{name:"已停止",exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading",{name:"已停止",exact:true})).toBeVisible();
  await page.getByRole("link",{name:"PiDone — 返回项目首页"}).click();
  await expect(page).toHaveURL(/\/$/);
  expect((await(await request.get(api(a))).json()).status).toBe("stopped");
  await page.goBack();
  await expect(page.getByRole("heading",{name:"已停止",exact:true})).toBeVisible();
  expect((await(await request.get(api(b)+"/tasks/"+bt)).json()).status).toBe("running");
  await other.close();
  expect((await(await request.get(api(b))).json()).status).toBe("running");
  await page.getByRole("button",{name:"启动 Runtime",exact:true}).click();
  await expect(page.getByRole("navigation",{name:"工作区导航"})).toBeVisible();
  expect((await(await request.get(api(a)+"/tasks/"+at)).json()).status).toBe("paused");
  await request.post(api(a)+"/stop",{data:{confirmed:true}});
  await expect(page.getByRole("heading",{name:"已停止",exact:true})).toBeVisible();
  await openManager(page);await row(page,a).getByRole("button",{name:"更多操作"}).click();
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
  await openHomeAfterSkippingSetup(page);
  await page.getByRole("button",{name:"添加本地项目",exact:true}).click();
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
  await row(page, id).getByRole("button", { name: "在当前标签页打开", exact: true }).click();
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
  await openHomeAfterSkippingSetup(page, "Welcome to PiDone", "Set up later");
  await expect(page.getByRole("heading",{name:"Projects"})).toBeVisible();
  await page.getByRole("button",{name:"Add local project"}).click();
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
  await expect(page.getByRole("button",{name:"Add local project"})).toBeFocused();
});


test("home ledger dimensions, filtering and real row actions in both languages", async ({browser,request}, testInfo) => {
  const repos=await (await request.post("/__test/multi-project/repositories")).json() as {paths:string[]};
  const longRoot=join(repos.paths[0]!,"..","..","a-very-long-parent-directory-for-project-path-wrapping-and-identification");
  await mkdir(join(longRoot,"first"),{recursive:true});
  await mkdir(join(longRoot,"second"),{recursive:true});
  for (let i=0;i<2;i++) { const target=join(longRoot,i===0?"first":"second","same"); await rename(repos.paths[i]!,target); repos.paths[i]=target; }
  const extra=await (await request.post("/__test/multi-project/repositories")).json() as {paths:string[]};
  repos.paths.push(extra.paths[0]!);
  const projects:ProjectSummary[]=[];
  for (const path of repos.paths) { const response=await request.post("/api/projects",{data:{path}}); expect(response.ok()).toBe(true); projects.push(await response.json()); }
  for (const project of projects.slice(0,2)) expect((await request.post(api(project.id)+"/start",{data:{}})).ok()).toBe(true);
  expect((await request.post("/__test/multi-project/task",{data:{projectId:projects[0]!.id,title:"Home active task"}})).ok()).toBe(true);
  for (const lang of ["zh","en"]) {
    const context=await browser.newContext({viewport:{width:1280,height:900},hasTouch:true});
    await context.addInitScript(language=>{localStorage.setItem("pidone.language",language)},lang);
    const page=await context.newPage();
    await openHomeAfterSkippingSetup(page,lang==="en"?"Welcome to PiDone":"欢迎使用 PiDone",lang==="en"?"Set up later":"稍后设置");
    const toolbar=page.locator(".home-project-toolbar");
    await expect(row(page,projects[0]!.id)).toBeVisible();
    await expect.poll(async()=> (await (await request.get(api(projects[0]!.id))).json()).activeTasks).toBe(1);
    for (let i=0;i<3;i++) { await expect(row(page,projects[i]!.id)).toContainText(repos.paths[i]!); }
    await expect(row(page,projects[0]!.id).locator(".project-task-count")).toContainText("1");
    await expect(row(page,projects[1]!.id).locator(".project-task-count")).toContainText("0");
    await expect(row(page,projects[2]!.id).locator(".project-task-count")).toContainText("—");
    const open=row(page,projects[0]!.id).getByRole("link",{name:lang==="en"?"Open in this tab":"在当前标签页打开"});
    await page.keyboard.press("Tab");
    for (let i=0;i<30 && !(await open.evaluate(el=>el===document.activeElement));i++) await page.keyboard.press("Tab");
    await expect(open).toBeFocused();
    expect(await open.evaluate(el=>getComputedStyle(el,"::after").content)).toContain(lang==="en"?"Open in this tab":"在当前标签页打开");
    const dimensions=await toolbar.evaluate(el=>{const h=el.querySelector("h1")!, search=el.querySelector(".project-search")!, add=el.querySelector(".home-project-tools > .btn")!;return {toolbar:el.getBoundingClientRect().height,title:parseFloat(getComputedStyle(h).fontSize),search:search.getBoundingClientRect().height,add:add.getBoundingClientRect().height,padding:getComputedStyle(el).paddingTop}});
    expect(dimensions).toEqual({toolbar:48,title:16,search:32,add:32,padding:"8px"});
    await page.screenshot({path:testInfo.outputPath(`home-${lang}-desktop.png`)});
    await writeFile(testInfo.outputPath(`home-${lang}-dimensions.json`),JSON.stringify(dimensions,null,2));
    const search=page.getByRole("searchbox",{name:lang==="en"?"Search by name or path":"搜索名称或路径"});
    await search.fill(repos.paths[1]!); await expect(row(page,projects[0]!.id)).toHaveCount(0); await expect(row(page,projects[1]!.id)).toBeVisible();
    await search.fill("not-a-matching-repository"); await expect(page.locator(".project-empty")).toBeVisible();
    await page.getByRole("button",{name:lang==="en"?"Clear search":"清空搜索"}).click(); await expect(search).toBeFocused(); await expect(row(page,projects[0]!.id)).toBeVisible();
    await page.setViewportSize({width:360,height:780});
    expect(await toolbar.locator(".project-search").evaluate(el=>el.getBoundingClientRect().height)).toBe(36);
    expect(await toolbar.locator(".home-project-tools > .btn").evaluate(el=>el.getBoundingClientRect().height)).toBe(36);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:testInfo.outputPath(`home-${lang}-360.png`)});
    const more=row(page,projects[1]!.id).getByRole("button",{name:lang==="en"?"More actions":"更多操作"});
    await more.tap(); await page.getByRole("menuitem",{name:lang==="en"?"Remove from list":"从列表移除"}).click();
    await expect(page.getByRole("dialog",{name:lang==="en"?"Remove this project from the list?":"从列表移除此项目？"})).toContainText(repos.paths[1]!);
    await page.getByRole("button",{name:lang==="en"?"Cancel":"取消",exact:true}).click();
    await expect(more).toBeFocused();
    await page.setViewportSize({width:1280,height:900});
    await open.click();
    await expect(page).toHaveURL(new RegExp('/projects/'+projects[0]!.id));
    const entry=page.getByRole('button',{name:lang==='en'?/Open project control panel/:/打开项目控制面板/});
    await entry.click();
    const dialog=page.getByRole('dialog',{name:lang==='en'?'Project control panel':'项目控制面板',exact:true});
    const bar=dialog.locator('.home-project-toolbar');
    await expect(dialog.locator('.project-table-heading span')).toHaveCount(4);
    expect(await dialog.evaluate(el=>el.getBoundingClientRect().width)).toBe(850);
    expect(await bar.evaluate(el=>el.getBoundingClientRect().height)).toBe(48);
    await expect(dialog.locator('.project-current-tag')).toHaveCount(1);
    await expect(row(page,projects[0]!.id).locator('.project-row-path')).toContainText(repos.paths[0]!);
    const panelSearch=dialog.getByRole('searchbox');
    const totals=await bar.locator('.home-project-summary').innerText();
    await panelSearch.fill(repos.paths[1]!);
    await expect(dialog.locator('.project-table-row')).toHaveCount(1);
    expect(await bar.locator('.home-project-summary').innerText()).toBe(totals);
    await dialog.getByRole('button',{name:lang==='en'?'Clear search':'清空搜索'}).click();
    await expect(panelSearch).toBeFocused();
    const switcherDimensions: Record<string, unknown> = {};
    switcherDimensions.desktop = {dialog: await dialog.boundingBox(), toolbar: await bar.boundingBox()};
    await page.screenshot({path:testInfo.outputPath(`switcher-${lang}-desktop.png`)});
    for(const width of [360,390]) {
      await page.setViewportSize({width,height:780});
      expect(await bar.locator('.project-search').evaluate(el=>el.getBoundingClientRect().height)).toBe(36);
      expect(await bar.locator('.home-project-tools > .btn').evaluate(el=>el.getBoundingClientRect().height)).toBe(36);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
      switcherDimensions[String(width)] = {dialog: await dialog.boundingBox(), toolbar: await bar.boundingBox(), search: await bar.locator('.project-search').boundingBox(), add: await bar.locator('.home-project-tools > .btn').boundingBox()};
      await page.screenshot({path:testInfo.outputPath(`switcher-${lang}-${width}.png`)});
    }
    await writeFile(testInfo.outputPath(`switcher-${lang}-dimensions.json`),JSON.stringify(switcherDimensions,null,2));
    await page.keyboard.press('Escape');
    await expect(entry).toBeFocused();
    await context.close();
  }
  await request.post(api(projects[0]!.id)+"/stop",{data:{confirmed:true}});
  await request.post(api(projects[1]!.id)+"/stop",{data:{confirmed:true}});
});


test("switcher reads loading failure retry empty and filters without losing its context", async ({page,request}) => {
  const repos=await (await request.post("/__test/multi-project/repositories")).json() as {paths:string[]};
  const projects: ProjectSummary[]=[];
  for (const path of repos.paths) projects.push(await (await request.post("/api/projects",{data:{path}})).json());
  await page.goto("/projects/"+projects[0]!.id);
  await expect(page.getByRole("navigation",{name:"工作区导航"})).toBeVisible();
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve});
  let mode: "failure"|"empty"|"real"="failure";
  await page.route("**/api/projects",async route=>{
    if(route.request().method()!=="GET") return route.continue();
    if(mode==="failure") { await gate; return route.fulfill({status:503,json:{error:"test read failure"}}); }
    if(mode==="empty") return route.fulfill({json:[]});
    return route.continue();
  });
  await openManager(page);
  await expect(panel(page).getByRole("status")).toContainText("正在读取项目");
  release();
  await expect(panel(page).getByRole("alert")).toContainText("无法读取项目列表");
  mode="empty";
  await panel(page).getByRole("button",{name:"重试"}).click();
  await expect(panel(page).getByText("还没有项目。添加一个本机 Git 仓库开始。")).toBeVisible();
  mode="real";
  await expect(row(page,projects[0]!.id)).toBeVisible({timeout:10000});
  const search=panel(page).getByRole("searchbox");
  await search.fill("same");
  await expect(row(page,projects[0]!.id)).toBeVisible();
  await expect(row(page,projects[1]!.id)).toBeVisible();
  await search.fill(repos.paths[1]!);
  await expect(row(page,projects[0]!.id)).toHaveCount(0);
  await expect(row(page,projects[1]!.id)).toBeVisible();
  await search.fill("no-such-repository");
  await expect(panel(page).getByText("没有匹配的项目")).toBeVisible();
  await panel(page).getByRole("button",{name:"清空搜索"}).click();
  await expect(row(page,projects[0]!.id)).toBeVisible();
  await expect(row(page,projects[1]!.id)).toBeVisible();
  await page.route("**"+api(projects[0]!.id)+"/start",route=>route.fulfill({status:500,json:{error:"start failure"}}),{times:1});
  await row(page,projects[0]!.id).getByRole("button",{name:"在当前标签页打开"}).click();
  await expect(panel(page)).toBeVisible();
  await expect(row(page,projects[0]!.id).getByRole("alert")).toBeVisible();
  expect(idOf(page)).toBe(projects[0]!.id);
});

test("switcher lifecycle updates another tab and removal requires separate confirmation", async ({page,context,request}) => {
  test.setTimeout(90000);
  const repos=await (await request.post("/__test/multi-project/repositories")).json() as {paths:string[]};
  const projects: ProjectSummary[]=[];
  for (const path of repos.paths) projects.push(await (await request.post("/api/projects",{data:{path}})).json());
  const [a,b]=projects as [ProjectSummary,ProjectSummary];
  await page.goto("/projects/"+a.id);
  await expect(page.getByRole("navigation",{name:"工作区导航"})).toBeVisible();
  const other=await context.newPage();
  await other.goto("/projects/"+a.id);
  await expect(other.getByRole("navigation",{name:"工作区导航"})).toBeVisible();
  await openManager(page); await openManager(other);
  await row(page,b.id).getByRole("button",{name:"启动项目"}).click();
  await expect(row(other,b.id)).toContainText("运行中",{timeout:15000});
  expect(idOf(page)).toBe(a.id); expect(idOf(other)).toBe(a.id);
  await row(page,b.id).getByRole("button",{name:"更多操作"}).click();
  await page.getByRole("menuitem",{name:"移除登记"}).click();
  const remove=page.getByRole("dialog",{name:"移除项目登记"});
  await expect(remove).toContainText("请先停止此项目 Runtime");
  await remove.getByRole("button",{name:"停止 Runtime"}).click();
  const stop=page.getByRole("dialog",{name:"停止项目 Runtime"});
  await stop.getByRole("button",{name:"取消"}).click();
  expect((await (await request.get(api(b.id))).json()).status).toBe("running");
  await row(page,b.id).getByRole("button",{name:"更多操作"}).click();
  await page.getByRole("menuitem",{name:"移除登记"}).click();
  await remove.getByRole("button",{name:"停止 Runtime"}).click();
  await stop.getByRole("button",{name:"停止 Runtime"}).click();
  await expect(row(other,b.id)).toContainText("已停止",{timeout:15000});
  expect((await request.get(api(b.id))).status()).toBe(200);
  expect(idOf(page)).toBe(a.id); expect(idOf(other)).toBe(a.id);
  await row(page,b.id).getByRole("button",{name:"更多操作"}).click();
  await page.getByRole("menuitem",{name:"移除登记"}).click();
  await remove.getByRole("button",{name:"取消"}).click();
  expect((await request.get(api(b.id))).status()).toBe(200);
  await row(page,b.id).getByRole("button",{name:"更多操作"}).click();
  await page.getByRole("menuitem",{name:"移除登记"}).click();
  await remove.getByRole("button",{name:"移除登记"}).click();
  await expect.poll(async()=> (await request.get(api(b.id))).status()).toBe(404);
  await expect(row(other,b.id)).toHaveCount(0,{timeout:15000});
  expect((await request.post("/api/projects",{data:{path:repos.paths[1]}})).ok()).toBe(true);
  await other.close();
});
