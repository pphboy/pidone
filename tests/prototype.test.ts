import { expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { Store } from "../src/server/store.js";
import { Runtime } from "../src/server/runtime.js";
import { loadSettings } from "../src/server/config.js";
import { controlledFactory, invoke, waitFor, type Behavior } from "./fakes.js";
import { tempDir, testConfig, reviewedProposalFixture, gitProject } from "./helpers.js";
import type { Goal } from "../src/shared/contracts.js";
import type { PrototypeReference } from "../src/shared/prototype.js";
import { buildFixtureServer as buildServer } from "./project-server.js";
import { attachFixtureRuntime as registerRuntimeRoutes } from "./project-server.js";

const goal = {
  title: "Goal",
  goal: "Implement the chosen behavior",
  criteria: ["Click the avatar"],
};
async function fixture(behavior: Behavior = async () => "") {
  const config = testConfig(await gitProject(), await tempDir(), 4310);
  await loadSettings(config);
  const dbPath = join(config.dataDir, "test.sqlite");
  const store = new Store(dbPath);
  const controlled = controlledFactory(config, store, behavior);
  const runtime = new Runtime(config, store, controlled.factory);
  vi.spyOn(runtime.engineering, "prepareWorkspace").mockResolvedValue({
    workspace: {
      worktree: config.project,
      baseSha: "base",
      baseBranch: "main",
    },
  });
  vi.spyOn(runtime.engineering, "prepare").mockImplementation(async (task) =>
    store.patchTask(task.id, { changeRoot: join(config.project, "change") }),
  );
  vi.spyOn(runtime.engineering, "requirePlan").mockResolvedValue();
  const session = store.sessions()[0]!.id;
  const app = await buildServer(config, store, { logger: false });
  registerRuntimeRoutes(app, runtime);
  const prepare = (slug: string) => {
    const { refs, frozen } = store.prototypeSources(session);
    return runtime.prototypeFiles.prepare(
      session,
      slug,
      slug,
      [...refs.values()],
      frozen,
      false,
    );
  };
  async function draft(slug: string) {
    const { prototype, writeDirectory } = prepare(slug);
    await writeFile(
      join(writeDirectory, "index.html"),
      "<!-- Prototype: " +
        slug +
        '\nTask: 待关联\nChanges: test\nScope: fixture\n-->\n<!doctype html><link rel="stylesheet" href="style.css"><button>Run</button><script src="app.js"></script>',
    );
    await writeFile(join(writeDirectory, "style.css"), "button {color: red}");
    await writeFile(
      join(writeDirectory, "app.js"),
      "function show" + slug + '(){return "private implementation detail";}',
    );
    return prototype;
  }
  const publish = (
    refs: PrototypeReference[],
    messageId?: string,
    review = false,
  ) =>
    store.publishPreview(
      session,
      {
        title: "Options",
        messageId,
        review,
        variants: refs.map((ref) => ({
          id: ref.title,
          label: ref.title,
          prototype: ref,
          format: "html",
        })),
      },
      undefined,
      runtime.prototypeFiles,
    );
  return {
    config,
    store,
    runtime,
    session,
    dbPath,
    controlled,
    app,
    prepare,
    draft,
    publish,
    close: async () => {
      await runtime.close();
      await app.close();
      store.close();
    },
  };
}

it("publishes atomic edits, freezes reviewed versions and only exports authorized files", async () => {
  const f = await fixture();
  try {
    f.runtime.factory.modelSettingsStore.save({
      protocol: "anthropic", baseUrl: "http://127.0.0.1:9", modelId: "test", apiKey: "a", expectedRevision: 0,
    });
    const a = await f.draft("avatar"),
      b = await f.draft("log");
    const card = await f.publish([a, b]);
    expect(card.defaultVariantId).toBe("avatar");
    expect(JSON.stringify(card)).not.toContain("private implementation detail");
    const editing = f.prepare("log");
    expect(editing.prototype.path).toBe(b.path);
    await writeFile(
      join(editing.writeDirectory, "style.css"),
      "button {color: blue}",
    );
    await writeFile(join(editing.writeDirectory, "other.txt"), "unrelated");
    await expect(f.publish([b], card.messageId)).rejects.toThrow();
    expect(
      await readFile(join(f.config.dataDir, b.path, "style.css"), "utf8"),
    ).toContain("red");
    await rm(join(editing.writeDirectory, "other.txt"));
    await f.publish([a, b], card.messageId, true);
    expect(f.prepare("log").prototype.path).toMatch(/log-v2\/$/);
    const url = "/api/projects/P-000000000001/prototypes/sessions/" + f.session + "/log-v1";
    const get = (path: string) =>
      f.app.inject({ url: path, headers: { host: "127.0.0.1:4310" } });
    expect((await get(url + "/source/style.css")).json().text).toContain(
      "blue",
    );
    const html = await get(url + "/files/index.html");
    expect(html.headers["content-security-policy"]).toContain(
      "sandbox allow-scripts",
    );
    expect(html.body).toContain("piPreview");
    const zip = unzipSync((await get(url + "/archive")).rawPayload);
    expect(Object.keys(zip).sort()).toEqual([
      "log-v1/app.js",
      "log-v1/index.html",
      "log-v1/style.css",
    ]);
    expect(Buffer.from(zip["log-v1/index.html"]!).toString()).not.toContain(
      "piPreview",
    );
    expect(
      (
        await get(
          url.replace(f.session, f.store.createSession("Other").id) + "/info",
        )
      ).statusCode,
    ).toBe(404);
    await rename(
      join(f.config.dataDir, b.path),
      join(f.config.dataDir, "moved"),
    );
    for (const endpoint of ["info", "archive", "files/index.html"])
      expect((await get(url + "/" + endpoint)).statusCode).toBe(404);
    const reopened = new Store(f.dbPath);
    try {
      expect(
        reopened.visualPreview(f.session, card.messageId).variants[1]
          ?.prototype,
      ).toEqual(b);
    } finally {
      reopened.close();
    }
  } finally {
    await f.close();
  }
});

it("admits opaque sandbox reads only for referenced prototype subresources", async () => {
  const f = await fixture();
  try {
    const ref = await f.draft("sandbox");
    const assets = join(f.prepare("sandbox").writeDirectory, "assets", "icons");
    await mkdir(assets, { recursive: true });
    await writeFile(join(assets, "图 标.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    await f.publish([ref]);
    const base = `/api/projects/P-000000000001/prototypes/sessions/${f.session}/sandbox-v1`;
    const headers = { host: "127.0.0.1:4310", origin: "null" };

    for (const [file, type] of [
      ["style.css", "text/css"],
      ["app.js", "text/javascript"],
      [`assets/icons/${encodeURIComponent("图 标.svg")}`, "image/svg+xml"],
    ] as const) {
      const url = `${base}/files/${file}?reload=1`;
      const get = await f.app.inject({ url, headers });
      expect(get.statusCode).toBe(200);
      expect(get.headers["content-type"]).toContain(type);
      expect(get.headers["access-control-allow-origin"]).toBeUndefined();
      const head = await f.app.inject({ method: "HEAD", url, headers });
      expect(head.statusCode).toBe(200);
      expect(head.body).toBe("");
    }

    for (const suffix of ["info", "source/style.css", "archive", "files/index.html", "files/notes.txt"]) {
      const response = await f.app.inject({ url: `${base}/${suffix}`, headers });
      expect(response.statusCode).toBe(403);
      expect(response.json().code).toBe("INVALID_ORIGIN");
    }
    const url = `${base}/files/app.js`;
    for (const request of [
      { url, headers: { ...headers, host: "untrusted.example" } },
      { url, headers: { ...headers, origin: "https://untrusted.example" } },
      { method: "POST" as const, url, headers },
    ]) expect((await f.app.inject(request)).statusCode).toBe(403);

    const other = f.store.createSession("Other").id;
    for (const missingUrl of [
      url.replace(f.session, other),
      `${base}/files/assets/missing.png`,
    ]) expect((await f.app.inject({ url: missingUrl, headers })).statusCode).toBe(404);
  } finally {
    await f.close();
  }
});

it("moves only log on successful confirmation, rolls back failed writes and delivers the actual directory to a fresh Worker", async () => {
  let source = "";
  const f = await fixture(async (actor, text, signal) => {
    if (actor.role === "taskLead" && !text.includes("goal_update")) {
      await invoke(
        actor,
        "delegate_worker",
        { name: "Coder", objective: "Review the input", assignment: "Read the input", thinkingLevel: "low" },
        signal,
      );
    } else if (actor.role === "worker") {
      source = await readFile(
        join(JSON.parse(text).scope.prototypes[0].path, "app.js"),
        "utf8",
      );
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    }
    return "";
  });
  try {
    const a = await f.draft("avatar"),
      b = await f.draft("log");
    const card = await f.publish([a, b]);
    expect(() =>
      f.runtime.proposal(f.store.createSession("Other").id, {
        ...goal,
        prototypes: [b],
      }),
    ).toThrow();
    const reject = await reviewedProposalFixture(f.runtime, f.session, { ...goal, prototypes: [b] });
    await f.runtime.confirm(f.session, reject.proposalId, "reject");
    expect(f.store.listTasks()).toHaveLength(0);
    const proposal = await reviewedProposalFixture(f.runtime, f.session, {
      ...goal,
      prototypes: [b],
    });
    const taskId = "T-" + f.store.session(f.session).pendingProposal!.review!.changeName;
    const target = join(
      f.config.dataDir,
      "tasks",
      taskId,
      "attachments",
      "log-v1",
    );
    const old = join(f.config.dataDir, b.path);
    const fail = vi
      .spyOn(f.store, "insertConfirmedTask")
      .mockImplementationOnce(() => {
        throw new Error("simulated write failure");
      });
    await expect(
      f.runtime.confirm(f.session, proposal.proposalId),
    ).rejects.toThrow("simulated");
    expect(await readFile(join(old, "index.html"), "utf8")).toContain(
      "Task: 待关联",
    );
    expect(existsSync(target)).toBe(false);
    fail.mockRestore();
    await f.runtime.confirm(f.session, proposal.proposalId);
    await expect(
      f.runtime.confirm(f.session, proposal.proposalId),
    ).rejects.toThrow();
    await waitFor(() => source.includes("showlog"));
    const worker = f.controlled.runs.find((r) => r.input.role === "worker")!;
    expect(worker.text).not.toContain("private implementation detail");
    expect(worker.text).not.toContain("avatar-v1");
    expect(existsSync(old)).toBe(false);
    expect(existsSync(join(f.config.dataDir, a.path))).toBe(true);
    expect(await readFile(join(target, "index.html"), "utf8")).toContain(
      "Task: " + taskId,
    );
    const adopted = f.store.task(taskId).prototypes![0]!;
    expect(f.store.visualPreview(f.session,card.messageId).defaultVariantId).toBe("log");
    expect(
      f.store.visualPreview(f.session, card.messageId).variants[1]!.prototype,
    ).toEqual(adopted);
    expect(
      f.store
        .messages(f.session)
        .find((m) => m.proposal?.id === proposal.proposalId)?.proposal
        ?.prototypes,
    ).toEqual([adopted]);
    f.runtime.proposal(f.session, { ...goal, title: "Unrelated" });
    expect(
      f.store.session(f.session).pendingProposal?.prototypes,
    ).toBeUndefined();
    f.runtime.proposal(f.session, goal, { taskId, baseRevision: 1 });
    expect(f.store.session(f.session).pendingProposal?.prototypes).toEqual([
      adopted,
    ]);
    const later = await f.draft("log");
    expect(later.path).toMatch(/log-v2\/$/);
    await f.publish([later], card.messageId);
    const reopened = new Store(f.dbPath);
    try {
      expect(reopened.task(taskId).prototypes).toEqual([adopted]);
    } finally {
      reopened.close();
    }
  } finally {
    await f.close();
  }
});

it("preserves an adopted version until the revised goal and its planning artifacts succeed", async () => {
  let planned = 0;
  const f = await fixture(async (actor, _text, signal) => {
    if (actor.name.includes("目标更新")) {
      planned++;
      await invoke(
        actor,
        "complete_plan_update",
        { summary: "Updated" },
        signal,
      );
    }
    return "";
  });
  try {
    vi.spyOn(
      f.runtime as unknown as { schedule(): void },
      "schedule",
    ).mockImplementation(() => {});
    const first = await f.draft("log"),
      card = await f.publish([first]);
    const { proposalId } = await reviewedProposalFixture(f.runtime, f.session, {
      ...goal,
      prototypes: [first],
    });
    await f.runtime.confirm(f.session, proposalId);
    const task = f.store.listTasks()[0]!,
      v1 = task.prototypes![0]!;
    const changeRoot = join(
      f.config.project,
      "openspec",
      "changes",
      task.changeName,
    );
    await mkdir(changeRoot, { recursive: true });
    f.store.patchTask(task.id, { status: "paused", changeRoot });
    const v2 = await f.draft("log");
    await f.publish([v2], card.messageId);
    vi.spyOn(f.runtime.engineering, "planContent").mockImplementation(
      async () => String(planned),
    );
    vi.spyOn(f.runtime.engineering, "refresh").mockImplementation(async () =>
      f.store.task(task.id),
    );
    const cli = vi
      .spyOn(f.runtime.engineering, "cli")
      .mockRejectedValueOnce(new Error("plan verification failed"))
      .mockResolvedValue("{}");
    const next = { ...goal, title: "Updated", prototypes: [v2] };
    await expect(
      f.runtime.changeGoal(f.session, task.id, 1, next),
    ).rejects.toThrow("plan verification failed");
    expect(f.store.task(task.id).prototypes).toEqual([v1]);
    expect(existsSync(join(f.config.dataDir, v2.path))).toBe(true);
    const accepted = f.runtime.proposal(f.session, next, {
      taskId: task.id,
      baseRevision: 1,
    });
    await f.runtime.confirm(f.session, accepted.proposalId);
    await waitFor(() => f.store.task(task.id).goalRevision === 2);
    expect(cli).toHaveBeenCalled();
    expect(f.store.task(task.id).prototypes?.[0]?.path).toMatch(
      /tasks\/T-.*\/log-v2\/$/,
    );
    expect(existsSync(join(f.config.dataDir, v1.path, "index.html"))).toBe(
      true,
    );
    const db = new Store(f.dbPath);
    try {
      expect(db.task(task.id).prototypes).toEqual(
        f.store.task(task.id).prototypes,
      );
    } finally {
      db.close();
    }
  } finally {
    await f.close();
  }
});

it("keeps an unrelated prototype out of the Task input and does not treat it as delivery evidence", async () => {
  let finishRefused = false;
  const f = await fixture(async (actor, _text, signal) => {
    if (actor.role === "taskLead" && !finishRefused) {
      await expect(invoke(actor, "finish_task", { summary: "No delivery submitted" }, signal))
        .rejects.toMatchObject({ code: "DELIVERY_NOT_READY" });
      finishRefused = true;
    }
    return "";
  });
  try {
    const ref = await f.draft("log");
    await f.publish([ref]);
    const read = vi.spyOn(f.runtime.prototypeFiles, "read");
    const { proposalId } = await reviewedProposalFixture(f.runtime, f.session, goal);
    const id = "T-" + f.store.session(f.session).pendingProposal!.review!.changeName;
    await f.runtime.confirm(f.session, proposalId);
    await waitFor(() => finishRefused);
    await f.runtime.pause(id, "Fixture inspection finished");
    expect(read).not.toHaveBeenCalled();
    expect(existsSync(join(f.config.dataDir, "tasks", id, "attachments"))).toBe(false);
    const leads = f.controlled.runs.filter((r) => r.input.role === "taskLead");
    expect(leads.filter(run => JSON.parse(run.text).event === "task_start")).toHaveLength(1);
    expect(leads.every(run => !run.text.includes("prototypes"))).toBe(true);
    expect(f.store.task(id)).toMatchObject({ result: null, mergeSha: null, verification: "web" });
    expect(f.store.deliveryList(id)).toEqual({ currentRevision: null, versions: [] });
  } finally {
    await f.close();
  }
});

it("restores a draft after restart if its directory moved before its SQLite confirmation committed", async () => {
  const f = await fixture();
  try {
    const ref = await f.draft("log");
    await f.publish([ref]);
    const { proposalId } = await reviewedProposalFixture(f.runtime, f.session, {
      ...goal,
      prototypes: [ref],
    });
    const pending = f.store.session(f.session).pendingProposal!;
    const { FileMoves } = await import("../src/server/prototype-files.js");
    await writeFile(join(f.config.dataDir, ref.path, "style.css"), "p { color: green }");
    const { target } = f.runtime.prototypeFiles.attach(
      ref,
      "T-" + f.store.session(f.session).pendingProposal!.review!.changeName,
      pending.prototypeDigests![ref.path],
      new FileMoves(),
    );
    expect(existsSync(join(f.config.dataDir, ref.path))).toBe(false);
    const db = new Store(f.dbPath);
    try {
      db.recoverPrototypeMoves(f.runtime.prototypeFiles);
      expect(db.listTasks()).toHaveLength(0);
      expect(existsSync(join(f.config.dataDir, target.path))).toBe(false);
      expect(
        await readFile(join(f.config.dataDir, ref.path, "index.html"), "utf8"),
      ).toContain("Task: 待关联");
      db.recoverPrototypeMoves(f.runtime.prototypeFiles);
      expect(db.session(f.session).pendingProposal?.id).toBe(proposalId);
    } finally {
      db.close();
    }
  } finally {
    await f.close();
  }
});

it("starts from the goal card's attachment list and identifies a missing attachment before starting", async () => {
  const f = await fixture();
  try {
    vi.spyOn(f.runtime as unknown as {schedule(): void}, "schedule").mockImplementation(() => {});
    const item = await f.draft("log");
    await f.publish([item]);
    const history = vi.spyOn(f.store, "prototypeSources");
    const {proposalId} = await reviewedProposalFixture(f.runtime, f.session, {...goal, prototypes: [item]});
    const original = join(f.config.dataDir, item.path);
    const moved = join(f.config.dataDir, "unavailable-draft");
    await rename(original, moved);
    const confirm = () => f.app.inject({
      method: "POST", url: "/api/projects/P-000000000001/sessions/" + f.session + "/confirm",
      headers: {host: "127.0.0.1:4310"}, payload: {proposalId, action: "confirm"},
    });
    const failed = await confirm();
    expect(failed.statusCode).toBe(404);
    expect(failed.json()).toMatchObject({code: "ATTACHMENT_UNAVAILABLE", message: expect.stringContaining(item.title)});
    expect(f.store.session(f.session).pendingProposal?.id).toBe(proposalId);
    expect(f.store.listTasks()).toHaveLength(0);

    await rename(moved, original);
    const style = join(original,"style.css");
    const reviewedStyle = await readFile(style);
    const reviewedGet = (suffix: string, origin = "http://127.0.0.1:4310") => f.app.inject({
      method: "GET", url: `/api/projects/P-000000000001/prototypes/reviews/${f.session}/${proposalId}-0/${suffix}`,
      headers: {host: "127.0.0.1:4310", origin},
    });
    expect((await reviewedGet("files/style.css", "null")).body).toBe(reviewedStyle.toString());
    expect((await reviewedGet("info", "null")).statusCode).toBe(403);
    expect((await reviewedGet("files/index.html", "null")).statusCode).toBe(403);
    await writeFile(style, "button {color: green}");
    for (const suffix of ["info", "source/style.css", "files/index.html", "files/style.css", "archive"])
      expect((await reviewedGet(suffix)).json()).toMatchObject({code: "PROPOSAL_CHANGED"});
    expect((await confirm()).json()).toMatchObject({code: "PROPOSAL_CHANGED"});
    await writeFile(style, reviewedStyle);
    expect((await confirm()).statusCode).toBe(202);
    const [task] = f.store.listTasks();
    const attached = task?.prototypes?.[0];
    expect(attached?.title).toBe(item.title);
    expect(await readFile(join(f.config.dataDir, attached!.path, "style.css"))).toEqual(reviewedStyle);
    expect((await reviewedGet("files/style.css", "null")).body).toBe(reviewedStyle.toString());
    expect(history).not.toHaveBeenCalled();
  } finally { await f.close(); }
});

it("recovers a moved prototype using the exact newer proposal identity, with legacy fallback", async () => {
  const f = await fixture();
  try {
    const ref = await f.draft("recovery");
    await f.publish([ref]);
    const { questionId } = f.runtime.reviewTaskScope(f.session, goal.goal);
    f.store.answerQuestion(f.session, questionId, "按此范围拟提案");
    const draft = await f.runtime.prepareTaskPlan(f.session, questionId, "recover-prototype-ownership");
    const { writeFixturePlan } = await import("./helpers.js");
    await writeFixturePlan(draft.writeDirectory);
    const first = await f.runtime.publishTaskProposal(f.session, { ...goal, prototypes: [ref] }, questionId, draft.changeName);
    const second = await f.runtime.publishTaskProposal(f.session, { ...goal, title: "Newer", prototypes: [ref] }, questionId, draft.changeName);
    expect(second.proposalId).not.toBe(first.proposalId);
    const pending = f.store.session(f.session).pendingProposal!;
    const taskId = `T-${draft.changeName}`;
    expect(taskId.length).toBeGreaterThan(30);
    const { FileMoves } = await import("../src/server/prototype-files.js");
    const moved = f.runtime.prototypeFiles.attach(ref, taskId, pending.prototypeDigests![ref.path], new FileMoves());
    expect(moved.target.path).toContain(`tasks/${taskId}/`);
    const db = new Store(f.dbPath);
    try {
      db.recoverPrototypeMoves(f.runtime.prototypeFiles);
      expect(existsSync(join(f.config.dataDir, ref.path))).toBe(true);
      expect(existsSync(join(f.config.dataDir, moved.target.path))).toBe(false);
      expect(db.session(f.session).pendingProposal?.id).toBe(second.proposalId);
    } finally { db.close(); }
    const legacy = f.runtime.proposal(f.session, { ...goal, prototypes: [ref] });
    const legacyPending = f.store.session(f.session).pendingProposal!;
    expect(legacyPending.review).toBeUndefined();
    const legacyId = `T-${legacy.proposalId.slice(2)}`;
    const oldMove = f.runtime.prototypeFiles.attach(ref, legacyId, legacyPending.prototypeDigests![ref.path], new FileMoves());
    const reopened = new Store(f.dbPath);
    try {
      reopened.recoverPrototypeMoves(f.runtime.prototypeFiles);
      expect(existsSync(join(f.config.dataDir, ref.path))).toBe(true);
      expect(existsSync(join(f.config.dataDir, oldMove.target.path))).toBe(false);
      expect(reopened.session(f.session).pendingProposal?.id).toBe(legacy.proposalId);
    } finally { reopened.close(); }
  } finally { await f.close(); }
});

it("keeps a superseded review bound to its original prototype after later adoption", async () => {
  const f = await fixture();
  try {
    const ref = await f.draft("log");
    await f.publish([ref]);
    const first = await reviewedProposalFixture(f.runtime, f.session, {...goal, prototypes: [ref]});
    await writeFile(join(f.config.dataDir, ref.path, "style.css"), "button {color: green}");
    const later = await reviewedProposalFixture(f.runtime, f.session, {...goal, prototypes: [ref]});
    await f.runtime.confirm(f.session, later.proposalId);
    const read = (session: string, proposalId: string, slot = 0) => f.app.inject({
      method: "GET", url: `/api/projects/P-000000000001/prototypes/reviews/${session}/${proposalId}-${slot}/source/style.css`,
      headers: {host: "127.0.0.1:4310"},
    });
    expect((await read(f.session, later.proposalId)).json().text).toBe("button {color: green}");
    expect((await read(f.session, first.proposalId)).json()).toMatchObject({code: "PROPOSAL_CHANGED"});
    expect((await read(f.session, later.proposalId, 1)).statusCode).toBe(404);
    expect((await read(f.store.createSession("Other").id, later.proposalId)).statusCode).toBe(404);
  } finally { await f.close(); }
});

it("rechecks a mixed card after workspace preparation and retries without starting an incomplete task", async () => {
  const f = await fixture();
  try {
    const ref = await f.draft("log");
    await f.publish([ref]);
    const sent = await f.app.inject({
      method: "POST", url: "/api/projects/P-000000000001/sessions/" + f.session + "/messages",
      headers: {host: "127.0.0.1:4310"},
      payload: {attachments: [{name: "requirements.txt", mimeType: "text/plain", data: Buffer.from("example").toString("base64")}]},
    });
    const file = sent.json().message.attachments[0];
    const {proposalId} = await reviewedProposalFixture(f.runtime, f.session, {...goal, attachmentIds: [file.id], prototypes: [ref]});
    const original = join(f.config.dataDir, "attachments", file.id);
    const discard = vi.fn(async () => {});
    vi.mocked(f.runtime.engineering.prepareWorkspace).mockImplementationOnce(async () => {
      await rename(original, original + ".moved");
      return {workspace: {worktree: f.config.project, baseSha: "base", baseBranch: "main"}, discard};
    });
    await expect(f.runtime.confirm(f.session, proposalId)).rejects.toMatchObject({
      code: "ATTACHMENT_UNAVAILABLE", message: file.name,
    });
    expect(discard).toHaveBeenCalledOnce();
    expect(f.store.listTasks()).toHaveLength(0);
    expect(f.controlled.inputs.some(input => input.role !== "main")).toBe(false);
    expect(f.store.session(f.session).pendingProposal?.id).toBe(proposalId);
    expect(existsSync(join(f.config.dataDir, ref.path, "index.html"))).toBe(true);

    await rename(original + ".moved", original);
    await f.runtime.confirm(f.session, proposalId);
    const [task] = f.store.listTasks();
    expect(task?.attachmentIds).toEqual([file.id]);
    expect(task?.prototypes?.[0]?.title).toBe(ref.title);
  } finally { await f.close(); }
});

async function pausedTaskForPlanning(f: Awaited<ReturnType<typeof fixture>>, getPlan: () => string) {
  vi.spyOn(f.runtime as unknown as {schedule(): void}, "schedule").mockImplementation(() => {});
  const first = await reviewedProposalFixture(f.runtime, f.session, goal);
  await f.runtime.confirm(f.session, first.proposalId);
  const task = f.store.listTasks()[0]!;
  const changeRoot = join(f.config.project, "openspec", "changes", task.changeName);
  await mkdir(changeRoot, {recursive: true});
  f.store.patchTask(task.id, {status: "paused", changeRoot});
  vi.spyOn(f.runtime.engineering, "planContent").mockImplementation(async () => getPlan());
  vi.spyOn(f.runtime.engineering, "refresh").mockImplementation(async () => f.store.task(task.id));
  vi.spyOn(f.runtime.engineering, "cli").mockResolvedValue("{}");
  return task;
}

it.each(["retry", "modified plan", "new pending goal", "new rejected goal"] as const)(
  "keeps the appropriate goal card when a prototype disappears during planning (%s)", async (scenario) => {
    let plan = "original";
    let started!: () => void;
    const planning = new Promise<void>(resolve => { started = resolve; });
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const f = await fixture(async (actor, _text, signal) => {
      if (actor.name.includes("目标更新")) {
        if (plan === "original") plan = "updated";
        started();
        await gate;
        await invoke(actor, "complete_plan_update", {summary: "Updated"}, signal);
      }
      return "";
    });
    try {
      const task = await pausedTaskForPlanning(f, () => plan);

      const ref = await f.draft("selected");
      await f.publish([ref]);
      const update = f.runtime.proposal(f.session, {...goal, title: "Revised", prototypes: [ref]},
        {taskId: task.id, baseRevision: task.goalRevision});
      await f.runtime.confirm(f.session, update.proposalId);
      await planning;
      const entry = join(f.config.dataDir, ref.path, "index.html");
      await rename(entry, entry + ".moved");
      let newer: string | undefined;
      if (scenario === "new pending goal" || scenario === "new rejected goal") {
        newer = f.runtime.proposal(f.session, {...goal, title: "Later request"}).proposalId;
        if (scenario === "new rejected goal") await f.runtime.confirm(f.session, newer, "reject");
      }
      finish();
      await waitFor(() => !!f.store.task(task.id).pauseReason?.includes(ref.title));
      expect(f.store.task(task.id)).toMatchObject({status: "paused", goalRevision: task.goalRevision, title: task.title});
      const pending = f.store.session(f.session).pendingProposal;
      if (scenario === "retry" || scenario === "modified plan") {
        expect(pending?.id).toBe(update.proposalId);
        expect(f.store.confirmedGoalChange(f.session, task.id, update.proposalId)).toBeUndefined();
        await rename(entry + ".moved", entry);
        if (scenario === "modified plan") plan = "other edits";
        await f.runtime.confirm(f.session, update.proposalId);
        if (scenario === "modified plan") {
          await waitFor(() => !!f.store.task(task.id).pauseReason?.includes("尚未实际更新工件"));
          expect(f.store.task(task.id).goalRevision).toBe(task.goalRevision);
          return;
        }
        await waitFor(() => f.store.task(task.id).goalRevision === task.goalRevision + 1);
        expect(f.store.task(task.id).prototypes?.[0]?.path).toContain("tasks/" + task.id + "/");
        expect(f.store.session(f.session).pendingProposal).toBeNull();
        expect(f.store.confirmedGoalChange(f.session, task.id, update.proposalId)?.id).toBe(update.proposalId);
      } else {
        expect(pending?.id).toBe(scenario === "new pending goal" ? newer : undefined);
      }
    } finally { finish(); await f.close(); }
  },
);

it.each(["missing prototype", "missing text", "readable materials"] as const)(
  "checks the card attachments when planning stops before verification (%s)", async scenario => {
    let source: string;
    let plan = "original";
    let firstRead = true;
    const f = await fixture(async (actor, _text, signal) => {
      if (!actor.name.includes("目标更新")) return "";
      if (firstRead && scenario !== "readable materials") await rename(source, source + ".moved");
      firstRead = false;
      try {
        await readFile(source, "utf8");
      } catch (error) {
        if (scenario === "missing prototype" && (error as NodeJS.ErrnoException).code === "ENOENT")
          return "读不到原型，无法完成规划";
        throw error;
      }
      if (scenario === "readable materials") return "计划尚未完成";
      plan = "updated";
      await invoke(actor, "complete_plan_update", {summary: "Updated"}, signal);
      return "";
    });
    try {
      const task = await pausedTaskForPlanning(f, () => plan);
      const revised: Goal = {...goal, title: "Revised"};
      let materialName: string;
      if (scenario === "missing text") {
        const sent = await f.app.inject({
          method: "POST", url: "/api/projects/P-000000000001/sessions/" + f.session + "/messages",
          headers: {host: "127.0.0.1:4310"},
          payload: {attachments: [{name: "requirements.txt", mimeType: "text/plain", data: Buffer.from("Read me").toString("base64")}]},
        });
        expect(sent.statusCode).toBe(202);
        const file = sent.json().message.attachments[0];
        revised.attachmentIds = [file.id];
        source = join(f.config.dataDir, "attachments", file.id);
        materialName = file.name;
      } else {
        const ref = await f.draft("selected");
        await f.publish([ref]);
        revised.prototypes = [ref];
        source = join(f.config.dataDir, ref.path, "index.html");
        materialName = ref.title;
      }
      const {proposalId} = f.runtime.proposal(f.session, revised, {taskId: task.id, baseRevision: task.goalRevision});

      await f.runtime.confirm(f.session, proposalId);
      await waitFor(() => f.store.task(task.id).phase === "工件更新未完成");
      const failed = f.store.task(task.id);
      expect(failed).toMatchObject({status: "paused", title: task.title, goalRevision: task.goalRevision});
      const pending = f.store.session(f.session).pendingProposal;
      if (scenario === "readable materials") {
        expect(failed.pauseReason).toContain("工件更新未确认完成");
        expect(pending).toBeNull();
        return;
      }

      expect(failed.pauseReason).toContain(materialName);
      expect(pending?.id).toBe(proposalId);
      expect(pending?.retryPlanDigest).toBeUndefined();
      await rename(source + ".moved", source);
      await f.runtime.confirm(f.session, proposalId);
      await waitFor(() => f.store.task(task.id).goalRevision === task.goalRevision + 1);
      expect(f.store.task(task.id).title).toBe("Revised");
      expect(f.store.session(f.session).pendingProposal).toBeNull();
    } finally { await f.close(); }
  },
);
