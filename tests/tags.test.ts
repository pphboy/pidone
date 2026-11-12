import { describe, it, expect } from "vitest";
import {
  goalSchema,
  normalizeTagList,
  normalizeTagName,
  tagIdentity,
  tagNameProblem,
  tagListSchema,
} from "../src/shared/contracts.js";
import {
  filterTasks,
  prioritizeTags,
  tagTone,
  TAG_TONES,
} from "../src/web/tags.js";
import type { Task } from "../src/shared/contracts.js";

const task = (patch: Partial<Task>): Task =>
  ({
    id: "T-1",
    title: "默认任务",
    tags: [],
    ...patch,
  }) as Task;

describe("task tag contracts", () => {
  it("normalizes whitespace, Unicode form and case while keeping first spelling and order", () => {
    const goal = goalSchema.parse({
      title: "目标",
      goal: "完成",
      criteria: ["通过"],
      tags: [" 聊天 ", "UX", "ux", "é", "é", "  修复"],
    });
    expect(normalizeTagList(goal.tags ?? [])).toEqual([
      "聊天",
      "UX",
      "é",
      "修复",
    ]);
    expect(normalizeTagName("  UX  ")).toBe("UX");
    expect(tagIdentity("  UX ")).toBe("ux");
    expect(normalizeTagList(["修复", "修复计划", "修复"])).toEqual([
      "修复",
      "修复计划",
    ]);
  });

  it("keeps an omitted tag list distinct from an explicit empty list", () => {
    expect(
      goalSchema.parse({ title: "目标", goal: "完成", criteria: ["通过"] }).tags,
    ).toBeUndefined();
    expect(
      goalSchema.parse({
        title: "目标",
        goal: "完成",
        criteria: ["通过"],
        tags: [],
      }).tags,
    ).toEqual([]);
  });

  it("accepts the count and Unicode character boundaries", () => {
    expect(
      tagListSchema.safeParse(
        Array.from({ length: 10 }, (_, index) => `标签${index}`),
      ).success,
    ).toBe(true);
    expect(tagListSchema.safeParse(["😀".repeat(40)]).success).toBe(true);
    expect(tagListSchema.safeParse(["😀".repeat(41)]).success).toBe(false);
    expect(tagNameProblem("   ")).toBe("标签名称不能为空");
    expect(tagNameProblem("a\u0000b")).toBe("标签名称包含控制字符");
  });

  it("rejects an invalid set atomically instead of partially trimming it", () => {
    for (const tags of [
      ["valid", "   "],
      ["valid", "bad\u0007name"],
      ["valid", 3],
      ["valid", "x".repeat(41)],
      Array.from({ length: 11 }, (_, index) => `t${index}`),
    ]) {
      const result = goalSchema.safeParse({
        title: "目标",
        goal: "完成",
        criteria: ["通过"],
        tags,
      });
      expect(result.success).toBe(false);
    }
  });
});

describe("task tag views", () => {
  it("keeps colors stable for normalized spelling variants", () => {
    expect(tagTone("UX")).toBe(tagTone(" ux "));
    expect(tagTone("UX")).toBe(tagTone("UX"));
    expect(tagTone("UX")).toBeGreaterThanOrEqual(0);
    expect(tagTone("UX")).toBeLessThan(TAG_TONES);
  });

  it("matches search text across title, id and every tag but filters exact full names", () => {
    const tasks = [
      task({ id: "T-ux", title: "会话切换", tags: ["UX", "聊天"] }),
      task({ id: "T-repair", title: "修复登录", tags: ["修复"] }),
      task({ id: "T-plan", title: "修复计划整理", tags: ["修复计划"] }),
    ];
    expect(filterTasks(tasks, "ux", null).map((row) => row.id)).toEqual(["T-ux"]);
    expect(filterTasks(tasks, "修复", null).map((row) => row.id)).toEqual([
      "T-repair",
      "T-plan",
    ]);
    expect(filterTasks(tasks, "", "修复").map((row) => row.id)).toEqual([
      "T-repair",
    ]);
    expect(filterTasks(tasks, "聊天", "修复").map((row) => row.id)).toEqual([]);
    expect(filterTasks(tasks, "  ux ", "UX").map((row) => row.id)).toEqual([
      "T-ux",
    ]);
    expect(filterTasks(tasks, "", null)).toEqual(tasks);
  });

  it("moves selected and search-matched tags ahead of the collapse without reordering the save list", () => {
    const tags = ["一", "二", "三", "UX", "ux-variant"];
    expect(prioritizeTags(tags, "ux")).toEqual(["UX", "ux-variant", "一", "二", "三"]);
    expect(prioritizeTags(tags, "", "三")).toEqual(["三", "一", "二", "UX", "ux-variant"]);
    expect(prioritizeTags(tags, "")).toEqual(tags);
    expect(normalizeTagList(tags)).toEqual(tags);
  });
});
